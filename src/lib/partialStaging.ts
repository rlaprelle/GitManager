import type { Hunk, LineRun, RunRequest, StagingGroup, WorkingTreeChange } from '@/types/git'
import { type StagingRow, canMove, refusalToMove } from './staging'

// Staging part of a file: one run of changed lines at a time. A run is removals and additions with no context line
// between them, so one of git's hunks may hold several. Staging a run is applying, to the index, a patch of its hunk
// in which only the run's lines change (`git apply --cached`); unstaging one is applying such a patch to the index
// backwards (`--reverse`). Both data sources check a run and word what they say with these, and build the patch
// here: real git applies it, the mock applies it to its sample texts.

const REMOVED = '-'
const ADDED = '+'
const CONTEXT = ' '
/** git's "\ No newline at end of file", about the line before it. */
const NOTE = '\\'

/** Which way a patch goes: to stage, from the index towards the working tree; to unstage, back towards the last commit. */
export type PatchDirection = 'stage' | 'unstage'

/**
 * What the Stage or Unstage button of each run in a row's diff does: nothing (no buttons) for a row that isn't an
 * uncommitted change's, one whose half can't be moved at all (`canMove`: changes inside a submodule), a conflicted
 * file's (staged whole, once resolved), or a folder's or submodule's.
 */
export function runActionFor(row: StagingRow | undefined): PatchDirection | null {
  if (!row || !canMove(row) || row.conflicted || row.kind !== 'file') return null
  return directionFrom(row.group)
}

/** The direction that moves a run out of the group its row is in. */
export function directionFrom(group: StagingGroup): PatchDirection {
  return group === 'unstaged' ? 'stage' : 'unstage'
}

/** The runs of a hunk, in order. A note after a changed line belongs to its run; one after a context line to none. */
export function changeRuns(hunk: Hunk): LineRun[] {
  const runs: LineRun[] = []
  let open: LineRun | null = null
  hunk.lines.forEach((line, index) => {
    const sign = line[0]
    if (sign === REMOVED || sign === ADDED) {
      open ??= { start: index, end: index }
      open.end = index + 1
      if (runs.at(-1) !== open) runs.push(open)
    } else if (sign === NOTE && open?.end === index) {
      open.end = index + 1
    } else {
      open = null
    }
  })
  return runs
}

/** How many runs a whole diff has. */
export function runCount(hunks: Hunk[]): number {
  return hunks.reduce((total, hunk) => total + changeRuns(hunk).length, 0)
}

/** The same hunk, by the lines it holds and where it starts: what makes a run named in it still the one meant. */
export function sameHunk(a: Hunk, b: Hunk): boolean {
  return a.oldStart === b.oldStart && a.newStart === b.newStart && a.lines.length === b.lines.length && a.lines.every((line, index) => line === b.lines[index])
}

/**
 * The line number a run is known by: the one shown beside its first line in the Git diff, the old file's for a
 * removal and the new file's for an addition.
 */
export function runLineNumber(hunk: Hunk, run: LineRun): number {
  let oldNo = hunk.oldStart
  let newNo = hunk.newStart
  for (const line of hunk.lines.slice(0, run.start)) {
    if (line[0] === NOTE) continue
    if (line[0] !== ADDED) oldNo++
    if (line[0] !== REMOVED) newNo++
  }
  return hunk.lines[run.start]?.[0] === ADDED ? newNo : oldNo
}

/**
 * The change a run is asked of, if it may have one in `group`, as both data sources check before reading its diff.
 * Throws what moving the whole path would (`refusalToMove`: a path not listed now, one whose half in `group` there
 * isn't, changes inside a submodule), then a conflicted file (staging one says it is resolved, so it is staged
 * whole), and a folder or submodule (they have no lines).
 */
export function changeWithRuns(changes: WorkingTreeChange[], group: StagingGroup, path: string): WorkingTreeChange {
  const change = changes.find((candidate) => candidate.path === path)
  const refusal = refusalToMove(change, path, group)
  if (refusal !== null) throw new Error(refusal)
  if (change!.conflicted) throw new Error(conflictedRun(path))
  if (change!.kind !== 'file') throw new Error(noRunsIn(path))
  return change!
}

/**
 * Where the run a request names is in `hunks`, the diff of its row's half now: the index of its hunk, and whether it
 * is the only run there, in which case it is staged or unstaged as the whole path is (a file added or deleted, or
 * one whose mode changed too, is then recorded as git records all of it). Throws, as both data sources refuse, a hunk
 * the diff hasn't now (the file changed since it was shown), and lines that aren't one of its runs.
 */
export function runIn(hunks: Hunk[], request: RunRequest): { hunkIndex: number; whole: boolean } {
  const { path } = request
  const hunkIndex = hunks.findIndex((hunk) => sameHunk(hunk, request.hunk))
  if (hunkIndex < 0) throw new Error(runChanged(path))
  const isRun = changeRuns(hunks[hunkIndex]!).some(({ start, end }) => start === request.run.start && end === request.run.end)
  if (!isRun) throw new Error(notARun(path))
  return { hunkIndex, whole: runCount(hunks) === 1 }
}

export function runStagedMessage(path: string): string {
  return `Staged a block of ${path}`
}

export function runUnstagedMessage(path: string): string {
  return `Unstaged a block of ${path}`
}

/** The hunk a run was named in isn't in the diff now: the file changed after its diff was read. */
export function runChanged(path: string): string {
  return `${path} has changed since its diff was shown: look at it again`
}

export function notARun(path: string): string {
  return `Those lines aren’t one block of ${path}’s changes`
}

