// @vitest-environment node
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_GIT_OUTPUT_BYTES } from '../../../../src/lib/largeDiff'
import {
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  stashOverwriteRefusal,
} from '../../../../src/lib/stash'
import {
  applyStashEntry,
  autoStash,
  createStash,
  dropStashEntry,
  parseStashList,
  readStashCount,
  readStashFileDiff,
  readStashFiles,
  readStashes,
  restoreAutoStash,
} from '../stash'
import { readWorkingTree } from '../workingTree'
import { addMovedSubmoduleInFixture, commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'

useRealGit()

let count = 0

async function repoWithFiles() {
  const folder = await createScratchRepository(fixtures, `stash-${++count}`)
  await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\n', 'Add notes')
  await commitInFixture(fixtures, folder, 'old.txt', 'old content\nline two\nline three\n', 'Add old file')
  return folder
}

describe('parseStashList', () => {
  it('parses empty and populated stash list output, keeping colons in messages', () => {
    expect(parseStashList('')).toEqual([])
    expect(
      parseStashList(
        'aaaa111\x1f2026-04-10T12:00:00Z\x1fOn main: feat: keep colon\nbbbb222\x1f2026-04-09T10:00:00Z\x1fOn (no branch): detached wip\n',
      ),
    ).toEqual([
      { index: 0, hash: 'aaaa111', date: '2026-04-10T12:00:00Z', branch: 'main', message: 'feat: keep colon' },
      { index: 1, hash: 'bbbb222', date: '2026-04-09T10:00:00Z', branch: null, message: 'detached wip' },
    ])
  })
})

describe('createStash, readStashes, readStashFiles and readStashFileDiff', () => {
  it('stashes tracked and untracked changes, lists them with branch and message, and reads tracked, renamed and untracked diffs', async () => {
    const folder = await repoWithFiles()
    expect(await readStashCount(folder)).toBe(0)
    expect(await readStashes(folder)).toEqual([])

    await writeFile(join(folder, 'notes.txt'), 'line 1\nupdated line 2\nline 3\n')
    await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'renamed.txt')
    await writeFile(join(folder, 'untracked.txt'), 'brand new\n')

    expect(await createStash(folder, { message: 'Pause checkout work', includeUntracked: true })).toEqual({
      message: 'Stashed changes on main: Pause checkout work',
    })
    expect(await readStashCount(folder)).toBe(1)
    expect(await readWorkingTree(folder)).toEqual([])

    const stashes = await readStashes(folder)
    expect(stashes).toHaveLength(1)
    expect(stashes[0]).toMatchObject({ index: 0, branch: 'main', message: 'Pause checkout work' })

    const ref = { index: stashes[0]!.index, hash: stashes[0]!.hash }
    const files = await readStashFiles(folder, ref)
    expect(files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'notes.txt', status: 'M' }),
        expect.objectContaining({ path: 'renamed.txt', oldPath: 'old.txt', status: 'R' }),
        expect.objectContaining({ path: 'untracked.txt', status: 'A' }),
      ]),
    )

    const trackedDiff = await readStashFileDiff(folder, ref, 'notes.txt', MAX_GIT_OUTPUT_BYTES)
    expect(trackedDiff[0]?.lines).toContain('+updated line 2')

    const renamedDiff = await readStashFileDiff(folder, ref, 'renamed.txt', MAX_GIT_OUTPUT_BYTES)
    expect(renamedDiff).toEqual([])

    const untrackedDiff = await readStashFileDiff(folder, ref, 'untracked.txt', MAX_GIT_OUTPUT_BYTES)
    expect(untrackedDiff[0]?.lines).toContain('+brand new')

    await expect(readStashFileDiff(folder, ref, 'missing.txt', MAX_GIT_OUTPUT_BYTES)).rejects.toThrow(
      'missing.txt is not in stash@{0}',
    )
  })

  it('stashes only tracked changes when includeUntracked is false, and supports default message and detached HEAD', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'checkout', '--detach', 'HEAD')
    await writeFile(join(folder, 'notes.txt'), 'detached edit\n')
    await writeFile(join(folder, 'draft.txt'), 'keep untracked\n')

    expect(await createStash(folder, { message: '   ', includeUntracked: false })).toEqual({
      message: 'Stashed changes on detached HEAD',
    })
    const stashes = await readStashes(folder)
    expect(stashes[0]!.branch).toBeNull()
    expect(await readStashFiles(folder, { index: 0, hash: stashes[0]!.hash })).toEqual([
      expect.objectContaining({ path: 'notes.txt', status: 'M' }),
    ])
    // Untracked file stayed untouched in the working tree.
    expect(await readFile(join(folder, 'draft.txt'), 'utf8')).toBe('keep untracked\n')
  })

  it('refuses to stash on unborn HEAD, clean tree, untracked-only without flag, or unfinished merge', async () => {
    const unborn = join(fixtures.root, `stash-unborn-${++count}`)
    await mkdir(unborn, { recursive: true })
    await gitInFixture(fixtures, unborn, 'init', '--quiet', '-b', 'main')
    await writeFile(join(unborn, 'first.txt'), 'hello\n')
    await expect(createStash(unborn, { message: '', includeUntracked: true })).rejects.toThrow(NO_COMMIT_TO_STASH)

    const folder = await repoWithFiles()
    await expect(createStash(folder, { message: '', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)

    await writeFile(join(folder, 'only-untracked.txt'), 'hi\n')
    await expect(createStash(folder, { message: '', includeUntracked: false })).rejects.toThrow(ONLY_UNTRACKED_TO_STASH)
    await rm(join(folder, 'only-untracked.txt'))

    // Start a conflicting merge outside the app.
    await gitInFixture(fixtures, folder, 'checkout', '-b', 'side')
    await commitInFixture(fixtures, folder, 'notes.txt', 'side change\n', 'Side edit')
    await gitInFixture(fixtures, folder, 'checkout', 'main')
    await commitInFixture(fixtures, folder, 'notes.txt', 'main change\n', 'Main edit')
    await gitInFixture(fixtures, folder, 'merge', 'side').catch(() => {})
    await expect(createStash(folder, { message: 'wip', includeUntracked: true })).rejects.toThrow(
      'A merge is in progress here, started outside Git Manager',
    )
  })
})

