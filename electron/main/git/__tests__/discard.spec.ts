// @vitest-environment node
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { changeRuns } from '../../../../src/lib/partialStaging'
import { discardFileRun, discardPaths, insideRepoPath, removeDirectly } from '../discard'
import { MAX_GIT_OUTPUT_BYTES } from '../../../../src/lib/largeDiff'
import { unfinishedOperation } from '../merge'
import { applyStashEntry, createStash, readStashes } from '../stash'
import {
  addMovedSubmoduleInFixture,
  commitInFixture,
  createScratchRepository,
  gitInFixture,
} from './fixtures'
import { fixtures, useRealGit } from './realGit'
import { readWorkingTree, workingTreeDiff } from '../workingTree'

useRealGit()

let count = 0

async function repoWithFiles() {
  const folder = await createScratchRepository(fixtures, `discard-${++count}`)
  await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n', 'Add notes')
  await commitInFixture(fixtures, folder, 'old.txt', 'old content\n', 'Add old file')
  return folder
}

const exists = async (path: string) => (await stat(path).catch(() => null)) !== null

describe('discardPaths', () => {
  it('restores a tracked modified file (including staged changes) back to HEAD', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'staged change\n')
    await gitInFixture(fixtures, folder, 'add', 'notes.txt')
    await writeFile(join(folder, 'notes.txt'), 'staged + unstaged\n')

    expect(await discardPaths(folder, ['notes.txt'])).toEqual({ message: 'Discarded notes.txt' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toContain('line 1\n')
    expect(await readWorkingTree(folder)).toEqual([])
  })

  it('restores a deleted file (staged or unstaged) back from HEAD', async () => {
    const folder = await repoWithFiles()
    await rm(join(folder, 'old.txt'))
    await gitInFixture(fixtures, folder, 'add', 'old.txt')

    expect(await discardPaths(folder, ['old.txt'])).toEqual({ message: 'Discarded old.txt' })
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readWorkingTree(folder)).toEqual([])
  })

  it('moves untracked files and untracked folders to trashItem', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'draft.txt'), 'hello\n')
    await mkdir(join(folder, 'scratch'), { recursive: true })
    await writeFile(join(folder, 'scratch', 'a.txt'), 'a\n')
    const trashed: string[] = []
    const trash = vi.fn(async (fullPath: string) => {
      trashed.push(fullPath)
      await removeDirectly(fullPath)
    })

    expect(await discardPaths(folder, ['draft.txt', 'scratch/'], trash)).toEqual({ message: 'Discarded 2 files' })
    expect(trashed).toEqual([join(folder, 'draft.txt'), join(folder, 'scratch')])
    expect(await exists(join(folder, 'draft.txt'))).toBe(false)
    expect(await exists(join(folder, 'scratch'))).toBe(false)
    expect(await readWorkingTree(folder)).toEqual([])
  })

  it('unstages and trashes a newly added staged file (including before any commit)', async () => {
    const folder = await createScratchRepository(fixtures, `discard-unborn-${++count}`)
    await writeFile(join(folder, 'first.txt'), 'hello\n')
    await gitInFixture(fixtures, folder, 'add', 'first.txt')
    const trash = vi.fn(removeDirectly)

    expect(await discardPaths(folder, ['first.txt'], trash)).toEqual({ message: 'Discarded first.txt' })
    expect(trash).toHaveBeenCalledWith(join(folder, 'first.txt'))
    expect(await exists(join(folder, 'first.txt'))).toBe(false)
    expect(await readWorkingTree(folder)).toEqual([])
  })

  it('restores a staged rename: puts oldPath back and trashes the new path', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'mv', 'old.txt', 'moved.txt')
    const trash = vi.fn(removeDirectly)

    expect(await discardPaths(folder, ['moved.txt'], trash)).toEqual({ message: 'Discarded moved.txt' })
    expect(trash).toHaveBeenCalledWith(join(folder, 'moved.txt'))
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await exists(join(folder, 'moved.txt'))).toBe(false)
    expect(await readWorkingTree(folder)).toEqual([])
  })

  it('restores a staged rename whose target also existed in HEAD', async () => {
    const folder = await repoWithFiles()
    await gitInFixture(fixtures, folder, 'mv', '-f', 'old.txt', 'notes.txt')
    const trash = vi.fn(removeDirectly)
    // git reports a deletion of old.txt and modification of notes.txt when overwriting a distinct tracked file.
    const paths = (await readWorkingTree(folder)).map((change) => change.path)
    expect(await discardPaths(folder, paths, trash)).toEqual({ message: `Discarded ${paths.length} files` })
    expect(trash).not.toHaveBeenCalled()
    expect(await readFile(join(folder, 'old.txt'), 'utf8')).toBe('old content\n')
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toContain('line 1\n')
    expect(await readWorkingTree(folder)).toEqual([])
  })

  it('refuses empty paths, unknown paths, submodules, and unfinished merge/rebase/cherry-pick', async () => {
    const folder = await repoWithFiles()
    await expect(discardPaths(folder, [])).rejects.toThrow('No files were named')
    await expect(discardPaths(folder, ['missing.txt'])).rejects.toThrow('missing.txt has no uncommitted changes')

    await addMovedSubmoduleInFixture(fixtures, folder)
    await expect(discardPaths(folder, ['libs/core'])).rejects.toThrow('inside the submodule itself')

    await writeFile(join(folder, 'notes.txt'), 'dirty\n')
    await writeFile(join(folder, '.git', 'MERGE_HEAD'), '0'.repeat(40) + '\n')
    await expect(discardPaths(folder, ['notes.txt'])).rejects.toThrow('A merge is in progress')
    await rm(join(folder, '.git', 'MERGE_HEAD'))
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('dirty\n')
  })

  it('counts duplicate paths once and discards conflicted files left by a conflicting stash pop', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'stashed conflict\nline 2\nline 3\n')
    await createStash(folder, { message: 'stash conflict', includeUntracked: false })
    await commitInFixture(fixtures, folder, 'notes.txt', 'committed conflict\nline 2\nline 3\n', 'Diverge notes')
    const [stash] = await readStashes(folder)
    const pop = await applyStashEntry(folder, { index: 0, hash: stash!.hash }, true)
    expect(pop.conflicts).toEqual(['notes.txt'])
    expect(await unfinishedOperation(folder)).toBe('conflicts')

    expect(await discardPaths(folder, ['notes.txt', 'notes.txt'])).toEqual({ message: 'Discarded notes.txt' })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('committed conflict\nline 2\nline 3\n')
    expect(await readWorkingTree(folder)).toEqual([])
    expect(await unfinishedOperation(folder)).toBeNull()
  })
})

