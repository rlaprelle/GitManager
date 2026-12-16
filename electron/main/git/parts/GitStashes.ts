import type { ConflictFile, FileChange, Hunk, OperationResult, StashEntry, StashPreview, StashRef, StashRequest, StashResolutions } from '../../../../src/types/git'
import { applyStashEntry, createStash, dropStashEntry, previewStash, readStashFileDiff, readStashFiles, readStashes, stashConflicts } from '../stash'
import { checkedPath, sayingDiffTooLarge } from '../checks'

/** The Stashes part on real git. */
export class GitStashes {
  constructor(
    private readonly maxDiffBytes: number,
  ) {}

  /** See `stash.ts`: reads git's stash stack, newest first. */
  async getStashes(folder: string): Promise<StashEntry[]> {
    return readStashes(folder)
  }

  async getStashFiles(folder: string, stash: StashRef): Promise<FileChange[]> {
    return readStashFiles(folder, stash)
  }

  async getStashFileDiff(folder: string, stash: StashRef, path: string): Promise<Hunk[]> {
    return readStashFileDiff(folder, stash, checkedPath(path), this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  async createStash(folder: string, request: StashRequest): Promise<OperationResult> {
    return createStash(folder, request)
  }

  /** See `settledStash.ts`: worked out in memory, nothing changes. */
  async previewStash(folder: string, stash: StashRef): Promise<StashPreview> {
    return previewStash(folder, stash)
  }

  async getStashConflicts(folder: string, stash: StashRef, onto: string): Promise<ConflictFile[]> {
    return stashConflicts(folder, stash, onto)
  }

  async applyStash(folder: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return applyStashEntry(folder, stash, false, resolved)
  }

  async popStash(folder: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return applyStashEntry(folder, stash, true, resolved)
  }

  async dropStash(folder: string, stash: StashRef): Promise<OperationResult> {
    return dropStashEntry(folder, stash)
  }
}
