import type { ChangeHalf, FileDiff, FileStatus, StagingGroup, WorkingTreeChange } from '../../../src/types/git'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import { halfIn, nothingToStage, nothingToUnstage, stagedStateOf } from '../../../src/lib/staging'
import { noUncommittedChanges } from '../../../src/lib/workingTree'
import { GitError } from './host/runGit'
import { type GitFolder, runGitIn, runGitBytesIn } from './host/GitHost'

// The uncommitted changes: what `git status` lists, read as the history's "Uncommitted changes" row shows
// them, each in its two halves (staged, and not), and each half's diff. Nothing here writes the index, a ref
// or the working tree.

/**
 * Every path that differs from the last commit, staged or not, untracked ones included (a wholly untracked
 * folder as one entry). Renames are looked for whatever `status.renames` says, so a staged move is one entry.
 */
export const WORKING_TREE_STATUS = ['status', '--porcelain=v2', '-z', '--renames', '--untracked-files=normal']

/** How many of an untracked folder's files its diff lists by name; the rest are counted. */
export const FOLDER_FILES_SHOWN = 1000

const NUL = '\0'
/** A mode of all zeros: the path isn't there (in the last commit, the index or the working tree). */
const ABSENT = '000000'
/** X or Y saying that half has no change. */
const UNCHANGED = '.'
const SUBMODULE = 'S'

/**
 * `status --porcelain=v2 -z`, one entry per changed path, in git's order. An ordinary entry is
 * `1 XY sub mH mI mW hH hI path`, a rename `2 XY sub mH mI mW hH hI Xscore path` followed by its old path
 * as a field of its own, a conflicted one `u XY sub m1 m2 m3 mW h1 h2 h3 path`, an untracked one `? path`.
 * X is the staged half (the last commit to the index) and Y the half that isn't (the index to the working tree).
 * Ignored ones (`!`) aren't asked for, and headers (`#`) are `parseSummaryStatus`'s; both are skipped.
 */
export function parseWorkingTree(output: string): WorkingTreeChange[] {
  return listChanges(output).map(({ change }) => change)
}

/**
 * An entry as parsed, with what a submodule's diff needs: its `sub` field (`N...`, or `S` and what changed in a
 * submodule), and the objects the last commit and the index have at the path (a submodule's commits; null when
 * one has none).
 */
export interface ListedChange {
  change: WorkingTreeChange
  sub: string
  inHead: string | null
  inIndex: string | null
}

function listChanges(output: string): ListedChange[] {
  const fields = output.split(NUL)
  const listed: ListedChange[] = []
  for (let index = 0; index < fields.length; index++) {
    const entry = fields[index]!
    // A rename's old path is the field after it.
    const change = changeIn(entry, () => fields[++index]!)
    if (change) listed.push(change)
  }
  return listed
}

function changeIn(entry: string, nextField: () => string): ListedChange | null {
  switch (entry[0]) {
    case '1':
      return tracked(entry, 8)
    case '2':
      return renamed(entry, nextField())
    case 'u':
      return conflicted(entry)
    case '?':
      return { change: untracked(entry.slice(2)), sub: '', inHead: null, inIndex: null }
    default:
      return null
  }
}

/** The entry's first `count` space-separated fields, and the path, which is the rest (it may hold spaces). */
function split(entry: string, count: number): { fields: string[]; path: string } {
  const fields = entry.split(' ', count)
  return { fields, path: entry.slice(fields.join(' ').length + 1) }
}

function tracked(entry: string, fieldCount: number, oldPath?: string): ListedChange {
  const { fields, path } = split(entry, fieldCount)
  const [, xy = '', sub = '', modeInHead = '', modeInIndex = '', modeInWorkingTree = '', hashInHead = '', hashInIndex = ''] = fields
  const kind = kindOf(sub)
  const stagedHalf = halfOf(xy[0], oldPath)
  const unstagedHalf = halfOf(xy[1], oldPath)
  if (unstagedHalf && kind === 'submodule' && !submoduleCommitMoved(sub)) unstagedHalf.insideSubmodule = true
  return {
    change: {
      path,
      status: statusFrom(modeInHead, modeInWorkingTree),
      kind,
      untracked: false,
      staged: stagedStateOf(stagedHalf, unstagedHalf),
      stagedHalf,
      unstagedHalf,
      conflicted: false,
    },
    sub,
    inHead: modeInHead === ABSENT ? null : hashInHead,
    inIndex: modeInIndex === ABSENT ? null : hashInIndex,
  }
}

