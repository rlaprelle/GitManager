import type { FileDiff, FileStatus, StagedState, WorkingTreeChange } from '../../../src/types/git'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import { noUncommittedChanges } from '../../../src/lib/workingTree'
import { GitError, runGit } from './runGit'

// The uncommitted changes: what `git status` lists, read as the history's "Uncommitted changes" row shows
// them, and each one's diff against the last commit. Nothing here writes the index, a ref or the working tree.

/**
 * Every path that differs from the last commit, staged or not, untracked ones included (a wholly untracked
 * folder as one entry). Renames are looked for whatever `status.renames` says, so a staged move is one entry.
 */
export const WORKING_TREE_STATUS = ['status', '--porcelain=v2', '-z', '--renames', '--untracked-files=normal']

/** How many of an untracked folder's files its diff lists by name; the rest are counted. */
export const FOLDER_FILES_SHOWN = 1000

const NUL = '\0'
/** A mode of all zeros: the path isn't there (in the last commit, or in the working tree). */
const ABSENT = '000000'
const NOTHING_STAGED = '.'
const SUBMODULE = 'S'

/**
 * `status --porcelain=v2 -z`, one entry per changed path, in git's order. An ordinary entry is
 * `1 XY sub mH mI mW hH hI path`, a rename `2 XY sub mH mI mW hH hI Xscore path` followed by its old path
 * as a field of its own, a conflicted one `u XY sub m1 m2 m3 mW h1 h2 h3 path`, an untracked one `? path`.
 * Ignored ones (`!`) and headers (`#`) aren't asked for, and are skipped if they come anyway.
 */
export function parseWorkingTree(output: string): WorkingTreeChange[] {
  return listChanges(output).map(({ change }) => change)
}

/**
 * An entry as parsed, with what a submodule's diff needs: its `sub` field (`N...`, or `S` and what changed in a
 * submodule) and the object the last commit has at the path (a submodule's commit; null when it has none).
 */
interface ListedChange {
  change: WorkingTreeChange
  sub: string
  inHead: string | null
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
      return { change: untracked(entry.slice(2)), sub: '', inHead: null }
    default:
      return null
  }
}

/** The entry's first `count` space-separated fields, and the path, which is the rest (it may hold spaces). */
function split(entry: string, count: number): { fields: string[]; path: string } {
  const fields = entry.split(' ', count)
  return { fields, path: entry.slice(fields.join(' ').length + 1) }
}

function tracked(entry: string, fieldCount: number): ListedChange {
  const { fields, path } = split(entry, fieldCount)
  const [, xy = '', sub = '', modeInHead = '', , modeInWorkingTree = '', hashInHead = ''] = fields
  return {
    change: { path, status: statusFrom(modeInHead, modeInWorkingTree), kind: kindOf(sub), untracked: false, staged: stagedState(xy), conflicted: false },
    sub,
    inHead: modeInHead === ABSENT ? null : hashInHead,
  }
}

function renamed(entry: string, oldPath: string): ListedChange {
  const listed = tracked(entry, 9)
  return { ...listed, change: { ...listed.change, status: 'R', oldPath } }
}

/** The second mode and hash are our side's, which is what the last commit has. */
function conflicted(entry: string): ListedChange {
  const { fields, path } = split(entry, 10)
  const [, , sub = '', , modeOurs = '', , modeInWorkingTree = '', , hashOurs = ''] = fields
  return {
    change: { path, status: statusFrom(modeOurs, modeInWorkingTree), kind: kindOf(sub), untracked: false, staged: 'none', conflicted: true },
    sub,
    inHead: modeOurs === ABSENT ? null : hashOurs,
  }
}

function kindOf(sub: string): 'file' | 'submodule' {
  return sub.startsWith(SUBMODULE) ? 'submodule' : 'file'
}

function untracked(path: string): WorkingTreeChange {
  return { path, status: 'A', kind: path.endsWith('/') ? 'folder' : 'file', untracked: true, staged: 'none', conflicted: false }
}

/** Added when the last commit hasn't the path, deleted when the working tree hasn't it, modified otherwise. */
function statusFrom(inHead: string, inWorkingTree: string): Exclude<FileStatus, 'R'> {
  if (inHead === ABSENT) return inWorkingTree === ABSENT ? 'D' : 'A'
  return inWorkingTree === ABSENT ? 'D' : 'M'
}

/** X is the staged change and Y the change since: staged in full when only X says something. */
function stagedState([staged = NOTHING_STAGED, since = NOTHING_STAGED]: string): StagedState {
  if (staged === NOTHING_STAGED) return 'none'
  return since === NOTHING_STAGED ? 'all' : 'part'
}