describe('discardFileRun', () => {
  it('reverts a single unstaged block while leaving other unstaged blocks and staged changes alone', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'notes.txt'), 'line 1\nstaged 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n')
    await gitInFixture(fixtures, folder, 'add', 'notes.txt')
    await writeFile(join(folder, 'notes.txt'), 'line 1\nstaged 2\nblock A\nline 4\nline 5\nline 6\nline 7\nblock B\nline 9\nline 10\n')

    const diff = await workingTreeDiff(folder, 'notes.txt', 'unstaged', MAX_GIT_OUTPUT_BYTES)
    const hunks = diff.kind === 'hunks' ? diff.hunks : []
    const runs = changeRuns(hunks[0]!)
    expect(runs).toHaveLength(2)

    expect(await discardFileRun(folder, { path: 'notes.txt', hunk: hunks[0]!, run: runs[0]! }, MAX_GIT_OUTPUT_BYTES)).toEqual({
      message: 'Discarded a block of notes.txt',
    })
    const afterFirst = await readFile(join(folder, 'notes.txt'), 'utf8')
    expect(afterFirst).toContain('staged 2\nline 3\n')
    expect(afterFirst).toContain('block B\n')

    // Discarding the last remaining unstaged block restores the working tree to the index, keeping staged changes.
    const secondDiff = await workingTreeDiff(folder, 'notes.txt', 'unstaged', MAX_GIT_OUTPUT_BYTES)
    const secondHunk = secondDiff.kind === 'hunks' ? secondDiff.hunks[0]! : expect.unreachable()
    const secondRun = changeRuns(secondHunk)[0]!
    expect(await discardFileRun(folder, { path: 'notes.txt', hunk: secondHunk, run: secondRun }, MAX_GIT_OUTPUT_BYTES)).toEqual({
      message: 'Discarded a block of notes.txt',
    })
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toContain('staged 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n')
    const [remaining] = await readWorkingTree(folder)
    expect(remaining?.staged).toBe('all')
    expect(remaining?.unstagedHalf).toBeNull()
  })

  it('refuses untracked files, stale hunks, and unfinished merge/rebase', async () => {
    const folder = await repoWithFiles()
    await writeFile(join(folder, 'brand-new.txt'), 'hi\n')
    await expect(
      discardFileRun(folder, { path: 'brand-new.txt', hunk: { oldStart: 0, newStart: 1, context: '', lines: ['+hi'] }, run: { start: 0, end: 1 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('untracked file')

    await writeFile(join(folder, 'notes.txt'), 'line 1\nchanged\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n')
    await expect(
      discardFileRun(folder, { path: 'notes.txt', hunk: { oldStart: 1, newStart: 1, context: '', lines: ['-old', '+new'] }, run: { start: 0, end: 2 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('has changed since its diff was shown')

    await writeFile(join(folder, '.git', 'CHERRY_PICK_HEAD'), '0'.repeat(40) + '\n')
    await expect(
      discardFileRun(folder, { path: 'notes.txt', hunk: { oldStart: 1, newStart: 1, context: '', lines: [] }, run: { start: 0, end: 1 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('A cherry-pick is in progress')
    await rm(join(folder, '.git', 'CHERRY_PICK_HEAD'))

    // Binary file has no hunks -> discardFileRun refuses.
    await commitInFixture(fixtures, folder, 'pic.bin', Buffer.from([0, 1, 2, 3]).toString('latin1'), 'Add binary')
    await writeFile(join(folder, 'pic.bin'), Buffer.from([0, 9, 8, 7]))
    await expect(
      discardFileRun(folder, { path: 'pic.bin', hunk: { oldStart: 1, newStart: 1, context: '', lines: [] }, run: { start: 0, end: 1 } }, MAX_GIT_OUTPUT_BYTES),
    ).rejects.toThrow('has changed since its diff was shown')

    // Newly staged file already deleted on disk skips trashItem cleanly.
    await writeFile(join(folder, 'gone.txt'), 'temp\n')
    await gitInFixture(fixtures, folder, 'add', 'gone.txt')
    await rm(join(folder, 'gone.txt'))
    const trash = vi.fn(removeDirectly)
    expect(await discardPaths(folder, ['gone.txt'], trash)).toEqual({ message: 'Discarded gone.txt' })
    expect(trash).not.toHaveBeenCalled()
  })
})

describe('insideRepoPath', () => {
  it('resolves files and trailing-slash folders inside the repository and refuses escaping paths', () => {
    const repo = resolve(fixtures.root, 'repo')
    const outside = resolve(fixtures.root, 'outside.txt')
    expect(insideRepoPath(repo, 'a/b.txt')).toBe(join(repo, 'a', 'b.txt'))
    expect(insideRepoPath(repo, 'scratch/')).toBe(join(repo, 'scratch'))
    expect(() => insideRepoPath(repo, '../outside.txt')).toThrow('is outside the repository')
    expect(() => insideRepoPath(repo, '.')).toThrow('is outside the repository')
    expect(() => insideRepoPath(repo, outside)).toThrow('is outside the repository')
  })
})
