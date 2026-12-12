import { pluralWord } from '../../../src/lib/format'
import { divergedPushRefusal } from '../../../src/lib/remoteButtons'
import type { BranchLists, CommitDetails, FileChange, FileStatus, TrackedBranch } from '../../../src/types/git'

// Parsers for the machine-readable git output GitCliDataSource asks for. Each documents the
// exact format string it expects; the commands that produce it live in GitCliDataSource.

const NUL = '\0'
const UNIT = '\x1f'
const TAB = '\t'

export const LOCAL_BRANCH_PREFIX = 'refs/heads/'
export const REMOTE_BRANCH_PREFIX = 'refs/remotes/'

/** The full ref of a local branch, for refspecs and ranges: a bare name could also match a tag. */
export function localBranchRef(branch: string): string {
  return `${LOCAL_BRANCH_PREFIX}${branch}`
}

/**
 * The branch `git symbolic-ref HEAD` names ('refs/heads/main' → 'main'), or null for a detached HEAD, which
 * names nothing. The full ref is read on purpose: `--short` answers 'heads/main' when a tag is called main too.
 */
export function branchNamedBy(symbolicHead: string): string | null {
  const ref = symbolicHead.trim()
  return ref.startsWith(LOCAL_BRANCH_PREFIX) ? ref.slice(LOCAL_BRANCH_PREFIX.length) : null
}

/**
 * The tip `git branch -D` says it deleted ('Deleted branch topic (was 1a2b3c4).'), abbreviated as git gives
 * it, or null when it names none. Git translates the sentence, so only its shape is relied on: the hash is
 * the last one in brackets (a branch may itself be called 'fix(cafe123)').
 */
export function deletedTipIn(stdout: string): string | null {
  const bracketed = [...stdout.matchAll(/\((?:[^()]*\s)?([0-9a-f]{4,64})(?:\s[^()]*)?\)/g)]
  return bracketed.at(-1)?.[1] ?? null
}

/** The `for-each-ref` patterns for every branch parseBranches reads: local and remote-tracking. */
export const BRANCH_REFS = [LOCAL_BRANCH_PREFIX, REMOTE_BRANCH_PREFIX]

/** `for-each-ref --format=%(refname)%00%(objectname)%00%(upstream:track,nobracket)%00%(symref)%00%(upstream)`. */
export const BRANCH_FORMAT = '%(refname)%00%(objectname)%00%(upstream:track,nobracket)%00%(symref)%00%(upstream)'

export function parseBranches(output: string): BranchLists {
  const branches: BranchLists = { local: [], remote: [] }
  const lines = output.split('\n')
  for (const line of lines) addBranch(branches, line)
  for (const line of lines) markDefault(branches, line)
  return branches
}

/** A remote's HEAD (refs/remotes/origin/HEAD, a symbolic ref) names its default branch. */
function markDefault(branches: BranchLists, line: string): void {
  const [refname = '', , , symref = ''] = line.split(NUL)
  if (!refname.startsWith(REMOTE_BRANCH_PREFIX) || !refname.endsWith('/HEAD')) return
  const named = branches.remote.find((branch) => `${REMOTE_BRANCH_PREFIX}${branch.name}` === symref)
  if (named) named.isDefault = true
}

/** Adds one BRANCH_FORMAT line's branch. Symbolic refs (origin/HEAD) aren't branches: see markDefault. */
function addBranch(branches: BranchLists, line: string): void {
  const [refname = '', tipHash = '', track = '', symref = '', upstream = ''] = line.split(NUL)
  if (!refname || symref) return
  if (refname.startsWith(LOCAL_BRANCH_PREFIX)) {
    const name = refname.slice(LOCAL_BRANCH_PREFIX.length)
    branches.local.push({ name, ...parseTrack(track), tipHash, upstream: trackedBranch(upstream, track) })
  }
  if (refname.startsWith(REMOTE_BRANCH_PREFIX)) {
    branches.remote.push({ name: refname.slice(REMOTE_BRANCH_PREFIX.length), tipHash })
  }
}

/** What `%(upstream:track)` says when the upstream was deleted on the remote. */
const TRACK_GONE = 'gone'

