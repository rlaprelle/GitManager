import type { ConflictFile, FileChange, Hunk, OperationResult, StashEntry, StashPreview, StashRef, StashRequest, StashResolutions } from '../../../../src/types/git'
import { applyStashEntry, createStash, dropStashEntry, previewStash, readStashFileDiff, readStashFiles, readStashes, stashConflicts } from '../stash'
import { checkedPath, sayingDiffTooLarge } from '../checks'
import { type GitFolder } from '../host/GitHost'

/** The Stashes part on real git. */
export class GitStashes {
  constructor(
    private readonly maxDiffBytes: number,
  ) {}

  /** See `stash.ts`: reads git's stash stack, newest first. */
  async getStashes(folder: GitFolder): Promise<StashEntry[]> {
    return readStashes(folder)
  }

  async getStashFiles(folder: GitFolder, stash: StashRef): Promise<FileChange[]> {
    return readStashFiles(folder, stash)
  }

  async getStashFileDiff(folder: GitFolder, stash: StashRef, path: string): Promise<Hunk[]> {
    return readStashFileDiff(folder, stash, checkedPath(path), this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  async createStash(folder: GitFolder, request: StashRequest): Promise<OperationResult> {
    return createStash(folder, request)
  }

  /** See `settledStash.ts`: worked out in memory, nothing changes. */
  async previewStash(folder: GitFolder, stash: StashRef): Promise<StashPreview> {
    return previewStash(folder, stash)
  }

  async getStashConflicts(folder: GitFolder, stash: StashRef, onto: string): Promise<ConflictFile[]> {
    return stashConflicts(folder, stash, onto)
  }

  async applyStash(folder: GitFolder, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return applyStashEntry(folder, stash, false, resolved)
  }

  async popStash(folder: GitFolder, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return applyStashEntry(folder, stash, true, resolved)
  }

  async dropStash(folder: GitFolder, stash: StashRef): Promise<OperationResult> {
    return dropStashEntry(folder, stash)
  }
}