function renamed(entry: string, oldPath: string): ListedChange {
  const listed = tracked(entry, 9, oldPath)
  return { ...listed, change: { ...listed.change, status: 'R', oldPath } }
}

/**
 * What one of XY says of its half: nothing ('.'), added, deleted, renamed (the half that moved the file has the
 * old path), or modified (a type change, or anything else git may say).
 */
function halfOf(letter: string | undefined, oldPath: string | undefined): ChangeHalf | null {
  if (letter === UNCHANGED) return null
  if (letter === 'R' && oldPath !== undefined) return { status: 'R', oldPath }
  return { status: letter === 'A' || letter === 'D' ? letter : 'M' }
}

/**
 * The second mode and hash are our side's, which is what the last commit has. The index holds the conflict, not
 * a version, so nothing is staged: the whole change is the half that isn't, measured from the last commit.
 */
function conflicted(entry: string): ListedChange {
  const { fields, path } = split(entry, 10)
  const [, , sub = '', , modeOurs = '', , modeInWorkingTree = '', , hashOurs = ''] = fields
  const status = statusFrom(modeOurs, modeInWorkingTree)
  return {
    change: {
      path,
      status,
      kind: kindOf(sub),
      untracked: false,
      staged: 'none',
      stagedHalf: null,
      unstagedHalf: { status },
      conflicted: true,
    },
    sub,
    inHead: modeOurs === ABSENT ? null : hashOurs,
    inIndex: null,
  }
}

function kindOf(sub: string): 'file' | 'submodule' {
  return sub.startsWith(SUBMODULE) ? 'submodule' : 'file'
}

function untracked(path: string): WorkingTreeChange {
  return {
    path,
    status: 'A',
    kind: path.endsWith('/') ? 'folder' : 'file',
    untracked: true,
    staged: 'none',
    stagedHalf: null,
    unstagedHalf: { status: 'A' },
    conflicted: false,
  }
}

/** Added when the last commit hasn't the path, deleted when the working tree hasn't it, modified otherwise. */
function statusFrom(inHead: string, inWorkingTree: string): Exclude<FileStatus, 'R'> {
  if (inHead === ABSENT) return inWorkingTree === ABSENT ? 'D' : 'A'
  return inWorkingTree === ABSENT ? 'D' : 'M'
}

/**
 * Whether a submodule's `sub` field says the commit it has checked out isn't the one the index records (`C`): the
 * `sub` field describes the half that isn't staged, so without it that half is only what changed inside.
 */
function submoduleCommitMoved(sub: string): boolean {
  return sub[1] === 'C'
}

/** Whether a submodule's `sub` field says its own files have changes (`M`) or files it doesn't track (`U`). */
function changesInsideSubmodule(sub: string): boolean {
  return sub[2] === 'M' || sub[3] === 'U'
}

/** The working tree's entries with their HEAD/index object info, read afresh. */
export async function readWorkingTreeEntries(folder: GitFolder): Promise<ListedChange[]> {
  return listChanges(await runGitIn(folder, WORKING_TREE_STATUS))
}

/** What the repository list shows of a repository, as far as one `git status` can say it. */
export interface SummaryStatus {
  /** The checked-out branch; null when HEAD is detached. */
  branch: string | null
  /** False on a branch with no commit yet. */
  hasCommit: boolean
  /**
   * The upstream the branch is set to track, as git shortens it ('origin/main'); null when it tracks nothing. Not enough
   * to say which branch it is: a local one may be called 'origin/main' too.
   */
  upstream: string | null
  /** The commits it is ahead of and behind its upstream; null when it has none, or its upstream no longer exists. */
  counts: { ahead: number; behind: number } | null
  changedFileCount: number
  stashCount: number
}

/**
 * WORKING_TREE_STATUS with headers on the branch and the stashes, so that the repository list needs no process of its own
 * for them. `--ahead-behind` is said because the user's `status.aheadBehind` may turn the counts off.
 */
const SUMMARY_STATUS = [...WORKING_TREE_STATUS, '--branch', '--ahead-behind', '--show-stash']

export async function readSummaryStatus(folder: GitFolder): Promise<SummaryStatus> {
  return parseSummaryStatus(await runGitIn(folder, SUMMARY_STATUS))
}

