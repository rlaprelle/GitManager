import { type ComputedRef, type Ref, computed, ref } from 'vue'
import { halfDeleted } from '@/lib/deleteBranch'
import { errorMessage } from '@/lib/errorMessage'
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import type { Branches, DeleteBranchRequest, DeletePreview, ListedBranch, Repository } from '@/types/git'
import type { WaitingMerge } from './mergeFlow'
import type { Reporter } from './reporter'

/** A delete waiting for the user's answer. Nothing has been deleted. */
export interface PendingDelete {
  preview: DeletePreview
  /** The merge saved for this repository, if deleting the branch leaves it nothing to apply to. */
  savedMerge: WaitingMerge | null
  /** The same for deleting the local copy too. */
  savedMergeWithCopy: WaitingMerge | null
  /**
   * The branch list has it as its remote's default branch. That may be out of date, so it isn't refused
   * here: the question says so, and the remote, asked when the delete runs, decides.
   */
  listedAsDefault: boolean
}

/** What deleting branches needs from useGitManager. */
export interface DeleteFlowHost {
  source: GitDataSource
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  branches: ComputedRef<Branches>
  selectedBranch: Ref<string | null>
  runOperation(name: RepositoryOperation, progress: string, work: (repo: Repository) => Promise<void>): Promise<void>
  /** Resolves when a refresh already running has finished, so what it read can't land after the delete. */
  refreshFinished(): Promise<void> | null
  reload(): Promise<void>
  savedMergeOf(repo: Repository): WaitingMerge | null
  forgetSavedMerge(repoId: string): void
}

/**
 * Deleting a branch asks first when something would be lost that can't be had back from here: commits on
 * no other branch, a saved merge, or a branch on the remote, which others may be using. Anything else
 * (a local branch whose commits are all elsewhere) just goes, as Checkout just switches.
 */
