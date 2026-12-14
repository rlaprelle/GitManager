import type {
  AmendPreview,
  AddRepositoryResult,
  Branches,
  CloneProgress,
  CloneRequest,
  CommitDetails,
  CommitIdentity,
  CommitLocation,
  CommitRequest,
  CompareSide,
  CreateBranchRequest,
  DeleteBranchRequest,
  DeletePreview,
  CheckoutOptions,
  CheckoutResult,
  CheckoutTarget,
  ConflictFile,
  FileChange,
  FileDiff,
  FolderSearchResult,
  FoundRepository,
  HistoryPage,
  Hunk,
  IdentityCheck,
  ListedBranch,
  MergePreview,
  MergeRequest,
  MergeResolution,
  OperationResult,
  PickedFile,
  PullOptions,
  Repository,
  RunRequest,
  StagingGroup,
  StashEntry,
  StashPreview,
  StashRef,
  StashRequest,
  StashResolutions,
  UnfinishedOperation,
  WorkingTreeChange,
} from '@/types/git'

/** The operations that change a repository; a host shows the buttons only for those it offers. */
export type RepositoryOperation =
  | 'checkout'
  | 'createBranch'
  | 'deleteBranch'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'clone'
  | 'merge'
  | 'stage'
  | 'commit'
  | 'discard'
  | 'stash'

/** What can be running: nothing else starts meanwhile. Adding repositories changes the list, not a repository, so every host offers it. */
export type RunningOperation = RepositoryOperation | 'addRepositories'

export const ALL_OPERATIONS: readonly RepositoryOperation[] = [
  'checkout',
  'createBranch',
  'deleteBranch',
  'fetch',
  'pull',
  'push',
  'clone',
  'merge',
  'stage',
  'commit',
  'discard',
  'stash',
]

/**
 * Everything the UI needs from git, one call per thing the screen shows, so a real
 * repository never has to be read in full. Every call that names a repository, commit
 * or file it doesn't know rejects.
 */
