// @vitest-environment node
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_GIT_OUTPUT_BYTES } from '../../../../src/lib/largeDiff'
import {
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
} from '../../../../src/lib/stash'
import type { StashEntry } from '../../../../src/types/git'
import {
  applyStashEntry,
  autoStash,
  createStash,
  dropStashEntry,
  parseStashList,
  previewStash,
  readStashCount,
  readStashFileDiff,
  readStashFiles,
  readStashes,
  withChangesStashed,
} from '../stash'
import { readWorkingTree } from '../workingTree'
import { addMovedSubmoduleInFixture, commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { fixtures, useRealGit, onThisComputer } from './realGit'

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
    expect(await readStashCount(onThisComputer(folder))).toBe(0)
    expect(await readStashes(onThisComputer(folder))).toEqual([])

    await writeFile(join(folder, 'notes.txt'), 'line 1\nupdated line 2\nline 3\n')
    await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'renamed.txt')
    await writeFile(join(folder, 'untracked.txt'), 'brand new\n')

    expect(await createStash(onThisComputer(folder), { message: 'Pause checkout work', includeUntracked: true })).toEqual({
      message: 'Stashed changes on main: Pause checkout work',
    })
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])

    const stashes = await readStashes(onThisComputer(folder))
    expect(stashes).toHaveLength(1)
    expect(stashes[0]).toMatchObject({ index: 0, branch: 'main', message: 'Pause checkout work' })

    const ref = { index: stashes[0]!.index, hash: stashes[0]!.hash }
    const files = await readStashFiles(onThisComputer(folder), ref)
    expect(files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'notes.txt', status: 'M' }),
        expect.objectContaining({ path: 'renamed.txt', oldPath: 'old.txt', status: 'R' }),
        expect.objectContaining({ path: 'untracked.txt', status: 'A' }),
      ]),
    )

    const trackedDiff = await readStashFileDiff(onThisComputer(folder), ref, 'notes.txt', MAX_GIT_OUTPUT_BYTES)
    expect(trackedDiff[0]?.lines).toContain('+updated line 2')

    const renamedDiff = await readStashFileDiff(onThisComputer(folder), ref, 'renamed.txt', MAX_GIT_OUTPUT_BYTES)
    expect(renamedDiff).toEqual([])

    const untrackedDiff = await readStashFileDiff(onThisComputer(folder), ref, 'untracked.txt', MAX_GIT_OUTPUT_BYTES)
    expect(untrackedDiff[0]?.lines).toContain('+brand new')

    await expect(readStashFileDiff(onThisComputer(folder), ref, 'missing.txt', MAX_GIT_OUTPUT_BYTES)).rejects.toThrow(
      'missing.txt is not in stash@{0}',
    )
  })

  it('stashes only tracked changes when includeUntracked is false, and supports default message and detached HEAD', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'checkout', '--detach', 'HEAD')
    await writeFile(join(folder, 'notes.txt'), 'detached edit\n')
    await writeFile(join(folder, 'draft.txt'), 'keep untracked\n')

    expect(await createStash(onThisComputer(folder), { message: '   ', includeUntracked: false })).toEqual({
      message: 'Stashed changes on detached HEAD',
    })
    const stashes = await readStashes(onThisComputer(folder))
    expect(stashes[0]!.branch).toBeNull()
    expect(await readStashFiles(onThisComputer(folder), { index: 0, hash: stashes[0]!.hash })).toEqual([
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
    await expect(createStash(onThisComputer(unborn), { message: '', includeUntracked: true })).rejects.toThrow(NO_COMMIT_TO_STASH)

    const folder = await repoWithFiles()
    await expect(createStash(onThisComputer(folder), { message: '', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)

    await writeFile(join(folder, 'only-untracked.txt'), 'hi\n')
    await expect(createStash(onThisComputer(folder), { message: '', includeUntracked: false })).rejects.toThrow(ONLY_UNTRACKED_TO_STASH)
    await rm(join(folder, 'only-untracked.txt'))

    // Start a conflicting merge outside the app.
    await gitInFixture(fixtures, folder, 'checkout', '-b', 'side')
    await commitInFixture(fixtures, folder, 'notes.txt', 'side change\n', 'Side edit')
    await gitInFixture(fixtures, folder, 'checkout', 'main')
    await commitInFixture(fixtures, folder, 'notes.txt', 'main change\n', 'Main edit')
    await gitInFixture(fixtures, folder, 'merge', 'side').catch(() => {})
    await expect(createStash(onThisComputer(folder), { message: 'wip', includeUntracked: true })).rejects.toThrow(
      'A merge is in progress here, started outside Git Manager',
    )
  })
})

