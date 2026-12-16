import type {
  ConflictFile,
  MergePreview,
  MergeRequest,
  MergeResolution,
  OperationResult,
  UnfinishedOperation,
} from '@/types/git'

/** The Merging part of `GitDataSource`: merging a branch into the checked-out one, worked out before anything changes. */
export interface MergingSource {
  /** A merge, rebase or the like someone left unfinished in this repository; null when there's none. */
  getUnfinishedOperation(repoId: string): Promise<UnfinishedOperation | null>
  /**
   * What merging `branch` (a local or remote branch the repository lists, not the checked-out one)
   * into the checked-out branch would do. Changes nothing. Rejects a detached HEAD and a merge already
   * in progress.
   */
  previewMerge(repoId: string, branch: string): Promise<MergePreview>
  /** The three versions of each file in `previewMerge`'s `conflicts`. Rejects if either branch has moved since. */
  getMergeConflicts(repoId: string, request: MergeRequest): Promise<ConflictFile[]>
  /**
   * Does the merge the preview described, with one resolution per conflicted file (none for a clean
   * merge): moves the checked-out branch forward, or makes the merge commit and moves it there. The
   * working tree changes only in this last step. Rejects, changing nothing, if either branch has
   * moved, a resolution is missing or extra, or the merge would overwrite uncommitted changes.
   */
  merge(repoId: string, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult>
}