/** 'ahead 2, behind 1', 'ahead 2', 'behind 1', 'gone' (upstream deleted) or '' (in sync / none). */
function parseTrack(track: string): { ahead: number; behind: number } {
  const count = (word: string) => Number(new RegExp(`${word} (\\d+)`).exec(track)?.[1] ?? 0)
  return { ahead: count('ahead'), behind: count('behind') }
}

/**
 * What a local branch tracks, from its `%(upstream)` (a full ref, or '' when it tracks nothing) and its
 * `%(upstream:track)`. Git goes on naming an upstream that no longer exists, and says 'gone' of it.
 *
 * An upstream that isn't a local branch is a remote's. That is nearly always a remote-tracking branch
 * (refs/remotes/origin/main, named 'origin/main' as in the branch list); a remote whose fetch refspec keeps
 * its branches somewhere else is rare, and its branch is named by its ref, less 'refs/'. It is still said
 * to be tracked, because Pull and Push do go to it.
 */
function trackedBranch(upstreamRef: string, track: string): TrackedBranch | null {
  if (!upstreamRef) return null
  const gone = track === TRACK_GONE
  if (upstreamRef.startsWith(LOCAL_BRANCH_PREFIX)) {
    return { name: upstreamRef.slice(LOCAL_BRANCH_PREFIX.length), kind: 'local', gone }
  }
  const name = upstreamRef.startsWith(REMOTE_BRANCH_PREFIX)
    ? upstreamRef.slice(REMOTE_BRANCH_PREFIX.length)
    : upstreamRef.replace(/^refs\//, '')
  return { name, kind: 'remote', gone }
}

/** `log -z --format=%H%x1f%P%x1f%an%x1f%aI%x1f%s%x1f%D`: one NUL-terminated record per commit. */
export const LOG_FORMAT = '%H%x1f%P%x1f%an%x1f%aI%x1f%s%x1f%D'

export interface LoggedCommit {
  hash: string
  parents: string[]
  author: string
  date: string
  message: string
  refs: string[]
}

export function parseCommitLog(output: string): LoggedCommit[] {
  return output
    .split(NUL)
    .filter((record) => record.trim())
    .map((record) => {
      const [hash = '', parents = '', author = '', date = '', message = '', decoration = ''] = record
        .replace(/^\n/, '')
        .split(UNIT)
      return { hash, parents: parents ? parents.split(' ') : [], author, date, message, refs: branchLabels(decoration) }
    })
}

/**
 * `log -1 --format=…` for one commit's details: hash, parents, author's name, address and date, the
 * committer's, the subject, and last the body, which is the only field that may hold a newline.
 */
export const DETAILS_FORMAT = '%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b'

export function parseCommitDetails(output: string): CommitDetails {
  const [hash = '', parents = '', ...rest] = output.split(UNIT)
  const [authorName = '', authorEmail = '', authorDate = '', committerName = '', committerEmail = '', committerDate = '', subject = ''] = rest
  return {
    hash,
    subject,
    // Git ends the body with a newline (and a one-line message's empty body with one too); a body's own indentation stays.
    body: rest.slice(7).join(UNIT).replace(/^\n+/, '').trimEnd(),
    author: { name: authorName, email: authorEmail, date: authorDate },
    committer: { name: committerName, email: committerEmail, date: committerDate },
    parents: parents ? parents.split(' ') : [],
  }
}

/**
 * Branch names from `%D` ('HEAD -> main, origin/main, tag: v1, origin/HEAD'): tags, HEAD
 * itself and remote HEADs are dropped, so every label names a branch getBranches lists.
 */
function branchLabels(decoration: string): string[] {
  return decoration
    .split(', ')
    .map((label) => label.replace(/^HEAD -> /, ''))
    .filter((label) => label && label !== 'HEAD' && !label.startsWith('tag: ') && !label.endsWith('/HEAD'))
}

/**
 * `diff-tree -r -z --name-status -M`: a status, then its path, each NUL-terminated; a rename
 * ('R' plus a similarity, e.g. 'R087') is followed by two paths, where it was and where it is.
 */
export function parseNameStatus(output: string): FileChange[] {
  const fields: Fields = output.split(NUL).values()
  const changes: FileChange[] = []
  for (const code of fields) {
    const change = changeFrom(code, fields)
    if (change) changes.push(change)
  }
  return changes
}

/** The fields still to read. Each change reads its own paths, so the loop goes on at the next status. */
type Fields = Iterator<string, undefined> & Iterable<string>

const RENAMED = 'R'

/**
 * The change `code` starts, reading its paths from `fields`. Null for the empty field after the
 * last NUL, and for a change whose paths aren't there (output that was cut off).
 */
function changeFrom(code: string, fields: Fields): FileChange | null {
  if (!code) return null
  if (code.startsWith(RENAMED)) return renameFrom(fields)
  const path = fields.next().value
  return path ? { path, status: fileStatus(code) } : null
}

function renameFrom(fields: Fields): FileChange | null {
  const oldPath = fields.next().value
  const path = fields.next().value
  return oldPath && path ? { path, status: RENAMED, oldPath } : null
}

/** A, M and D as they are; anything else git reports for one path (a type change, T) counts as modified. */
function fileStatus(code: string): Exclude<FileStatus, 'R'> {
  return code === 'A' || code === 'D' ? code : 'M'
}

/** How many file names a refusal lists before "and N more": it has to fit the status bar. */
const NAMED_FILES = 3

/**
 * Git's refusal to switch branches because files would be overwritten, as one line for the
 * status bar (the composable puts "Failed: " in front). Null for any other error, whose first
 * line already says enough. Git lists the files one per tab-indented line after its heading.
 */
export function checkoutRefusal(stderr: string, branch: string): string | null {
  return overwriteRefusal(stderr, 'checkout', `switching to ${branch}`)
}

/** Git's refusal to fast-forward because files would be overwritten, worded like checkoutRefusal. */
export function pullRefusal(stderr: string, upstream: string): string | null {
  return overwriteRefusal(stderr, 'merge', `pulling ${upstream}`)
}

/** The same refusal when moving a branch to a merge the app made. */
export function mergeOverwriteRefusal(stderr: string, branch: string): string | null {
  return overwriteRefusal(stderr, 'merge', `merging ${branch}`)
}

/** `command` is the word git ends its heading with ("would be overwritten by merge:"); `doing` is ours. */
function overwriteRefusal(stderr: string, command: string, doing: string): string | null {
  const overwritten = overwrittenFiles(stderr, command)
  if (!overwritten) return null
  return overwritten.untracked ? untrackedFilesRefusal(overwritten.files, doing) : changesRefusal(overwritten.files, doing)
}

/** The files git's refusal lists, and whether they're untracked files rather than uncommitted changes. */
export interface OverwrittenFiles {
  files: string[]
  untracked: boolean
}

export function overwrittenFiles(stderr: string, command: string): OverwrittenFiles | null {
  const lines = stderr.split(/\r?\n/)
  const heading = lines.findIndex((line) => line.endsWith(`would be overwritten by ${command}:`))
  if (heading === -1) return null
  return { files: indentedLinesAfter(lines, heading), untracked: lines[heading]!.includes('untracked working tree files') }
}

/** The tab-indented lines straight after `heading`, without the tab. */
function indentedLinesAfter(lines: string[], heading: number): string[] {
  const after = lines.slice(heading + 1)
  const end = after.findIndex((line) => !line.startsWith(TAB))
  return after.slice(0, end === -1 ? after.length : end).map((line) => line.slice(TAB.length))
}

function untrackedFilesRefusal(files: string[], doing: string): string {
  const count = files.length
  return `untracked ${pluralWord(count, 'file', 'files')} ${fileList(files)} would be overwritten by ${doing}. Move or remove ${pluralWord(count, 'it', 'them')} first.`
}

function changesRefusal(files: string[], doing: string): string {
  return `your changes to ${fileList(files)} would be overwritten by ${doing}. Commit or stash them first.`
}

/**
 * `for-each-ref --format=%(refname)%00%(upstream)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream:track,nobracket)`
 * for one branch.
 */
export const UPSTREAM_FORMAT =
  '%(refname)%00%(upstream)%00%(upstream:short)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream:track,nobracket)'

/** The branch a local branch tracks. */
export interface Upstream {
  /** Its remote-tracking ref here: refs/remotes/origin/main. */
  ref: string
  /** As the UI names it: origin/main. */
  name: string
  remote: string
  /** The branch on the remote: refs/heads/main. */
  remoteRef: string
  /** Deleted on the remote (and pruned here). */
  gone: boolean
}

/** The upstream of `branch` from UPSTREAM_FORMAT output, or null when it has none. */
export function parseUpstream(output: string, branch: string): Upstream | null {
  // A pattern also matches longer names (refs/heads/a matches refs/heads/a/b), so compare exactly.
  const fields = output
    .split('\n')
    .map((line) => line.split(NUL))
    .find(([refname]) => refname === localBranchRef(branch))
  return fields ? upstreamFrom(fields) : null
}

/** One UPSTREAM_FORMAT line's upstream; null when the branch tracks nothing. */
function upstreamFrom([, ref = '', name = '', remote = '', remoteRef = '', track = '']: string[]): Upstream | null {
  return ref && remote && remoteRef ? { ref, name, remote, remoteRef, gone: track === TRACK_GONE } : null
}

/** One ref's line in `push --porcelain`: a flag, what was pushed where, and git's summary. */
export interface PushedRef {
  /** ' ' fast-forward, '+' forced, '-' deleted, '*' new, '!' rejected, '=' up to date. */
  flag: string
  summary: string
}

/** The `PushedRef` flags the data source acts on. */
export const PUSH_FLAG = { rejected: '!', upToDate: '=', created: '*' } as const

/** `push --porcelain` stdout: 'To <url>', then '<flag>\t<from>:<to>\t<summary>' per ref, then 'Done'. */
export function parsePushPorcelain(stdout: string): PushedRef[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => /^([ +\-*!=])\t[^\t]+\t(.*)$/.exec(line))
    .filter((match) => match !== null)
    .map(([, flag = '', summary = '']) => ({ flag, summary }))
}

