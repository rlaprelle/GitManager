import type {
  FetchAllResult,
  FetchAllStep,
  OperationResult,
  PullOptions,
} from '@/types/git'

/** The Remotes part of `GitDataSource`: fetching, pulling and pushing. */
export interface RemotesSource {
  fetch(repoId: string): Promise<OperationResult>
  /**
   * Fetches every repository in the list that has a remote, telling `onStep` where each is; its answer has every one that
   * ended. First whatever needs no sign-in, with no window; then the user is asked for the rest, one window at a time.
   * One that fails doesn't stop the others, and has a `fetchProblem` until it is next fetched. Meanwhile the repository
   * being fetched refuses everything else that uses the network, and one where that is under way waits its turn.
   * A repository and its worktrees are fetched once, as one, and are refused and waited for as one.
   */
  fetchAll(onStep: (step: FetchAllStep) => void): Promise<FetchAllResult>
  /** Stops `fetchAll`, keeping what was fetched, and resolves once nothing of it runs any more; nothing when none does. */
  cancelFetchAll(): Promise<void>
  /**
   * Fast-forwards the checked-out `branch` to its upstream. When both have new commits it changes
   * nothing but the fetched remote branches, and answers with `mergeable` naming the upstream.
   * When uncommitted changes would be overwritten, it changes nothing and answers with `blocked`,
   * unless `options.stash` says to stash them first.
   */
  pull(repoId: string, branch: string, options?: PullOptions): Promise<OperationResult>
  push(repoId: string, branch: string): Promise<OperationResult>
}
