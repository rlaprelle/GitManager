/** Added, modified, deleted, or renamed (moved, perhaps edited too). */
export type FileStatus = 'A' | 'M' | 'D' | 'R'

/**
 * One hunk of a diff. Each line starts with '+', '-' or ' ' (context), exactly as in `git diff`
 * output, or with '\' for git's "\ No newline at end of file" note about the line before it.
 */
export interface Hunk {
  oldStart: number
  newStart: number
  /** Enclosing declaration git prints after the @@ header, or '' if none. */
  context: string
  lines: string[]
}

/** A file a commit touched. Its hunks are loaded separately (`GitDataSource.getFileDiff`). */
export interface FileChange {
  path: string
  status: FileStatus
  /** Where a renamed file ('R') was before; absent for every other status. */
  oldPath?: string
}

/** How much of a change is staged (in the index, ready to commit): none of it, all of it, or some of it. */
export type StagedState = 'none' | 'all' | 'part'

/** The two groups the uncommitted changes are listed in: what is staged (ready to commit), and what isn't. */
export type StagingGroup = 'staged' | 'unstaged'

/**
 * One half of an uncommitted change: what is staged (the last commit to the index) or what isn't (the index to
 * the working tree). Each half has its own status: a file added and staged, then edited, is added in the first
 * and modified in the second.
 */
export interface ChangeHalf {
  status: FileStatus
  /** Where a renamed half ('R') was before; absent for every other status. */
  oldPath?: string
  /**
   * Set only on a submodule's unstaged half that is all inside it: the commit it has checked out is the one the
   * index records, and what changed is its own files, which are committed in the submodule itself. Git can't stage
   * that half here (`git add` does nothing with it), so neither source will.
   */
  insideSubmodule?: true
}

/**
 * One row of the uncommitted changes: a path that differs from the last commit, listed once however much of
 * it is staged. `status` and `oldPath` are as a commit's, measured from the last commit to the working tree.
 */
export interface WorkingTreeChange extends FileChange {
  /**
   * A file; a folder whose whole content is untracked (its path ends in '/', as git shows it, and is
   * one row however many files it holds); or a submodule, whose own files aren't listed.
   */
  kind: 'file' | 'folder' | 'submodule'
  /** Git doesn't know the path yet: it is in no commit and not staged. */
  untracked: boolean
  /** Agrees with the two halves: 'all' with only a staged half, 'part' with both, 'none' with only an unstaged one. */
  staged: StagedState
  /** What is staged, the last commit to the index; null when none of it is. */
  stagedHalf: ChangeHalf | null
  /**
   * What isn't staged, the index to the working tree; null when all of it is. An untracked path, and a conflicted
   * one (whose index holds the conflict, not a version), are this half whole, measured from the last commit.
   */
  unstagedHalf: ChangeHalf | null
  /** Left with conflicts by a merge, rebase, cherry-pick or the like that isn't finished. */
  conflicted: boolean
}

/**
 * What the diff area shows for one row: a file's hunks (a commit's file is always this), an untracked folder's
 * files, or a submodule's commits.
 */
export type FileDiff =
  | { kind: 'hunks'; hunks: Hunk[] }
  /** `files`: the first of the folder's files, by path; `more`: how many it holds beyond them. */
  | { kind: 'folder'; files: string[]; more: number }
  /**
   * The commit the last commit recorded (`from`, null for a submodule added since) and the one checked out in
   * it now (`to`, null when it has gone). `changesInside`: its own files have changes, or files it doesn't track.
   */
  | { kind: 'submodule'; from: string | null; to: string | null; changesInside: boolean }

/**
 * How one commit's row of the history graph is drawn. Lanes are numbered from 0 at the left.
 * Every list holds lane numbers.
 */