describe('applyStashEntry and dropStashEntry', () => {
  it('applies (keeping the stash), pops (removing the stash), and drops after verifying hash', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'first stash\n')
    await createStash(onThisComputer(folder), { message: 'First', includeUntracked: true })
    await writeFile(join(folder, 'old.txt'), 'second stash\n')
    await createStash(onThisComputer(folder), { message: 'Second', includeUntracked: true })

    const [newest, older] = await readStashes(onThisComputer(folder))
    const applyResult = await applyStashEntry(onThisComputer(folder), { index: 0, hash: newest!.hash }, false)
    expect(applyResult).toEqual({ message: 'Applied stash@{0} (stash kept): Second' })
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('second stash\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(2)

    // Restore old.txt so we can drop newest and pop older.
    await gitInFixture(fixtures, folder, 'checkout', '--', 'old.txt')
    expect(await dropStashEntry(onThisComputer(folder), { index: 0, hash: newest!.hash })).toEqual({
      message: 'Deleted stash@{0}: Second',
    })
    expect(await readStashCount(onThisComputer(folder))).toBe(1)

    // Stale ref at index 1 now fails with STASH_LIST_CHANGED.
    await expect(applyStashEntry(onThisComputer(folder), { index: 1, hash: older!.hash }, false)).rejects.toThrow(STASH_LIST_CHANGED)

    // Popping the remaining stash at index 0 restores its changes and empties the stack.
    const popResult = await applyStashEntry(onThisComputer(folder), { index: 0, hash: older!.hash }, true)
    expect(popResult).toEqual({ message: 'Applied and removed stash@{0}: First' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('first stash\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(0)
  })

  /** A stash of an edit to notes.txt's first line and of an untracked extra.txt, on a clean tree again. */
  async function repoWithStash() {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'stashed version\nline 2\nline 3\n')
    await writeFile(join(folder, 'extra.txt'), 'from stash\n')
    await createStash(onThisComputer(folder), { message: 'Set aside', includeUntracked: true })
    const [stash] = await readStashes(onThisComputer(folder))
    return { folder, ref: { index: 0, hash: stash!.hash } }
  }

  it('brings back what was staged as staged, and what wasn’t as not', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'staged 1\nline 2\nline 3\n')
    await writeFile(join(folder, 'added.txt'), 'new and staged\n')
    await gitInFixture(fixtures, folder, 'add', '.')
    await writeFile(join(folder, 'notes.txt'), 'staged 1\nline 2\nnot staged 3\n')
    await writeFile(join(folder, 'old.txt'), 'not staged\n')
    const before = await readWorkingTree(onThisComputer(folder))
    expect(before.map(({ path, staged }) => [path, staged])).toEqual([['added.txt', 'all'], ['notes.txt', 'part'], ['old.txt', 'none']])
    await createStash(onThisComputer(folder), { message: 'Partly staged', includeUntracked: true })
    const [stash] = await readStashes(onThisComputer(folder))

    await applyStashEntry(onThisComputer(folder), { index: 0, hash: stash!.hash }, true)
    expect(await readWorkingTree(onThisComputer(folder))).toEqual(before)
  })

  it('brings the changes back, not staged, when the staged version no longer fits the branch', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'staged 1\nline 2\nline 3\n')
    await gitInFixture(fixtures, folder, 'add', 'notes.txt')
    await writeFile(join(folder, 'old.txt'), 'old content\nline two\nedited three\n')
    await createStash(onThisComputer(folder), { message: 'Staged', includeUntracked: true })
    const [stash] = await readStashes(onThisComputer(folder))
    // The same staged edit was committed meanwhile, so git can't stage it a second time. With nothing else
    // committed, git would see that the commit is what was staged, and not try.
    await commitInFixture(fixtures, folder, 'notes.txt', 'staged 1\nline 2\nline 3\n', 'The same edit')
    await commitInFixture(fixtures, folder, 'other.txt', 'other\n', 'Another file')

    expect(await applyStashEntry(onThisComputer(folder), { index: 0, hash: stash!.hash }, true)).toEqual({
      message: 'Applied and removed stash@{0}: Staged',
    })
    expect((await readWorkingTree(onThisComputer(folder))).map(({ path, staged }) => [path, staged])).toEqual([['old.txt', 'none']])
  })

  it('brings the changes back, not staged, when only the staged version conflicts with the branch', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'staged, then thought better of\nline 2\nline 3\n')
    await gitInFixture(fixtures, folder, 'add', 'notes.txt')
    await writeFile(join(folder, 'notes.txt'), 'line 1\nline 2\nline 3\n')
    await writeFile(join(folder, 'old.txt'), 'old content\nline two\nedited three\n')
    await createStash(onThisComputer(folder), { message: 'Second thoughts', includeUntracked: true })
    const [stash] = await readStashes(onThisComputer(folder))
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed version\nline 2\nline 3\n', 'Diverge notes')

    await applyStashEntry(onThisComputer(folder), { index: 0, hash: stash!.hash }, true)
    expect((await readWorkingTree(onThisComputer(folder))).map(({ path, staged }) => [path, staged])).toEqual([['old.txt', 'none']])
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('committed version\nline 2\nline 3\n')
  })

  it('leaves what is staged now as it is when it brings a stash back beside it', async () => {
    const { folder, ref } = await repoWithStash()
    await writeFile(join(folder, 'old.txt'), 'staged since\n')
    await gitInFixture(fixtures, folder, 'add', 'old.txt')

    await applyStashEntry(onThisComputer(folder), ref, false)
    const after = await readWorkingTree(onThisComputer(folder))
    expect(after.map(({ path, staged }) => [path, staged])).toEqual([['notes.txt', 'none'], ['old.txt', 'all'], ['extra.txt', 'none']])
  })

  it('pops the stash it was asked for, though another was made while it was bringing that one back', async () => {
    const { folder, ref } = await repoWithStash()
    await writeFile(join(folder, 'old.txt'), 'made meanwhile\n')
    await gitInFixture(fixtures, folder, 'add', 'old.txt')
    const meanwhile = (await gitInFixture(fixtures, folder, 'stash', 'create', 'made meanwhile')).trim()
    await gitInFixture(fixtures, folder, 'reset', '--quiet', '--hard')
    // Git runs this hook as it writes the index, which bringing a stash back does before the stash is dropped.
    const hooks = join(folder, '.git', 'hooks')
    await mkdir(hooks, { recursive: true })
    const once = `[ -e .git/made ] || { touch .git/made; git stash store -m 'made meanwhile' ${meanwhile}; }`
    await writeFile(join(hooks, 'post-index-change'), `#!/bin/sh\n${once}\n`, { mode: 0o755 })

    await applyStashEntry(onThisComputer(folder), ref, true)
    expect((await readStashes(onThisComputer(folder))).map((stash) => stash.hash)).toEqual([meanwhile])
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('stashed version\nline 2\nline 3\n')
  })

  it('refuses, changing nothing, when an untracked file is where one of the stash’s would go', async () => {
    const { folder, ref } = await repoWithStash()
    await writeFile(join(folder, 'extra.txt'), 'local extra\n')
    await expect(applyStashEntry(onThisComputer(folder), ref, false)).rejects.toThrow(
      'untracked file extra.txt would be overwritten by bringing the stash back. Move or remove it first.',
    )
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('line 1\nline 2\nline 3\n')
    expect(await readFile(join(folder, 'extra.txt'), 'utf8')).toBe('local extra\n')
  })

  describe('whose untracked file is in a folder', () => {
    const inFolder = async () => {
      const folder = await repoWithFiles()
      await writeFile(join(folder, 'notes.txt'), 'stashed version\nline 2\nline 3\n')
      await mkdir(join(folder, 'sub', 'deep'), { recursive: true })
      await writeFile(join(folder, 'sub', 'deep', 'extra.txt'), 'from stash\n')
      await createStash(onThisComputer(folder), { message: 'Set aside', includeUntracked: true })
      const [stash] = await readStashes(onThisComputer(folder))
      return { folder, ref: { index: 0, hash: stash!.hash } }
    }

    it('refuses, changing nothing, when a file is where the folder would go', async () => {
      const { folder, ref } = await inFolder()
      await writeFile(join(folder, 'sub'), 'mine\n')
      const before = await readWorkingTree(onThisComputer(folder))
      await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('untracked file sub would be overwritten by bringing the stash back.')
      expect(await readFile(join(folder, 'sub'), 'utf8')).toBe('mine\n')
      expect(await readWorkingTree(onThisComputer(folder))).toEqual(before)
    })

    // Nothing would be lost, but git won't replace even an empty folder, and finds out after writing the tracked changes.
    it('refuses, changing nothing, when an empty folder is where the file would go', async () => {
      const { folder, ref } = await inFolder()
      await mkdir(join(folder, 'sub', 'deep', 'extra.txt'), { recursive: true })
      await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('untracked file sub/deep/extra.txt would be overwritten')
      expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    })

    it('makes no folder of the stash when changes are in its way, and keeps one that was there', async () => {
      const { folder, ref } = await inFolder()
      await writeFile(join(folder, 'notes.txt'), 'local dirty edit\nline 2\nline 3\n')
      await mkdir(join(folder, 'sub'))
      await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('your changes to notes.txt would be overwritten')
      expect(await readdir(join(folder, 'sub'))).toEqual([])
    })
  })

  it('refuses, naming the file, when changes made since would be overwritten, and leaves no untracked file of the stash behind', async () => {
    const { folder, ref } = await repoWithStash()
    await writeFile(join(folder, 'notes.txt'), 'local dirty edit\nline 2\nline 3\n')
    await expect(applyStashEntry(onThisComputer(folder), ref, false)).rejects.toThrow(
      'your changes to notes.txt would be overwritten by bringing the stash back. Commit or stash them first.',
    )
    expect((await readWorkingTree(onThisComputer(folder))).map((change) => change.path)).toEqual(['notes.txt'])
  })

  describe('when git itself refuses, having written the stash’s untracked files first', () => {
    /** A stash of a new file that was staged (tracked to git, then) and of an untracked one in a folder of its own. */
    const addsTracked = async (path: string) => {
      const folder = await repoWithFiles()
      await mkdir(join(folder, path, '..'), { recursive: true })
      await writeFile(join(folder, path), 'from stash\n')
      await gitInFixture(fixtures, folder, 'add', path)
      await mkdir(join(folder, 'sub', 'deep'), { recursive: true })
      await writeFile(join(folder, 'sub', 'deep', 'extra.txt'), 'from stash\n')
      await createStash(onThisComputer(folder), { message: 'Set aside', includeUntracked: true })
      const [stash] = await readStashes(onThisComputer(folder))
      return { folder, ref: { index: 0, hash: stash!.hash } }
    }

    it('leaves none of them behind, and names the file that is where a folder goes', async () => {
      const { folder, ref } = await addsTracked('made/added.txt')
      await writeFile(join(folder, 'made'), 'mine\n')
      await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('would be overwritten by bringing the stash back')
      expect(await readFile(join(folder, 'made'), 'utf8')).toBe('mine\n')
      expect((await readWorkingTree(onThisComputer(folder))).map((change) => change.path)).toEqual(['made'])
      expect(await readdir(folder)).not.toContain('sub')
      expect(await readStashCount(onThisComputer(folder))).toBe(1)
    })

    it('leaves none of them behind, with git’s own reason, when a folder is where a file goes', async () => {
      const { folder, ref } = await addsTracked('made')
      await mkdir(join(folder, 'made'))
      await writeFile(join(folder, 'made', 'mine.txt'), 'mine\n')
      await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('made')
      expect(await readFile(join(folder, 'made', 'mine.txt'), 'utf8')).toBe('mine\n')
      expect(await readdir(folder)).not.toContain('sub')
      expect(await readStashCount(onThisComputer(folder))).toBe(1)
    })
  })

  it('leaves nothing of the stash behind when git can’t write the index', async () => {
    const { folder, ref } = await repoWithStash()
    const indexLock = join(folder, '.git', 'index.lock')
    await writeFile(indexLock, '')
    // Each git words it its own way, so only that it failed, and what it left, is checked.
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow()
    await rm(indexLock)
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it('refuses, naming the files and changing nothing at all, when the stash would conflict', async () => {
    const { folder, ref } = await repoWithStash()
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed version\nline 2\nline 3\n', 'Diverge notes')
    await writeFile(join(folder, 'old.txt'), 'staged since\n')
    await gitInFixture(fixtures, folder, 'add', 'old.txt')
    const before = await readWorkingTree(onThisComputer(folder))
    for (const dropAfter of [false, true]) {
      await expect(applyStashEntry(onThisComputer(folder), ref, dropAfter)).rejects.toThrow(
        /^bringing stash@\{0\} back would conflict in notes\.txt\. Nothing was changed, and the stash is still there\.$/,
      )
      expect(await readWorkingTree(onThisComputer(folder))).toEqual(before)
      // As it is on disk, with none of git's conflict markers in it.
      expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('committed version\nline 2\nline 3\n')
      expect(await readStashCount(onThisComputer(folder))).toBe(1)
    }
  })

  it('refuses, changing nothing, when the stash edits a file that has been deleted since', async () => {
    const { folder, ref } = await repoWithStash()
    await gitInFixture(fixtures, folder, 'rm', '--quiet', 'notes.txt')
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Delete notes')
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).rejects.toThrow('would conflict in notes.txt')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('brings a new file back where it was when its folder has been split up, which git calls a conflict in no file', async () => {
    const folder = await repoWithFiles()
    await mkdir(join(folder, 'both'))
    await commitInFixture(fixtures, folder, 'both/a.txt', 'a1\na2\na3\na4\n', 'Add a')
    await commitInFixture(fixtures, folder, 'both/b.txt', 'b1\nb2\nb3\nb4\n', 'Add b')
    await writeFile(join(folder, 'both', 'c.txt'), 'new here\n')
    await gitInFixture(fixtures, folder, 'add', '.')
    await createStash(onThisComputer(folder), { message: 'A new file', includeUntracked: true })
    const [stash] = await readStashes(onThisComputer(folder))
    for (const name of ['a', 'b']) {
      await mkdir(join(folder, name))
      await gitInFixture(fixtures, folder, 'mv', `both/${name}.txt`, `${name}/${name}.txt`)
    }
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Split the folder')

    await applyStashEntry(onThisComputer(folder), { index: 0, hash: stash!.hash }, true)
    expect((await readWorkingTree(onThisComputer(folder))).map(({ path, staged }) => [path, staged])).toEqual([['both/c.txt', 'all']])
  })

  it('needs no name or email of the user’s to bring a stash back', async () => {
    const { folder, ref } = await repoWithStash()
    // Fixture commits are given theirs by the environment; git is told not to make one up.
    await gitInFixture(fixtures, folder, 'config', 'user.useConfigOnly', 'true')
    await expect(applyStashEntry(onThisComputer(folder), ref, true)).resolves.toEqual({ message: 'Applied and removed stash@{0}: Set aside' })
  })

  it('refuses to stash, or to bring one back, while conflicts a terminal left are unresolved', async () => {
    const { folder, ref } = await repoWithStash()
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed version\nline 2\nline 3\n', 'Diverge notes')
    await gitInFixture(fixtures, folder, 'stash', 'apply', '--quiet').catch(() => {})
    const refusal = 'Unresolved conflicts are left from outside Git Manager: resolve or discard them first'
    await expect(applyStashEntry(onThisComputer(folder), ref, false)).rejects.toThrow(refusal)
    await expect(createStash(onThisComputer(folder), { message: 'Conflicted', includeUntracked: true })).rejects.toThrow(refusal)
  })
})

describe('withChangesStashed', () => {
  const edited = async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'set aside\n')
    return folder
  }

  it('makes no stash, and says nothing became of one, when nothing has changed', async () => {
    const folder = await repoWithFiles()
    expect(await withChangesStashed(onThisComputer(folder), 'auto', 'carry', async () => 'moved')).toEqual({ moved: 'moved', stashed: null })
    expect(await readStashCount(onThisComputer(folder))).toBe(0)
  })

  it('moves on a clean tree, then brings the changes back or leaves them stashed, as asked', async () => {
    const folder = await edited()
    const seen: number[] = []
    const move = async () => void seen.push((await readWorkingTree(onThisComputer(folder))).length)
    expect((await withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).stashed).toEqual({ kind: 'back' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('set aside\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(0)

    expect((await withChangesStashed(onThisComputer(folder), 'auto', 'keep', move)).stashed).toEqual({ kind: 'left' })
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect((await readStashes(onThisComputer(folder))).map((stash) => stash.message)).toEqual(['auto'])
    expect(seen).toEqual([0, 0])
  })

  it('says why the changes stayed stashed, rather than fail, when they can’t come back after the move', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'mine.txt'), 'mine\n')
    const move = () => writeFile(join(folder, 'mine.txt'), 'theirs\n')
    expect((await withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).stashed).toEqual({
      kind: 'stuck',
      reason: 'bringing them back would overwrite mine.txt',
    })
    expect(await readStashCount(onThisComputer(folder))).toBe(1)

    const locked = await edited()
    const indexLock = join(locked, '.git', 'index.lock')
    const { stashed } = await withChangesStashed(onThisComputer(locked), 'auto', 'carry', () => writeFile(indexLock, ''))
    await rm(indexLock)
    expect(stashed).toMatchObject({ kind: 'stuck', reason: expect.stringMatching(/index/) })
  })

  it('puts the changes back when the move fails, and fails as it did', async () => {
    const folder = await edited()
    const move = () => Promise.reject(new Error('no such branch'))
    await expect(withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).rejects.toThrow(/^no such branch$/)
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('set aside\n')
    expect(await readStashCount(onThisComputer(folder))).toBe(0)
  })

  it('finds the changes it stashed, though the move made another stash', async () => {
    const folder = await edited()
    const move = async () => {
      await writeFile(join(folder, 'old.txt'), 'stashed by a hook\n')
      await gitInFixture(fixtures, folder, 'stash', 'push', '--quiet', '-m', 'made meanwhile')
    }
    expect((await withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).stashed).toEqual({ kind: 'back' })
    expect((await readWorkingTree(onThisComputer(folder))).map((change) => change.path)).toEqual(['notes.txt'])
    expect((await readStashes(onThisComputer(folder))).map((stash) => stash.message)).toEqual(['made meanwhile'])
  })

  it('says so when the move made the stash go', async () => {
    const folder = await edited()
    const move = () => gitInFixture(fixtures, folder, 'stash', 'drop', '--quiet')
    expect((await withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).stashed).toEqual({ kind: 'stuck', reason: STASH_LIST_CHANGED })
  })

  it('leaves the changes stashed, and the files clean, when they would conflict where the move went, and names the stash to resolve and its preview', async () => {
    const folder = await edited()
    const move = () => commitInFixture(fixtures, folder, 'notes.txt', 'moved on\nline 2\nline 3\n', 'Moved on')
    const { stashed } = await withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)
    const [stash] = (await readStashes(onThisComputer(folder))) as [StashEntry]
    expect(stashed).toEqual({
      kind: 'stuck',
      reason: 'bringing them back would conflict in notes.txt',
      toResolve: { stash, preview: await previewStash(onThisComputer(folder), stash) },
    })
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it('offers no stash to resolve when a terminal has to settle the conflict', async () => {
    const folder = await edited()
    const move = async () => {
      await gitInFixture(fixtures, folder, 'rm', '--quiet', 'notes.txt')
      await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Delete notes')
    }
    expect((await withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).stashed).toEqual({
      kind: 'stuck',
      reason: expect.stringMatching(/^bringing them back would conflict in notes\.txt, which can’t be resolved here/),
    })
  })

  it('names the files when the move fails and the changes would conflict with what it got to', async () => {
    const folder = await edited()
    const move = async () => {
      await commitInFixture(fixtures, folder, 'notes.txt', 'moved on\nline 2\nline 3\n', 'Got this far')
      throw new Error('no such branch.')
    }
    await expect(withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).rejects.toThrow(
      'no such branch; your changes are still in a stash: bringing them back would conflict in notes.txt',
    )
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })

  it('says the changes are still stashed when the move fails and they can’t be put back', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'mine.txt'), 'mine\n')
    const move = async () => {
      await writeFile(join(folder, 'mine.txt'), 'in the way\n')
      throw new Error('no such branch.')
    }
    await expect(withChangesStashed(onThisComputer(folder), 'auto', 'carry', move)).rejects.toThrow(
      'no such branch; your changes are still in a stash: bringing them back would overwrite mine.txt',
    )
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
  })
})