/**
 * The headers come first, each a field of its own: `# branch.oid <hash>` (or `(initial)`), `# branch.head <branch>` (or
 * `(detached)`), and, where there is something to say, `# branch.upstream <name>`, `# branch.ab +<ahead> -<behind>` and
 * `# stash <count>`. The branch is its full ref less 'refs/heads/', so a tag of the same name doesn't change it. Only the
 * fields before the first entry are headers: a renamed file's old path, a field of its own too, may be called '# stash 3'.
 */
export function parseSummaryStatus(output: string): SummaryStatus {
  const fields = output.split(NUL)
  const headers = fields.slice(0, fields.findIndex((field) => !field.startsWith('# ')))
  const header = (name: string) => headers.find((field) => field.startsWith(`# ${name} `))?.slice(name.length + 3) ?? null
  const head = header('branch.head')
  const counts = /^\+(\d+) -(\d+)$/.exec(header('branch.ab') ?? '')
  return {
    branch: head === '(detached)' ? null : head,
    hasCommit: header('branch.oid') !== '(initial)',
    upstream: header('branch.upstream'),
    counts: counts && { ahead: Number(counts[1]), behind: Number(counts[2]) },
    changedFileCount: parseWorkingTree(output).length,
    stashCount: Number(header('stash') ?? 0),
  }
}

/** The working tree's changes, read afresh. */
export async function readWorkingTree(folder: GitFolder): Promise<WorkingTreeChange[]> {
  return (await readWorkingTreeEntries(folder)).map(({ change }) => change)
}

/**
 * One half of an uncommitted change's diff: the staged half from the last commit (from nothing, before the first
 * commit) to the index, or the other from the index to the working tree; an untracked or conflicted path, which
 * has only the second, from the last commit. `path` must be one `readWorkingTree` lists with that half, so nothing
 * the renderer sends reaches git unless git listed it. Rejects with git's GitOutputTooLarge past `maxDiffBytes`.
 */
export async function workingTreeDiff(folder: GitFolder, path: string, group: StagingGroup, maxDiffBytes: number): Promise<FileDiff> {
  const listed = listChanges(await runGitIn(folder, WORKING_TREE_STATUS)).find(({ change }) => change.path === path)
  if (!listed) throw new GitError(noUncommittedChanges(path))
  const half = halfIn(listed.change, group)
  if (!half) throw new GitError(group === 'staged' ? nothingToUnstage(path) : nothingToStage(path))
  return group === 'staged' ? stagedDiff(folder, listed, half, maxDiffBytes) : unstagedDiff(folder, listed, half, maxDiffBytes)
}

/** A submodule's staged half is the commit the index records instead of the last commit's: what is inside it is never staged. */
async function stagedDiff(folder: GitFolder, { change, inHead, inIndex }: ListedChange, half: ChangeHalf, maxOutputBytes: number): Promise<FileDiff> {
  if (change.kind === 'submodule') return { kind: 'submodule', from: inHead, to: inIndex, changesInside: false }
  return hunksOf(await runGitIn(folder, await stagedDiffArgs(folder, change, half), { maxOutputBytes }))
}

/** A renamed half needs both paths, or git sees a deletion and an addition. */
async function stagedDiffArgs(folder: GitFolder, change: WorkingTreeChange, half: ChangeHalf): Promise<string[]> {
  const paths = half.oldPath === undefined ? [change.path] : [half.oldPath, change.path]
  return [...DIFF_INDEX, '--cached', await lastCommitOrEmptyTree(folder), '--', ...paths]
}

async function unstagedDiff(folder: GitFolder, listed: ListedChange, half: ChangeHalf, maxOutputBytes: number): Promise<FileDiff> {
  const { change, sub, inHead, inIndex } = listed
  if (change.kind === 'folder') return untrackedFolder(folder, change.path)
  if (change.untracked) return hunksOf(await newFileDiff(folder, change.path, maxOutputBytes))
  const inWorkingTree = half.status !== 'D'
  if (change.conflicted) return diffOfKind(change, await sinceLastCommit(folder, change.path, maxOutputBytes), { sub, from: inHead, inWorkingTree })
  return diffOfKind(change, await sinceIndex(folder, change.path, maxOutputBytes), { sub, from: inIndex, inWorkingTree })
}

/**
 * A file's half as git wrote it, byte for byte, for a patch made from it to give git back exactly what it read:
 * a file's text may be in any encoding. The file must be tracked and have no conflicts, with a half in `group`.
 */