export interface GraphRow {
  /** Lane the commit dot sits in. */
  lane: number
  /** Lanes with a straight line in the top half of the row (above the dot's centre). */
  top: number[]
  /** Lanes with a straight line in the bottom half of the row. */
  bottom: number[]
  /** Lanes whose line curves into the dot from the row's top edge (a branch joining its parent). */
  curvesIn: number[]
  /** Lanes the dot curves out to at the row's bottom edge (a merge's second and later parents). */
  curvesOut: number[]
}

export interface Commit {
  hash: string
  message: string
  author: string
  /** Author date, ISO 8601. The UI formats it ('Today 11:42'). */
  date: string
  /** Branch names pointing at this commit, as the branch list names them ('main', 'origin/main'). */
  refs: string[]
  graph: GraphRow
}

/** Who wrote or committed a commit, and when. */
export interface Signature {
  name: string
  email: string
  /** ISO 8601. */
  date: string
}

/** Everything about one commit that its row in the history leaves out. */
export interface CommitDetails {
  /** The full hash. */
  hash: string
  /** The message's first paragraph, on one line (git's %s). */
  subject: string
  /** The rest of the message after the subject's paragraph, or '' when there is none. */
  body: string
  author: Signature
  /** Who made the commit as it is now: someone else, or later, after a rebase, cherry-pick or amend. */
  committer: Signature
  /** Full hashes, the first parent first; none for a root commit. */
  parents: string[]
}

/**
 * Where a commit is in the history `getHistory` reads: at `index`, beyond the commits looked through
 * (`further`: the history goes on, and it may be there), or nowhere in it (`absent`).
 */
export type CommitLocation = { kind: 'found'; index: number } | { kind: 'further' } | { kind: 'absent' }

/** The branch a local branch tracks: where Pull brings commits from, and what its counts are measured against. */
export interface TrackedBranch {
  /** The tracked branch, as the branch list names it ('origin/main'), whether or not it still exists. */
  name: string
  /** A remote's branch, or (git allows it) another local branch of this repository. Only this says which: a local branch may be called 'origin/main'. */
  kind: ListedBranch['kind']
  /** The tracked branch no longer exists. For a remote's branch that means deleted there, as of the last fetch. */
  gone: boolean
}

export interface LocalBranch {
  name: string
  /** Commits it has that its upstream doesn't, and the other way round; both 0 when it tracks nothing. */
  ahead: number
  behind: number
  tipHash: string
  /** What it tracks, or null when it tracks nothing. */
  upstream: TrackedBranch | null
  /** The folder of the other worktree that has it checked out; absent when none has. */
  checkedOutIn?: string
}

export interface RemoteBranch {
  name: string
  tipHash: string
  /**
   * Its remote's default branch, as far as this repository knows ('origin/HEAD' points at it). No fetch updates
   * that, so it may be long out of date: it is something to warn about, never grounds to refuse. A delete asks
   * the remote itself.
   */
  isDefault?: true
}

/** How a local branch stands with the remotes. Worked out, and worded, by `lib/tracking.ts`. */
export type Tracking =
  /** It tracks nothing, and the repository has no remote it could be on. */
  | { kind: 'no-remote' }
  /** It tracks the branch of its own name on the usual remote, as a branch normally does. */
  | { kind: 'usual'; upstream: string }
  /** It tracks some other branch: another name, another remote, or a local branch. */
  | { kind: 'other'; upstream: string }
  /** It tracks nothing, and the usual remote has no branch of its name. */
  | { kind: 'local-only' }
  /** It tracks nothing, though the usual remote has a branch of its name (`candidate`). */
  | { kind: 'not-tracking'; candidate: string }
  /** The branch it tracks no longer exists. `onRemote`: it was a remote's branch, not a local one. */
  | { kind: 'deleted'; upstream: string; onRemote: boolean }

/** How a repository's checked-out branch stands with the branch it tracks, as of the last fetch. */
export interface BranchSync {
  tracking: Tracking
  /** Commits it has that its upstream doesn't, and the other way round; both 0 when it tracks nothing. */
  ahead: number
  behind: number
}

