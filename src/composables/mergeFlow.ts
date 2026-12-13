import { type ComputedRef, computed, ref } from 'vue'
import { autoStashMessage } from '@/lib/checkout'
import { errorMessage } from '@/lib/errorMessage'
import { pluralize } from '@/lib/format'
import { MOVED_SINCE, mergeRefusal, sharedNameNote } from '@/lib/merge'
import { type MergeFile, carryChoices, resultText, toMergeFile } from '@/lib/mergeChunks'
import { type MergeSession, NOTHING_ON_DISK, type SavedResolution, savedResolutionOf } from '@/lib/resolving'
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import type { Branches, MergePreview, MergeRequest, Repository } from '@/types/git'
import { type ResolverControl, pathToShow, toResolveMessage } from './conflictResolver'
import { latestLoad } from './latestLoad'
import type { ReportOptions, Reporter } from './reporter'

/** The Merge dialog while it's open. */
export interface MergeDialogState {
  /** Opened from a Pull that couldn't fast-forward, rather than from the header. */
  fromPull: boolean
  /** The branch picked to merge; null until one is. */
  branch: string | null
  /** Why the branch can't be previewed or the merge failed, shown in the dialog. */
  problem: string | null
  /**
   * What is saved for this repository and isn't on screen (a merge whose branch isn't checked out, say, or a
   * stash's conflicts). Only one is kept per repository, so resolving this merge's conflicts would replace it.
   */
  waiting: SavedResolution | null
}

/** A saved merge, by its branches. */
export interface WaitingMerge {
  branch: string
  into: string
}

/** What the merge flow needs from useGitManager. */
export interface MergeFlowHost {
  source: GitDataSource
  /** How the merge flow tells the user things; where each appears isn't its business. */
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  branches: ComputedRef<Branches>
  currentBranch: ComputedRef<string>
  operationRunning: ComputedRef<boolean>
  runOperation(name: RepositoryOperation, progress: string, work: (repo: Repository) => Promise<void>): Promise<void>
  /** Resolves when a refresh already running has finished, so what it read can't land after the merge. */
  refreshFinished(): Promise<void> | null
  reload(): Promise<void>
  resolver: ResolverControl
  /** Whether something saved for this repository may come on screen: it is open, with nothing else asked or resolved. */
  mayShowSaved(repo: Repository): boolean
  resumeSaved(repo: Repository, options: { quietly: boolean }): Promise<void>
}

