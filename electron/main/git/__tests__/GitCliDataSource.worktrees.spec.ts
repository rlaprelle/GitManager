// @vitest-environment node
import { rm, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { lastFetchIn } from '../fetchHead'
import type { GitFolder } from '../host/GitHost'
import { GitRepositories, type SharedReading } from '../parts/GitRepositories'
import { isWorktreeThere } from '../worktrees'
import { addMovedSubmoduleInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { checkoutRepository, fixtures, onThisComputer, useRealGit } from './realGit'

// GitCliDataSource on real git: the folders a repository has, and what is read of each. Its other areas are in the
// GitCliDataSource.*.spec.ts beside it.
useRealGit()

const repositories = new GitRepositories()

/** Adds a worktree at `path`, on a new branch named after its folder (with no spaces, which git refuses in a name). */
async function addWorktree(repo: string, path: string): Promise<string> {
  await gitInFixture(fixtures, repo, 'worktree', 'add', '--quiet', '-b', basename(path).replaceAll(' ', '-'), path)
  return path
}

/** `path` on a host that counts the git processes it starts. */
function counted(path: string): { folder: GitFolder; processes: () => number } {
  const { host } = onThisComputer(path)
  let processes = 0
  return {
    folder: { host: { ...host, run: (...args) => (processes++, host.run(...args)) }, path },
    processes: () => processes,
  }
}

describe('the folders a repository has', () => {
  it('are the same asked from the main one or from a worktree, one whose folder has gone included', async () => {
    const main = await createScratchRepository(fixtures, 'family')
    const here = await addWorktree(main, join(fixtures.root, 'family-here'))
    const gone = await addWorktree(main, join(fixtures.root, 'family gone'))
    await rm(gone, { recursive: true, maxRetries: 5 })
    // Git lists them by path.
    const family = { commonDir: join(main, '.git'), main, worktrees: [gone, here] }

    expect(await repositories.familyOf(onThisComputer(main))).toEqual(family)
    expect(await repositories.familyOf(onThisComputer(here))).toEqual(family)
  })

  it('are found with one process when there are no worktrees', async () => {
    const main = await createScratchRepository(fixtures, 'family-alone')
    const { folder, processes } = counted(main)
    expect(await repositories.familyOf(folder)).toEqual({ commonDir: join(main, '.git'), main, worktrees: [] })
    expect(processes()).toBe(1)
  })

  it('have no main one, and so no worktrees to show under it, in a bare repository', async () => {
    const bare = join(fixtures.root, 'family-bare.git')
    await gitInFixture(fixtures, fixtures.root, 'clone', '--quiet', '--bare', await createScratchRepository(fixtures, 'family-to-bare'), bare)
    const worktree = await addWorktree(bare, join(fixtures.root, 'family-of-bare'))
    expect(await repositories.familyOf(onThisComputer(worktree))).toEqual({ commonDir: bare, main: null, worktrees: [] })
  })

  it('include a submodule’s own working folder, which git lists as its git folder', async () => {
    const outer = await createScratchRepository(fixtures, 'family-outer')
    await addMovedSubmoduleInFixture(fixtures, outer)
    const submodule = join(outer, 'libs', 'core')
    const worktree = await addWorktree(submodule, join(fixtures.root, 'family-of-submodule'))
    const commonDir = join(outer, '.git', 'modules', 'libs', 'core')

    expect(await repositories.familyOf(onThisComputer(submodule))).toEqual({ commonDir, main: submodule, worktrees: [worktree] })
    // From its worktree git gives only the git folder, which is nothing to open.
    expect(await repositories.familyOf(onThisComputer(worktree))).toEqual({ commonDir, main: null, worktrees: [] })
  })

  it('aren’t read in a worktree without its .git, where git would answer for the repository around it', async () => {
    const main = await createScratchRepository(fixtures, 'family-around')
    const inside = await addWorktree(main, join(main, '.claude', 'wt'))
    await rm(join(inside, '.git'))
    await expect(repositories.familyOf(onThisComputer(inside))).rejects.toThrow(/^Folder not found/)
  })

  it('aren’t read in a folder that has gone, which isn’t taken for git missing', async () => {
    const gone = join(fixtures.root, 'family-never-was')
    await expect(repositories.familyOf(onThisComputer(gone))).rejects.toThrow(/^Folder not found/)
  })

  it('aren’t read in a bare repository’s own folder, which has no files to show', async () => {
    const bare = join(fixtures.root, 'family-only-bare.git')
    await gitInFixture(fixtures, fixtures.root, 'init', '--quiet', '--bare', bare)
    await expect(repositories.familyOf(onThisComputer(bare))).rejects.toThrow(/^Folder not found/)
  })

  it('can’t be read where git can’t read the .git', async () => {
    const damaged = await createScratchRepository(fixtures, 'family-damaged')
    await rm(join(damaged, '.git', 'HEAD'))
    await expect(repositories.familyOf(onThisComputer(damaged))).rejects.toThrow('not a git repository')
  })
})

describe('reading a repository with its worktrees', () => {
  /** Reads a repository as the list does: its folders, what they share once, then each of them. */
  async function processesToRead(path: string): Promise<number> {
    const { folder, processes } = counted(path)
    const { commonDir, worktrees } = await repositories.familyOf(folder)
    const reading = repositories.readShared(folder, commonDir)
    const shared = () => reading
    const summaries = [
      await repositories.summarize(folder, { shared }),
      ...(await Promise.all(worktrees.map((worktree) => repositories.summarize({ ...folder, path: worktree }, { shared, isWorktree: true })))),
    ]
    expect(summaries.map((summary) => summary.problem)).toEqual(summaries.map(() => null))
    return processes()
  }

  it('takes one process more for the list of worktrees and one for each, and none more without any', async () => {
    const main = await createScratchRepository(fixtures, 'processes')
    expect(await processesToRead(main)).toBe(4)
    await addWorktree(main, join(fixtures.root, 'processes-one'))
    await addWorktree(main, join(fixtures.root, 'processes-two'))
    expect(await processesToRead(main)).toBe(7)
  })

  it('shows a worktree’s own branch and changes, with what it shares as it was given', async () => {
    const main = await createScratchRepository(fixtures, 'sharing')
    const worktree = await addWorktree(main, join(fixtures.root, 'sharing-worktree'))
    await writeFile(join(worktree, 'new.txt'), 'new\n')
    const shared: SharedReading = { remotes: ['origin'], latestCommit: '2026-01-02T03:04:05Z', lastFetch: '2026-02-03T04:05:06.000Z' }
    const summary = await repositories.summarize(onThisComputer(worktree), { shared: async () => shared, isWorktree: true })
    expect(summary).toMatchObject({
      name: 'sharing-worktree',
      currentBranch: 'sharing-worktree',
      changedFileCount: 1,
      sync: { tracking: { kind: 'local-only' } },
      latestCommit: shared.latestCommit,
      lastFetch: shared.lastFetch,
      problem: null,
    })
  })

  it('says a worktree without its .git has no folder, rather than read the repository around it', async () => {
    const main = await createScratchRepository(fixtures, 'around')
    const inside = onThisComputer(await addWorktree(main, join(main, '.claude', 'wt')))
    expect(await isWorktreeThere(inside)).toBe(true)
    await rm(join(inside.path, '.git'))
    expect(await isWorktreeThere(inside)).toBe(false)

    let askedForShared = false
    const shared = async (): Promise<SharedReading> => {
      askedForShared = true
      return { remotes: [], latestCommit: null, lastFetch: null }
    }
    expect(await repositories.summarize(inside, { shared, isWorktree: true })).toMatchObject({ problem: 'Folder not found', currentBranch: null })
    expect(askedForShared).toBe(false)
  })

  it('counts a fetch made in a worktree as the repository’s', async () => {
    const { folder: main } = await checkoutRepository()
    const worktree = await addWorktree(main, join(fixtures.root, 'fetched-worktree'))
    const { host } = onThisComputer(main)
    const { commonDir } = await repositories.familyOf(onThisComputer(main))
    const before = new Date('2026-01-02T03:04:05.000Z')
    await utimes(join(commonDir, 'FETCH_HEAD'), before, before)
    expect(await lastFetchIn(host.files, commonDir)).toBe(before.toISOString())

    await gitInFixture(fixtures, worktree, 'fetch', '--quiet')
    const fetched = (await stat(join(commonDir, 'worktrees', 'fetched-worktree', 'FETCH_HEAD'))).mtime.toISOString()
    expect(await lastFetchIn(host.files, commonDir)).toBe(fetched)
    expect((await repositories.summarize(onThisComputer(main))).lastFetch).toBe(fetched)
  })
})
