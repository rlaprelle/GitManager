// @vitest-environment node
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { discardWouldOverwrite } from '../../../../src/lib/discard'
import { changeRuns } from '../../../../src/lib/partialStaging'
import { discardFileRun, discardPaths, insideRepoPath } from '../discard'
import { MAX_GIT_OUTPUT_BYTES } from '../../../../src/lib/largeDiff'
import { unfinishedOperation } from '../merge'
import {
  addMovedSubmoduleInFixture,
  commitInFixture,
  createScratchRepository,
  gitInFixture,
  recycleBin,
} from './fixtures'
import { fixtures, useRealGit, onThisComputer } from './realGit'
import { readWorkingTree, workingTreeDiff } from '../workingTree'

useRealGit()

let count = 0

async function repoWithFiles() {
  const folder = await createScratchRepository(fixtures, `discard-${++count}`)
  await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n', 'Add notes')
  await commitInFixture(fixtures, folder, 'old.txt', 'old content\n', 'Add old file')
  return folder
}

describe('discardPaths', () => {
  it('restores a tracked modified file (including staged changes) back to HEAD', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'staged change\n')
    await gitInFixture(fixtures, folder, 'add', 'notes.txt')
    await writeFile(join(folder, 'notes.txt'), 'staged + unstaged\n')

    expect(await discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), ['notes.txt'])).toEqual({ message: 'Discarded notes.txt' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toContain('line 1\n')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('restores a deleted file (staged or unstaged) back from HEAD', async () => {
    const folder = await repoWithFiles()
    await rm(join(folder, 'old.txt'))
    await gitInFixture(fixtures, folder, 'add', 'old.txt')

    expect(await discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), ['old.txt'])).toEqual({ message: 'Discarded old.txt' })
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('moves untracked files and untracked folders to the Recycle Bin', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'draft.txt'), 'hello\n')
    await mkdir(join(folder, 'scratch'))
    await writeFile(join(folder, 'scratch', 'a.txt'), 'a\n')
    const bin = recycleBin(folder)
    expect(await discardPaths(onThisComputer(folder, bin.trashItem), ['draft.txt', 'scratch/'])).toEqual({ message: 'Discarded 2 files' })
    expect(bin.contents).toEqual({ 'draft.txt': 'hello\n', scratch: 'folder' })
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('moves a new file that is staged to the Recycle Bin, before a first commit too', async () => {
    const folder = await createScratchRepository(fixtures, `discard-unborn-${++count}`)
    await writeFile(join(folder, 'first.txt'), 'hello\n')
    await gitInFixture(fixtures, folder, 'add', 'first.txt')
    const bin = recycleBin(folder)
    expect(await discardPaths(onThisComputer(folder, bin.trashItem), ['first.txt'])).toEqual({ message: 'Discarded first.txt' })
    expect(bin.contents).toEqual({ 'first.txt': 'hello\n' })
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('discards a new file that is staged and has gone from disk, with nothing to move to the Recycle Bin', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'gone.txt'), 'temp\n')
    await gitInFixture(fixtures, folder, 'add', 'gone.txt')
    await rm(join(folder, 'gone.txt'))
    const bin = recycleBin(folder)
    expect(await discardPaths(onThisComputer(folder, bin.trashItem), ['gone.txt'])).toEqual({ message: 'Discarded gone.txt' })
    expect(bin.contents).toEqual({})
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('undoes a staged move: the file is back where it was, and what was moved is in the Recycle Bin', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'moved.txt')
    const bin = recycleBin(folder)
    expect(await discardPaths(onThisComputer(folder, bin.trashItem), ['moved.txt'])).toEqual({ message: 'Discarded moved.txt' })
    expect(bin.contents).toEqual({ 'moved.txt': 'old content\n' })
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('undoes a staged move that changed only the case of the name', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'OLD.txt')
    expect(await discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), ['OLD.txt'])).toEqual({ message: 'Discarded OLD.txt' })
    expect(await readdir(folder)).toContain('old.txt')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('undoes a staged move onto another tracked file', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'mv', '-f', 'old.txt', 'notes.txt')
    const paths = (await readWorkingTree(onThisComputer(folder))).map((change) => change.path)
    await discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), paths)
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toContain('line 1\n')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('loses nothing when the Recycle Bin refuses a file, and says which', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'draft.txt'), 'hello\n')
    await writeFile(join(folder, 'notes.txt'), 'edited\n')
    const before = await readWorkingTree(onThisComputer(folder))
    const refusing = () => Promise.reject(new Error('Failed to move item to trash'))
    await expect(discardPaths(onThisComputer(folder, refusing), ['notes.txt', 'draft.txt'])).rejects.toThrow(
      'couldn’t move draft.txt to the Recycle Bin: Failed to move item to trash',
    )
    expect(await readWorkingTree(onThisComputer(folder))).toEqual(before)
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('edited\n')
  })

  it('refuses no paths, a path with no changes, and a submodule', async () => {
    const folder = await repoWithFiles()
    await addMovedSubmoduleInFixture(fixtures, folder)
    const discard = (...paths: string[]) => discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), paths)
    await expect(discard()).rejects.toThrow('No files were named')
    await expect(discard('missing.txt')).rejects.toThrow('missing.txt has no uncommitted changes')
    await expect(discard('libs/core')).rejects.toThrow('inside the submodule itself')
  })

  it('refuses in the middle of a merge, leaving the changes', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'dirty\n')
    await writeFile(join(folder, '.git', 'MERGE_HEAD'), '0'.repeat(40) + '\n')
    await expect(discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), ['notes.txt'])).rejects.toThrow('A merge is in progress')
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('dirty\n')
  })

  it('puts back a file left with conflicts, counting a path named twice once', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'stashed conflict\nline 2\nline 3\n')
    await gitInFixture(fixtures, folder, 'stash', '--quiet')
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed conflict\nline 2\nline 3\n', 'Diverge notes')
    await gitInFixture(fixtures, folder, 'stash', 'pop', '--quiet').catch(() => {})
    expect(await unfinishedOperation(onThisComputer(folder))).toBe('conflicts')

    expect(await discardPaths(onThisComputer(folder, recycleBin(folder).trashItem), ['notes.txt', 'notes.txt'])).toEqual({ message: 'Discarded notes.txt' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('committed conflict\nline 2\nline 3\n')
    expect(await unfinishedOperation(onThisComputer(folder))).toBeNull()
  })
})

