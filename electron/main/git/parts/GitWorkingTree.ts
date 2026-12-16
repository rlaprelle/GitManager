import type { AmendPreview, CommitIdentity, CommitRequest, IdentityCheck, OperationResult, RunRequest, StagingGroup, FileDiff, WorkingTreeChange } from '../../../../src/types/git'
import { commitIdentity, commitStaged, previewAmend, saveCommitIdentity } from '../commit'
import { discardFileRun, discardPaths } from '../discard'
import { applyRun } from '../partialStaging'
import { stagePaths, unstagePaths } from '../staging'
import { readWorkingTree, workingTreeDiff } from '../workingTree'
import { sayingDiffTooLarge } from '../checks'
import { type GitFolder } from '../host/GitHost'

/** The Working tree and commits part on real git: uncommitted changes, staging, discarding, the identity and committing. */
export class GitWorkingTree {
  constructor(private readonly maxDiffBytes: number) {}

  async getWorkingTreeFiles(folder: GitFolder): Promise<WorkingTreeChange[]> {
    return readWorkingTree(folder)
  }

  /** See `workingTree.ts`: the path must be one git lists with that half, so nothing else reaches git. */
  async getWorkingTreeDiff(folder: GitFolder, path: string, group: StagingGroup): Promise<FileDiff> {
    return workingTreeDiff(folder, path, group, this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  /** See `staging.ts`: every path must be one git lists with changes not staged. */
  async stage(folder: GitFolder, paths: string[]): Promise<OperationResult> {
    return stagePaths(folder, paths)
  }

  async unstage(folder: GitFolder, paths: string[]): Promise<OperationResult> {
    return unstagePaths(folder, paths)
  }

  /** See `partialStaging.ts`: the hunk must be in the diff git gives now, read afresh. */
  async stageRun(folder: GitFolder, request: RunRequest): Promise<OperationResult> {
    return applyRun(folder, request, 'unstaged', this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  async unstageRun(folder: GitFolder, request: RunRequest): Promise<OperationResult> {
    return applyRun(folder, request, 'staged', this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  /** See `discard.ts`: tracked files return to HEAD; files git has no copy of go to the Recycle Bin. */
  async discard(folder: GitFolder, paths: string[]): Promise<OperationResult> {
    return discardPaths(folder, paths)
  }

  /** See `discard.ts`: reverses one block of a tracked file's unstaged changes in the working tree. */
  async discardRun(folder: GitFolder, request: RunRequest): Promise<OperationResult> {
    return discardFileRun(folder, request, this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  async getCommitIdentity(folder: GitFolder): Promise<IdentityCheck> {
    return commitIdentity(folder)
  }

  async setCommitIdentity(folder: GitFolder, identity: CommitIdentity): Promise<OperationResult> {
    return saveCommitIdentity(folder, identity)
  }

  /** See `commit.ts`: git's own commit, hooks and signing as the user's config says. */
  async commit(folder: GitFolder, request: CommitRequest): Promise<OperationResult> {
    return commitStaged(folder, request)
  }

  /** See `commit.ts`: HEAD's commit, its message, and the remote branches that have it. */
  async previewAmend(folder: GitFolder): Promise<AmendPreview> {
    return previewAmend(folder)
  }
}