export function useDeleteFlow(host: DeleteFlowHost) {
  const { source, report } = host

  const pendingDelete = ref<PendingDelete | null>(null)
  /**
   * The branch whose delete is running now. The `deleteBranch` operation also covers looking at a branch
   * first, which deletes nothing, and the user may select another row meanwhile: the list says "Deleting…"
   * of this branch only.
   */
  const deletingBranch = ref<ListedBranch | null>(null)

  const stillOpen = (repo: Repository) => host.repository.value?.id === repo.id

  async function deleteBranch(branch: ListedBranch): Promise<void> {
    await host.runOperation('deleteBranch', `Checking ${branch.name}…`, async (repo) => {
      // Read before anything is awaited: the user may open another repository meanwhile.
      const involved = mergesInvolving(host.savedMergeOf(repo), host.branches.value)
      const listedAsDefault = isListedAsDefault(host.branches.value, branch)
      const preview = await previewOf(repo, branch)
      if (!preview) return
      const pending: PendingDelete = {
        preview,
        savedMerge: involved(branch),
        savedMergeWithCopy: involved(copyOf(preview), branch),
        listedAsDefault,
      }
      if (needsAnswer(pending)) askToDelete(repo, pending)
      else await deleteAll(repo, pending, [preview])
    })
  }

  /** The bin of a branch that can't be deleted was pressed: it stays usable so that it can say why. */
  function deleteRefused(reason: string): void {
    report.info(reason)
  }

  async function previewOf(repo: Repository, branch: ListedBranch): Promise<DeletePreview | null> {
    try {
      await host.refreshFinished()
      return await source.previewDelete(repo.id, branch)
    } catch (error) {
      reportFailure(repo, errorMessage(error))
      return null
    }
  }

  /** The dialog is about the open repository; over another, its question would be about the wrong one. */
  function askToDelete(repo: Repository, pending: PendingDelete): void {
    const { name } = pending.preview.branch
    if (!stillOpen(repo)) {
      report.notice(`${name} wasn’t deleted: that needs your answer, and another repository is open now`, { repository: repo.name })
      return
    }
    pendingDelete.value = pending
    // The dialog that opens asks the question; this is its line in the commentary.
    report.info(`Deleting ${name} needs your answer`)
  }

  /** The user agreed; `alsoLocal` takes the local copy of a remote branch too. */
  async function confirmDelete(alsoLocal: boolean): Promise<void> {
    const pending = pendingDelete.value
    if (!pending) return
    const { preview } = pending
    await host.runOperation('deleteBranch', `Deleting ${preview.branch.name}…`, async (repo) => {
      pendingDelete.value = null
      // The remote one first: the server may refuse it, and then the local copy must stay.
      await deleteAll(repo, pending, alsoLocal ? [preview, ...copyRequest(preview)] : [preview])
    })
  }

  function cancelDelete(): void {
    if (!pendingDelete.value) return
    pendingDelete.value = null
    report.info('Delete cancelled; nothing changed')
  }

  /** Another repository is being opened: the question isn't about it. */
  function resetDelete(): void {
    pendingDelete.value = null
  }

  /** Deletes one after another, then re-reads everything: a failure may come after something has already gone. */
  async function deleteAll(repo: Repository, pending: PendingDelete, requests: DeleteBranchRequest[]): Promise<void> {
    const done: string[] = []
    try {
      await host.refreshFinished()
      for (const { branch, tipHash } of requests) {
        deletingBranch.value = { kind: branch.kind, name: branch.name }
        done.push((await source.deleteBranch(repo.id, { branch, tipHash })).message)
        // Only now, so that a refused delete costs nobody their choices.
        if (done.length === 1 ? pending.savedMerge : pending.savedMergeWithCopy) host.forgetSavedMerge(repo.id)
      }
      report.info(done.join(' · '))
    } catch (error) {
      const reason = errorMessage(error)
      const failed = requests[done.length]
      reportFailure(repo, failed && done.length > 0 ? halfDeleted(failed.branch.name, reason, done.join(' · ')) : reason)
    }
    deletingBranch.value = null
    await host.reload()
    if (stillOpen(repo)) selectListedBranch()
  }

  function reportFailure(repo: Repository, reason: string): void {
    report.failure(`Failed: ${reason}`, { repository: repo.name })
  }

  /** A selected branch that has gone gives way to the checked-out one. */
  function selectListedBranch(): void {
    const { local, remote } = host.branches.value
    if ([...local, ...remote].some((branch) => branch.name === host.selectedBranch.value)) return
    host.selectedBranch.value = host.repository.value?.currentBranch ?? null
  }

  return {
    pendingDelete: computed(() => pendingDelete.value),
    deletingBranch: computed(() => deletingBranch.value),
    deleteBranch,
    deleteRefused,
    confirmDelete,
    cancelDelete,
    resetDelete,
  }
}

function needsAnswer({ preview, savedMerge }: PendingDelete): boolean {
  return preview.branch.kind === 'remote' || preview.commitsLost > 0 || savedMerge !== null
}

function isListedAsDefault({ remote }: Branches, { kind, name }: ListedBranch): boolean {
  return kind === 'remote' && remote.some((branch) => branch.name === name && branch.isDefault === true)
}

function copyOf({ localCopy }: DeletePreview): ListedBranch | null {
  return localCopy && { kind: 'local', name: localCopy.name }
}

/** The delete of the local copy, if there is one that can go: a checked-out one can't. */
function copyRequest({ localCopy }: DeletePreview): DeleteBranchRequest[] {
  if (!localCopy || localCopy.checkedOut) return []
  return [{ branch: { kind: 'local', name: localCopy.name }, tipHash: localCopy.tipHash }]
}

/**
 * Finds whether the saved merge involves any of some branches. It names the branch it merges as the branch
 * list does, where a name that is both a local and a remote branch's means the local one; what it merges
 * into is always local.
 */
function mergesInvolving(saved: WaitingMerge | null, { local }: Branches) {
  const localNames = local.map((branch) => branch.name)
  const involves = (merge: WaitingMerge, { kind, name }: ListedBranch) =>
    kind === 'local' ? merge.branch === name || merge.into === name : merge.branch === name && !localNames.includes(name)
  return (...branches: (ListedBranch | null)[]): WaitingMerge | null =>
    saved && branches.some((branch) => branch && involves(saved, branch)) ? saved : null
}