export async function exactFileDiff(folder: GitFolder, change: WorkingTreeChange, group: StagingGroup, maxOutputBytes: number): Promise<Buffer> {
  const args = group === 'staged' ? await stagedDiffArgs(folder, change, halfIn(change, group)!) : sinceIndexArgs(change.path)
  return runGitBytesIn(folder, args, { maxOutputBytes })
}

function diffOfKind(change: WorkingTreeChange, diff: string, submodule: SubmoduleStatus): FileDiff {
  return change.kind === 'submodule' ? submoduleChange(diff, submodule) : hunksOf(diff)
}

function hunksOf(diff: string): FileDiff {
  return { kind: 'hunks', hunks: parseUnifiedDiff(diff) }
}

async function untrackedFolder(folder: GitFolder, path: string): Promise<FileDiff> {
  const listed = await runGitIn(folder, ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', path])
  const files = listed.split(NUL).filter(Boolean).sort()
  return { kind: 'folder', files: files.slice(0, FOLDER_FILES_SHOWN), more: Math.max(files.length - FOLDER_FILES_SHOWN, 0) }
}

/** A file git doesn't know yet, as a diff from nothing. `git diff --no-index` exits 1 when the files differ. */
function newFileDiff(folder: GitFolder, path: string, maxOutputBytes: number): Promise<string> {
  return runGitIn(folder, ['diff', '--no-index', '--no-ext-diff', '--no-color', '--', '/dev/null', path], {
    okExitCodes: [1],
    maxOutputBytes,
  })
}

/**
 * Plumbing, which ignores the user's diff settings (prefixes, colour) that would change its output. Literal, so a
 * name like '[id].txt' is a file name, not a wildcard. `--ignore-submodules=none`, as `status` reads them:
 * otherwise a submodule with only untracked files in it, which `status` lists, has no diff.
 */
const LITERAL_PATCH = ['--literal-pathspecs']
const PATCH = ['-p', '--no-ext-diff', '--ignore-submodules=none']
const DIFF_INDEX = [...LITERAL_PATCH, 'diff-index', ...PATCH, '-M']

/**
 * A conflicted path, from the last commit to the working tree: the index holds the conflict, with nothing in
 * between to compare with.
 */
async function sinceLastCommit(folder: GitFolder, path: string, maxOutputBytes: number): Promise<string> {
  const base = await lastCommitOrEmptyTree(folder)
  return runGitIn(folder, [...DIFF_INDEX, base, '--', path], { maxOutputBytes })
}

/** What isn't staged: `diff-files` compares the index with the working tree. */
function sinceIndex(folder: GitFolder, path: string, maxOutputBytes: number): Promise<string> {
  return runGitIn(folder, sinceIndexArgs(path), { maxOutputBytes })
}

function sinceIndexArgs(path: string): string[] {
  return [...LITERAL_PATCH, 'diff-files', ...PATCH, '--', path]
}

/** The last commit, or before the first one git's empty tree (in the repository's hash format), to compare with. */
async function lastCommitOrEmptyTree(folder: GitFolder): Promise<string> {
  const head = (await runGitIn(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], { okExitCodes: [1] })).trim()
  return head || (await runGitIn(folder, ['hash-object', '-t', 'tree', '/dev/null'])).trim()
}

const CHECKED_OUT_LINE = /^\+Subproject commit ([0-9a-f]+)/

/**
 * What `status` says of a submodule: what changed in it, the commit its half is measured from (the index's for
 * what isn't staged; the last commit's for a conflicted one, whose index holds the conflict), and whether it is
 * there now.
 */
export interface SubmoduleStatus {
  sub: string
  from: string | null
  inWorkingTree: boolean
}

/**
 * The commit the half starts from is the one `status` gave. The checked-out one is the diff's
 * `+Subproject commit <hash>` line (with `-dirty` when it has changes); a submodule at the commit it is measured
 * from has no such line (only its own files changed, or it was staged elsewhere and checked out back), and is
 * there at that commit.
 */
export function submoduleChange(diff: string, status: SubmoduleStatus): FileDiff {
  const checkedOut = parseUnifiedDiff(diff)
    .flatMap((hunk) => hunk.lines)
    .map((line) => CHECKED_OUT_LINE.exec(line)?.[1])
    .find(Boolean)
  return {
    kind: 'submodule',
    from: status.from,
    to: status.inWorkingTree ? (checkedOut ?? status.from) : null,
    changesInside: changesInsideSubmodule(status.sub),
  }
}
