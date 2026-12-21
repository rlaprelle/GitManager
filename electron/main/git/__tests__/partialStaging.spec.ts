// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Hunk, StagingGroup } from '../../../../src/types/git'
import { changeRuns, hunkText, notARun, noRunsIn, partialHunk, patchHeader, runChanged } from '../../../../src/lib/partialStaging'
import { nothingToStage } from '../../../../src/lib/staging'
import { noUncommittedChanges } from '../../../../src/lib/workingTree'
import { runGit, runGitBytes } from '../host/runGit'
import { createScratchRepository, createWorkingTreeRepository, gitInFixture } from './fixtures'
import { fixtures, sourceFor, useRealGit } from './realGit'

// Staging and unstaging one run of a file's changes on real git: the patch `partialStaging.ts` builds, applied with
// `git apply --cached`, must leave the index exactly as git would have it, whatever the file's line endings, encoding,
// last line or name. The contract's rules for runs run in GitCliDataSource.contractChanges.spec.ts.
useRealGit()

let repositories = 0

const numbered = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`)

/** Twenty lines; changed, the first hunk holds two runs (line 3, and line 5 with one added), the second one (line 18 gone). */
const BEFORE = numbered(20)
const AFTER = BEFORE.flatMap((line, i) => {
  if (i === 2) return ['line three']
  if (i === 4) return ['line five', 'line five and a half']
  return i === 17 ? [] : [line]
})

const text = (lines: string[], ending = '\n') => lines.map((line) => `${line}${ending}`).join('')

/** A repository with `files` committed, then each of `changed` written over its file, nothing staged. */
async function repository(files: Record<string, string | Buffer>, changed: Record<string, string | Buffer> = {}) {
  const folder = await createScratchRepository(fixtures, `runs-${++repositories}`)
  for (const [path, content] of Object.entries(files)) await write(folder, path, content)
  await gitInFixture(fixtures, folder, 'add', '--all')
  await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'The files')
  for (const [path, content] of Object.entries(changed)) await write(folder, path, content)
  return { folder, source: sourceFor({ id: 'runs', path: folder }) }
}

async function write(folder: string, path: string, content: string | Buffer): Promise<void> {
  await mkdir(dirname(join(folder, path)), { recursive: true })
  await writeFile(join(folder, path), content)
}

/** The index's version of a file, as bytes. */
const indexed = (folder: string, path: string) => runGitBytes(folder, ['show', `:${path}`])

async function hunksOf(source: ReturnType<typeof sourceFor>, path: string, group: StagingGroup): Promise<Hunk[]> {
  const diff = await source.getWorkingTreeDiff('runs', path, group)
  if (diff.kind !== 'hunks') throw new Error(`${path} has no lines`)
  return diff.hunks
}

/** The `n`th run of the diff as it is now, as the diff area would name it. */
async function nthRun(source: ReturnType<typeof sourceFor>, path: string, group: StagingGroup, n: number) {
  const runs = (await hunksOf(source, path, group)).flatMap((hunk) => changeRuns(hunk).map((run) => ({ path, hunk, run })))
  const run = runs[n]
  if (!run) throw new Error(`${path} has no run ${n} ${group}`)
  return run
}

describe('GitCliDataSource staging one run at a time', () => {
  it('stages one run of a hunk that holds two, leaving the rest of the file as the index had it', async () => {
    const { folder, source } = await repository({ 'notes.txt': text(BEFORE) }, { 'notes.txt': text(AFTER) })
    expect(await source.stageRun('runs', await nthRun(source, 'notes.txt', 'unstaged', 1))).toEqual({ message: 'Staged a block of notes.txt' })
    const fifthOnly = BEFORE.flatMap((line, i) => (i === 4 ? ['line five', 'line five and a half'] : [line]))
    expect((await indexed(folder, 'notes.txt')).toString()).toBe(text(fifthOnly))
    expect((await source.getWorkingTreeFiles('runs'))[0]).toMatchObject({ path: 'notes.txt', staged: 'part' })
    expect((await hunksOf(source, 'notes.txt', 'unstaged')).flatMap(changeRuns)).toHaveLength(2)
  })

  it('stages every run one by one, ending with the file staged whole, and unstages them back', async () => {
    const { folder, source } = await repository({ 'notes.txt': text(BEFORE) }, { 'notes.txt': text(AFTER) })
    for (const n of [2, 0, 0]) await source.stageRun('runs', await nthRun(source, 'notes.txt', 'unstaged', n))
    expect((await indexed(folder, 'notes.txt')).toString()).toBe(text(AFTER))
    expect((await source.getWorkingTreeFiles('runs'))[0]).toMatchObject({ staged: 'all', unstagedHalf: null })
    expect(await source.unstageRun('runs', await nthRun(source, 'notes.txt', 'staged', 1))).toEqual({ message: 'Unstaged a block of notes.txt' })
    const withoutFifth = AFTER.flatMap((line) => (line === 'line five' ? ['line 5'] : line === 'line five and a half' ? [] : [line]))
    expect((await indexed(folder, 'notes.txt')).toString()).toBe(text(withoutFifth))
    for (const n of [1, 0]) await source.unstageRun('runs', await nthRun(source, 'notes.txt', 'staged', n))
    expect((await indexed(folder, 'notes.txt')).toString()).toBe(text(BEFORE))
    expect((await source.getWorkingTreeFiles('runs'))[0]).toMatchObject({ staged: 'none', stagedHalf: null })
  })

  // Under diff.suppressBlankEmpty, git writes a blank context line as an empty line. Read as the hunk's end, it would
  // hide the run after it, and the run before it, then the diff's only one, would stage the whole file. runGit pins
  // the setting off, and the parser reads an empty line as blank context too: either keeps this one passing.
  it('stages only the run after a blank line, which the diff shows, with diff.suppressBlankEmpty in the repository’s config', async () => {
    const { folder, source } = await repository({ 'blank.txt': text(['a', '', 'b', 'e']) }, { 'blank.txt': text(['A', '', 'b', 'E']) })
    await gitInFixture(fixtures, folder, 'config', 'diff.suppressBlankEmpty', 'true')
    const [hunk, ...none] = await hunksOf(source, 'blank.txt', 'unstaged')
    expect(none).toEqual([])
    expect(changeRuns(hunk!)).toEqual([
      { start: 0, end: 2 },
      { start: 4, end: 6 },
    ])
    await source.stageRun('runs', await nthRun(source, 'blank.txt', 'unstaged', 1))
    expect((await indexed(folder, 'blank.txt')).toString()).toBe(text(['a', '', 'b', 'E']))
    await source.stageRun('runs', await nthRun(source, 'blank.txt', 'unstaged', 0))
    expect((await indexed(folder, 'blank.txt')).toString()).toBe(text(['A', '', 'b', 'E']))
  })

  it('keeps CRLF line endings byte for byte', async () => {
    const { folder, source } = await repository({ 'crlf.txt': text(BEFORE, '\r\n') }, { 'crlf.txt': text(AFTER, '\r\n') })
    await source.stageRun('runs', await nthRun(source, 'crlf.txt', 'unstaged', 0))
    const thirdOnly = BEFORE.map((line, i) => (i === 2 ? 'line three' : line))
    expect((await indexed(folder, 'crlf.txt')).toString()).toBe(text(thirdOnly, '\r\n'))
  })

  it('keeps a text that isn’t UTF-8 byte for byte', async () => {
    const latin1 = (lines: string[]) => Buffer.from(text(lines), 'latin1')
    const before = BEFORE.map((line) => `${line} café`)
    const after = AFTER.map((line) => `${line} café`)
    const { folder, source } = await repository({ 'latin1.txt': latin1(before) }, { 'latin1.txt': latin1(after) })
    await source.stageRun('runs', await nthRun(source, 'latin1.txt', 'unstaged', 2))
    expect(await indexed(folder, 'latin1.txt')).toEqual(latin1(before.filter((_, i) => i !== 17)))
  })

  it('stages and unstages a last line’s line feed with its run, and nothing else', async () => {
    const before = numbered(12).join('\n')
    const after = numbered(12).map((line, i) => (i === 1 ? 'line two' : i === 11 ? 'line twelve\n' : line)).join('\n')
    const { folder, source } = await repository({ 'end.txt': before }, { 'end.txt': after })
    await source.stageRun('runs', await nthRun(source, 'end.txt', 'unstaged', 1))
    expect((await indexed(folder, 'end.txt')).toString()).toBe(numbered(12).map((line, i) => (i === 11 ? 'line twelve\n' : line)).join('\n'))
    await source.stageRun('runs', await nthRun(source, 'end.txt', 'unstaged', 0))
    expect((await indexed(folder, 'end.txt')).toString()).toBe(after)
    await source.unstageRun('runs', await nthRun(source, 'end.txt', 'staged', 1))
    expect((await indexed(folder, 'end.txt')).toString()).toBe(numbered(12).map((line, i) => (i === 1 ? 'line two' : line)).join('\n'))
  })

  it('names a file with spaces and letters beyond ASCII as git reads it', async () => {
    const path = 'a folder/naïve notes.txt'
    const { folder, source } = await repository({ [path]: text(BEFORE) }, { [path]: text(AFTER) })
    await source.stageRun('runs', await nthRun(source, path, 'unstaged', 0))
    expect((await indexed(folder, path)).toString()).toBe(text(BEFORE.map((line, i) => (i === 2 ? 'line three' : line))))
  })

  it('stages lines with trailing spaces, whatever the user’s apply.whitespace says', async () => {
    const after = BEFORE.map((line, i) => (i === 2 || i === 17 ? `${line}   ` : line))
    const { folder, source } = await repository({ 'spaces.txt': text(BEFORE) }, { 'spaces.txt': text(after) })
    await gitInFixture(fixtures, folder, 'config', 'apply.whitespace', 'error')
    await source.stageRun('runs', await nthRun(source, 'spaces.txt', 'unstaged', 0))
    expect((await indexed(folder, 'spaces.txt')).toString()).toBe(text(BEFORE.map((line, i) => (i === 2 ? `${line}   ` : line))))
  })

  it('unstages a run of a staged move, which stays a move', async () => {
    const { folder, source } = await repository({ 'old.txt': text(BEFORE) })
    await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'new.txt')
    await write(folder, 'new.txt', text(AFTER))
    await gitInFixture(fixtures, folder, 'add', 'new.txt')
    await source.unstageRun('runs', await nthRun(source, 'new.txt', 'staged', 0))
    expect((await indexed(folder, 'new.txt')).toString()).toBe(text(AFTER.map((line) => (line === 'line three' ? 'line 3' : line))))
    expect((await source.getWorkingTreeFiles('runs'))[0]).toMatchObject({ path: 'new.txt', staged: 'part', stagedHalf: { status: 'R', oldPath: 'old.txt' } })
  })

  it('stages and unstages a file’s only run as the whole path: a deletion stays a deletion', async () => {
    const { folder, source } = await repository({ 'gone.txt': text(numbered(3)) })
    await rm(join(folder, 'gone.txt'))
    await source.stageRun('runs', await nthRun(source, 'gone.txt', 'unstaged', 0))
    expect((await source.getWorkingTreeFiles('runs'))[0]).toMatchObject({ path: 'gone.txt', staged: 'all', stagedHalf: { status: 'D' } })
    await source.unstageRun('runs', await nthRun(source, 'gone.txt', 'staged', 0))
    expect((await source.getWorkingTreeFiles('runs'))[0]).toMatchObject({ path: 'gone.txt', staged: 'none', unstagedHalf: { status: 'D' } })
  })

  it('refuses, staging nothing, a hunk the file no longer has, lines that aren’t a run, and what has no runs', async () => {
    const { folder, source } = await repository({ 'notes.txt': text(BEFORE) }, { 'notes.txt': text(AFTER) })
    const shown = await nthRun(source, 'notes.txt', 'unstaged', 0)
    await write(folder, 'notes.txt', text(AFTER.map((line) => (line === 'line 4' ? 'line four' : line))))
    await expect(source.stageRun('runs', shown)).rejects.toThrow(runChanged('notes.txt'))
    const now = await nthRun(source, 'notes.txt', 'unstaged', 0)
    await expect(source.stageRun('runs', { ...now, run: { start: now.run.start, end: now.run.end + 1 } })).rejects.toThrow(notARun('notes.txt'))
    await expect(source.unstageRun('runs', now)).rejects.toThrow('notes.txt has nothing staged')
    await expect(source.stageRun('runs', { ...now, path: 'missing.txt' })).rejects.toThrow(noUncommittedChanges('missing.txt'))
    expect((await indexed(folder, 'notes.txt')).toString()).toBe(text(BEFORE))
    await expect(source.stageRun('nowhere', now)).rejects.toThrow('Unknown repository')
  })

  it('refuses a submodule and an untracked folder, and a half the file hasn’t', async () => {
    const folder = await createWorkingTreeRepository(fixtures, `runs-tree-${++repositories}`)
    const source = sourceFor({ id: 'tree', path: folder })
    const anyRun = { hunk: { oldStart: 1, newStart: 1, context: '', lines: ['-a', '+b'] }, run: { start: 0, end: 2 } }
    await expect(source.stageRun('tree', { path: 'libs/core', ...anyRun })).rejects.toThrow(noRunsIn('libs/core'))
    await expect(source.stageRun('tree', { path: 'build/', ...anyRun })).rejects.toThrow(noRunsIn('build/'))
    await expect(source.stageRun('tree', { path: 'staged.txt', ...anyRun })).rejects.toThrow(nothingToStage('staged.txt'))
  })
})

describe('partialHunk, applied by git', () => {
  /** Applies a patch of the file's one hunk, with only the lines `chosen` changing, to the index. */
  async function applyChosen(folder: string, path: string, chosen: number[]) {
    const source = sourceFor({ id: 'runs', path: folder })
    const [hunk] = await hunksOf(source, path, 'unstaged')
    const patch = partialHunk(hunk!, (index) => chosen.includes(index), 'stage')
    await runGit(folder, ['apply', '--cached', '-'], { input: patchHeader(path) + hunkText(patch) })
  }

  it('stages an addition after a last line that had no line feed, giving it one', async () => {
    const { folder } = await repository({ 'end.txt': 'x\ny' }, { 'end.txt': 'x\nz\nw' })
    // ' x', '-y', '\ No newline', '+z', '+w', '\ No newline': only '+z'.
    await applyChosen(folder, 'end.txt', [3])
    expect((await indexed(folder, 'end.txt')).toString()).toBe('x\ny\nz\n')
  })

  it('stages a removal alone, the additions after it left out', async () => {
    const { folder } = await repository({ 'one.txt': 'a\nb\nc\n' }, { 'one.txt': 'a\nB\nc\n' })
    await applyChosen(folder, 'one.txt', [1])
    expect((await indexed(folder, 'one.txt')).toString()).toBe('a\nc\n')
  })
})