/** What the repository list shows. Branches and history are loaded when the repository is opened. */
export interface Repository {
  id: string
  /** The id of the repository this is a worktree of; null for one of its own. */
  worktreeOf: string | null
  name: string
  path: string
  /** The checked-out branch, or null when HEAD is detached (a commit is checked out directly). */
  currentBranch: string | null
  changedFileCount: number
  /** How many stashes the repository holds; 0 when none or unreadable. */
  stashCount: number
  /**
   * How the checked-out branch stands with its remote branch; what `syncOf` makes of the repository's branches. Null when
   * there is nothing to say of it: a detached HEAD, a branch with no commit yet, or a repository that can't be read. In a
   * repository with no remote, a detached HEAD and a branch with no commit have `no-remote` too.
   */
  sync: BranchSync | null
  /** When the repository was last fetched, ISO 8601, or null if never: a clone doesn't count, as git records none. */
  lastFetch: string | null
  /**
   * When the newest commit on any local branch, or on a detached HEAD, was committed (ISO 8601); null when there is none.
   * Remote branches don't count: a fetch of other people's work doesn't make a repository one the user has been busy in.
   */
  latestCommit: string | null
  /** Why the repository can't be read ('Folder not found', 'No longer a git repository'), or null when it can. */
  problem: string | null
  /**
   * Why the repository wasn't fetched the last time every repository was; null when it was, and again once it has been
   * fetched since, here or in a terminal. Kept only while the app runs. A worktree's repository has it, not the worktree.
   */
  fetchProblem: string | null
}

/** One step of fetching every repository: what is happening to one now, or the repository as its fetch left it. */
export type FetchAllStep =
  | { kind: 'waiting' | 'fetching' | 'signing-in'; repoId: string }
  /** Fetched, or, with a `fetchProblem`, not. Its worktrees share what was fetched, so they were read again after it. */
  | { kind: 'ended'; repository: Repository; worktrees: Repository[] }

/** How fetching every repository ended. */
export interface FetchAllResult {
  /** The user stopped it: what had been fetched by then stays, and the rest wasn't. */
  cancelled: boolean
  /** The repositories there were to fetch, a repository and its worktrees being one: those in the list that can be read and have a remote. 0 when it was stopped before it knew them. */
  total: number
  /** Those that were fetched or failed, as their steps said. */
  ended: Repository[]
  /** The worktrees of those in `ended`, as the same steps said. */
  worktrees: Repository[]
  /** Stopped when only some of their remotes had been fetched: as they are now, worktrees too, with what those brought. */
  partlyFetched: Repository[]
}

/** A repository's branches. */
export interface BranchLists {
  local: LocalBranch[]
  remote: RemoteBranch[]
}

/** What the branch list shows: the branches, and the repository's remotes by name ('origin'). */
export interface Branches extends BranchLists {
  /** Every remote, including one that has no branch here yet. */
  remotes: string[]
}

/** The newest commits of a repository, newest first. */
export interface HistoryPage {
  commits: Commit[]
  /** True when the repository has older commits than the page holds. */
  hasMore: boolean
}

/** Whether to bring auto-stashed changes back after switching/pulling (`carry`) or leave them stashed (`keep`). */
export type StashMode = 'carry' | 'keep'

/** What prevented a switch or pull from going ahead. */
export interface BlockedChanges {
  /** Files with uncommitted changes that it would overwrite. */
  changed: string[]
  /** Untracked files that it would overwrite, so that they couldn't come back afterwards; a name ending in '/' is a folder with some in it. */
  untracked: string[]
  /** What bringing the changes back afterwards would come to, if they were stashed for it. */
  onReturn: StashReturn
}

