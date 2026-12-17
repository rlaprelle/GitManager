// @vitest-environment node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STASH_MOVED_SINCE } from '../../../../src/lib/stash'
import type { StashRef } from '../../../../src/types/git'
import { applyStashEntry, createStash, previewStash, readStashCount, readStashes, stashConflicts } from '../stash'
import { readWorkingTree } from '../workingTree'
import { commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { fixtures, useRealGit, onThisComputer } from './realGit'

// Bringing back a stash that conflicts, with the user's text for each file, and one whose files' folder has moved.
// What a stash does when nothing is in question is stash.spec's.

useRealGit()

const NOTHING = { changed: [], untracked: [] }
const MARKERS = /^(<<<<<<<|=======|>>>>>>>)/m

let count = 0

const git = (folder: string, ...args: string[]) => gitInFixture(fixtures, folder, ...args)
const put = (folder: string, path: string, text: string | Buffer) => writeFile(join(folder, path), text)
const read = (folder: string, path: string) => readFile(join(folder, path), 'utf8')
const states = async (folder: string) => (await readWorkingTree(onThisComputer(folder))).map(({ path, status, staged }) => [path, status, staged])

async function scratch(): Promise<string> {
  return createScratchRepository(fixtures, `resolve-${++count}`)
}

async function stashAll(folder: string): Promise<StashRef> {
  await createStash(onThisComputer(folder), { message: 'Set aside', includeUntracked: true })
  return { index: 0, hash: (await readStashes(onThisComputer(folder)))[0]!.hash }
}

async function commitAll(folder: string, message: string): Promise<void> {
  await git(folder, 'add', '--all')
  await git(folder, 'commit', '--quiet', '-m', message)
}

/** A stash that edits notes.txt (and adds extra.txt), on a branch where that line has changed since. */
async function conflicting() {
  const folder = await scratch()
  await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\n', 'Add notes')
  await commitInFixture(fixtures, folder, 'old.txt', 'old content\nline two\nline three\n', 'Add old file')
  await put(folder, 'notes.txt', 'stashed\nline 2\nline 3\n')
  await put(folder, 'old.txt', 'old content\nline two\nstashed three\n')
  await put(folder, 'extra.txt', 'from stash\n')
  const ref = await stashAll(folder)
  await commitInFixture(fixtures, folder, 'notes.txt', 'committed\nline 2\nline 3\n', 'Diverge notes')
  return { folder, ref }
}

const BOTH = [{ path: 'notes.txt', text: 'committed\nstashed\nline 2\nline 3\n' }]

describe('previewStash and stashConflicts', () => {
  it('name the files that clash and give their three versions, changing nothing', async () => {
    const { folder, ref } = await conflicting()
    const preview = await previewStash(onThisComputer(folder), ref)
    expect(preview).toEqual({
      onto: (await git(folder, 'rev-parse', 'HEAD^{tree}')).trim(),
      conflicts: ['notes.txt'],
      unresolvable: [],
      unsurePlaces: [],
      blockedBy: NOTHING,
    })
    expect(await stashConflicts(onThisComputer(folder), ref, preview.onto)).toEqual([
      {
        path: 'notes.txt',
        base: 'line 1\nline 2\nline 3\n',
        ours: 'committed\nline 2\nline 3\n',
        theirs: 'stashed\nline 2\nline 3\n',
      },
    ])
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it('refuse a stash that has gone, files that have changed since, and an unfinished operation', async () => {
    const { folder, ref } = await conflicting()
    const { onto } = await previewStash(onThisComputer(folder), ref)
    await expect(previewStash(onThisComputer(folder), { ...ref, index: 1 })).rejects.toThrow('The stash list has changed')
    await put(folder, 'old.txt', 'staged since\n')
    await git(folder, 'add', 'old.txt')
    await expect(stashConflicts(onThisComputer(folder), ref, onto)).rejects.toThrow(STASH_MOVED_SINCE)

    await git(folder, 'reset', '--quiet', '--hard')
    await writeFile(join(folder, '.git', 'MERGE_HEAD'), await git(folder, 'rev-parse', 'HEAD'))
    await expect(previewStash(onThisComputer(folder), ref)).rejects.toThrow('A merge is in progress here')
  })

  it('name what is in the way, so that nobody resolves conflicts only to be refused', async () => {
    const { folder, ref } = await conflicting()
    await put(folder, 'old.txt', 'edited since\n')
    await put(folder, 'extra.txt', 'in the way\n')
    expect(await previewStash(onThisComputer(folder), ref)).toMatchObject({
      conflicts: ['notes.txt'],
      blockedBy: { changed: ['old.txt'], untracked: ['extra.txt'] },
    })
    const { onto } = await previewStash(onThisComputer(folder), ref)
    await expect(applyStashEntry(onThisComputer(folder), ref, true, { onto, files: BOTH })).rejects.toThrow(
      'your changes to old.txt, and untracked file extra.txt, would be overwritten by bringing the stash back.',
    )
    expect(await read(folder, 'notes.txt')).toBe('committed\nline 2\nline 3\n')
    expect(await read(folder, 'extra.txt')).toBe('in the way\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it('name the files only a terminal can settle: deleted on one side, or binary', async () => {
    const folder = await scratch()
    await put(folder, 'gone.txt', 'one\ntwo\n')
    await put(folder, 'logo.bin', Buffer.from([1, 0, 1]))
    await commitAll(folder, 'Start')
    await put(folder, 'gone.txt', 'one\nstashed\n')
    await put(folder, 'logo.bin', Buffer.from([2, 0, 2]))
    const ref = await stashAll(folder)
    await git(folder, 'rm', '--quiet', 'gone.txt')
    await put(folder, 'logo.bin', Buffer.from([3, 0, 3]))
    await commitAll(folder, 'Diverge')

    const { onto, ...preview } = await previewStash(onThisComputer(folder), ref)
    expect(preview).toMatchObject({ conflicts: [], unresolvable: ['gone.txt', 'logo.bin'] })
    await expect(applyStashEntry(onThisComputer(folder), ref, true, { onto, files: [] })).rejects.toThrow(
      /^bringing stash@\{0\} back would conflict in gone\.txt and logo\.bin, which can’t be resolved here .*the stash is still there\.$/,
    )
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })
})

describe('applyStashEntry with the conflicts resolved', () => {
  it.each([
    { dropAfter: false, left: 1, message: 'Applied stash@{0} (stash kept): Set aside' },
    { dropAfter: true, left: 0, message: 'Applied and removed stash@{0}: Set aside' },
  ])('brings every change back uncommitted, with the user’s text (stashes left: $left)', async ({ dropAfter, left, message }) => {
    const { folder, ref } = await conflicting()
    const head = await git(folder, 'rev-parse', 'HEAD')
    const { onto } = await previewStash(onThisComputer(folder), ref)
    expect(await applyStashEntry(onThisComputer(folder), ref, dropAfter, { onto, files: BOTH })).toEqual({ message })
    expect(await read(folder, 'notes.txt')).toBe('committed\nstashed\nline 2\nline 3\n')
    expect(await read(folder, 'old.txt')).toBe('old content\nline two\nstashed three\n')
    expect(await read(folder, 'extra.txt')).toBe('from stash\n')
    expect(await states(folder)).toEqual([
      ['notes.txt', 'M', 'none'],
      ['old.txt', 'M', 'none'],
      ['extra.txt', 'A', 'none'],
    ])
    expect(await git(folder, 'rev-parse', 'HEAD')).toBe(head)
    expect(await readStashCount(onThisComputer(folder))).toBe(left)
  })

  it('brings the rest back when the user keeps every clashing line as it is now', async () => {
    const { folder, ref } = await conflicting()
    const { onto } = await previewStash(onThisComputer(folder), ref)
    await applyStashEntry(onThisComputer(folder), ref, true, { onto, files: [{ path: 'notes.txt', text: 'committed\nline 2\nline 3\n' }] })
    expect(await states(folder)).toEqual([
      ['old.txt', 'M', 'none'],
      ['extra.txt', 'A', 'none'],
    ])
  })

  it('refuses, writing nothing, a file left out, one that didn’t conflict, and text chosen for other files', async () => {
    const { folder, ref } = await conflicting()
    const { onto } = await previewStash(onThisComputer(folder), ref)
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('would conflict in notes.txt')
    await expect(applyStashEntry(onThisComputer(folder), ref, true, { onto, files: [] })).rejects.toThrow('notes.txt still has conflicts to resolve')
    await expect(applyStashEntry(onThisComputer(folder), ref, true, { onto, files: [...BOTH, { path: 'old.txt', text: '' }] })).rejects.toThrow(
      'Not a conflicted file: old.txt',
    )
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed again\nline 2\nline 3\n', 'Again')
    await expect(applyStashEntry(onThisComputer(folder), ref, true, { onto, files: BOTH })).rejects.toThrow(STASH_MOVED_SINCE)
    expect(await read(folder, 'notes.txt')).not.toMatch(MARKERS)
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it('brings back staged what was, but a file it conflicted in not staged', async () => {
    const folder = await scratch()
    await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\n', 'Add notes')
    await commitInFixture(fixtures, folder, 'old.txt', 'old\n', 'Add old')
    await put(folder, 'notes.txt', 'stashed\nline 2\nline 3\n')
    await put(folder, 'old.txt', 'staged\n')
    await put(folder, 'new.txt', 'staged too\n')
    await git(folder, 'add', '--all')
    const ref = await stashAll(folder)
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed\nline 2\nline 3\n', 'Diverge notes')

    const { onto } = await previewStash(onThisComputer(folder), ref)
    await applyStashEntry(onThisComputer(folder), ref, true, { onto, files: BOTH })
    expect(await states(folder)).toEqual([
      ['new.txt', 'A', 'all'],
      ['notes.txt', 'M', 'none'],
      ['old.txt', 'M', 'all'],
    ])
  })

  it.each([
    ['with nothing staged now', false],
    ['leaving what is staged now as it is', true],
  ])('stages nothing when the stash had moved the file it conflicts in, rather than half the move, %s', async (_when, stagedSince) => {
    const folder = await scratch()
    await commitInFixture(fixtures, folder, 'other.txt', 'other\n', 'Add another')
    await commitInFixture(fixtures, folder, 'since.txt', 'since\n', 'Add one more')
    const text = Array.from({ length: 12 }, (_, n) => `line ${n}\n`)
    await commitInFixture(fixtures, folder, 'notes.txt', text.join(''), 'Add notes')
    await git(folder, 'mv', 'notes.txt', 'moved.txt')
    await put(folder, 'moved.txt', ['stashed\n', ...text.slice(1)].join(''))
    await put(folder, 'other.txt', 'stashed\n')
    await put(folder, 'brandnew.txt', 'stashed\n')
    await git(folder, 'add', '--all')
    const ref = await stashAll(folder)
    await commitInFixture(fixtures, folder, 'notes.txt', ['committed\n', ...text.slice(1)].join(''), 'Diverge notes')
    if (stagedSince) {
      await put(folder, 'since.txt', 'staged since\n')
      await git(folder, 'add', 'since.txt')
    }

    const { onto, conflicts } = await previewStash(onThisComputer(folder), ref)
    expect(conflicts).toEqual(['moved.txt'])
    const settled = ['both\n', ...text.slice(1)].join('')
    await applyStashEntry(onThisComputer(folder), ref, true, { onto, files: [{ path: 'moved.txt', text: settled }] })
    expect(await read(folder, 'moved.txt')).toBe(settled)
    expect(await git(folder, 'diff', '--cached', '--name-status', '--no-renames')).toBe(stagedSince ? 'M\tsince.txt\n' : '')
    expect(await read(folder, 'other.txt')).toBe('stashed\n')
    expect(await read(folder, 'brandnew.txt')).toBe('stashed\n')
    expect((await states(folder)).map(([path]) => path).sort()).toEqual(
      ['brandnew.txt', 'moved.txt', 'notes.txt', 'other.txt', ...(stagedSince ? ['since.txt'] : [])],
    )
  })

  it('leaves what is staged now staged, and merges onto it', async () => {
    const { folder, ref } = await conflicting()
    await put(folder, 'notes.txt', 'staged now\nline 2\nline 3\n')
    await git(folder, 'add', 'notes.txt')
    const { onto } = await previewStash(onThisComputer(folder), ref)
    expect((await stashConflicts(onThisComputer(folder), ref, onto))[0]!.ours).toBe('staged now\nline 2\nline 3\n')
    await applyStashEntry(onThisComputer(folder), ref, true, { onto, files: BOTH })
    expect(await read(folder, 'notes.txt')).toBe('committed\nstashed\nline 2\nline 3\n')
    expect((await states(folder))[0]).toEqual(['notes.txt', 'M', 'part'])
  })

  it('gives the file the line endings the repository asks for, as any checkout would', async () => {
    const { folder, ref } = await conflicting()
    await git(folder, 'config', 'core.autocrlf', 'true')
    const { onto } = await previewStash(onThisComputer(folder), ref)
    await applyStashEntry(onThisComputer(folder), ref, true, { onto, files: BOTH })
    expect(await read(folder, 'notes.txt')).toBe('committed\r\nstashed\r\nline 2\r\nline 3\r\n')
  })

  it('puts back a file deleted but not staged since', async () => {
    const { folder, ref } = await conflicting()
    await rm(join(folder, 'old.txt'))
    const { onto, blockedBy } = await previewStash(onThisComputer(folder), ref)
    expect(blockedBy).toEqual(NOTHING)
    await applyStashEntry(onThisComputer(folder), ref, true, { onto, files: BOTH })
    expect(await read(folder, 'old.txt')).toBe('old content\nline two\nstashed three\n')
  })
})

describe('files a stash adds', () => {
  it('never overwrite an ignored file that is there now', async () => {
    const folder = await scratch()
    await put(folder, 'settings.txt', 'stashed\n')
    await git(folder, 'add', 'settings.txt')
    const ref = await stashAll(folder)
    await commitInFixture(fixtures, folder, '.gitignore', 'settings.txt\n', 'Ignore settings')
    await put(folder, 'settings.txt', 'mine, ignored\n')
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('untracked file settings.txt would be overwritten')
    expect(await read(folder, 'settings.txt')).toBe('mine, ignored\n')
  })

  // Elsewhere the two names are two files, and neither is in the other's way.
  it.skipIf(process.platform !== 'win32')('never overwrite one whose name differs only in capitals, where that is the same file', async () => {
    const folder = await scratch()
    await put(folder, 'Settings.txt', 'stashed\n')
    await git(folder, 'add', 'Settings.txt')
    const ref = await stashAll(folder)
    await commitInFixture(fixtures, folder, '.gitignore', 'settings.txt\n', 'Ignore settings')
    await put(folder, 'settings.txt', 'mine, ignored\n')
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('untracked file Settings.txt would be overwritten')
    expect(await read(folder, 'settings.txt')).toBe('mine, ignored\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it.skipIf(process.platform !== 'win32')('never overwrite changes to the file whose capitals are all the stash changed', async () => {
    const folder = await scratch()
    await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\n', 'Add notes')
    await git(folder, 'mv', 'notes.txt', 'Notes.txt')
    const ref = await stashAll(folder)
    await put(folder, 'notes.txt', 'mine, not staged\n')
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('your changes to notes.txt would be overwritten')
    expect(await read(folder, 'notes.txt')).toBe('mine, not staged\n')
  })

  it('aren’t in their own way when the stash only changed the capitals of their folder', async () => {
    const folder = await scratch()
    await mkdir(join(folder, 'docs'))
    await commitInFixture(fixtures, folder, 'docs/notes.txt', 'line 1\n', 'Add notes')
    // By way of another name: Windows refuses to rename a folder to itself.
    await git(folder, 'mv', 'docs', 'elsewhere')
    await git(folder, 'mv', 'elsewhere', 'Docs')
    const ref = await stashAll(folder)
    expect((await previewStash(onThisComputer(folder), ref)).blockedBy).toEqual(NOTHING)
    await applyStashEntry(onThisComputer(folder), ref, true)
    expect(await git(folder, 'ls-files')).toContain('Docs/notes.txt')
  })

  it('aren’t in their own way when the stash only changed a name’s capitals', async () => {
    const folder = await scratch()
    await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\n', 'Add notes')
    await git(folder, 'mv', 'notes.txt', 'Notes.txt')
    const ref = await stashAll(folder)
    await applyStashEntry(onThisComputer(folder), ref, true)
    expect(await git(folder, 'ls-files')).toContain('Notes.txt')
  })
})

describe('a stash whose new files’ folder has moved since', () => {
  /** utils holds two files; the stash adds utils/money.ts to them. */
  async function adding(alsoStash: (folder: string) => Promise<void> = async () => {}) {
    const folder = await scratch()
    await mkdir(join(folder, 'utils'))
    await put(folder, 'utils/dates.ts', 'dates 1\ndates 2\ndates 3\ndates 4\n')
    await put(folder, 'utils/names.ts', 'names 1\nnames 2\nnames 3\nnames 4\n')
    await commitAll(folder, 'Start')
    await put(folder, 'utils/money.ts', 'export const money = 1\n')
    await git(folder, 'add', '--all')
    await alsoStash(folder)
    return { folder, ref: await stashAll(folder) }
  }

  it('comes back with nothing to resolve, its files in the folder’s new place, staged as they were', async () => {
    const { folder, ref } = await adding()
    await git(folder, 'mv', 'utils', 'lib')
    await commitAll(folder, 'Move utils to lib')
    expect(await previewStash(onThisComputer(folder), ref)).toMatchObject({
      conflicts: [],
      unresolvable: [],
      unsurePlaces: [{ path: 'utils/money.ts', goesTo: 'lib/money.ts' }],
    })
    await applyStashEntry(onThisComputer(folder), ref, true)
    expect(await states(folder)).toEqual([['lib/money.ts', 'A', 'all']])
    expect(await read(folder, 'lib/money.ts')).toBe('export const money = 1\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(0)
  })

  it('says that a new file git doesn’t track goes back where it was, though its folder has moved', async () => {
    const { folder } = await adding()
    await git(folder, 'stash', 'drop', '--quiet')
    await mkdir(join(folder, 'utils', 'deep'))
    await put(folder, 'utils/deep/rates.ts', 'rates\n')
    await put(folder, 'todo.txt', 'in no folder\n')
    const ref = await stashAll(folder)
    const here = await previewStash(onThisComputer(folder), ref)
    expect(here.unsurePlaces).toEqual([])
    await git(folder, 'mv', 'utils', 'lib')
    await commitAll(folder, 'Move utils to lib')

    expect(await previewStash(onThisComputer(folder), ref)).toMatchObject({ conflicts: [], unsurePlaces: [{ path: 'utils/deep/rates.ts', goesTo: null }] })
    await applyStashEntry(onThisComputer(folder), ref, true)
    expect(await read(folder, 'utils/deep/rates.ts')).toBe('rates\n')
  })

  it('has nothing to say of an untracked file whose folder is only gone, or lost some of its files', async () => {
    const { folder } = await adding()
    await git(folder, 'stash', 'drop', '--quiet')
    await put(folder, 'utils/rates.ts', 'rates\n')
    const ref = await stashAll(folder)
    await git(folder, 'mv', 'utils/dates.ts', 'dates.ts')
    await commitAll(folder, 'Move one out')
    expect((await previewStash(onThisComputer(folder), ref)).unsurePlaces).toEqual([])
    await git(folder, 'reset', '--quiet', '--hard', 'HEAD~1')
    await git(folder, 'rm', '-r', '--quiet', 'utils')
    await commitAll(folder, 'Remove utils')
    expect((await previewStash(onThisComputer(folder), ref)).unsurePlaces).toEqual([])
  })

  it('comes back with its files where they were when the folder was split up', async () => {
    const { folder, ref } = await adding()
    await mkdir(join(folder, 'dates'))
    await mkdir(join(folder, 'names'))
    await git(folder, 'mv', 'utils/dates.ts', 'dates/dates.ts')
    await git(folder, 'mv', 'utils/names.ts', 'names/names.ts')
    await commitAll(folder, 'Split utils up')
    expect(await previewStash(onThisComputer(folder), ref)).toMatchObject({ conflicts: [], unsurePlaces: [{ path: 'utils/money.ts', goesTo: null }] })
    await applyStashEntry(onThisComputer(folder), ref, true)
    expect(await states(folder)).toEqual([['utils/money.ts', 'A', 'all']])
  })

  it('asks only about the files that clash, a moved one included, and says where the others go', async () => {
    const { folder, ref } = await adding((repo) => put(repo, 'utils/dates.ts', 'stashed\ndates 2\ndates 3\ndates 4\n'))
    await git(folder, 'mv', 'utils', 'lib')
    await put(folder, 'lib/dates.ts', 'committed\ndates 2\ndates 3\ndates 4\n')
    await commitAll(folder, 'Move utils to lib, and edit it')
    const preview = await previewStash(onThisComputer(folder), ref)
    expect(preview).toMatchObject({
      conflicts: ['lib/dates.ts'],
      unsurePlaces: [{ path: 'utils/money.ts', goesTo: 'lib/money.ts' }],
    })
    const files = [{ path: 'lib/dates.ts', text: 'settled\ndates 2\ndates 3\ndates 4\n' }]
    await applyStashEntry(onThisComputer(folder), ref, true, { onto: preview.onto, files })
    expect(await read(folder, 'lib/dates.ts')).toBe('settled\ndates 2\ndates 3\ndates 4\n')
    expect(await states(folder)).toEqual([
      ['lib/dates.ts', 'M', 'none'],
      ['lib/money.ts', 'A', 'all'],
    ])
  })
})
