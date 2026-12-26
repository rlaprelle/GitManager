import type { Branches, Commit, ConflictFile, FileChange, FileDiff, Hunk, LocalBranch, Repository, Signature, UnsurePlace, WorkingTreeChange } from '@/types/git'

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

/** One stash in a sample repository, with its files/diffs and optional working-tree entries to restore on apply/pop. */
export interface SampleStash {
  hash: string
  message: string
  branch: string | null
  date: string
  files: SampleFileChange[]
  /** Working-tree changes restored when this stash is applied; derived from `files` when omitted. */
  workingTree?: SampleWorkingTreeChange[]
  /** What bringing it back comes to; nothing in question when omitted. */
  onReturn?: SampleReturn
}

/** What bringing stashed changes back comes to. The samples store no file contents, so it is written out. */
export interface SampleReturn {
  /** The files that clash, `ours` as they are then and `theirs` as they are in the stash. Lines end with LF. */
  conflicts?: ConflictFile[]
  /** Clashing files that can't be resolved in the app. */
  unresolvable?: string[]
  /** Where files go whose folder has moved. */
  unsurePlaces?: UnsurePlace[]
}

/** Simulated uncommitted-file blockers for switching, pulling or merging in browser mode. */
export interface SampleBlockedChanges {
  /** Files with uncommitted changes in the way. */
  changed?: string[]
  /** Untracked files in the way, which can't come back afterwards. */
  untracked?: string[]
  /** What bringing the changes back would come to, once they are stashed and the switch or pull is made. */
  onReturn?: SampleReturn
}

/** Another folder of a sample repository, with a branch and changes of its own; everything else is the repository's. */
export interface SampleWorktree {
  id: string
  name: string
  path: string
  currentBranch: string | null
  workingTree: SampleWorkingTreeChange[]
  /** Its folder has gone. */
  missing?: true
}

/**
 * Sample repositories are always readable, so they have no `problem`; the mock adds it (a worktree may be `missing`). Their `changedFileCount`
 * and `stashCount` are counted from their lists, `latestCommit` read from their branches' commits, and `sync` worked out
 * from their branches.
 */
export interface SampleRepository extends Omit<Repository, 'problem' | 'changedFileCount' | 'stashCount' | 'latestCommit' | 'sync' | 'fetchProblem' | 'worktreeOf'> {
  /** What differs from the last commit; empty when nothing does. */
  workingTree: SampleWorkingTreeChange[]
  /** Stashes, newest first; absent or empty when none. */
  stashes?: SampleStash[]
  /** Its other folders, in the order git lists them: by path. */
  worktrees?: SampleWorktree[]
  /** Without `checkedOutIn`: the mock works that out from what each folder has checked out. */
  localBranches: Omit<LocalBranch, 'checkedOutIn'>[]
  remoteBranches: Branches['remote']
  /** No remote at all, rather than the one the samples have ('origin'). */
  withoutRemote?: true
  /**
   * What happens to it when every repository is fetched, if not that it simply works: its host wants a sign-in first, or
   * it fails, for this reason. Its own Fetch always works.
   */
  fetchedWithOthers?: 'signs-in' | { fails: string }
  /** Newest first. */
  commits: SampleCommit[]
  /** The samples store no file contents, so a merge's conflicts are written out, by branch merged in. */
  mergeConflicts?: Record<string, ConflictFile[]>
  /** The files a merge can't be sure where to put, by branch merged in. */
  mergeUnsurePlaces?: Record<string, UnsurePlace[]>
  /** Branches whose checkout is blocked by uncommitted changes while `workingTree` is non-empty. */
  checkoutBlockedBy?: Record<string, SampleBlockedChanges>
  /** Uncommitted files blocking a fast-forward pull while `workingTree` is non-empty. */
  pullBlockedBy?: SampleBlockedChanges
  /** Branches whose merge preview reports `blockedBy` while `workingTree` is non-empty. */
  mergeBlockedBy?: Record<string, string[]>
}
