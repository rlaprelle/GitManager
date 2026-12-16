import type { ConflictFile, MergePreview, MergeRequest, MergeResolution, OperationResult, UnfinishedOperation } from '../../../../src/types/git'
import { merge, mergeConflicts, previewMerge, unfinishedOperation } from '../merge'
import { branchesAt } from '../refs'
import { type GitFolder } from '../host/GitHost'

/** The Merging part on real git: see `merge.ts`, where the work is done. */
export class GitMerging {
  async getUnfinishedOperation(folder: GitFolder): Promise<UnfinishedOperation | null> {
    return unfinishedOperation(folder)
  }

  /** See `merge.ts`: worked out in memory, nothing changes. */
  async previewMerge(folder: GitFolder, branch: string): Promise<MergePreview> {
    return previewMerge(folder, await branchesAt(folder), branch)
  }

  async getMergeConflicts(folder: GitFolder, request: MergeRequest): Promise<ConflictFile[]> {
    return mergeConflicts(folder, await branchesAt(folder), request)
  }

  /** See `merge.ts`: only the last step, moving the branch, touches the working tree. */
  async merge(folder: GitFolder, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult> {
    return merge(folder, await branchesAt(folder), request, resolutions)
  }
}