/**
 * How a branch stood with the remote branch it was pushed onto, before the push:
 * - `tracked`: it tracks that branch, which is there to pull from;
 * - `diverged`: it tracks that branch, and each had commits the other lacked as of the last fetch (as an amend of a
 *   pushed commit leaves them);
 * - `thought-deleted`: it tracks that branch, which had gone from here as of the last fetch;
 * - `untracked`: it tracked nothing, and this push would have made it track that branch.
 */
export type PushedOnto = 'tracked' | 'diverged' | 'thought-deleted' | 'untracked'

/** A push the remote may refuse: the branch, the remote branch as the status bar names it, and how the two stood. */
export interface RefusablePush {
  branch: string
  upstream: string
  onto: PushedOnto
}

/**
 * Why a push was refused, from its porcelain summary, as one line for the status bar (after
 * "Failed: "). Null when the summary isn't a refusal this knows.
 */
export function pushRefusal(summary: string, push: RefusablePush): string | null {
  if (summary.startsWith('[rejected]')) return remoteHasMore(push)
  const remote = /^\[remote rejected\] \((.*)\)$/.exec(summary)
  if (remote) return `the remote refused the push: ${remote[1]}`
  return null
}

/**
 * The remote branch has commits the pushed one lacks, and what to do about it. Only a branch that tracks a
 * branch it can see has anything to pull: the others are told the way that is open to them, since their
 * Pull button would only say why it can't run.
 */
function remoteHasMore({ branch, upstream, onto }: RefusablePush): string {
  switch (onto) {
    case 'tracked':
      return `${upstream} has commits that ${branch} doesn’t have. Pull them first, then push again.`
    case 'diverged':
      return divergedPushRefusal(branch, upstream)
    case 'thought-deleted':
      return `${upstream} is on the remote again, with commits that ${branch} doesn’t have. Fetch, pull them, then push again.`
    case 'untracked':
      return `${upstream} has commits that ${branch} doesn’t have, and ${branch} doesn’t track it yet. Fetch, merge ${upstream} into ${branch}, then push again.`
  }
}

/** 'a, b and c', or 'a, b, c and 4 more'. */
function fileList(files: string[]): string {
  if (files.length <= NAMED_FILES) {
    return files.length === 1 ? files[0]! : `${files.slice(0, -1).join(', ')} and ${files.at(-1)}`
  }
  return `${files.slice(0, NAMED_FILES).join(', ')} and ${files.length - NAMED_FILES} more`
}