export function useMergeFlow(host: MergeFlowHost) {
  const { source, report, resolver } = host

  /** A message about a repository says which, in case the user has moved on by the time they read it. */
  const about = (repo: Repository): ReportOptions => ({ repository: repo.name })

  const mergeDialog = ref<MergeDialogState | null>(null)
  const previewLoad = latestLoad<MergePreview | null>(null)
  /**
   * What can be merged into the checked-out branch: other local branches, then remote ones. A merge
   * names its branch as the branch list does, and a name that is both a local branch and a remote
   * one ('origin/main' made by hand) means the local branch, as it does to git: it is offered once.
   */
  const mergeableBranches = computed(() => {
    const { local, remote } = host.branches.value
    const localNames = local.map((branch) => branch.name)
    const remoteOnly = remote.map((branch) => branch.name).filter((name) => !localNames.includes(name))
    return [...localNames.filter((name) => name !== host.currentBranch.value), ...remoteOnly]
  })

  /**
   * Said in the dialog when the picked name is one of those shared names: which branch is merged,
   * and how to merge the other. Null for a name only one branch has, and while nothing is picked.
   */
  const mergeSharedNameNote = computed(() => {
    const picked = mergeDialog.value?.branch
    if (!picked) return null
    const { local, remote } = host.branches.value
    const isLocal = local.some((branch) => branch.name === picked)
    const isRemote = remote.some((branch) => branch.name === picked)
    return isLocal && isRemote ? sharedNameNote(picked) : null
  })

  const mergePreview = previewLoad.value
  const mergeChecking = previewLoad.loading
  /** Why the previewed merge can't go ahead, or null. */
  const mergeBlocked = computed(() => (mergePreview.value ? mergeRefusal(mergePreview.value) : null))
  /** True when the only thing blocking the previewed merge is uncommitted changes in the working tree. */
  const mergeCanStash = computed(() => {
    const preview = mergePreview.value
    return Boolean(
      preview &&
        preview.blockedBy.length > 0 &&
        preview.outcome !== 'up-to-date' &&
        preview.outcome !== 'fast-forward-only' &&
        preview.unresolvable.length === 0,
    )
  })

  // ---- the dialog ----

  /**
   * The repository the dialog may open for, or null: there is a branch to merge into, nothing else
   * is running, and no merge is already being resolved.
   */
  function repositoryToMergeIn(): Repository | null {
    const repo = host.repository.value
    if (!repo || !host.currentBranch.value || host.operationRunning.value || resolver.session.value) return null
    return repo
  }

  function openMergeDialog(): void {
    const repo = repositoryToMergeIn()
    if (!repo) return
    previewLoad.clear()
    mergeDialog.value = { fromPull: false, branch: null, problem: null, waiting: waitingIn(repo) }
  }

  function waitingIn(repo: Repository): SavedResolution | null {
    const saved = resolver.saved(repo.id)
    return saved && savedResolutionOf(saved)
  }

  /** The merge saved for a repository; null when what is saved is a stash's, or nothing is. */
  function savedMergeOf(repo: Repository): WaitingMerge | null {
    const saved = resolver.saved(repo.id)
    return saved?.kind === 'merge' ? { branch: saved.request.branch, into: saved.request.into } : null
  }

  /** Pull found both sides have new commits: offers to merge the upstream, already picked. */
  async function offerMerge(upstream: string): Promise<void> {
    const repo = repositoryToMergeIn()
    if (!repo) return
    mergeDialog.value = { fromPull: true, branch: null, problem: null, waiting: waitingIn(repo) }
    await chooseMergeBranch(upstream)
  }

  function closeMergeDialog(): void {
    if (host.operationRunning.value) return
    endDialog()
    // What the open dialog kept off screen can come back now, if it is able to continue.
    const repo = host.repository.value
    if (repo) void host.resumeSaved(repo, { quietly: true })
  }

  /** Works out what merging the branch would do. Changes nothing, so it runs as soon as one is picked. */
  async function chooseMergeBranch(branch: string): Promise<void> {
    const repo = host.repository.value
    const dialog = mergeDialog.value
    if (!repo || !dialog) return
    // The dialog speaks of the Pull that opened it only while the upstream it offered is the one picked.
    const fromPull = dialog.fromPull && (dialog.branch === null || dialog.branch === branch)
    mergeDialog.value = { ...dialog, fromPull, branch, problem: null }
    await previewLoad.run(
      () => source.previewMerge(repo.id, branch),
      (error) => setDialogProblem(errorMessage(error)),
    )
  }

  /** Stashes uncommitted changes that are blocking the previewed merge, then re-previews it in place. */
  async function stashForMerge(): Promise<void> {
    const branch = mergeDialog.value?.branch
    if (!branch || !mergeCanStash.value) return
    await host.runOperation('stash', 'Stashing changes…', async (repo) => {
      try {
        await host.refreshFinished()
        const { message } = await source.createStash(repo.id, {
          message: autoStashMessage('merging', branch),
          includeUntracked: true,
        })
        report.info(message)
      } catch (error) {
        reportFailedMerge(repo, errorMessage(error))
        return
      }
      await host.reload()
      if (mergeDialog.value?.branch === branch) await chooseMergeBranch(branch)
    })
  }

  function setDialogProblem(problem: string): void {
    if (mergeDialog.value) mergeDialog.value = { ...mergeDialog.value, problem }
  }

  /**
   * The dialog's Merge button: a clean merge completes now; conflicts open the resolver first. That
   * would save this merge over what is waiting, so the user is asked before that happens.
   */
  async function startMerge(): Promise<void> {
    const preview = mergePreview.value
    if (!preview || mergeRefusal(preview)) return
    const waiting = mergeDialog.value?.waiting
    if (preview.conflicts.length > 0 && waiting) resolver.askToReplace(waiting, () => runMerge(preview))
    else await runMerge(preview)
  }

  async function runMerge(preview: MergePreview): Promise<void> {
    await host.runOperation('merge', 'Merging…', async (repo) => {
      try {
        await host.refreshFinished()
        if (preview.conflicts.length > 0) await openResolver(repo, preview)
        else await finishCleanMerge(repo, preview)
      } catch (error) {
        reportFailedMerge(repo, errorMessage(error))
      }
    })
  }

  /**
   * The dialog stays open with the reason, and that is where the user is looking. Opening another
   * repository while the merge ran closed it, though: then they are told like any failed operation.
   */
  function reportFailedMerge(repo: Repository, reason: string): void {
    const shownInDialog = mergeDialog.value !== null
    report.failure(`Failed: ${reason}`, shownInDialog ? { alreadyShown: true } : about(repo))
    setDialogProblem(reason)
  }

  async function finishCleanMerge(repo: Repository, preview: MergePreview): Promise<void> {
    const { message } = await source.merge(repo.id, requestOf(preview), [])
    endDialog()
    report.info(message)
    await host.reload()
  }

  async function openResolver(repo: Repository, preview: MergePreview): Promise<void> {
    const files = await conflictFiles(repo, preview)
    if (!stillOpen(repo)) return
    resolver.show(repo, sessionFor(preview, files, pathToShow(files)))
    endDialog()
    report.info(toResolveMessage(files))
  }

  async function conflictFiles(repo: Repository, preview: MergePreview): Promise<MergeFile[]> {
    return (await source.getMergeConflicts(repo.id, requestOf(preview))).map(toMergeFile)
  }

  function sessionFor(preview: MergePreview, files: MergeFile[], path: string): MergeSession {
    return { kind: 'merge', request: requestOf(preview), into: preview.into, commits: preview.commits, files, path }
  }

  function endDialog(): void {
    mergeDialog.value = null
    resolver.stopAsking()
    previewLoad.clear()
  }

  // ---- picking a merge back up ----

  function stillOpen(repo: Repository): boolean {
    return host.repository.value?.id === repo.id
  }

  /**
   * A merge left unfinished in this repository comes back, with the user's choices. Whatever stands
   * in the way for now (another branch checked out, a detached HEAD) leaves it saved: their work is
   * only ever dropped by them, or when there's nothing left it could apply to. `quietly`: a
   * refresh looking for it, which says nothing if it can't continue yet.
   */
  async function resumeMerge(repo: Repository, draft: MergeSession, { quietly }: { quietly: boolean }): Promise<void> {
    const { branch, into } = draft.request
    const say = (message: string) => {
      if (!quietly) resolver.sayWaiting(repo, message)
    }
    const { local, remote } = host.branches.value
    const listed = [...local, ...remote]
    if (listed.length > 0 && !listed.some((candidate) => candidate.name === branch)) {
      resolver.forgetSaved(repo.id)
      report.warn(`Your merge of ${branch} was dropped: that branch no longer exists`, about(repo))
      return
    }
    const waitingForBranch = `Your merge of ${branch} into ${into} is waiting: check out ${into} to continue it`
    if (repo.currentBranch !== into) return say(waitingForBranch)
    resolver.noLongerWaiting(waitingForBranch)
    try {
      const preview = await source.previewMerge(repo.id, branch)
      // The dialog may have been opened while git was answering: it wins, and the merge stays waiting.
      if (!host.mayShowSaved(repo)) return
      if (preview.ours === draft.request.ours && preview.theirs === draft.request.theirs) {
        resolver.showSaved(draft)
        resolver.noLongerWaiting()
        report.info(`Continuing your merge of ${branch} into ${into} · ${NOTHING_ON_DISK}`)
      } else await workOutAgain(repo, draft, preview)
    } catch (error) {
      say(`Couldn’t continue your merge of ${branch} yet: ${errorMessage(error)}. Your choices are saved`)
    }
  }

  /** A branch moved under a merge being resolved: the merge is redone, keeping what still applies. */
  async function workOutAgain(repo: Repository, earlier: MergeSession, preview: MergePreview): Promise<void> {
    const { branch, into } = earlier.request
    if (preview.into !== into) {
      report.warn(`${preview.into} is checked out now: check out ${into} to finish this merge, or discard it`, about(repo))
      return
    }
    if (preview.outcome === 'up-to-date') {
      resolver.end(repo.id)
      report.notice(`${into} already has every commit on ${branch}, so there is nothing left to merge`, about(repo))
      return
    }
    const refusal = mergeRefusal(preview)
    if (refusal) {
      // Possibly temporary (a file to commit, say): the merge stays open, and Complete tries again.
      resolver.showSaved(earlier)
      report.warn(`This merge can’t continue yet: ${refusal}. Your choices are kept`, about(repo))
      return
    }
    if (preview.conflicts.length === 0) {
      resolver.end(repo.id)
      report.notice(`${branch} no longer conflicts with ${into}: start the merge again from Merge…`, about(repo))
      return
    }
    // Two looks at one saved merge can overlap (opening the repository, then a refresh). The first to
    // finish puts the merge on screen, where choices can be made at once: the other mustn't replace it.
    const onScreen = resolver.session.value
    const { files, changed } = carryChoices(earlier.files, await conflictFiles(repo, preview))
    if (!stillOpen(repo) || mergeDialog.value || resolver.session.value !== onScreen) return
    resolver.show(repo, sessionFor(preview, files, pathToShow(files, earlier.path)))
    report.notice(
      `A branch moved, so the merge was worked out again: ${pluralize(changed, 'file needs', 'files need')} another look · ${NOTHING_ON_DISK}`,
      about(repo),
    )
  }

  // ---- finishing ----

  /** Commits the result and moves the branch: only now do files change. A failure keeps every choice. */
  async function completeMerge(session: MergeSession): Promise<void> {
    await host.runOperation('merge', 'Merging…', async (repo) => {
      try {
        await host.refreshFinished()
        const resolutions = session.files.map((file) => ({ path: file.path, text: resultText(file) }))
        const { message } = await source.merge(repo.id, session.request, resolutions)
        resolver.end(repo.id)
        report.info(message)
        await host.reload()
      } catch (error) {
        await explainFailedCompletion(repo, session, error)
      }
    })
  }

  async function explainFailedCompletion(repo: Repository, session: MergeSession, error: unknown): Promise<void> {
    const reason = errorMessage(error)
    if (!reason.includes(MOVED_SINCE)) {
      report.failure(`Failed: ${reason}`, about(repo))
      return
    }
    try {
      await workOutAgain(repo, session, await source.previewMerge(repo.id, session.request.branch))
    } catch (again) {
      report.failure(`Failed: ${errorMessage(again)}`, about(repo))
    }
  }

  /** Another repository is being opened: nothing the dialog says applies to it. */
  function resetMerge(): void {
    endDialog()
  }

  return {
    /** What the components show, and the actions they call. */
    screen: {
      mergeDialog,
      mergeableBranches,
      mergeSharedNameNote,
      mergePreview,
      mergeChecking,
      mergeBlocked,
      mergeCanStash,
      openMergeDialog,
      closeMergeDialog,
      chooseMergeBranch,
      stashForMerge,
      startMerge,
    },
    offerMerge,
    completeMerge,
    resetMerge,
    resumeMerge,
    savedMergeOf,
  }
}

/** Only what identifies the merge (a preview has more fields, and may be a reactive proxy). */
function requestOf({ branch, into, ours, theirs }: MergePreview): MergeRequest {
  return { branch, into, ours, theirs }
}
