import type { Hunk } from '@/types/git'
import { diffLines, lineText, splitLines } from '@/lib/mergeChunks'
import type { PatchDirection, PatchHunk } from '@/lib/partialStaging'

// The mock's stand-ins for the two things git does with a text file's versions that staging part of one needs: the
// diff between two of them, in hunks as git writes them, and applying a patch of one hunk to one. The sample texts
// end their lines with LF: a line's text is what is between its sign and its line feed.

/** Lines of context around a change, and how near two changes must be to share a hunk: git's own figures. */
const CONTEXT_LINES = 3

const NO_NEWLINE = '\\ No newline at end of file'

/** One step of turning one text into the other: a line kept, removed or added, and where each text was before it. */
interface Step {
  sign: ' ' | '-' | '+'
  line: string
  a: number
  b: number
}

/**
 * Git's diff of two texts: Myers' diff of their lines, each change with up to three lines of context around it, and
 * changes no more than six lines apart in one hunk. A hunk's context is the last line above it that starts with a
 * letter, `_` or `$`, as git's default funcname rule picks it.
 */
export function hunksBetween(from: string, to: string): Hunk[] {
  const a = splitLines(from)
  const steps = stepsBetween(a, splitLines(to))
  const changed = steps.flatMap((step, index) => (step.sign === ' ' ? [] : [index]))
  const hunks: { first: number; last: number }[] = []
  for (const index of changed) {
    const last = hunks.at(-1)
    if (last && index - last.last - 1 <= 2 * CONTEXT_LINES) last.last = index
    else hunks.push({ first: index, last: index })
  }
  return hunks.map(({ first, last }) => hunkOf(a, steps.slice(Math.max(first - CONTEXT_LINES, 0), last + CONTEXT_LINES + 1)))
}

function stepsBetween(a: string[], b: string[]): Step[] {
  const steps: Step[] = []
  let i = 0
  let j = 0
  const keepUntil = (end: number) => {
    while (i < end) steps.push({ sign: ' ', line: a[i]!, a: i++, b: j++ })
  }
  for (const change of diffLines(a, b)) {
    keepUntil(change.baseStart)
    while (i < change.baseEnd) steps.push({ sign: '-', line: a[i]!, a: i++, b: j })
    while (j < change.sideEnd) steps.push({ sign: '+', line: b[j]!, a: i, b: j++ })
  }
  keepUntil(a.length)
  return steps
}

function hunkOf(a: string[], steps: Step[]): Hunk {
  const first = steps[0]!
  const hasOld = steps.some((step) => step.sign !== '+')
  const hasNew = steps.some((step) => step.sign !== '-')
  return {
    oldStart: hasOld ? first.a + 1 : first.a,
    newStart: hasNew ? first.b + 1 : first.b,
    context: funcnameAbove(a, first.a),
    lines: steps.flatMap(({ sign, line }) => (line.endsWith('\n') ? [sign + lineText(line)] : [sign + line, NO_NEWLINE])),
  }
}

function funcnameAbove(lines: string[], start: number): string {
  for (let index = start - 1; index >= 0; index--) {
    if (/^[A-Za-z_$]/.test(lines[index]!)) return lineText(lines[index]!)
  }
  return ''
}

/**
 * The text with the patch applied, as `git apply` would (`stage`: forwards, to its old side; `unstage`: backwards,
 * to its new side). Throws when the text hasn't the lines the patch starts from, where it says.
 */
export function applyPatchHunk(text: string, patch: PatchHunk, direction: PatchDirection): string {
  const [from, to] = direction === 'stage' ? ['-', '+'] : ['+', '-']
  const lines = splitLines(text)
  const fileLines = patch.lines.flatMap((line, index) => {
    if (line[0] === '\\') return []
    const ending = patch.lines[index + 1]?.[0] === '\\' ? '' : '\n'
    return [{ sign: line[0]!, text: line.slice(1) + ending }]
  })
  const before = fileLines.filter(({ sign }) => sign !== to).map(({ text: line }) => line)
  const after = fileLines.filter(({ sign }) => sign !== from).map(({ text: line }) => line)
  const [start, count] = direction === 'stage' ? [patch.oldStart, patch.oldCount] : [patch.newStart, patch.newCount]
  const at = count > 0 ? start - 1 : start
  const found = lines.slice(at, at + before.length)
  if (found.length !== before.length || found.some((line, index) => line !== before[index])) throw new Error('The patch doesn’t apply')
  return [...lines.slice(0, at), ...after, ...lines.slice(at + before.length)].join('')
}
