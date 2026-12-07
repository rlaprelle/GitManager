import { describe, expect, it } from 'vitest'
import type { Hunk, WorkingTreeChange } from '@/types/git'
import {
  changeRuns,
  changeWithRuns,
  conflictedRun,
  directionFrom,
  hunkText,
  noRunsIn,
  notARun,
  partialHunk,
  patchHeader,
  runChanged,
  runCount,
  runIn,
  runActionFor,
  runLineNumber,
  runStagedMessage,
  runUnstagedMessage,
  sameHunk,
} from '../partialStaging'
import { changesInsideSubmodule, nothingToStage, nothingToUnstage, stagingRows } from '../staging'
import { noUncommittedChanges } from '../workingTree'

const NOTE = '\\ No newline at end of file'

const hunk = (lines: string[], oldStart = 10, newStart = 10): Hunk => ({ oldStart, newStart, context: '', lines })

/** Two runs in one hunk: a line replaced, then (after one line of context) one removed and two added. */
const TWO_RUNS = hunk([' a', '-b', '+B', ' c', '-d', '+D1', '+D2', ' e'])

const only = (...indexes: number[]) => (index: number) => indexes.includes(index)

describe('changeRuns', () => {
  it('splits a hunk at its context lines, removals and additions together', () => {
    expect(changeRuns(TWO_RUNS)).toEqual([
      { start: 1, end: 3 },
      { start: 4, end: 7 },
    ])
  })

  it('takes a note into the run of the line it is about, but not one after a context line', () => {
    expect(changeRuns(hunk(['-a', NOTE, '+b', NOTE]))).toEqual([{ start: 0, end: 4 }])
    expect(changeRuns(hunk([' a', '+b', ' c', NOTE]))).toEqual([{ start: 1, end: 2 }])
  })

  it('finds a run at either end, and none in a hunk without changes', () => {
    expect(changeRuns(hunk(['+a', '+b', ' c', '-d']))).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 4 },
    ])
    expect(changeRuns(hunk([' a']))).toEqual([])
    expect(changeRuns(hunk([]))).toEqual([])
  })

  it('counts the runs of a whole diff', () => {
    expect(runCount([TWO_RUNS, hunk(['-x']), hunk([' y'])])).toBe(3)
    expect(runCount([])).toBe(0)
  })
})

describe('sameHunk', () => {
  it('is the same hunk only with the same starts and lines; the header’s context doesn’t matter', () => {
    expect(sameHunk(TWO_RUNS, { ...TWO_RUNS, context: 'function f() {', lines: [...TWO_RUNS.lines] })).toBe(true)
    expect(sameHunk(TWO_RUNS, { ...TWO_RUNS, oldStart: 11 })).toBe(false)
    expect(sameHunk(TWO_RUNS, { ...TWO_RUNS, newStart: 11 })).toBe(false)
    expect(sameHunk(TWO_RUNS, { ...TWO_RUNS, lines: TWO_RUNS.lines.slice(1) })).toBe(false)
    expect(sameHunk(TWO_RUNS, { ...TWO_RUNS, lines: TWO_RUNS.lines.map((line) => line.replace('B', 'b')) })).toBe(false)
  })
})

describe('runLineNumber', () => {
  it('is the number beside the run’s first line: the old file’s for a removal, the new file’s for an addition', () => {
    const shifted = hunk([' a', '+x', '+y', ' b', '-c', ' d', '+e'], 10, 20)
    expect(runLineNumber(shifted, { start: 1, end: 3 })).toBe(21)
    expect(runLineNumber(shifted, { start: 4, end: 5 })).toBe(12)
    expect(runLineNumber(shifted, { start: 6, end: 7 })).toBe(25)
  })
})

describe('directionFrom', () => {
  it('stages a run not staged, and unstages a staged one', () => {
    expect(directionFrom('unstaged')).toBe('stage')
    expect(directionFrom('staged')).toBe('unstage')
  })
})

const change = (overrides: Partial<WorkingTreeChange>): WorkingTreeChange => ({
  path: 'a.txt',
  status: 'M',
  kind: 'file',
  untracked: false,
  staged: 'none',
  stagedHalf: null,
  unstagedHalf: { status: 'M' },
  conflicted: false,
  ...overrides,
})

describe('runActionFor', () => {
  it('stages a run from a file’s row not staged, and unstages one from its staged row', () => {
    const [staged, unstaged] = stagingRows([change({ staged: 'part', stagedHalf: { status: 'M' } })])
    expect(runActionFor(unstaged)).toBe('stage')
    expect(runActionFor(staged)).toBe('unstage')
  })

  it('offers nothing for no row, a conflicted file, a folder or a submodule', () => {
    expect(runActionFor(undefined)).toBeNull()
    const rows = stagingRows([
      change({ path: 'clash.txt', conflicted: true }),
      change({ path: 'docs/', kind: 'folder', untracked: true, unstagedHalf: { status: 'A' } }),
      change({ path: 'vendor/tokens', kind: 'submodule' }),
    ])
    expect(rows.map(runActionFor)).toEqual([null, null, null])
  })

  it('offers nothing for a half that can’t be moved at all, whatever else it is: changes inside a submodule', () => {
    const [, inside] = stagingRows([
      change({ path: 'libs/core', staged: 'part', stagedHalf: { status: 'M' }, unstagedHalf: { status: 'M', insideSubmodule: true } }),
    ])
    expect(inside).toMatchObject({ group: 'unstaged', insideSubmodule: true })
    // A file's kind, so that only the rule about moving a half keeps its buttons away.
    expect(runActionFor(inside)).toBeNull()
  })
})