/** What bringing stashed changes back onto other files comes to, worked out in memory as a merge is. */
export interface StashReturn {
  /** Files that clash, which the user resolves in the app before anything changes. */
  conflicts: string[]
  /** Clashing files the app can't resolve (deleted on one side, binary, a link). */
  unresolvable: string[]
  /** Files the user is told the place of beforehand: their folder has moved since they were stashed. */
  unsurePlaces: UnsurePlace[]
}

/** What bringing one stash back onto the files as they are now would do. Nothing has changed yet. */
export interface StashPreview extends StashReturn {
  /** The files it was worked out against, by the hash of what is in the index; resolutions are refused once it differs. */
  onto: string
  /** What is in the way: files with changes not staged that it would change too, and untracked files where its own go. */
  blockedBy: { changed: string[]; untracked: string[] }
}

/**
 * A stash that a switch or a pull left with conflicts the user can resolve in the app, and the preview that found them,
 * so that resolving them starts from it rather than asking again. What reads the files to resolve still checks it
 * against the files as they are by then (`onto`).
 */
export interface StashToResolve {
  stash: StashEntry
  preview: StashPreview
}

/** The user's text for each file a stash conflicts in, and the `StashPreview.onto` it was chosen against. */
export interface StashResolutions {
  onto: string
  files: MergeResolution[]
}

export interface PullOptions {
  /** Stash uncommitted changes before fast-forwarding: `'carry'` brings them back afterwards; `'keep'` leaves them stashed. */
  stash?: StashMode
}

export interface OperationResult {
  message: string
  /**
   * Set when Pull couldn't fast-forward because both sides have new commits: the upstream
   * ('origin/main') the user can merge instead. The pull still fetched.
   */
  mergeable?: string
  /** Set when Pull couldn't fast-forward because uncommitted changes would be overwritten; nothing moved yet. */
  blocked?: BlockedChanges
  /**
   * Set when the changes stashed for this were to come back and their stash is still there. The message says why.
   */
  stashKept?: boolean
  /** That stash, when all that kept it there are conflicts the user can resolve in the app. */
  toResolve?: StashToResolve
}

/**
 * What merging a branch into the checked-out one would do. Worked out without touching the working
 * tree, the index or any branch (`git merge-tree`).
 */
export type MergeOutcome =
  /** The checked-out branch already has every commit of the other. */
  | 'up-to-date'
  /** The checked-out branch can just move forward to the other; no merge commit. */
  | 'fast-forward'
  /** A merge commit with both branches as parents (after resolving any conflicts). */
  | 'merge-commit'
  /** A merge commit is needed, but the user's git (`merge.ff=only`) allows only fast-forwards. */
  | 'fast-forward-only'

/** A file that one branch put in a folder the other has moved: git merges it, but can't be sure where it belongs. */
export interface UnsurePlace {
  /** Where its own branch has it. */
  path: string
  /** Where the merge puts it, when its folder has one new place; null when it stays at `path`: git couldn't tell, or it is a stash's untracked file. */
  goesTo: string | null
}

export interface MergePreview {
  /** The branch to merge, as the branch list names it ('feature/login', 'origin/main'). */
  branch: string
  /** The checked-out branch it merges into. */
  into: string
  /** Full hashes the preview was worked out from; a later call is refused if either branch has moved. */
  ours: string
  theirs: string
  /** Commits `branch` has that `into` doesn't. */
  commits: number
  outcome: MergeOutcome
  /** Files both branches changed in clashing ways, which the user resolves in the app. */
  conflicts: string[]
  /** Clashing files the app can't resolve (deleted on one side, binary, a link): only a terminal merge can. */
  unresolvable: string[]
  /** Files the user is told the place of before merging; they don't hold the merge up. */
  unsurePlaces: UnsurePlace[]
  /** Files with uncommitted changes that the merge would change too: the merge waits until they're committed or stashed. */
  blockedBy: string[]
}

/**
 * Something started outside the app that git is still in the middle of. `conflicts`: unmerged files
 * with none of the others under way (a `git stash pop` that stopped, say).
 */
