import type { Hunk } from '@/types/git'

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/
/** git's "\ No newline at end of file", about the line before it: no line of either file. */
const NOTE = '\\'

/** A hunk being read, with how many lines of each side its header says are still to come. */
interface OpenHunk {
  hunk: Hunk
  oldLeft: number
  newLeft: number
}

/**
 * Reads `git diff` output into hunks. File headers (`diff --git`, `---`, `+++`, `index`,
 * `Binary files ... differ`) are skipped, so a binary file has no hunks. A line's CR before git's line feed
 * (a CRLF file) is dropped, unless `exact`: a patch made from the hunks must give git back the bytes it read.
 *
 * A hunk ends when its header's counts are used up (a note after its last line still belongs to it), not at the
 * first line that looks like no hunk's: under `diff.suppressBlankEmpty` git writes a blank context line as an empty
 * line, which is kept as one (`''`), and the hunk goes on after it.
 */
export function parseUnifiedDiff(text: string, { exact = false }: { exact?: boolean } = {}): Hunk[] {
  const hunks: Hunk[] = []
  let open: OpenHunk | null = null
  for (const rawLine of text.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    const header = HUNK_HEADER.exec(line)
    if (header) {
      open = opened(header)
      hunks.push(open.hunk)
    } else if (open && takes(open, line)) {
      open.hunk.lines.push(exact ? rawLine : line)
    } else {
      // A file header or the trailing newline: whatever follows belongs to no hunk until the next @@.
      open = null
    }
  }
  return hunks
}

/** A side's count is 1 when the header leaves it out (`@@ -20 +21 @@`). */
function opened(header: RegExpExecArray): OpenHunk {
  // Every group but the counts takes part in a match; the context is '' when the header has none.
  const hunk = { oldStart: Number(header[1]), newStart: Number(header[3]), context: header[5]!, lines: [] }
  return { hunk, oldLeft: Number(header[2] ?? 1), newLeft: Number(header[4] ?? 1) }
}

/** Whether the line is the hunk's, counting it off the sides it is a line of. */
function takes(open: OpenHunk, line: string): boolean {
  const sign = line[0]
  if (sign === NOTE) return true
  const onOld = sign === '-' || sign === ' ' || line === ''
  const onNew = sign === '+' || sign === ' ' || line === ''
  if (!onOld && !onNew) return false
  if ((onOld && open.oldLeft === 0) || (onNew && open.newLeft === 0)) return false
  if (onOld) open.oldLeft--
  if (onNew) open.newLeft--
  return true
}