describe('applyStashEntry and dropStashEntry', () => {
  it('applies (keeping the stash), pops (removing the stash), and drops after verifying hash', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'first stash\n')
    await createStash(folder, { message: 'First', includeUntracked: true })
    await writeFile(join(folder, 'old.txt'), 'second stash\n')
    await createStash(folder, { message: 'Second', includeUntracked: true })

    const [newest, older] = await readStashes(folder)
    const applyResult = await applyStashEntry(folder, { index: 0, hash: newest!.hash }, false)
    expect(applyResult).toEqual({ message: 'Applied stash@{0} (stash kept): Second' })
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('second stash\n')
    expect(await readStashCount(folder)).toBe(2)

    // Restore old.txt so we can drop newest and pop older.
    await gitInFixture(fixtures, folder, 'checkout', '--', 'old.txt')
    expect(await dropStashEntry(folder, { index: 0, hash: newest!.hash })).toEqual({
      message: 'Deleted stash@{0}: Second',
    })
    expect(await readStashCount(folder)).toBe(1)

    // Stale ref at index 1 now fails with STASH_LIST_CHANGED.
    await expect(applyStashEntry(folder, { index: 1, hash: older!.hash }, false)).rejects.toThrow(STASH_LIST_CHANGED)

    // Popping the remaining stash at index 0 restores its changes and empties the stack.
    const popResult = await applyStashEntry(folder, { index: 0, hash: older!.hash }, true)
    expect(popResult).toEqual({ message: 'Applied and removed stash@{0}: First' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('first stash\n')
    expect(await readStashCount(folder)).toBe(0)
  })

  it('keeps the stash and names the files when popping or applying conflicts, and refuses when local changes or untracked files would be overwritten', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'stashed version\nline 2\nline 3\n')
    await writeFile(join(folder, 'extra.txt'), 'from stash\n')
    await createStash(folder, { message: 'Conflicting work', includeUntracked: true })
    const [stash] = await readStashes(folder)
    const ref = { index: 0, hash: stash!.hash }

    // Untracked overwrite refusal: extra.txt already exists locally -> refuses atomically without mutating notes.txt.
    await writeFile(join(folder, 'extra.txt'), 'local extra\n')
    await expect(applyStashEntry(folder, ref, false)).rejects.toThrow(stashOverwriteRefusal(['extra.txt'], true))
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('line 1\nline 2\nline 3\n')
    await rm(join(folder, 'extra.txt'))

    // Non-conflict, non-overwrite git failure (index.lock) rethrows cleanly without leaking ^3 untracked files.
    const indexLock = join(folder, '.git', 'index.lock')
    await writeFile(indexLock, '')
    try {
      await expect(applyStashEntry(folder, ref, false)).rejects.toThrow('index.lock')
    } finally {
      await rm(indexLock, { force: true })
    }

    // Tracked uncommitted overwrite refusal: notes.txt has local uncommitted edits, and extra.txt isn't leaked.
    await writeFile(join(folder, 'notes.txt'), 'local dirty edit\nline 2\nline 3\n')
    await expect(applyStashEntry(folder, ref, false)).rejects.toThrow('your changes to notes.txt would be overwritten')
    await gitInFixture(fixtures, folder, 'checkout', '--', 'notes.txt')

    // Commit a conflicting change on main, then pop: must conflict and keep the stash!
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed version\nline 2\nline 3\n', 'Diverge notes')
    const conflictResult = await applyStashEntry(folder, ref, true)
    expect(conflictResult.conflicts).toEqual(['notes.txt'])
    expect(conflictResult.message).toContain('notes.txt')
    expect(conflictResult.message).toContain('The stash was kept.')
    expect(await readStashCount(folder)).toBe(1)

    // Trying to apply again while conflicts remain refuses with unresolved conflicts reason.
    await expect(applyStashEntry(folder, ref, false)).rejects.toThrow('Unresolved conflicts are left from outside Git Manager')
  })

  it('autoStash returns null on a clean tree, stashes dirty changes, and restoreAutoStash brings them back', async () => {
    const folder = await repoWithFiles()
    expect(await autoStash(folder, 'auto')).toBeNull()

    await writeFile(join(folder, 'notes.txt'), 'auto-stashed\n')
    const ref = await autoStash(folder, 'auto-stash before switch')
    expect(ref).not.toBeNull()
    expect(await readWorkingTree(folder)).toEqual([])

    await restoreAutoStash(folder, ref!)
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('auto-stashed\n')
    expect(await readStashCount(folder)).toBe(0)

    // Calling restoreAutoStash again with the already-dropped ref swallows the error cleanly.
    await expect(restoreAutoStash(folder, ref!)).resolves.toBeUndefined()
  })

  it('refuses submodule-only stashes and never lets autoStash reuse a pre-existing stash', async () => {
    const folder = await repoWithFiles()
    await addMovedSubmoduleInFixture(fixtures, folder)

    // 0 existing stashes + moved submodule -> NOTHING_TO_STASH (!after) and autoStash returns null.
    await expect(createStash(folder, { message: 'sub', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)
    expect(await autoStash(folder, 'auto')).toBeNull()

    // Moved submodule + untracked file without includeUntracked -> ONLY_UNTRACKED_TO_STASH.
    await writeFile(join(folder, 'scratch.txt'), 'temp\n')
    await expect(createStash(folder, { message: '', includeUntracked: false })).rejects.toThrow(ONLY_UNTRACKED_TO_STASH)
    await rm(join(folder, 'scratch.txt'))

    // 1 existing stash + moved submodule -> NOTHING_TO_STASH (after === before), existing stash stays untouched.
    await writeFile(join(folder, 'notes.txt'), 'real change\n')
    await createStash(folder, { message: 'Existing stash', includeUntracked: false })
    const [existing] = await readStashes(folder)
    await expect(createStash(folder, { message: 'sub', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)
    expect(await readStashCount(folder)).toBe(1)
    expect((await readStashes(folder))[0]!.hash).toBe(existing!.hash)
    expect(await autoStash(folder, 'auto')).toBeNull()
  })
})