export type UnfinishedOperation = 'merge' | 'rebase' | 'cherry-pick' | 'revert' | 'conflicts'

/** Which merge a call is about: the branch, what it merges into, and the two commits its preview was worked out from. */
export interface MergeRequest {
  branch: string
  into: string
  ours: string
  theirs: string
}

/** A conflicted file's three versions as text. `base` is null when both branches added the file. */
export interface ConflictFile {
  path: string
  base: string | null
  ours: string
  theirs: string
}

/** The text the user settled on for one conflicted file. */
export interface MergeResolution {
  path: string
  text: string
}

/**
 * The branch to check out: a local one, or a remote one to create a local branch from that
 * tracks it. Separate fields, because a local branch may itself be named 'origin/x'.
 */
export type CheckoutTarget = { local: string } | { remote: string }

export interface CheckoutOptions {
  /** Switch even though commits on a detached HEAD would be left on no branch. */
  leaveCommits?: boolean
  /** Stash uncommitted changes before switching: `'carry'` brings them back on the new branch; `'keep'` leaves them stashed. */
  stash?: StashMode
}

/**
 * What a checkout did. `confirm` means nothing happened yet: switching would leave commits that
 * no branch contains, and only a checkout with `leaveCommits` goes ahead. `blocked` means nothing
 * happened yet because uncommitted changes would be overwritten; only a checkout with `stash` stashes them first.
 */
export type CheckoutResult =
  | { kind: 'switched'; branch: string; message: string; stashKept?: boolean; toResolve?: StashToResolve }
  | { kind: 'confirm'; commitsLeft: number }
  | ({ kind: 'blocked' } & BlockedChanges)

/** A branch the repository lists. Its kind matters, because a local branch may itself be named 'origin/x'. */
export interface ListedBranch {
  kind: 'local' | 'remote'
  name: string
}

/** Where a new branch starts: a branch the repository lists, or a commit by its full hash. */
export type BranchStart = ListedBranch | { kind: 'commit'; hash: string }

/** A branch to create: its name, where it starts, and whether to switch to it straight away. */
export interface CreateBranchRequest {
  name: string
  start: BranchStart
  checkout: boolean
}

/** What deleting a branch would do. Nothing has changed yet. */
export interface DeletePreview {
  branch: ListedBranch
  /** Full hash of the branch's tip; a later delete is refused if the branch has moved from it. */
  tipHash: string
  /** Commits that no other local branch, remote branch, tag or HEAD would reach. */
  commitsLost: number
  /** For a remote branch, the local branch the user may want to delete with it. */
  localCopy: LocalCopy | null
}

/**
 * The local branch that tracks a remote one: of several, the one of the same name; null when there are
 * several and none has it (they are other work that started there, not copies).
 */
export interface LocalCopy {
  name: string
  tipHash: string
  /** It can't be deleted while it's checked out. */
  checkedOut: boolean
  /** Like the preview's, if both branches are deleted. */
  commitsLost: number
}

/** A branch to delete, and the tip its preview saw. */
export interface DeleteBranchRequest {
  branch: ListedBranch
  tipHash: string
}

/** What adding a repository did: the repository (null when nothing was added) and what to tell the user. */
export interface AddRepositoryResult {
  repository: Repository | null
  /** Every row that came with it: its repository, then the worktrees. [] when nothing was added. */
  listed: Repository[]
  /** For the status bar; '' when there's nothing to say (the user cancelled). */
  message: string
  /**
   * Set when the folder chosen is in no repository: it can be searched for the repositories in it
   * (`findRepositories`). To show; the source remembers it.
   */
  folderToSearch?: string
}

/** A repository found in the folder chosen to be searched. */
export interface FoundRepository {
  /** What `addFoundRepositories` knows it by, until the next search. Not the id it has once it is listed. */
  id: string
  name: string
  path: string
  /** Where under the folder searched it is: '' directly in it, 'work\\old' further down. */
  inside: string
  /** It is in the list already. */
  listed: boolean
  /** The repository this is a worktree of, by name; null when it is a repository of its own. */
  worktreeOf: string | null
}

