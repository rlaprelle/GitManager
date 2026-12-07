import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '../parseDiff'

// Real `git diff-tree -p` output, headers included.
const MODIFIED = [
  'diff --git a/app.yml b/app.yml',
  'index 3b18e51..a1c2d3e 100644',
  '--- a/app.yml',
  '+++ b/app.yml',
  '@@ -1,3 +1,4 @@ server:',
  '   port: 8080',
  '-  host: localhost',
  '+  host: 0.0.0.0',
  '+  timeout: 30s',
  '   debug: false',
  '@@ -20 +21 @@',
  '-old',
  '+new',
  '',
].join('\n')

describe('parseUnifiedDiff', () => {
  it('reads each hunk’s start lines, function context and prefixed lines, skipping the headers', () => {
    expect(parseUnifiedDiff(MODIFIED)).toEqual([
      {
        oldStart: 1,
        newStart: 1,
        context: 'server:',
        lines: ['   port: 8080', '-  host: localhost', '+  host: 0.0.0.0', '+  timeout: 30s', '   debug: false'],
      },
      { oldStart: 20, newStart: 21, context: '', lines: ['-old', '+new'] },
    ])
  })

  it('reads an added file as starting at line 0 of the old side', () => {
    const added = ['diff --git a/n.txt b/n.txt', 'new file mode 100644', '--- /dev/null', '+++ b/n.txt', '@@ -0,0 +1,2 @@', '+one', '+two', ''].join('\n')
    expect(parseUnifiedDiff(added)).toEqual([{ oldStart: 0, newStart: 1, context: '', lines: ['+one', '+two'] }])
  })

  it('keeps git’s "No newline at end of file" note with the hunk', () => {
    const text = ['@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file', ''].join('\n')
    expect(parseUnifiedDiff(text)[0]!.lines).toEqual(['-a', '\\ No newline at end of file', '+b', '\\ No newline at end of file'])
  })

  it('drops the carriage return of Windows line endings', () => {
    expect(parseUnifiedDiff('@@ -1 +1 @@\r\n-a\r\n+b\r\n')[0]!.lines).toEqual(['-a', '+b'])
  })

  it('keeps each line’s carriage return when asked for the lines exactly, still reading a header that has one', () => {
    expect(parseUnifiedDiff('@@ -1 +1 @@ main() {\r\n-a\r\n+b\n', { exact: true })).toEqual([
      { oldStart: 1, newStart: 1, context: 'main() {', lines: ['-a\r', '+b'] },
    ])
  })

  // git writes a blank context line as an empty line under diff.suppressBlankEmpty, which plumbing reads too.
  it('reads an empty line inside a hunk as a blank context line, and keeps the rest of the hunk', () => {
    const text = ['@@ -1,6 +1,6 @@', '-a', '+A', '', ' b', ' c', ' d', '-e', '+E', ''].join('\n')
    expect(parseUnifiedDiff(text)).toEqual([{ oldStart: 1, newStart: 1, context: '', lines: ['-a', '+A', '', ' b', ' c', ' d', '-e', '+E'] }])
    expect(parseUnifiedDiff(text, { exact: true })[0]!.lines).toEqual(['-a', '+A', '', ' b', ' c', ' d', '-e', '+E'])
  })

  it('ends a hunk by its header’s counts, taking a note after its last line but not the empty line after it', () => {
    const text = ['@@ -3,2 +3 @@ f()', '', '-gone', '\\ No newline at end of file', '', 'diff --git a/x b/x', ''].join('\n')
    expect(parseUnifiedDiff(text)).toEqual([{ oldStart: 3, newStart: 3, context: 'f()', lines: ['', '-gone', '\\ No newline at end of file'] }])
    // Counts left over at a line no hunk can hold: the hunk ends there, as git never writes one short.
    expect(parseUnifiedDiff(['@@ -1,3 +1,3 @@', ' a', 'index 1..2', ' b', ''].join('\n'))[0]!.lines).toEqual([' a'])
  })

  it('has no hunks for a binary file', () => {
    const binary = ['diff --git a/logo.png b/logo.png', 'index e69de29..0f1e2d3 100644', 'Binary files a/logo.png and b/logo.png differ', ''].join('\n')
    expect(parseUnifiedDiff(binary)).toEqual([])
  })

  it('does not mistake the next file’s --- header for a removed line', () => {
    const twoFiles = MODIFIED + ['diff --git a/b.txt b/b.txt', '--- a/b.txt', '+++ b/b.txt', '@@ -1 +1 @@', '-x', '+y', ''].join('\n')
    const hunks = parseUnifiedDiff(twoFiles)
    expect(hunks).toHaveLength(3)
    expect(hunks[1]!.lines).toEqual(['-old', '+new'])
  })
})
