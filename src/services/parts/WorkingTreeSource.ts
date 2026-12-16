import type {
  AmendPreview,
  CommitIdentity,
  CommitRequest,
  FileDiff,
  IdentityCheck,
  OperationResult,
  RunRequest,
  StagingGroup,
  WorkingTreeChange,
} from '@/types/git'

/** The Working tree and commits part of `GitDataSource`: uncommitted changes, staging and discarding them, and committing. */
export interface WorkingTreeSource {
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
}
