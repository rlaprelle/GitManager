import { describe, expect, it } from 'vitest'
import { changeRuns, partialHunk } from '@/lib/partialStaging'
import { applyPatchHunk, hunksBetween } from '../mockFileTexts'

const NOTE = '\\ No newline at end of file'

/** `count` numbered lines, each ended with a line feed. */
const numbered = (count: number, change: (line: string, index: number) => string[] = (line) => [line]) =>
  Array.from({ length: count }, (_, i) => `line ${i + 1}`)
    .flatMap(change)
    .map((line) => `${line}\n`)
    .join('')

describe('hunksBetween', () => {
  it('has no hunks for the same text', () => {
    expect(hunksBetween('a\nb\n', 'a\nb\n')).toEqual([])
  })

  it('gives a change three lines of context on each side, as git does', () => {
    expect(hunksBetween(numbered(10), numbered(10, (line, i) => (i === 4 ? ['line five'] : [line])))).toEqual([
      { oldStart: 2, newStart: 2, context: 'line 1', lines: [' line 2', ' line 3', ' line 4', '-line 5', '+line five', ' line 6', ' line 7', ' line 8'] },
    ])
  })

  it('puts changes six lines apart in one hunk, and seven apart in two', () => {
    const sixApart = numbered(20, (line, i) => (i === 2 || i === 9 ? [`${line}!`] : [line]))
    expect(hunksBetween(numbered(20), sixApart)).toHaveLength(1)
    const sevenApart = numbered(20, (line, i) => (i === 2 || i === 10 ? [`${line}!`] : [line]))
    const hunks = hunksBetween(numbered(20), sevenApart)
    expect(hunks.map(({ oldStart, newStart }) => [oldStart, newStart])).toEqual([
      [1, 1],
      [8, 8],
    ])
  })

  it('counts lines added or removed before a hunk into its new start', () => {
    const added = numbered(20, (line, i) => (i === 0 ? ['line 0', line] : i === 15 ? [] : [line]))
    expect(hunksBetween(numbered(20), added).map(({ oldStart, newStart }) => [oldStart, newStart])).toEqual([
      [1, 1],
      [13, 14],
    ])
  })

  it('writes a note after a line with no line feed', () => {
    expect(hunksBetween('a\nb', 'a\nc\n')).toEqual([{ oldStart: 1, newStart: 1, context: '', lines: [' a', '-b', NOTE, '+c'] }])
  })

  it('starts a side with no lines from line 0', () => {
    expect(hunksBetween('', 'a\n')).toEqual([{ oldStart: 0, newStart: 1, context: '', lines: ['+a'] }])
    expect(hunksBetween('a\n', '')).toEqual([{ oldStart: 1, newStart: 0, context: '', lines: ['-a'] }])
  })

  it('names the last line above a hunk that starts with a letter, _ or $, as git’s default funcname does', () => {
    const code = ['function run() {', '  one', '  two', '  three', '  four', '  five', '}', ''].join('\n')
    expect(hunksBetween(code, code.replace('five', '5'))[0]!.context).toBe('function run() {')
    expect(hunksBetween(code, code.replace('one', '1'))[0]!.context).toBe('')
  })
})

describe('applyPatchHunk', () => {
  const before = numbered(20)
  const after = numbered(20, (line, i) => (i === 2 ? ['line three'] : i === 4 ? ['line five', 'and a half'] : [line]))
  const [hunk] = hunksBetween(before, after)

  it('stages one run, applying its patch forwards', () => {
    const second = changeRuns(hunk!)[1]!
    const patch = partialHunk(hunk!, (index) => index >= second.start && index < second.end, 'stage')
    expect(applyPatchHunk(before, patch, 'stage')).toBe(numbered(20, (line, i) => (i === 4 ? ['line five', 'and a half'] : [line])))
  })

  it('unstages one run, applying its patch backwards', () => {
    const first = changeRuns(hunk!)[0]!
    const patch = partialHunk(hunk!, (index) => index >= first.start && index < first.end, 'unstage')
    expect(applyPatchHunk(after, patch, 'unstage')).toBe(numbered(20, (line, i) => (i === 4 ? ['line five', 'and a half'] : [line])))
  })

  it('takes a line’s line feed away, or gives it one, as the note says', () => {
    const [ending] = hunksBetween('a\nb\n', 'a\nB')
    const all = () => true
    expect(applyPatchHunk('a\nb\n', partialHunk(ending!, all, 'stage'), 'stage')).toBe('a\nB')
    expect(applyPatchHunk('a\nB', partialHunk(ending!, all, 'unstage'), 'unstage')).toBe('a\nb\n')
  })

  it('adds to an empty text', () => {
    const [created] = hunksBetween('', 'a\nb\n')
    expect(applyPatchHunk('', partialHunk(created!, () => true, 'stage'), 'stage')).toBe('a\nb\n')
  })

  it('refuses a text that hasn’t the lines the patch starts from', () => {
    const patch = partialHunk(hunk!, () => true, 'stage')
    expect(() => applyPatchHunk(after, patch, 'stage')).toThrow('The patch doesn’t apply')
    expect(() => applyPatchHunk('line 1\n', patch, 'stage')).toThrow('The patch doesn’t apply')
  })
})