/** Whether a submodule's `sub` field says its own files have changes (`M`) or files it doesn't track (`U`). */
function changesInsideSubmodule(sub: string): boolean {
  return sub[2] === 'M' || sub[3] === 'U'
}

/** The working tree's changes, read afresh. */
export async function readWorkingTree(folder: string): Promise<WorkingTreeChange[]> {
  return parseWorkingTree(await runGit(folder, WORKING_TREE_STATUS))
}

/**
 * One uncommitted change's diff against the last commit (against nothing, before the first commit).
 * `path` must be one `readWorkingTree` lists, so nothing the renderer sends reaches git unless git listed it.
 * Rejects with git's GitOutputTooLarge past `maxDiffBytes`.
 */
export async function workingTreeDiff(folder: string, path: string, maxDiffBytes: number): Promise<FileDiff> {
  const listed = listChanges(await runGit(folder, WORKING_TREE_STATUS)).find(({ change }) => change.path === path)
  if (!listed) throw new GitError(noUncommittedChanges(path))
  const { change, sub, inHead } = listed
  if (change.kind === 'folder') return untrackedFolder(folder, path)
  if (change.untracked) return { kind: 'hunks', hunks: parseUnifiedDiff(await newFileDiff(folder, path, maxDiffBytes)) }
  const diff = await trackedDiff(folder, change, maxDiffBytes)
  if (change.kind === 'submodule') return submoduleChange(diff, { sub, inHead, inWorkingTree: change.status !== 'D' })
  return { kind: 'hunks', hunks: parseUnifiedDiff(diff) }
}

async function untrackedFolder(folder: string, path: string): Promise<FileDiff> {
  const listed = await runGit(folder, ['--literal-pathspecs', 'ls-files', '--others', '--exclude-standard', '-z', '--', path])
  const files = listed.split(NUL).filter(Boolean).sort()
  return { kind: 'folder', files: files.slice(0, FOLDER_FILES_SHOWN), more: Math.max(files.length - FOLDER_FILES_SHOWN, 0) }
}

/** A file git doesn't know yet, as a diff from nothing. `git diff --no-index` exits 1 when the files differ. */
function newFileDiff(folder: string, path: string, maxOutputBytes: number): Promise<string> {
  return runGit(folder, ['diff', '--no-index', '--no-ext-diff', '--no-color', '--', '/dev/null', path], {
    okExitCodes: [1],
    maxOutputBytes,
  })
}

/**
 * `diff-index` compares the last commit with the working tree, staged or not; being plumbing, it ignores the
 * user's diff settings (prefixes, colour) that would change its output. A renamed file needs both paths, or
 * git sees a deletion and an addition. Literal, so a name like '[id].txt' is a file name, not a wildcard.
 * `--ignore-submodules=none`, as `status` reads them: otherwise a submodule with only untracked files in it,
 * which `status` lists, has no diff.
 */
async function trackedDiff(folder: string, change: WorkingTreeChange, maxOutputBytes: number): Promise<string> {
  const paths = change.oldPath ? [change.oldPath, change.path] : [change.path]
  const base = await lastCommitOrEmptyTree(folder)
  return runGit(folder, ['--literal-pathspecs', 'diff-index', '-p', '--no-ext-diff', '--ignore-submodules=none', '-M', base, '--', ...paths], { maxOutputBytes })
}

/** The last commit, or before the first one git's empty tree (in the repository's hash format), to compare with. */
async function lastCommitOrEmptyTree(folder: string): Promise<string> {
  const head = (await runGit(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], { okExitCodes: [1] })).trim()
  return head || (await runGit(folder, ['hash-object', '-t', 'tree', '/dev/null'])).trim()
}

const CHECKED_OUT_LINE = /^\+Subproject commit ([0-9a-f]+)/

/** What `status` says of a submodule: what changed in it, its commit in the last commit, and whether it is there now. */
export interface SubmoduleStatus {
  sub: string
  inHead: string | null
  inWorkingTree: boolean
}

/**
 * The last commit's side is the commit `status` gave. The checked-out one is the diff's `+Subproject commit <hash>`
 * line (with `-dirty` when it has changes); a submodule at the last commit's commit has no such line (only its
 * own files changed, or it was staged elsewhere and checked out back), and is there at that commit.
 */
export function submoduleChange(diff: string, status: SubmoduleStatus): FileDiff {
  const checkedOut = parseUnifiedDiff(diff)
    .flatMap((hunk) => hunk.lines)
    .map((line) => CHECKED_OUT_LINE.exec(line)?.[1])
    .find(Boolean)
  return {
    kind: 'submodule',
    from: status.inHead,
    to: status.inWorkingTree ? (checkedOut ?? status.inHead) : null,
    changesInside: changesInsideSubmodule(status.sub),
  }
}
