// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { commitInFixture, createRepositoryWithRemote, gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'
import { git, mergeRepository, repositoryName, snapshot, sourceOver } from './realGitMerge'

// Merging on real git: completing a merge, and what refuses one. See merge.spec.ts for the rest.
useRealGit()

describe('GitCliDataSource merging', () => {
  it('commits the resolved merge with both parents and git’s message, then moves main there', async () => {
    const { folder, source } = await mergeRepository()
    await writeFile(join(folder, 'notes.txt'), 'untracked and unrelated: must survive\n')
    const preview = await source.previewMerge('repo', 'feature/login')
    const resolved = 'resolved by hand\n'
    const { message } = await source.merge('repo', preview, [{ path: 'session.ts', text: resolved }])

    expect(message).toBe('Merged feature/login into main (1 commit)')
    expect(await git(folder, 'log', '-1', '--format=%P')).toBe(`${preview.ours} ${preview.theirs}`)
    expect(await git(folder, 'log', '-1', '--format=%s')).toBe("Merge branch 'feature/login'")
    expect(await readFile(join(folder, 'session.ts'), 'utf8')).toBe(resolved)
    expect(await readFile(join(folder, 'login.ts'), 'utf8')).toBe('export const login = () => true\n')
    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('untracked and unrelated: must survive\n')
    expect(await git(folder, 'status', '--porcelain=v1')).toBe('?? notes.txt')
  })

  it('fast-forwards without a merge commit', async () => {
    const { folder, source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/ahead')
    expect((await source.merge('repo', preview, [])).message).toBe('Moved main forward to feature/ahead (1 commit)')
    expect(await git(folder, 'rev-parse', 'HEAD')).toBe(preview.theirs)
  })

  it('makes a clean merge commit with no resolutions', async () => {
    const { folder, source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/apart')
    await source.merge('repo', preview, [])
    expect(await git(folder, 'log', '-1', '--format=%P')).toBe(`${preview.ours} ${preview.theirs}`)
    expect(await readFile(join(folder, 'apart.txt'), 'utf8')).toBe('apart\n')
  })

  it('names a remote branch the way git does', async () => {
    const folder = await createRepositoryWithRemote(fixtures, repositoryName('merge-remote'))
    await gitInFixture(fixtures, folder, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, folder, 'config', 'user.email', 'grace@example.com')
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    const source = sourceOver(folder)
    const preview = await source.previewMerge('repo', 'origin/feature/remote')
    await source.merge('repo', preview, [])
    expect(await git(folder, 'log', '-1', '--format=%s')).toBe("Merge remote-tracking branch 'origin/feature/remote'")
  })

  it('merges the local branch when a remote branch has the same name, as the dialog says it will', async () => {
    const folder = await createRepositoryWithRemote(fixtures, repositoryName('merge-shared-name'))
    await gitInFixture(fixtures, folder, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, folder, 'config', 'user.email', 'grace@example.com')
    // Someone made a local branch called origin/main and committed to it; origin's main is elsewhere.
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'origin/main')
    await commitInFixture(fixtures, folder, 'stray.txt', 'stray\n', 'Work on the stray branch')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    const localTip = await git(folder, 'rev-parse', 'refs/heads/origin/main')
    expect(await git(folder, 'rev-parse', 'refs/remotes/origin/main')).not.toBe(localTip)

    const source = sourceOver(folder)
    const preview = await source.previewMerge('repo', 'origin/main')
    expect(preview).toMatchObject({ theirs: localTip, commits: 1, outcome: 'merge-commit' })
    await source.merge('repo', preview, [])
    expect(await git(folder, 'log', '-1', '--format=%P')).toBe(`${preview.ours} ${localTip}`)
    expect(await git(folder, 'log', '-1', '--format=%s')).toBe("Merge branch 'origin/main'")
  })

  it('refuses, changing nothing, when a conflict has no resolution or a resolution names another file', async () => {
    const { folder, source } = await mergeRepository()
    const before = await snapshot(folder)
    const preview = await source.previewMerge('repo', 'feature/login')
    await expect(source.merge('repo', preview, [])).rejects.toThrow('session.ts still has conflicts to resolve')
    await expect(
      source.merge('repo', preview, [
        { path: 'session.ts', text: 'x\n' },
        { path: 'README.md', text: 'x\n' },
      ]),
    ).rejects.toThrow('Not a conflicted file of this merge: README.md')
    expect(await snapshot(folder)).toEqual(before)
  })

  it('refuses resolutions for a fast-forward, which has nothing to resolve, and changes nothing', async () => {
    const { folder, source } = await mergeRepository()
    const before = await snapshot(folder)
    const preview = await source.previewMerge('repo', 'feature/ahead')
    await expect(source.merge('repo', preview, [{ path: 'session.ts', text: 'x\n' }])).rejects.toThrow('a fast-forward has nothing to resolve')
    expect(await snapshot(folder)).toEqual(before)
  })

  it('passes on git’s own reason, changing nothing, when the last step fails for something other than files in the way', async () => {
    const { folder, source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/login')
    const before = await snapshot(folder)
    // As while another git command runs in the repository: it holds the index, so the branch can't be moved.
    const indexLock = join(folder, '.git', 'index.lock')
    await writeFile(indexLock, '')
    try {
      await expect(source.merge('repo', preview, [{ path: 'session.ts', text: 'x\n' }])).rejects.toThrow(/Unable to create .*index\.lock/)
    } finally {
      await rm(indexLock)
    }
    expect(await snapshot(folder)).toEqual(before)
  })

  it('refuses, changing nothing, when a branch moved after the preview', async () => {
    const { folder, source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/login')
    await commitInFixture(fixtures, folder, 'later.txt', 'later\n', 'A commit made meanwhile in a terminal')
    const before = await snapshot(folder)
    await expect(source.getMergeConflicts('repo', preview)).rejects.toThrow(/has moved since/)
    await expect(source.merge('repo', preview, [{ path: 'session.ts', text: 'x\n' }])).rejects.toThrow(/has moved since/)
    expect(await snapshot(folder)).toEqual(before)
  })

  it('refuses, changing nothing, when uncommitted changes are in the way', async () => {
    const { folder, source } = await mergeRepository()
    await writeFile(join(folder, 'session.ts'), 'edited, not committed\n')
    const before = await snapshot(folder)
    const preview = await source.previewMerge('repo', 'feature/login')
    await expect(source.merge('repo', preview, [{ path: 'session.ts', text: 'x\n' }])).rejects.toThrow(/uncommitted changes.*session\.ts/)
    expect(await snapshot(folder)).toEqual(before)
  })

  it('refuses, changing nothing, when another branch has been checked out at the same commit', async () => {
    const { folder, source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/login')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'other')
    await expect(source.getMergeConflicts('repo', preview)).rejects.toThrow(/moved since/)
    await expect(source.merge('repo', preview, [{ path: 'session.ts', text: 'x\n' }])).rejects.toThrow(/moved since/)
    expect(await git(folder, 'rev-parse', 'other')).toBe(preview.ours)
    expect(await git(folder, 'rev-parse', 'main')).toBe(preview.ours)
  })

  it('really makes the merge whatever branch.<name>.mergeoptions says', async () => {
    const { folder, source } = await mergeRepository()
    await gitInFixture(fixtures, folder, 'config', 'branch.main.mergeoptions', '--squash')
    const preview = await source.previewMerge('repo', 'feature/apart')
    await source.merge('repo', preview, [])
    expect(await git(folder, 'log', '-1', '--format=%P')).toBe(`${preview.ours} ${preview.theirs}`)
    expect(await git(folder, 'status', '--porcelain=v1')).toBe('')
  })

  it('keeps settings the app was started with for the last step too, and its own still win', async () => {
    const { folder, source } = await mergeRepository()
    const started = {
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'user.name',
      GIT_CONFIG_VALUE_0: 'Set In The Environment',
      GIT_CONFIG_KEY_1: 'branch.main.mergeoptions',
      GIT_CONFIG_VALUE_1: '--squash',
    }
    for (const [name, value] of Object.entries(started)) vi.stubEnv(name, value)
    try {
      const preview = await source.previewMerge('repo', 'feature/apart')
      await source.merge('repo', preview, [])
      expect(await git(folder, 'log', '-1', '--format=%P')).toBe(`${preview.ours} ${preview.theirs}`)
      // The reflog records who moved the branch, which shows the settings that step ran with.
      expect(await git(folder, 'log', '-g', '-1', '--format=%gn')).toBe('Set In The Environment')
    } finally {
      for (const name of Object.keys(started)) vi.stubEnv(name, undefined)
    }
  })

  it('signs the merge commit when commit.gpgsign asks for it', async () => {
    const { folder, source } = await mergeRepository()
    await gitInFixture(fixtures, folder, 'config', 'commit.gpgsign', 'true')
    await gitInFixture(fixtures, folder, 'config', 'gpg.program', 'no-such-signing-program')
    const before = await snapshot(folder)
    const preview = await source.previewMerge('repo', 'feature/apart')
    await expect(source.merge('repo', preview, [])).rejects.toThrow(/sign|gpg/i)
    expect(await snapshot(folder)).toEqual(before)
  })

  it('refuses a merge that isn’t the preview’s: hashes that aren’t full hashes', async () => {
    const { source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/login')
    await expect(source.merge('repo', { ...preview, ours: '--all' }, [])).rejects.toThrow('Not a merge this app worked out')
  })

  it('says what to do when git doesn’t know who the user is, and changes nothing', async () => {
    const { folder, source } = await mergeRepository()
    await gitInFixture(fixtures, folder, 'config', '--unset', 'user.name')
    await gitInFixture(fixtures, folder, 'config', '--unset', 'user.email')
    // Otherwise git may guess a name and email from the machine and commit anyway.
    await gitInFixture(fixtures, folder, 'config', 'user.useConfigOnly', 'true')
    const before = await snapshot(folder)
    const preview = await source.previewMerge('repo', 'feature/apart')
    await expect(source.merge('repo', preview, [])).rejects.toThrow(/set user\.name and user\.email/)
    expect(await snapshot(folder)).toEqual(before)
  })
})
