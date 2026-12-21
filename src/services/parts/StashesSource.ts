import type {
  ConflictFile,
  FileChange,
  Hunk,
  OperationResult,
  StashEntry,
  StashPreview,
  StashRef,
  StashRequest,
  StashResolutions,
} from '@/types/git'

/** The Stashes part of `GitDataSource`: setting changes aside and bringing them back. */
export interface StashesSource {
  /** A repository's stashes, newest first (`index` 0 is `stash@{0}`). */
  getStashes(repoId: string): Promise<StashEntry[]>
  /** Every file changed or added (including untracked files) in one stash. Refuses if the stash stack shifted. */
  getStashFiles(repoId: string, stash: StashRef): Promise<FileChange[]>
  /** The diff of one file held in a stash. Refuses if the stash stack shifted or the file isn't in it. */
  getStashFileDiff(repoId: string, stash: StashRef, path: string): Promise<Hunk[]>
  /**
   * Puts uncommitted changes aside on the stash stack, with an optional message and choosing whether to include
   * untracked files. Refuses when there is nothing to stash, no commits yet, or an unfinished operation.
   */
  createStash(repoId: string, request: StashRequest): Promise<OperationResult>
  /**
   * What bringing a stash back onto the files as they are now would do: the conflicts, where files whose folder has
   * moved would go, and what is in the way. Changes nothing. Refuses while an operation is unfinished, or if the stash
   * stack shifted.
   */
  previewStash(repoId: string, stash: StashRef): Promise<StashPreview>
  /**
   * The three versions of each file in `previewStash`'s `conflicts`: `ours` is the file as it is now, `theirs` the
   * stash's. Rejects when the files have changed since the preview (`onto`).
   */
  getStashConflicts(repoId: string, stash: StashRef, onto: string): Promise<ConflictFile[]>
  /**
   * Brings a stash's changes back into the working tree, uncommitted, and keeps the stash. When they conflict with the
   * files as they are now, `resolved` has the text for each conflicted file, which comes back not staged. Rejects,
   * changing nothing, a conflict left unresolved or the app can't resolve, files that have changed since `resolved` was
   * worked out, and changes or untracked files it would overwrite; the message names the files.
   */
  applyStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult>
  /** Brings a stash's changes back as `applyStash` does, then removes the stash; one that is refused stays. */
  popStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult>
  /** Permanently deletes one stash from the stack. Refuses if the stash stack shifted since it was listed. */
  dropStash(repoId: string, stash: StashRef): Promise<OperationResult>
}