describe('changeWithRuns', () => {
  it('answers the change a run may be moved out of', () => {
    const notStaged = change({})
    expect(changeWithRuns([change({ path: 'b.txt' }), notStaged], 'unstaged', 'a.txt')).toBe(notStaged)
  })

  it('refuses what both sources refuse, in their words', () => {
    expect(() => changeWithRuns([], 'unstaged', 'a.txt')).toThrow(noUncommittedChanges('a.txt'))
    expect(() => changeWithRuns([change({})], 'staged', 'a.txt')).toThrow(nothingToUnstage('a.txt'))
    expect(() => changeWithRuns([change({ unstagedHalf: null, stagedHalf: { status: 'M' } })], 'unstaged', 'a.txt')).toThrow(nothingToStage('a.txt'))
    expect(() => changeWithRuns([change({ conflicted: true })], 'unstaged', 'a.txt')).toThrow(conflictedRun('a.txt'))
    expect(() => changeWithRuns([change({ path: 'lib', kind: 'submodule' })], 'unstaged', 'lib')).toThrow(noRunsIn('lib'))
    expect(() => changeWithRuns([change({ path: 'out/', kind: 'folder' })], 'unstaged', 'out/')).toThrow(noRunsIn('out/'))
    const inside = change({ path: 'libs/core', kind: 'submodule', unstagedHalf: { status: 'M', insideSubmodule: true } })
    expect(() => changeWithRuns([inside], 'unstaged', 'libs/core')).toThrow(changesInsideSubmodule('libs/core'))
  })
})

describe('runIn', () => {
  const request = (lines: string[], run = { start: 1, end: 3 }) => ({ path: 'a.txt', hunk: hunk(lines), run })
  const other = hunk([' z', '-y'], 40, 41)

  it('finds the hunk by its starts and lines, and says whether the run is the diff’s only one', () => {
    expect(runIn([other, TWO_RUNS], request(TWO_RUNS.lines))).toEqual({ hunkIndex: 1, whole: false })
    expect(runIn([TWO_RUNS], request(TWO_RUNS.lines, { start: 4, end: 7 }))).toEqual({ hunkIndex: 0, whole: false })
    const single = hunk([' a', '-b', '+c'])
    expect(runIn([single], request(single.lines))).toEqual({ hunkIndex: 0, whole: true })
  })

  it('refuses a hunk the diff hasn’t now, and lines that aren’t exactly one of its runs', () => {
    expect(() => runIn([other], request(TWO_RUNS.lines))).toThrow(runChanged('a.txt'))
    expect(() => runIn([TWO_RUNS], request(TWO_RUNS.lines, { start: 1, end: 2 }))).toThrow(notARun('a.txt'))
    expect(() => runIn([TWO_RUNS], request(TWO_RUNS.lines, { start: 0, end: 3 }))).toThrow(notARun('a.txt'))
    expect(() => runIn([TWO_RUNS], request(TWO_RUNS.lines, { start: 1, end: 7 }))).toThrow(notARun('a.txt'))
  })
})

describe('the messages', () => {
  it('name the file', () => {
    expect(runStagedMessage('a.txt')).toBe('Staged a block of a.txt')
    expect(runUnstagedMessage('a.txt')).toBe('Unstaged a block of a.txt')
    expect(runChanged('a.txt')).toBe('a.txt has changed since its diff was shown: look at it again')
    expect(notARun('a.txt')).toBe('Those lines aren’t one block of a.txt’s changes')
    expect(conflictedRun('a.txt')).toBe('a.txt has conflicts: it is staged whole, once they are resolved')
    expect(noRunsIn('lib')).toBe('lib has no lines to stage on their own')
  })
})

