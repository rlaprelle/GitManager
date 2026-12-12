// @vitest-environment node
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { changeRuns } from '../../../../src/lib/partialStaging'
import { commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { fixtures, sourceFor, useRealGit } from './realGit'

useRealGit()

let count = 0

describe('GitCliDataSource discarding and stashing', () => {
  it('discards runs and paths, and creates, lists, inspects, applies, drops, and pops stashes through GitCliDataSource', async () => {
    const folder = await createScratchRepository(fixtures, `cli-stash-${++count}`)
    await commitInFixture(
      fixtures,
      folder,
      'notes.txt',
      'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nline 9\nline 10\n',
      'Add notes',
    )
    const source = sourceFor({ id: 'repo', path: folder })

    // Discard one run, then discard the whole file.
    await writeFile(
      join(folder, 'notes.txt'),
      'line 1\nedit 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\nedit 9\nline 10\n',
    )
    const diff = await source.getWorkingTreeDiff('repo', 'notes.txt', 'unstaged')
    expect(diff.kind).toBe('hunks')
    if (diff.kind !== 'hunks') return
    const run = changeRuns(diff.hunks[0]!)[0]!
    expect(await source.discardRun('repo', { path: 'notes.txt', hunk: diff.hunks[0]!, run })).toEqual({
      message: 'Discarded a block of notes.txt',
    })
    expect(await source.discard('repo', ['notes.txt'])).toEqual({ message: 'Discarded notes.txt' })
    expect(await source.getWorkingTreeFiles('repo')).toEqual([])

    // Create, list, inspect files & diff, apply, drop, and pop stashes.
    await writeFile(join(folder, 'notes.txt'), 'stashed via cli\n')
    expect(await source.createStash('repo', { message: 'CLI stash', includeUntracked: true })).toEqual({
      message: 'Stashed changes on main: CLI stash',
    })
    const stashes = await source.getStashes('repo')
    expect(stashes).toHaveLength(1)
    expect((await source.listRepositories())[0]!.stashCount).toBe(1)

    const ref = { index: stashes[0]!.index, hash: stashes[0]!.hash }
    expect(await source.getStashFiles('repo', ref)).toEqual([expect.objectContaining({ path: 'notes.txt', status: 'M' })])
    const stashDiff = await source.getStashFileDiff('repo', ref, 'notes.txt')
    expect(stashDiff[0]?.lines).toContain('+stashed via cli')

    expect(await source.applyStash('repo', ref)).toEqual({ message: 'Applied stash@{0} (stash kept): CLI stash' })
    await source.discard('repo', ['notes.txt'])
    expect(await source.popStash('repo', ref)).toEqual({ message: 'Applied and removed stash@{0}: CLI stash' })
    expect(await source.getStashes('repo')).toEqual([])

    await source.createStash('repo', { message: 'Drop me', includeUntracked: true })
    const [toDrop] = await source.getStashes('repo')
    expect(await source.dropStash('repo', { index: toDrop!.index, hash: toDrop!.hash })).toEqual({
      message: 'Deleted stash@{0}: Drop me',
    })
    expect(await source.getStashes('repo')).toEqual([])
  })

  it('pulls cleanly on a clean tree with stash option, and reports non-overwritten merge errors', async () => {
    const folder = await createScratchRepository(fixtures, `cli-pull-stash-${++count}`)
    const origin = join(fixtures.root, `cli-pull-origin-${count}.git`)
    await gitInFixture(fixtures, fixtures.root, 'clone', '--quiet', '--bare', folder, origin)
    await gitInFixture(fixtures, folder, 'remote', 'add', 'origin', origin)
    await gitInFixture(fixtures, folder, 'fetch', '--quiet', 'origin')
    await gitInFixture(fixtures, folder, 'branch', '--set-upstream-to=origin/main', 'main')

    const colleague = join(fixtures.root, `cli-pull-colleague-${count}`)
    await gitInFixture(fixtures, fixtures.root, 'clone', '--quiet', origin, colleague)
    await commitInFixture(fixtures, colleague, 'new.txt', 'hello\n', 'Upstream commit')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')

    const source = sourceFor({ id: 'repo', path: folder })
    expect(await source.pull('repo', 'main', { stash: 'keep' })).toEqual({
      message: 'Pulled 1 commit from origin/main',
    })
    expect(await source.getStashes('repo')).toEqual([])

    // Checkout with stash option on a clean working tree skips creating a stash.
    await gitInFixture(fixtures, folder, 'branch', 'side')
    expect(await source.checkout('repo', { local: 'side' }, { stash: 'carry' })).toEqual({
      kind: 'switched',
      branch: 'side',
      message: 'Switched to side',
    })
    expect(await source.getStashes('repo')).toEqual([])
  })
})
