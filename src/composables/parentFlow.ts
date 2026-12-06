import { type ComputedRef, type Ref, ref } from 'vue'
import { errorMessage } from '@/lib/errorMessage'
import { shortHash } from '@/lib/format'
import type { GitDataSource } from '@/services/GitDataSource'
import type { Commit, CommitLocation, Repository } from '@/types/git'
import type { Reporter } from './reporter'

/**
 * How far back a parent is looked for before the app asks. Every commit up to it becomes a row of the
 * history, and a list that long is slow to draw and to scroll: past this, the user decides.
 */
export const PARENT_SEARCH_LIMIT = 5000

/** A parent further back than PARENT_SEARCH_LIMIT, waiting for the user to say whether to look on. */
export interface PendingParent {
  hash: string
}

/** What going to a commit's parent needs from useGitManager. */
export interface ParentFlowHost {
  source: GitDataSource
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  commits: ComputedRef<Commit[]>
  /** The selected commit, whose parent is being gone to. */
  commit: ComputedRef<Commit | undefined>
  /** True while the history grows; one growth at a time, shared with Show more commits. */
  loadingMoreHistory: Ref<boolean>
  selectCommit(index: number): Promise<void>
  /** Grows the history, keeping the selection, until it holds at least `count` commits; resolves whether it loaded. */
  showHistoryUpTo(count: number): Promise<boolean>
}

/**
 * Going to a commit's parent: at once when the history has it, otherwise after loading as much more
 * history as it takes. A selection made meanwhile, or another repository opened, wins over the jump.
 */
export function useParentFlow(host: ParentFlowHost) {
  const { source, report } = host

  const pendingParent = ref<PendingParent | null>(null)

  const indexOf = (hash: string) => host.commits.value.findIndex((commit) => commit.hash === hash)

  async function selectParent(hash: string): Promise<void> {
    const index = indexOf(hash)
    if (index >= 0) return host.selectCommit(index)
    await findAndSelect(hash, PARENT_SEARCH_LIMIT)
  }

  /** The user agreed to look through more than PARENT_SEARCH_LIMIT commits. */
  async function confirmParentSearch(): Promise<void> {
    const pending = pendingParent.value
    if (!pending) return
    pendingParent.value = null
    await findAndSelect(pending.hash, null)
  }

  function cancelParentSearch(): void {
    const pending = pendingParent.value
    if (!pending) return
    pendingParent.value = null
    report.info(`Didn’t look further back for ${shortHash(pending.hash)}`)
  }

  function resetParentSearch(): void {
    pendingParent.value = null
  }

  async function findAndSelect(hash: string, within: number | null): Promise<void> {
    const repo = host.repository.value
    if (!repo || host.loadingMoreHistory.value) return
    const from = host.commit.value?.hash
    const stillWanted = () => host.repository.value?.id === repo.id && host.commit.value?.hash === from
    host.loadingMoreHistory.value = true
    try {
      report.info(`Looking further back for ${shortHash(hash)}…`)
      const location = await locate(repo, hash, within)
      if (location && stillWanted()) await goTo(repo, hash, location, stillWanted)
    } finally {
      host.loadingMoreHistory.value = false
    }
  }

  async function locate(repo: Repository, hash: string, within: number | null): Promise<CommitLocation | null> {
    try {
      return await source.locateCommit(repo.id, hash, within)
    } catch (error) {
      report.failure(`Couldn’t find ${shortHash(hash)}: ${errorMessage(error)}`, { repository: repo.name })
      return null
    }
  }

  async function goTo(repo: Repository, hash: string, location: CommitLocation, stillWanted: () => boolean): Promise<void> {
    if (location.kind === 'absent') {
      report.warn(`${shortHash(hash)} isn’t in this repository’s history`, { repository: repo.name })
      return
    }
    if (location.kind === 'further') {
      // The dialog that opens asks the question; this is its line in the commentary.
      pendingParent.value = { hash }
      report.info(`${shortHash(hash)} is more than ${PARENT_SEARCH_LIMIT.toLocaleString('en-US')} commits back`)
      return
    }
    const loaded = await host.showHistoryUpTo(location.index + 1)
    const index = indexOf(hash)
    if (loaded && stillWanted() && index >= 0) await host.selectCommit(index)
  }

  return { pendingParent, selectParent, confirmParentSearch, cancelParentSearch, resetParentSearch }
}