export function conflictedRun(path: string): string {
  return `${path} has conflicts: it is staged whole, once they are resolved`
}

export function noRunsIn(path: string): string {
  return `${path} has no lines to stage on their own`
}

/**
 * One hunk of a patch, with its counts: what `partialHunk` makes. Its lines are a diff's, each starting with ' ',
 * '-', '+' or '\', and keep whatever they carried (a CR before the line feed git ended them with).
 */
export interface PatchHunk {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  lines: string[]
}

/**
 * A patch of one hunk in which only the chosen lines change, for `git apply --cached` (stage) or `git apply --cached
 * --reverse` (unstage). The side the patch is applied to (the old one to stage, the new one to unstage) keeps all
 * its lines: one of them not chosen becomes context. A line of the other side not chosen is left out. A note stays
 * with the line it is about, and goes with it.
 *
 * A line the target ends with, and with no line feed, can't stay that way when chosen lines come after it: it is
 * then removed and added again, with one.
 */
export function partialHunk(hunk: Hunk, chosen: (index: number) => boolean, direction: PatchDirection): PatchHunk {
  const target = direction === 'stage' ? REMOVED : ADDED
  const lines: string[] = []
  let keptLast = false
  hunk.lines.forEach((line, index) => {
    const sign = line[0]
    if (sign === NOTE) {
      if (keptLast) lines.push(line)
      return
    }
    // A context line may come without its leading space: an empty line, as git writes a blank one under
    // diff.suppressBlankEmpty. The patch gives it one.
    const changed = sign === REMOVED || sign === ADDED
    keptLast = !changed || sign === target || chosen(index)
    if (!keptLast) return
    lines.push(changed && chosen(index) ? line : CONTEXT + line.slice(1))
  })
  return counted(hunk, withEndingKept(lines, target), direction)
}

/**
 * A context line with a note, followed by changed lines, becomes the same line removed and added: the copy on the
 * side applied to keeps the note, the other gains a line feed. Removals stay before additions, as git writes them.
 */
function withEndingKept(lines: string[], target: string): string[] {
  const at = lines.findIndex((line, index) => line[0] === CONTEXT && lines[index + 1]?.[0] === NOTE)
  const changedAfter = at >= 0 && lines.slice(at + 2).some((line) => line[0] === REMOVED || line[0] === ADDED)
  if (!changedAfter) return lines
  const body = lines[at]!.slice(1)
  const note = lines[at + 1]!
  const rest = lines.slice(at + 2)
  const firstAddition = rest.findIndex((line) => line[0] === ADDED)
  const removals = firstAddition < 0 ? rest : rest.slice(0, firstAddition)
  const others = firstAddition < 0 ? [] : rest.slice(firstAddition)
  const removed = target === REMOVED ? [REMOVED + body, note] : [REMOVED + body]
  const added = target === ADDED ? [ADDED + body, note] : [ADDED + body]
  return [...lines.slice(0, at), ...removed, ...removals, ...added, ...others]
}

/**
 * The counts, and the starts: the side applied to starts where the hunk did; nothing before it changes, so the
 * other side starts at the same line (a side with no lines names the one before it, as git does).
 */
function counted(hunk: Hunk, lines: string[], direction: PatchDirection): PatchHunk {
  const fileLines = lines.filter((line) => line[0] !== NOTE)
  const oldCount = fileLines.filter((line) => line[0] !== ADDED).length
  const newCount = fileLines.filter((line) => line[0] !== REMOVED).length
  const [targetStart, targetCount] = direction === 'stage' ? [hunk.oldStart, oldCount] : [hunk.newStart, newCount]
  const firstLine = targetCount > 0 ? targetStart : targetStart + 1
  const startOf = (count: number) => (count > 0 ? firstLine : firstLine - 1)
  return direction === 'stage'
    ? { oldStart: hunk.oldStart, oldCount, newStart: startOf(newCount), newCount, lines }
    : { oldStart: startOf(oldCount), oldCount, newStart: hunk.newStart, newCount, lines }
}

/** The patch's hunk as git reads it: its header, then its lines, each ended with a line feed. */
export function hunkText({ oldStart, oldCount, newStart, newCount, lines }: PatchHunk): string {
  return `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n${lines.map((line) => `${line}\n`).join('')}`
}

/**
 * The patch's file headers, naming `path` on both sides: a run changes a file's lines where it is, never its name or
 * mode, whatever else its half does. A name git would quote is quoted as git quotes it.
 */
export function patchHeader(path: string): string {
  const [a, b] = [`a/${path}`, `b/${path}`].map(quotedName)
  return `diff --git ${a} ${b}\n--- ${a}\n+++ ${b}\n`
}

const ESCAPES: Record<string, string> = {
  '\x07': '\\a',
  '\b': '\\b',
  '\t': '\\t',
  '\n': '\\n',
  '\v': '\\v',
  '\f': '\\f',
  '\r': '\\r',
  '"': '\\"',
  '\\': '\\\\',
}

/** A control character, a quote or a backslash: what git's C-style quoting escapes. Others are written as they are. */
const NEEDS_QUOTING = /[\x00-\x1f"\\\x7f]/

function quotedName(name: string): string {
  if (!NEEDS_QUOTING.test(name)) return name
  const escaped = [...name].map((char) => ESCAPES[char] ?? (NEEDS_QUOTING.test(char) ? octal(char) : char)).join('')
  return `"${escaped}"`
}

function octal(char: string): string {
  return `\\${char.charCodeAt(0).toString(8).padStart(3, '0')}`
}