/** How a search of a folder ended. */
export interface FolderSearchResult {
  /** How many folders under it couldn't be read, and so weren't searched. */
  unreadable: number
}

/** What to clone, and the name of the folder to clone it into (inside the folder the user picked). */
export interface CloneRequest {
  url: string
  name: string
}

/** How far a clone has got, as git reports it ('Receiving objects', 42). */
export interface CloneProgress {
  phase: string
  percent: number
}

/**
 * One side of a comparison: a file in one of the listed repositories, as it is in the working tree
 * (`branch` null) or on a branch, or a file the user picked anywhere on disk. A picked file is known by
 * the id the source gave it, never by a path the renderer sends.
 */
export type CompareSide =
  | { kind: 'repository'; repoId: string; branch: string | null; path: string }
  | { kind: 'file'; fileId: string }

/** A commit to make of what is staged, or, with `amend`, the checked-out branch's last commit to make again. */
export interface CommitRequest {
  /** The whole message: the summary, then a blank line and the description when there is one. */
  message: string
  /** The checked-out branch the user saw: the commit is refused if another is checked out by then. */
  branch: string
  /**
   * Amends rather than adds: the full hash of the branch's last commit as `previewAmend` saw it. Refused if the
   * branch has moved on since. Nothing staged is allowed then (a reword); what is staged joins the commit.
   */
  amend?: string
}

/** The commit an amend would make again: the checked-out branch's last commit. */
export interface AmendPreview {
  /** Its full hash. */
  hash: string
  /** Its whole message, as git keeps it. */
  message: string
  /** The remote branches that already have it ('origin/main'), so amending it means a force push; empty when none. */
  onRemote: string[]
}

/**
 * Where a run of changed lines is in its hunk: the index in `Hunk.lines` of its first line, and of the line after
 * its last. A run is removals and additions with no context line between them; a "\" note after one of its lines
 * is part of it.
 */
export interface LineRun {
  start: number
  end: number
}

/**
 * One run of an uncommitted file's changes to stage (from its half not staged) or unstage (from its staged half):
 * the hunk it is in, exactly as that half's diff showed it, and where in the hunk it is. The hunk is how the source
 * knows the file hasn't changed since: it is refused unless the diff has it now.
 */
export interface RunRequest {
  path: string
  hunk: Hunk
  run: LineRun
}

/** Who git records as a commit's author and committer: `user.name` and `user.email`. */
export interface CommitIdentity {
  name: string
  email: string
}

/**
 * Whether git knows who is committing. `name` and `email` are what git's config has ('' where it has nothing),
 * to start the questions from when it doesn't.
 */
export interface IdentityCheck extends CommitIdentity {
  ready: boolean
}

/** A file picked on disk for comparing: its id for compareFiles, and its path to show. */
export interface PickedFile {
  fileId: string
  path: string
}

/** One stash in a repository's stash stack, newest first (`index` 0 is `stash@{0}`). */
export interface StashEntry {
  /** Position on git's stash stack (`stash@{index}`), 0 being the newest. */
  index: number
  /** Full hash of the stash commit; operations check it so a shifted stack never acts on the wrong stash. */
  hash: string
  /** The stash's message (user message, or git's default subject without the 'WIP on <branch>:' / 'On <branch>:' prefix). */
  message: string
  /** The branch the stash was made on, or null when detached or unknown. */
  branch: string | null
  /** ISO 8601 timestamp when the stash was created. */
  date: string
}

/** What to stash: an optional message, and whether to include untracked files. */
export interface StashRequest {
  message: string
  includeUntracked: boolean
}

/** Identifies a stash as the user saw it: its stack index and full commit hash. */
export interface StashRef {
  index: number
  hash: string
}
