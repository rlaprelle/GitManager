import type { Hunk } from '@/types/git'
import { errorMessage } from './errorMessage'
import { countLabel } from './format'

// What a diff too large to draw at once becomes. Drawing tens of thousands of rows, or one line of a few
// megabytes, holds the window up for seconds: such a diff is summarised until the user asks for it, and
// a line past LONG_LINE_CHARS is cut short until they ask for it whole. The rules apply to whatever diff
// the panel shows (a commit's file, a comparison), whichever data source sent it.

/** A diff with more changed lines than this is summarised. */
export const LARGE_DIFF_LINES = 2000

/** A diff whose text is larger than this is summarised, however few its lines (minified code). */
export const LARGE_DIFF_BYTES = 1024 * 1024

/** A line longer than this is cut short, with a way to show it whole. */
export const LONG_LINE_CHARS = 2000

/** The most git may write in answer to one command; past it, git is stopped and nothing is shown. */
export const MAX_GIT_OUTPUT_BYTES = 64 * 1024 * 1024

/** A diff git's answer for is larger than MAX_GIT_OUTPUT_BYTES: the data source refuses it with this. */
export const DIFF_TOO_LARGE = `This diff is too large to show: git’s output for it is over ${sizeLabel(MAX_GIT_OUTPUT_BYTES)}`

/** How big a diff is: its changed lines and the size of its text. */
export interface DiffSize {
  added: number
  removed: number
  /** Characters, a newline for each line: bytes for ASCII text, and near enough for the rest. */
  bytes: number
}

export function diffSize(hunks: Hunk[]): DiffSize {
  const size: DiffSize = { added: 0, removed: 0, bytes: 0 }
  for (const { lines } of hunks) {
    for (const line of lines) {
      if (line.startsWith('+')) size.added++
      else if (line.startsWith('-')) size.removed++
      // As git wrote it: the marker, the text and the newline.
      size.bytes += line.length + 1
    }
  }
  return size
}

export function isLargeDiff({ added, removed, bytes }: DiffSize): boolean {
  return added + removed > LARGE_DIFF_LINES || bytes > LARGE_DIFF_BYTES
}

/** '900 bytes', '812 KB', '4.2 MB'. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} ${bytes === 1 ? 'byte' : 'bytes'}`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`
}

/** '3,412 lines added and 1,208 removed (4.2 MB)'. */
export function largeDiffSummary({ added, removed, bytes }: DiffSize): string {
  const lines = added === 1 ? 'line' : 'lines'
  return `${countLabel(added)} ${lines} added and ${countLabel(removed)} removed (${sizeLabel(bytes)})`
}

/** A line as far as it is shown, and how many characters were left off the end of it. */
export interface CutLine {
  shown: string
  hidden: number
}

export function cutLine(text: string): CutLine {
  if (text.length <= LONG_LINE_CHARS) return { shown: text, hidden: 0 }
  // A character outside the Basic Multilingual Plane is two code units: never cut between them.
  const end = isHighSurrogate(text.charCodeAt(LONG_LINE_CHARS - 1)) ? LONG_LINE_CHARS - 1 : LONG_LINE_CHARS
  return { shown: text.slice(0, end), hidden: text.length - end }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/** The button that shows a cut line whole: 'Show all 48,213 characters'. */
export function wholeLineLabel(length: number): string {
  return `Show all ${countLabel(length)} characters`
}

/** Whether a failure is DIFF_TOO_LARGE. Only the message crosses IPC, so it is known by that. */
export function isDiffTooLarge(error: unknown): boolean {
  return errorMessage(error) === DIFF_TOO_LARGE
}
