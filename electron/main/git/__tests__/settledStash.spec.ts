// @vitest-environment node
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { conflictsCarryingTo } from '../settledStash'
import { readStashCount } from '../stash'
import { readWorkingTree } from '../workingTree'
import { commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'

// Asking beforehand. Bringing a settled stash back is stash.spec's, through applyStashEntry.

useRealGit()

describe('conflictsCarryingTo', () => {
  it('names the files the uncommitted changes would conflict in on another commit, null when they fit, changing nothing', async () => {
    const folder = await createScratchRepository(fixtures, 'settled')
    await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\n', 'Add notes')
    await commitInFixture(fixtures, folder, 'old.txt', 'old content\n', 'Add old file')
    await gitInFixture(fixtures, folder, 'checkout', '--quiet', '-b', 'other')
    await commitInFixture(fixtures, folder, 'notes.txt', 'theirs\nline 2\nline 3\n', 'Theirs')
    await gitInFixture(fixtures, folder, 'checkout', '--quiet', 'main')
    expect(await conflictsCarryingTo(folder, 'refs/heads/other')).toBeNull()

    await writeFile(join(folder, 'notes.txt'), 'mine\nline 2\nline 3\n')
    await writeFile(join(folder, 'old.txt'), 'staged\n')
    await gitInFixture(fixtures, folder, 'add', 'old.txt')
    const before = await readWorkingTree(folder)
    expect(await conflictsCarryingTo(folder, 'refs/heads/other')).toEqual(['notes.txt'])
    expect(await conflictsCarryingTo(folder, 'refs/heads/main')).toBeNull()
    expect(await readWorkingTree(folder)).toEqual(before)
    expect(await readStashCount(folder)).toBe(0)
  })

  it('answers null when git can’t stash the changes at all: stashing them says why, if it’s asked for', async () => {
    const folder = await createScratchRepository(fixtures, 'not-stashable')
    await writeFile(join(folder, 'planned.txt'), 'new\n')
    await gitInFixture(fixtures, folder, 'add', '--intent-to-add', 'planned.txt')
    expect(await conflictsCarryingTo(folder, 'refs/heads/main')).toBeNull()
  })
})