describe('partialHunk', () => {
  it('stages one run: the other’s removals become context and its additions are left out', () => {
    expect(partialHunk(TWO_RUNS, only(4, 5, 6), 'stage')).toEqual({
      oldStart: 10,
      oldCount: 5,
      newStart: 10,
      newCount: 6,
      lines: [' a', ' b', ' c', '-d', '+D1', '+D2', ' e'],
    })
    expect(partialHunk(TWO_RUNS, only(1, 2), 'stage')).toEqual({
      oldStart: 10,
      oldCount: 5,
      newStart: 10,
      newCount: 5,
      lines: [' a', '-b', '+B', ' c', ' d', ' e'],
    })
  })

  it('unstages one run: the other’s additions become context and its removals are left out', () => {
    const staged = hunk(TWO_RUNS.lines, 10, 30)
    expect(partialHunk(staged, only(1, 2), 'unstage')).toEqual({
      oldStart: 30,
      oldCount: 6,
      newStart: 30,
      newCount: 6,
      lines: [' a', '-b', '+B', ' c', ' D1', ' D2', ' e'],
    })
  })

  it('gives a blank context line that came without its leading space one', () => {
    expect(partialHunk(hunk(['-a', '', '+b']), only(0), 'stage').lines).toEqual(['-a', ' '])
    expect(runLineNumber(hunk(['-a', '', '+b'], 5, 5), { start: 2, end: 3 })).toBe(6)
  })

  it('keeps every line as it came, a CR before the line feed included', () => {
    const crlf = hunk([' a\r', '-b\r', '+B\r', ' c\r', '-d\r', '+D\r'])
    expect(partialHunk(crlf, only(4, 5), 'stage').lines).toEqual([' a\r', ' b\r', ' c\r', '-d\r', '+D\r'])
  })

  it('keeps a note with its line, as context too, and leaves it out with a line left out', () => {
    const end = hunk([' a', '-b', '+B', ' c', '-d', NOTE, '+D', NOTE])
    expect(partialHunk(end, only(1, 2), 'stage').lines).toEqual([' a', '-b', '+B', ' c', ' d', NOTE])
    expect(partialHunk(end, only(4, 5, 6, 7), 'stage').lines).toEqual([' a', ' b', ' c', '-d', NOTE, '+D', NOTE])
    expect(partialHunk(end, only(1, 2), 'unstage').lines).toEqual([' a', '-b', '+B', ' c', ' D', NOTE])
  })

  it('gives a last line without a line feed one when a chosen line comes after it', () => {
    // The file ended 'b' with no line feed; only '+z' is chosen, which must come after it.
    const ending = hunk([' a', '-b', NOTE, '+z', '+w', NOTE], 1, 1)
    expect(partialHunk(ending, only(3), 'stage')).toEqual({
      oldStart: 1,
      oldCount: 2,
      newStart: 1,
      newCount: 3,
      lines: [' a', '-b', NOTE, '+b', '+z'],
    })
    // Unstaging: the index ends with 'b', and the chosen removal '-x' is put back after it.
    const reversed = hunk([' a', '-x', '+b', NOTE], 1, 1)
    expect(partialHunk(hunk([' a', '+b', NOTE, '-x'], 1, 1), only(3), 'unstage').lines).toEqual([' a', '-b', '-x', '+b', NOTE])
    expect(partialHunk(reversed, only(1), 'unstage').lines).toEqual([' a', '-x', ' b', NOTE])
  })

  it('counts a side with no lines from the line before, as git does', () => {
    expect(partialHunk(hunk(['+a', '+b'], 0, 1), only(0, 1), 'stage')).toEqual({ oldStart: 0, oldCount: 0, newStart: 1, newCount: 2, lines: ['+a', '+b'] })
    expect(partialHunk(hunk(['-a', '-b'], 1, 0), only(0, 1), 'stage')).toEqual({ oldStart: 1, oldCount: 2, newStart: 0, newCount: 0, lines: ['-a', '-b'] })
    expect(partialHunk(hunk(['+a', '+b'], 0, 1), only(0, 1), 'unstage')).toEqual({ oldStart: 0, oldCount: 0, newStart: 1, newCount: 2, lines: ['+a', '+b'] })
    expect(partialHunk(hunk(['-a', '+b'], 0, 5), only(0), 'unstage')).toEqual({ oldStart: 5, oldCount: 2, newStart: 5, newCount: 1, lines: ['-a', ' b'] })
  })
})

describe('the patch’s text', () => {
  it('writes the hunk’s header with its counts, then its lines', () => {
    expect(hunkText({ oldStart: 3, oldCount: 2, newStart: 3, newCount: 1, lines: [' a', '-b\r', NOTE] })).toBe(`@@ -3,2 +3,1 @@\n a\n-b\r\n${NOTE}\n`)
  })

  it('names the path on both sides, quoting it as git does only when git would', () => {
    expect(patchHeader('src/a b/naïve.txt')).toBe('diff --git a/src/a b/naïve.txt b/src/a b/naïve.txt\n--- a/src/a b/naïve.txt\n+++ b/src/a b/naïve.txt\n')
    expect(patchHeader('say "hi"\\\t.txt')).toBe(
      'diff --git "a/say \\"hi\\"\\\\\\t.txt" "b/say \\"hi\\"\\\\\\t.txt"\n--- "a/say \\"hi\\"\\\\\\t.txt"\n+++ "b/say \\"hi\\"\\\\\\t.txt"\n',
    )
    expect(patchHeader('\x07\b\n\v\f\r\x01\x7f')).toContain('"a/\\a\\b\\n\\v\\f\\r\\001\\177"')
  })
})
