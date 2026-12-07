import type { Branches, Commit, ConflictFile, FileChange, FileDiff, Hunk, Repository, Signature, WorkingTreeChange } from '@/types/git'

// The sample data is stored whole, the way a design mock-up reads; MockGitDataSource
// serves it piece by piece through the GitDataSource contract.

export interface SampleFileChange extends FileChange {
  hunks: Hunk[]
}

/** Stores parents instead of a graph row: the mock lays out the graph the way real git's source does. */
export interface SampleCommit extends Omit<Commit, 'graph'> {
  parents: string[]
  /** The author's address; made up from their name when absent. */
  email?: string
  /** The message after its subject; '' when absent. */
  body?: string
  /** Who committed it, when that isn't the author at the time they wrote it. */
  committer?: Signature
  files: SampleFileChange[]
}

/** An uncommitted change, with what the diff area shows for it. */
export interface SampleWorkingTreeChange extends WorkingTreeChange {
  /** All of it, from the last commit to the working tree: each half's diff when only one half is there. */
  diff: FileDiff
  /** Each half's own diff, for a change that is partly staged. */
  stagedDiff?: FileDiff
  unstagedDiff?: FileDiff
  /** An untracked folder's files' diffs, by path: staging the folder lists them one by one. */
  folderFiles?: Record<string, FileDiff>
  /**
   * A changed text file's three versions, for a sample whose diffs and halves are worked out from them as git works
   * them out (`changeFromTexts`), so that part of it can be staged. Lines end with LF.
   */
  texts?: SampleTexts
}

/** A text file as the last commit, the index and the working tree have it. */
export interface SampleTexts {
  head: string
  index: string
  workingTree: string
}

/**
 * Sample repositories are always readable, so they have no `problem`; the mock adds it. Their `changedFileCount`
 * is their working tree's length, which the mock counts.
 */
export interface SampleRepository extends Omit<Repository, 'problem' | 'changedFileCount'> {
  /** What differs from the last commit; empty when nothing does. */
  workingTree: SampleWorkingTreeChange[]
  localBranches: Branches['local']
  remoteBranches: Branches['remote']
  /** Newest first. */
  commits: SampleCommit[]
  /** The samples store no file contents, so a merge's conflicts are written out, by branch merged in. */
  mergeConflicts?: Record<string, ConflictFile[]>
}