describe('changes git won’t stash', () => {
  it('refuses submodule-only stashes and never lets autoStash reuse a pre-existing stash', async () => {
    const folder = await repoWithFiles()
    await addMovedSubmoduleInFixture(fixtures, folder)

    // 0 existing stashes + moved submodule -> NOTHING_TO_STASH (!after) and autoStash returns null.
    await expect(createStash(onThisComputer(folder), { message: 'sub', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)
    expect(await autoStash(onThisComputer(folder), 'auto')).toBeNull()

    // Moved submodule + untracked file without includeUntracked -> ONLY_UNTRACKED_TO_STASH.
    await writeFile(join(folder, 'scratch.txt'), 'temp\n')
    await expect(createStash(onThisComputer(folder), { message: '', includeUntracked: false })).rejects.toThrow(ONLY_UNTRACKED_TO_STASH)
    await rm(join(folder, 'scratch.txt'))

    // 1 existing stash + moved submodule -> NOTHING_TO_STASH (after === before), existing stash stays untouched.
    await writeFile(join(folder, 'notes.txt'), 'real change\n')
    await createStash(onThisComputer(folder), { message: 'Existing stash', includeUntracked: false })
    const [existing] = await readStashes(onThisComputer(folder))
    await expect(createStash(onThisComputer(folder), { message: 'sub', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)
    expect(await readStashCount(onThisComputer(folder))).toBe(1)
    expect((await readStashes(onThisComputer(folder)))[0]!.hash).toBe(existing!.hash)
    expect(await autoStash(onThisComputer(folder), 'auto')).toBeNull()
  })
})
