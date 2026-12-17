import type {
  OperationResult,
  PullOptions,
} from '@/types/git'

/** The Remotes part of `GitDataSource`: fetching, pulling and pushing. */
export interface RemotesSource {
  fetch(repoId: string): Promise<OperationResult>
  /**
   * Fast-forwards the checked-out `branch` to its upstream. When both have new commits it changes
   * nothing but the fetched remote branches, and answers with `mergeable` naming the upstream.
   * When uncommitted changes would be overwritten, it changes nothing and answers with `blocked`,
   * unless `options.stash` says to stash them first.
   */
  pull(repoId: string, branch: string, options?: PullOptions): Promise<OperationResult>
  push(repoId: string, branch: string): Promise<OperationResult>
}
