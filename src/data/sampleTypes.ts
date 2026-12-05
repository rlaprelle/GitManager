import type { Branches, Commit, ConflictFile, FileChange, Hunk, Repository, Signature } from '@/types/git'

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

/** Sample repositories are always readable, so they have no `problem`; the mock adds it. */
export interface SampleRepository extends Omit<Repository, 'problem'> {
  localBranches: Branches['local']
  remoteBranches: Branches['remote']
  /** Newest first. */
  commits: SampleCommit[]
  /** The samples store no file contents, so a merge's conflicts are written out, by branch merged in. */
  mergeConflicts?: Record<string, ConflictFile[]>
}