export interface GitDataSource {
  listRepositories(): Promise<Repository[]>
  getBranches(repoId: string): Promise<Branches>
  /** The newest `limit` commits, newest first. */
  getHistory(repoId: string, limit: number): Promise<HistoryPage>
  /**
   * Where a commit is in the history, in getHistory's order, looking through no more than `within`
   * commits from the newest (null: the whole history). Rejects what doesn't look like a hash.
   */
  locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation>
  /** A commit's whole message, author, committer and parents. */
  getCommitDetails(repoId: string, hash: string): Promise<CommitDetails>
  getCommitFiles(repoId: string, hash: string): Promise<FileChange[]>
  getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]>
  /**
   * What differs from the last commit, staged or not, each path once, in git's order; empty when nothing does.
   * As many entries as the repository's `changedFileCount` counts, read the same way.
   */
  getWorkingTreeFiles(repoId: string): Promise<WorkingTreeChange[]>
  /**
   * One half of an uncommitted change, as its row in `group` shows it: what is staged, from the last commit (from
   * nothing, before the first commit) to the index; or what isn't, from the index to the working tree (an
   * untracked or conflicted path from the last commit). A file's hunks, an untracked folder's files, or a
   * submodule's commits. Rejects a path getWorkingTreeFiles doesn't list now with that half.
   */
  getWorkingTreeDiff(repoId: string, path: string, group: StagingGroup): Promise<FileDiff>
  /**
   * Stages each path, which getWorkingTreeFiles must list with changes not staged: all of a file's changes, an
   * untracked folder whole (its files are then listed one by one), a submodule's checked-out commit. Rejects,
   * staging nothing, a path it doesn't list that way.
   */
  stage(repoId: string, paths: string[]): Promise<OperationResult>
  /**
   * Unstages each path, which getWorkingTreeFiles must list with staged changes, leaving the working tree as it is.
   * A staged move is unstaged whole, both of its paths. Rejects, unstaging nothing, a path it doesn't list that way.
   */
  unstage(repoId: string, paths: string[]): Promise<OperationResult>
  /**
   * Stages one run of a file's changes not staged (`changeRuns`): only its lines, the rest of the file as it was in
   * the index. The file's only run stages the whole path, as `stage` does. Rejects, staging nothing, what `stage`
   * rejects, a conflicted file, a folder or submodule, a hunk its diff hasn't now (the file changed since it was
   * read), and lines that aren't one of the hunk's runs.
   */
  stageRun(repoId: string, request: RunRequest): Promise<OperationResult>
  /** Unstages one run of a file's staged changes, as `stageRun` stages one: the working tree is left as it is. */
  unstageRun(repoId: string, request: RunRequest): Promise<OperationResult>
  /**
   * Discards uncommitted changes for each path: tracked files return to HEAD (unstaging staged changes too), and
   * untracked or newly staged files are removed (to the Recycle Bin on desktop). Refuses, changing nothing, while a
   * merge, rebase, cherry-pick or revert is unfinished, or if any path isn't listed or is a submodule.
   */
  discard(repoId: string, paths: string[]): Promise<OperationResult>
  /**
   * Discards one run of a tracked, non-conflicted file's unstaged changes, reverting those lines in the working tree
   * back to the index (staged changes stay staged). Refuses what `stageRun` refuses, an untracked file, and while a
   * merge, rebase, cherry-pick or revert is unfinished.
   */
  discardRun(repoId: string, request: RunRequest): Promise<OperationResult>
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
  /** Whether git knows the name and email to commit with, and what its config has for them. */
  getCommitIdentity(repoId: string): Promise<IdentityCheck>
  /** Saves the name and email in git's global config, for every repository. Rejects what `identityProblem` refuses. */
  setCommitIdentity(repoId: string, identity: CommitIdentity): Promise<OperationResult>
  /**
   * Commits what is staged on the checked-out branch, running the repository's hooks and signing as the user's git
   * config says. Rejects, committing nothing, a message with no summary, nothing staged, another branch checked out
   * than `request.branch` (or none), a merge, rebase or the like left unfinished, no name or email, and whatever
   * git or a hook refuses. With `request.amend` it makes the branch's last commit again instead, with this message
   * and anything staged added (nothing staged is a reword); it also rejects a branch that has moved on from that commit.
   */
  commit(repoId: string, request: CommitRequest): Promise<OperationResult>
  /**
   * The commit Amend would make again, the checked-out branch's last: its message, and the remote branches that
   * already have it. Rejects, as `whyNoAmend` says, no branch checked out, an operation left unfinished, and a
   * branch with no commit yet.
   */
  previewAmend(repoId: string): Promise<AmendPreview>
  /**
   * Diff of two files, each in a listed repository (working tree or a branch; paths relative to the
   * repository) or picked on disk. Rejects an unknown repository, branch or picked file, and a
   * working-tree path outside its repository.
   */
  compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]>
  /** Asks for any file on disk to compare (the desktop app's file picker); null when cancelled. */
  chooseCompareFile(): Promise<PickedFile | null>
  /** Every file on a branch, for picking one to compare. Rejects a branch the repository doesn't have. */
  listBranchFiles(repoId: string, branch: string): Promise<string[]>
  /**
   * Adds the repository the folder the user chooses is in (the desktop app shows a folder picker). Adding
   * one that's already listed returns it again; `repository` is null when nothing was added. A folder in no
   * repository adds nothing: it comes back as `folderToSearch`, for findRepositories. Rejects, with the reason,
   * a repository git won't open.
   */
  addRepository(): Promise<AddRepositoryResult>
  /**
   * Finds the repositories under the folder addRepository last answered to search, at any depth but not inside one
   * another. `onFound` hears them as they are found, some at a time; those already listed and worktrees are
   * among them, and say so. Resolves when the whole folder has been searched, or the search was stopped. A new
   * search ends one still running. Rejects when no folder was chosen, or it can't be read.
   */
  findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult>
  /** Ends the running search, if any; what it found can still be added. */
  stopFinding(): Promise<void>
  /**
   * Adds repositories the latest search found, by their ids, ending it if it is still running: all of them, or none when
   * it rejects (an id the search didn't give, or a list that can't be saved). Answers them as listed, in the order asked.
   */
  addFoundRepositories(ids: string[]): Promise<Repository[]>
  /**
   * Asks for the folder to clone into (the desktop app shows a folder picker) and remembers it for
   * cloneRepository, so the renderer never names a folder. Null when the user cancelled.
   */
  chooseCloneFolder(): Promise<string | null>
  /**
   * Clones `url` into a new folder `name` inside the chosen folder, adds it to the list and returns
   * it. Rejects, before git runs, a URL `cloneUrlProblem` refuses, a name `folderNameProblem` refuses,
   * a folder of that name that isn't empty, no chosen folder yet, and a second clone while one runs.
   * `onProgress` hears git's progress as it goes.
   */
  cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult>
  /**
   * Stops the running clone, if any, and removes what it made (the folder, when the clone created
   * it). The clone then rejects with CLONE_CANCELLED.
   */
  cancelClone(): Promise<void>
  /** Takes a repository off the list. Never touches its folder. */
  removeRepository(repoId: string): Promise<OperationResult>
  /**
   * Switches to a branch the repository has, carrying uncommitted changes along as git does
   * (git refuses, and so does this, when they would be overwritten). A remote target creates
   * the local branch that tracks it, and is refused when a local branch of that name exists.
   */
  checkout(repoId: string, target: CheckoutTarget, options?: CheckoutOptions): Promise<CheckoutResult>
  /**
   * Creates a local branch at `start` (a branch the repository lists, or one of its commits) that tracks
   * nothing, and switches to it when `checkout` says so, carrying uncommitted changes along as git does.
   * Rejects, creating nothing, a name `branchNameProblem` refuses, an unknown start, a switch git refuses
   * (changes that would be overwritten), and a switch that would leave a detached HEAD's commits on no branch.
   */
  createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult>
  /**
   * What deleting a branch would do: the commits it would leave on nothing, and for a remote branch its
   * local copy. Changes nothing and asks no remote. Rejects the checked-out branch. It doesn't reject a remote
   * branch this repository has as its remote's default: only the remote knows whether it still is.
   */
  previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview>
  /**
   * Deletes the one branch a preview described. A remote branch is deleted on its remote; no other branch,
   * local or remote, is touched. Rejects, deleting nothing, what previewDelete rejects, a branch that has
   * moved since (on the remote too), and the branch its remote says is its default, whatever this repository
   * has recorded. A local branch that moves at the very last moment is deleted where it is, and the message
   * names that tip.
   */
  deleteBranch(repoId: string, request: DeleteBranchRequest): Promise<OperationResult>
  fetch(repoId: string): Promise<OperationResult>
  /**
   * Fast-forwards the checked-out `branch` to its upstream. When both have new commits it changes
   * nothing but the fetched remote branches, and answers with `mergeable` naming the upstream.
   * When uncommitted changes would be overwritten, it changes nothing and answers with `blocked`,
   * unless `options.stash` says to stash them first.
   */
  pull(repoId: string, branch: string, options?: PullOptions): Promise<OperationResult>
  push(repoId: string, branch: string): Promise<OperationResult>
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
