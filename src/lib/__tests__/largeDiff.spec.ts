import { describe, expect, it } from 'vitest'
import type { Hunk } from '@/types/git'
import {
  DIFF_TOO_LARGE,
  LARGE_DIFF_BYTES,
  LARGE_DIFF_LINES,
  LONG_LINE_CHARS,
  cutLine,
  diffSize,
  isDiffTooLarge,
  isLargeDiff,
  largeDiffSummary,
  sizeLabel,
  wholeLineLabel,
} from '../largeDiff'

function hunk(lines: string[]): Hunk {
  return { oldStart: 1, newStart: 1, context: '', lines }
}

/** A hunk of `count` lines, each `marker` followed by `text`. */
function lines(count: number, marker: string, text = 'x'): string[] {
  return Array.from({ length: count }, () => marker + text)
}

describe('diffSize', () => {
  it('counts the lines added and removed across every hunk, and leaves context and notes out', () => {
    const hunks = [hunk([' keep', '-old', '+new', '+more']), hunk(['-gone', '\\ No newline at end of file'])]
    expect(diffSize(hunks)).toMatchObject({ added: 2, removed: 2 })
  })

  it('measures the text of every line, a newline each', () => {
    // ' keep' + '\n' is six characters, '-old' + '\n' five.
    expect(diffSize([hunk([' keep', '-old'])]).bytes).toBe(11)
  })

  it('is nothing for no hunks', () => {
    expect(diffSize([])).toEqual({ added: 0, removed: 0, bytes: 0 })
  })
})

describe('isLargeDiff', () => {
  it('is large with more than 2,000 changed lines, counting both sides', () => {
    expect(isLargeDiff({ added: 1000, removed: 1000, bytes: 0 })).toBe(false)
    expect(isLargeDiff({ added: 1000, removed: LARGE_DIFF_LINES - 999, bytes: 0 })).toBe(true)
  })

  it('is large over 1 MB, however few its lines', () => {
    expect(isLargeDiff({ added: 1, removed: 1, bytes: LARGE_DIFF_BYTES })).toBe(false)
    expect(isLargeDiff({ added: 1, removed: 1, bytes: LARGE_DIFF_BYTES + 1 })).toBe(true)
  })

  it('agrees with diffSize on a real diff just over the line limit', () => {
    expect(isLargeDiff(diffSize([hunk(lines(LARGE_DIFF_LINES, '+'))]))).toBe(false)
    expect(isLargeDiff(diffSize([hunk(lines(LARGE_DIFF_LINES + 1, '+'))]))).toBe(true)
  })
})

describe('sizeLabel', () => {
  it('gives bytes, KB or MB, whichever reads best', () => {
    expect(sizeLabel(900)).toBe('900 bytes')
    expect(sizeLabel(1)).toBe('1 byte')
    expect(sizeLabel(812 * 1024)).toBe('812 KB')
    expect(sizeLabel(4.2 * 1024 * 1024)).toBe('4.2 MB')
    expect(sizeLabel(64 * 1024 * 1024)).toBe('64 MB')
  })
})

describe('largeDiffSummary', () => {
  it('says how many lines were added and removed, and how big the diff is', () => {
    expect(largeDiffSummary({ added: 3412, removed: 1208, bytes: 4.2 * 1024 * 1024 })).toBe(
      '3,412 lines added and 1,208 removed (4.2 MB)',
    )
  })

  it('says a single line in the singular', () => {
    expect(largeDiffSummary({ added: 1, removed: 0, bytes: 2 * 1024 * 1024 })).toBe('1 line added and 0 removed (2 MB)')
  })
})

describe('cutLine', () => {
  it('leaves a line of up to 2,000 characters whole', () => {
    const text = 'a'.repeat(LONG_LINE_CHARS)
    expect(cutLine(text)).toEqual({ shown: text, hidden: 0 })
  })

  it('cuts a longer line at 2,000 characters and counts what it hid', () => {
    const { shown, hidden } = cutLine('a'.repeat(LONG_LINE_CHARS + 500))
    expect(shown).toHaveLength(LONG_LINE_CHARS)
    expect(hidden).toBe(500)
  })

  it('never splits a character that takes two code units', () => {
    // An emoji is a surrogate pair: cut between its halves, it would show as a broken character.
    const text = 'a'.repeat(LONG_LINE_CHARS - 1) + '😀' + 'tail'
    const { shown, hidden } = cutLine(text)
    expect(shown).toBe('a'.repeat(LONG_LINE_CHARS - 1))
    expect(shown.length + hidden).toBe(text.length)
  })
})

describe('wholeLineLabel', () => {
  it('names the whole line’s length', () => {
    expect(wholeLineLabel(48213)).toBe('Show all 48,213 characters')
  })
})

describe('isDiffTooLarge', () => {
  it('knows the refusal by its message, which is all that crosses IPC', () => {
    expect(isDiffTooLarge(new Error(DIFF_TOO_LARGE))).toBe(true)
    expect(isDiffTooLarge(new Error('fatal: bad object'))).toBe(false)
    expect(isDiffTooLarge(DIFF_TOO_LARGE)).toBe(true)
  })

  it('says how large git’s output may be', () => {
    expect(DIFF_TOO_LARGE).toBe('This diff is too large to show: git’s output for it is over 64 MB')
  })
})