describe('discardPaths, where putting a file back would overwrite one git has no copy of', () => {
  /** Each arranges something in the way of putting `discard` back, and names it; git lists it as a change, or doesn't. */
  const cases = [
    {
      what: 'a new file where the moved one was',
      discard: 'moved.txt',
      inTheWay: 'old.txt',
      listed: true,
      arrange: async (folder: string) => {
        await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'moved.txt')
        await writeFile(join(folder, 'old.txt'), 'mine\n')
      },
    },
    {
      what: 'an ignored file where a deleted one was',
      discard: 'old.txt',
      inTheWay: 'old.txt',
      listed: false,
      arrange: async (folder: string) => {
        await gitInFixture(fixtures, folder, 'rm', '--quiet', '--cached', 'old.txt')
        await writeFile(join(folder, '.git', 'info', 'exclude'), 'old.txt\n')
        await writeFile(join(folder, 'old.txt'), 'mine\n')
      },
    },
    {
      what: 'a file where the folder was',
      discard: 'docs/guide.txt',
      inTheWay: 'docs',
      listed: true,
      arrange: async (folder: string) => {
        await rm(join(folder, 'docs'), { recursive: true })
        await writeFile(join(folder, 'docs'), 'mine\n')
      },
    },
    {
      what: 'a new file where the one moved out of a folder was',
      discard: 'moved.txt',
      inTheWay: 'docs/guide.txt',
      listed: true,
      arrange: async (folder: string) => {
        await gitInFixture(fixtures, folder, 'mv', 'docs/guide.txt', 'moved.txt')
        await mkdir(join(folder, 'docs'), { recursive: true })
        await writeFile(join(folder, 'docs', 'keep.txt'), 'kept\n')
        await gitInFixture(fixtures, folder, 'add', 'docs/keep.txt')
        await writeFile(join(folder, 'docs', 'guide.txt'), 'mine\n')
      },
    },
    {
      what: 'a staged folder where the file was',
      discard: 'old.txt',
      inTheWay: 'old.txt/deep/mine.txt',
      listed: true,
      arrange: async (folder: string) => {
        await rm(join(folder, 'old.txt'))
        await mkdir(join(folder, 'old.txt', 'deep'), { recursive: true })
        await writeFile(join(folder, 'old.txt', 'deep', 'mine.txt'), 'mine\n')
        await gitInFixture(fixtures, folder, 'add', '--all')
      },
    },
    {
      what: 'a folder where the file was',
      discard: 'old.txt',
      inTheWay: 'old.txt/deep/mine.txt',
      listed: false,
      arrange: async (folder: string) => {
        await rm(join(folder, 'old.txt'))
        await mkdir(join(folder, 'old.txt', 'deep'), { recursive: true })
        await writeFile(join(folder, 'old.txt', 'deep', 'mine.txt'), 'mine\n')
      },
    },
  ]

  async function arranged({ arrange }: (typeof cases)[number]) {
    const folder = await repoWithFiles()
    await mkdir(join(folder, 'docs'))
    await commitInFixture(fixtures, folder, 'docs/guide.txt', 'guide\n', 'Add a guide')
    await arrange(folder)
    return folder
  }

  it.each(cases)('refuses for $what, changing nothing', async (example) => {
    const folder = await arranged(example)
    const before = await readWorkingTree(onThisComputer(folder))
    const bin = recycleBin(folder)
    await expect(discardPaths(onThisComputer(folder, bin.trashItem), [example.discard])).rejects.toThrow(
      discardWouldOverwrite(example.discard, example.inTheWay),
    )
    expect(await readFile(join(folder, example.inTheWay), 'utf8')).toBe('mine\n')
    expect(bin.contents).toEqual({})
    expect(await readWorkingTree(onThisComputer(folder))).toEqual(before)
  })

  it.each(cases.filter(({ listed }) => listed))('moves it to the Recycle Bin first when everything is discarded, for $what', async (example) => {
    const folder = await arranged(example)
    const bin = recycleBin(folder)
    const paths = (await readWorkingTree(onThisComputer(folder))).map((change) => change.path)
    await discardPaths(onThisComputer(folder, bin.trashItem), paths)
    expect(bin.contents).toMatchObject({ [example.inTheWay]: 'mine\n' })
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readFile(join(folder, 'docs', 'guide.txt'), 'utf8')).toBe('guide\n')
  })

  // Where the disk takes the two names for one (Windows), git lists only the staged one; elsewhere it lists both.
  it('takes a new file out of the way though its name on disk differs in case from the one staged', async () => {
    const folder = await repoWithFiles()
    await rm(join(folder, 'old.txt'))
    await mkdir(join(folder, 'old.txt'))
    await writeFile(join(folder, 'old.txt', 'New.txt'), 'mine\n')
    await gitInFixture(fixtures, folder, 'add', '--all')
    await rename(join(folder, 'old.txt', 'New.txt'), join(folder, 'old.txt', 'new.txt'))
    const paths = (await readWorkingTree(onThisComputer(folder))).map((change) => change.path)
    const bin = recycleBin(folder)
    await discardPaths(onThisComputer(folder, bin.trashItem), paths)
    expect(Object.values(bin.contents)).toEqual(['mine\n'])
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })

  it('discards both changes of a path: the file git was told to forget, and the one still there', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'rm', '--quiet', '--cached', 'old.txt')
    await writeFile(join(folder, 'old.txt'), 'mine\n')
    const bin = recycleBin(folder)
    expect(await discardPaths(onThisComputer(folder, bin.trashItem), ['old.txt'])).toEqual({ message: 'Discarded old.txt' })
    expect(bin.contents).toEqual({ 'old.txt': 'mine\n' })
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readWorkingTree(onThisComputer(folder))).toEqual([])
  })
})

