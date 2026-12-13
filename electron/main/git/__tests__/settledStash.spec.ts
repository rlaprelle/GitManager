// @vitest-environment node
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NOTHING_IN_QUESTION } from '../../../../src/lib/stash'
import { carryingTo } from '../settledStash'
import { readStashCount } from '../stash'
import { readWorkingTree } from '../workingTree'
import { commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'

// Asking beforehand. Bringing a settled stash back is stash.spec's, through applyStashEntry.

useRealGit()

describe('carryingTo', () => {
  it('names the files the uncommitted changes would conflict in on another commit, none when they fit, changing nothing', async () => {
    const folder = await createScratchRepository(fixtures, 'settled')
    await commitInFixture(fixtures, folder, 'notes.txt', 'line 1\nline 2\nline 3\n', 'Add notes')
    await commitInFixture(fixtures, folder, 'old.txt', 'old content\n', 'Add old file')
    await gitInFixture(fixtures, folder, 'checkout', '--quiet', '-b', 'other')
    await commitInFixture(fixtures, folder, 'notes.txt', 'theirs\nline 2\nline 3\n', 'Theirs')
    await gitInFixture(fixtures, folder, 'checkout', '--quiet', 'main')
    expect(await carryingTo(folder, 'refs/heads/other')).toEqual(NOTHING_IN_QUESTION)

    await writeFile(join(folder, 'notes.txt'), 'mine\nline 2\nline 3\n')
    await writeFile(join(folder, 'old.txt'), 'staged\n')
    await gitInFixture(fixtures, folder, 'add', 'old.txt')
    const before = await readWorkingTree(folder)
    expect(await carryingTo(folder, 'refs/heads/other')).toEqual({ ...NOTHING_IN_QUESTION, conflicts: ['notes.txt'] })
    expect(await carryingTo(folder, 'refs/heads/main')).toEqual(NOTHING_IN_QUESTION)
    expect(await readWorkingTree(folder)).toEqual(before)
    expect(await readStashCount(folder)).toBe(0)
  })

  it('has nothing to say when git can’t stash the changes at all: stashing them says why, if it’s asked for', async () => {
    const folder = await createScratchRepository(fixtures, 'not-stashable')
    await writeFile(join(folder, 'planned.txt'), 'new\n')
    await gitInFixture(fixtures, folder, 'add', '--intent-to-add', 'planned.txt')
    expect(await carryingTo(folder, 'refs/heads/main')).toEqual(NOTHING_IN_QUESTION)
  })
})