describe('discardFileRun', () => {
  it('reverts a single unstaged block while leaving other unstaged blocks and staged changes alone', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'line 1\nstaged 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n')
    await gitInFixture(fixtures, folder, 'add', 'notes.txt')
    await writeFile(join(folder, 'notes.txt'), 'line 1\nstaged 2\nblock A\nline 4\nline 5\nline 6\nline 7\nblock B\nline 9\nline 10\n')

    const diff = await workingTreeDiff(onThisComputer(folder), 'notes.txt', 'unstaged', MAX_GIT_OUTPUT_BYTES)
    const hunks = diff.kind === 'hunks' ? diff.hunks : []
    const runs = changeRuns(hunks[0]!)
    expect(runs).toHaveLength(2)

    expect(await discardFileRun(onThisComputer(folder), { path: 'notes.txt', hunk: hunks[0]!, run: runs[0]! }, MAX_GIT_OUTPUT_BYTES)).toEqual({
      message: 'Discarded a block of notes.txt',
    })
    const afterFirst = await readFile(join(folder, 'notes.txt'), 'utf8')
    expect(afterFirst).toContain('staged 2\nline 3\n')
    expect(afterFirst).toContain('block B\n')

    // Discarding the last remaining unstaged block restores the working tree to the index, keeping staged changes.
    const secondDiff = await workingTreeDiff(onThisComputer(folder), 'notes.txt', 'unstaged', MAX_GIT_OUTPUT_BYTES)
    const secondHunk = secondDiff.kind === 'hunks' ? secondDiff.hunks[0]! : expect.unreachable()
    const secondRun = changeRuns(secondHunk)[0]!
    expect(await discardFileRun(onThisComputer(folder), { path: 'notes.txt', hunk: secondHunk, run: secondRun }, MAX_GIT_OUTPUT_BYTES)).toEqual({
      message: 'Discarded a block of notes.txt',
    })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toContain('staged 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n')
    const [remaining] = await readWorkingTree(onThisComputer(folder))
    expect(remaining?.staged).toBe('all')
    expect(remaining?.unstagedHalf).toBeNull()
  })

  it('refuses untracked files, stale hunks, and unfinished merge/rebase', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'brand-new.txt'), 'hi\n')
    await expect(
      discardFileRun(onThisComputer(folder), { path: 'brand-new.txt', hunk: { oldStart: 0, newStart: 1, context: '', lines: ['+hi'] }, run: { start: 0, end: 1 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('untracked file')

    await writeFile(join(folder, 'notes.txt'), 'line 1\nchanged\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n')
    await expect(
      discardFileRun(onThisComputer(folder), { path: 'notes.txt', hunk: { oldStart: 1, newStart: 1, context: '', lines: ['-old', '+new'] }, run: { start: 0, end: 2 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('has changed since its diff was shown')

    await writeFile(join(folder, '.git', 'CHERRY_PICK_HEAD'), '0'.repeat(40) + '\n')
    await expect(
      discardFileRun(onThisComputer(folder), { path: 'notes.txt', hunk: { oldStart: 1, newStart: 1, context: '', lines: [] }, run: { start: 0, end: 1 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('A cherry-pick is in progress')
  })

  it('refuses a binary file, which has no blocks', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'pic.bin'), Buffer.from([0, 1, 2, 3]))
    await gitInFixture(fixtures, folder, 'add', 'pic.bin')
    await writeFile(join(folder, 'pic.bin'), Buffer.from([0, 9, 8, 7]))
    await expect(
      discardFileRun(onThisComputer(folder), { path: 'pic.bin', hunk: { oldStart: 1, newStart: 1, context: '', lines: [] }, run: { start: 0, end: 1 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('has changed since its diff was shown')
  })

  it.each([
    ['Windows line endings', (line: string) => `${line}\r\n`],
    ['Latin-1 text', (line: string) => `${line} caf\xe9\n`],
  ])('leaves every other byte of a file with %s as it was', async (_what, lineOf) => {
    const folder = await repoWithFiles()
    const bytes = (...lines: string[]) => Buffer.from(lines.map(lineOf).join(''), 'latin1')
    const middle = ['2', '3', '4', '5', '6', '7', '8', '9']
    await writeFile(join(folder, 'bytes.txt'), bytes('1', ...middle, '10'))
    await gitInFixture(fixtures, folder, '-c', 'core.autocrlf=false', 'add', 'bytes.txt')
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Add bytes')
    await writeFile(join(folder, 'bytes.txt'), bytes('first', ...middle, 'last'))

    const diff = await workingTreeDiff(onThisComputer(folder), 'bytes.txt', 'unstaged', MAX_GIT_OUTPUT_BYTES)
    const hunk = diff.kind === 'hunks' ? diff.hunks[0]! : expect.unreachable()
    await discardFileRun(onThisComputer(folder), { path: 'bytes.txt', hunk, run: changeRuns(hunk)[0]! }, MAX_GIT_OUTPUT_BYTES)
    expect(await readFile(join(folder, 'bytes.txt'))).toEqual(bytes('1', ...middle, 'last'))
  })
})

describe('insideRepoPath', () => {
  it('resolves files and trailing-slash folders inside the repository and refuses escaping paths', () => {
    const repo = resolve(fixtures.root, 'repo')
    const outside = resolve(fixtures.root, 'outside.txt')
    expect(insideRepoPath(onThisComputer(repo), 'a/b.txt')).toBe(join(repo, 'a', 'b.txt'))
    expect(insideRepoPath(onThisComputer(repo), 'scratch/')).toBe(join(repo, 'scratch'))
    expect(() => insideRepoPath(onThisComputer(repo), '../outside.txt')).toThrow('is outside the repository')
    expect(() => insideRepoPath(onThisComputer(repo), '.')).toThrow('is outside the repository')
    expect(() => insideRepoPath(onThisComputer(repo), outside)).toThrow('is outside the repository')
  })
})
