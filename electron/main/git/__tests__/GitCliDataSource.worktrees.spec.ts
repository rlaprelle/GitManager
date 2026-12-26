// @vitest-environment node
import { mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NOT_A_REPOSITORY, WORKTREE_STAYS_LISTED } from '../../../../src/lib/worktrees'
import type { FoundRepository, Repository } from '../../../../src/types/git'
import { folderId } from '../../library/listedFolders'
import { RepositoryLibrary, type StoredRepository } from '../../library/RepositoryLibrary'
import { lastFetchIn } from '../fetchHead'
import { GitCliDataSource } from '../GitCliDataSource'
import { gitParts } from '../gitParts'
import type { GitFolder } from '../host/GitHost'
import { GitRepositories, type SharedReading } from '../parts/GitRepositories'
import { isWorktreeThere } from '../worktrees'
import { addMovedSubmoduleInFixture, commitInFixture, createScratchRepository, gitInFixture } from './fixtures'
import { checkoutRepository, fixtures, gitCliSource, memoryCatalog, onThisComputer, sourceFor, useRealGit } from './realGit'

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

const namesOf = (rows: readonly Repository[]) => rows.map(({ name }) => name)

/** A repository with a worktree in its own folder and one beside it. */
async function repositoryWithWorktrees(name: string) {
  const main = await createScratchRepository(fixtures, name)
  const inside = await addWorktree(main, join(main, '.claude', `${name}-inside`))
  const beside = await addWorktree(main, join(fixtures.root, `${name}-beside`))
  return { main, inside, beside }
}

describe('listing a repository with its worktrees', () => {
  it('lists them after it, each opening as a repository does', async () => {
    const { main, inside, beside } = await repositoryWithWorktrees('listed')
    await writeFile(join(beside, 'new.txt'), 'new\n')
    const source = sourceFor({ id: 'repo', path: main })
    const rows = await source.listRepositories()
    expect(rows.map(({ path, worktreeOf, currentBranch, problem }) => [path, worktreeOf, currentBranch, problem])).toEqual([
      [main, null, 'main', null],
      [inside, 'repo', 'listed-inside', null],
      [beside, 'repo', 'listed-beside', null],
    ])
    expect((await source.getWorkingTreeFiles(rows[2]!.id)).map(({ path }) => path)).toEqual(['new.txt'])
  })

  it('gives them the same ids at every start', async () => {
    const { main } = await repositoryWithWorktrees('same-ids')
    const list = async () => (await sourceFor({ id: 'repo', path: main }).listRepositories()).map(({ id }) => id)
    const ids = await list()
    expect(new Set(ids).size).toBe(3)
    expect(await list()).toEqual(ids)
  })

  it('reads what they share once, from the repository’s own folder', async () => {
    const { main, inside } = await repositoryWithWorktrees('read-once')
    const from: string[] = []
    const git = gitParts()
    const readShared: typeof git.repositories.readShared = (folder, commonDir) => {
      from.push(folder.path)
      return repositories.readShared(folder, commonDir)
    }
    const real = {
      familyOf: repositories.familyOf.bind(repositories),
      summarize: repositories.summarize.bind(repositories),
      topFolderOf: repositories.topFolderOf.bind(repositories),
      clone: repositories.clone.bind(repositories),
    }
    const library = new RepositoryLibrary(memoryCatalog([{ id: 'worktree', path: inside }]), { chooseFolder: async () => null }, () => onThisComputer(main).host)
    const rows = await new GitCliDataSource(library, { ...git, repositories: { ...real, readShared } }).listRepositories()
    expect(rows.map(({ problem }) => problem)).toEqual([null, null, null])
    expect(from).toEqual([main])
  })
})

describe('a folder that has lost its .git', () => {
  /** What an operation in the wrong folder would change: the repository's commit, index and files. */
  async function stateOf(repo: string) {
    const git = (...args: string[]) => gitInFixture(fixtures, repo, ...args)
    return [await git('rev-parse', 'HEAD'), await git('ls-files', '--stage'), await git('status', '--porcelain'), await readFile(join(repo, 'README.md'), 'utf8')]
  }

  /** A repository with something staged and something not, around a worktree whose `.git` has gone. */
  async function aroundALostOne(name: string) {
    const main = await createScratchRepository(fixtures, name)
    const lost = await addWorktree(main, join(main, '.claude', 'wt'))
    await writeFile(join(main, 'staged.txt'), 'staged\n')
    await gitInFixture(fixtures, main, 'add', 'staged.txt')
    await writeFile(join(main, 'README.md'), 'edited\n')
    return { main, lost, loseIt: () => rm(join(lost, '.git')) }
  }

  async function expectEverythingRefused(source: GitCliDataSource, id: string, reason: string): Promise<void> {
    await expect(source.getBranches(id)).rejects.toThrow(reason)
    await expect(source.commit(id, { message: 'Not here', branch: 'main' })).rejects.toThrow(reason)
    await expect(source.discard(id, ['README.md'])).rejects.toThrow(reason)
    await expect(source.fetch(id)).rejects.toThrow(reason)
  }

  it('refuses everything on a worktree whose .git has gone, rather than reach the repository around it', async () => {
    const { main, loseIt } = await aroundALostOne('lost-after')
    const source = sourceFor({ id: 'repo', path: main })
    const [, inside] = await source.listRepositories()
    await loseIt()
    const before = await stateOf(main)
    await expectEverythingRefused(source, inside!.id, 'Folder not found')
    expect(await source.listRepositories()).toMatchObject([
      { id: 'repo', problem: null },
      { id: inside!.id, worktreeOf: 'repo', problem: 'Folder not found', currentBranch: null },
    ])
    await expectEverythingRefused(source, inside!.id, 'Folder not found')
    expect(await stateOf(main)).toEqual(before)
  })

  it('says a folder saved by itself is no longer a repository, and refuses everything on it', async () => {
    const { main, lost, loseIt } = await aroundALostOne('lost-alone')
    await gitInFixture(fixtures, main, 'remote', 'add', 'origin', join(fixtures.root, 'no-such-origin.git'))
    await loseIt()
    const before = await stateOf(main)
    const source = sourceFor({ id: 'saved', path: lost })
    // Before anything was listed too.
    await expectEverythingRefused(source, 'saved', NOT_A_REPOSITORY)
    expect(await source.listRepositories()).toMatchObject([{ id: 'saved', worktreeOf: null, problem: NOT_A_REPOSITORY, currentBranch: null }])
    await expectEverythingRefused(source, 'saved', NOT_A_REPOSITORY)
    expect(await source.fetchAll(() => {})).toMatchObject({ total: 0 })
    expect(await stateOf(main)).toEqual(before)
  })

  it('keeps one saved with its repository under it, once and by its id', async () => {
    const { main, lost, loseIt } = await aroundALostOne('lost-with')
    await loseIt()
    const before = await stateOf(main)
    const source = sourceFor({ id: 'saved', path: lost }, { id: 'repo', path: main })
    expect(await source.listRepositories()).toMatchObject([
      { id: 'repo', worktreeOf: null, problem: null },
      { id: 'saved', worktreeOf: 'repo', problem: 'Folder not found', currentBranch: null },
    ])
    await expectEverythingRefused(source, 'saved', 'Folder not found')
    expect(await stateOf(main)).toEqual(before)
  })
})

describe('adding a repository that has worktrees', () => {
  /** A source over a list the test can read, whose folder picker answers `chosen`. */
  function sourceOver(chosen: string, ...saved: StoredRepository[]) {
    const catalog = memoryCatalog(saved)
    const library = new RepositoryLibrary(catalog, { chooseFolder: async () => chosen }, () => onThisComputer(chosen).host)
    return { source: new GitCliDataSource(library, gitParts()), savedPaths: async () => (await catalog.list()).map(({ path }) => path) }
  }

  it('saves only the repository of a worktree’s folder, and answers the worktree; again, it adds nothing', async () => {
    const { main, inside } = await repositoryWithWorktrees('added')
    const { source, savedPaths } = sourceOver(inside)
    const first = await source.addRepository()
    expect(first).toMatchObject({ repository: { path: inside, problem: null }, message: `Added added, in ${main}` })
    expect(namesOf(first.listed)).toEqual(['added', 'added-inside', 'added-beside'])
    expect(await savedPaths()).toEqual([main])

    const again = await source.addRepository()
    expect(again).toEqual({ ...first, message: 'added is already in the list' })
    expect(await savedPaths()).toEqual([main])
    expect(await source.listRepositories()).toEqual(first.listed)
  })

  it('leaves a repository shown because of a saved worktree as it is, with a worktree made since', async () => {
    const { main, inside } = await repositoryWithWorktrees('shown')
    const { source, savedPaths } = sourceOver(main, { id: 'saved', path: inside })
    await source.listRepositories()
    await addWorktree(main, join(fixtures.root, 'shown-later'))
    const { repository, listed, message } = await source.addRepository()
    expect(repository!.id).toBe(folderId(main))
    expect(message).toBe('shown is already in the list')
    expect(namesOf(listed)).toEqual(['shown', 'shown-inside', 'shown-beside', 'shown-later'])
    expect(await savedPaths()).toEqual([inside])
  })

  it('saves a repository that was shown only because of a worktree that has since lost its .git', async () => {
    const { main, inside } = await repositoryWithWorktrees('shown-until')
    const { source, savedPaths } = sourceOver(main, { id: 'saved', path: inside })
    await source.listRepositories()
    await rm(join(inside, '.git'))
    const { listed, message } = await source.addRepository()
    expect(message).toBe(`Added shown-until, in ${main}`)
    expect(listed.map(({ name, problem }) => [name, problem])).toEqual([
      ['shown-until', null],
      ['shown-until-inside', 'Folder not found'],
      ['shown-until-beside', null],
    ])
    expect(await savedPaths()).toEqual([inside, main])
  })

  it('answers the repository for a worktree moved by hand, which git lists where it was', async () => {
    const { main, beside } = await repositoryWithWorktrees('moved')
    const moved = join(fixtures.root, 'moved-elsewhere')
    await rename(beside, moved)
    const { repository, listed } = await sourceOver(moved).source.addRepository()
    expect(repository!.path).toBe(main)
    expect(namesOf(listed)).toEqual(['moved', 'moved-inside', 'moved-beside'])
  })

  it('adds a worktree of a bare repository by itself', async () => {
    const bare = join(fixtures.root, 'added-bare.git')
    await gitInFixture(fixtures, fixtures.root, 'clone', '--quiet', '--bare', await createScratchRepository(fixtures, 'added-to-bare'), bare)
    const worktree = await addWorktree(bare, join(fixtures.root, 'added-of-bare'))
    const { repository, listed } = await sourceOver(worktree).source.addRepository()
    expect(repository).toMatchObject({ path: worktree, worktreeOf: null, problem: null })
    expect(listed).toEqual([repository])
  })

  it('goes on without one that is removed again before it has been read', async () => {
    const root = join(fixtures.root, 'added-and-lost')
    await mkdir(root)
    const lost = await createScratchRepository(fixtures, join('added-and-lost', 'lost'))
    await createScratchRepository(fixtures, join('added-and-lost', 'kept'))
    let chosen = lost
    const catalog = memoryCatalog([])
    const losing = {
      ...catalog,
      addAll: async (paths: string[]) => {
        const added = await catalog.addAll(paths)
        await catalog.remove(added.filter(({ repository }) => repository.path === lost).map(({ repository }) => repository.id))
        return added
      },
    }
    const source = new GitCliDataSource(new RepositoryLibrary(losing, { chooseFolder: async () => chosen }, () => onThisComputer(root).host), gitParts())
    expect(await source.addRepository()).toEqual({ repository: null, listed: [], message: '' })

    chosen = root
    await source.addRepository()
    const found: FoundRepository[] = []
    await source.findRepositories((some) => found.push(...some))
    expect(namesOf(await source.addFoundRepositories(found.map(({ id }) => id)))).toEqual(['kept'])
  })

  it('answers each repository found once, with its worktrees after it, in the order asked', async () => {
    const root = join(fixtures.root, 'found-in')
    await mkdir(root)
    const app = await createScratchRepository(fixtures, join('found-in', 'app'))
    await createScratchRepository(fixtures, join('found-in', 'tools'))
    await addWorktree(app, join(root, 'app-hotfix'))
    const damaged = await createScratchRepository(fixtures, join('found-in', 'damaged'))
    await writeFile(join(damaged, '.git', 'config'), '[broken')
    const source = gitCliSource([], { chooseFolder: async () => root })
    await source.addRepository()
    const found: FoundRepository[] = []
    await source.findRepositories((some) => found.push(...some))
    const idOf = (name: string) => found.find((repo) => repo.name === name)!.id

    const added = await source.addFoundRepositories(['tools', 'app-hotfix', 'app', 'damaged'].map(idOf))
    expect(namesOf(added)).toEqual(['tools', 'app', 'app-hotfix', 'damaged'])
    expect(added.map(({ problem }) => problem === null)).toEqual([true, true, true, false])

    const later: FoundRepository[] = []
    await source.findRepositories((some) => later.push(...some))
    expect(later.map(({ listed }) => listed)).toEqual([true, true, true, true])
  })
})

describe('removing a repository that has worktrees', () => {
  it('removes every saved entry of its folders, whose ids are then unknown, and keeps the others', async () => {
    const { main, inside, beside } = await repositoryWithWorktrees('removed')
    const other = await createScratchRepository(fixtures, 'not-removed')
    const source = sourceFor({ id: 'inside', path: inside }, { id: 'other', path: other }, { id: 'repo', path: main })
    const ids = (await source.listRepositories()).filter((repo) => repo.id !== 'other').map(({ id }) => id)
    expect(ids).toEqual(['repo', 'inside', folderId(beside)])
    expect(await source.removeRepository('repo')).toEqual({ message: 'Removed removed from the list' })
    for (const id of ids) await expect(source.getBranches(id)).rejects.toThrow(`Unknown repository: ${id}`)
    expect((await source.listRepositories()).map(({ id }) => id)).toEqual(['other'])
  })

  it('refuses to remove a worktree by itself', async () => {
    const { main, inside } = await repositoryWithWorktrees('kept')
    const source = sourceFor({ id: 'repo', path: main }, { id: 'inside', path: inside })
    await source.listRepositories()
    await expect(source.removeRepository('inside')).rejects.toThrow(WORKTREE_STAYS_LISTED)
    expect(await source.listRepositories()).toHaveLength(3)
  })

  it('isn’t undone by a listing already under way', async () => {
    const { main } = await repositoryWithWorktrees('held')
    let letGo = () => {}
    let held: Promise<void> | null = null
    const { host } = onThisComputer(main)
    const holding = { ...host, run: async (...args: Parameters<typeof host.run>) => (await held, host.run(...args)) }
    const library = new RepositoryLibrary(memoryCatalog([{ id: 'repo', path: main }]), { chooseFolder: async () => null }, () => holding)
    const source = new GitCliDataSource(library, gitParts())
    const ids = (await source.listRepositories()).map(({ id }) => id)

    held = new Promise((resolve) => (letGo = resolve))
    const listing = source.listRepositories()
    await source.removeRepository('repo')
    letGo()
    await listing
    for (const id of ids) await expect(source.getBranches(id)).rejects.toThrow('Unknown repository')
    expect(await source.listRepositories()).toEqual([])
  })
})

describe('a listing that ends after something newer was read', () => {
  /** A source whose git can be made to keep the answer of the next command of a kind until the test lets it go. */
  function heldSource(chosen: string, ...saved: StoredRepository[]) {
    const { host } = onThisComputer(chosen)
    let next: { command: string; reached: () => void; released: Promise<void> } | null = null
    const run: typeof host.run = async (folder, args, options) => {
      const answer = await host.run(folder, args, options)
      if (next?.command !== args[0]) return answer
      const { reached, released } = next
      next = null
      reached()
      await released
      return answer
    }
    const library = new RepositoryLibrary(memoryCatalog(saved), { chooseFolder: async () => chosen }, () => ({ ...host, run }))
    const source = new GitCliDataSource(library, gitParts())
    /** Begins a listing, and answers once git's answer to `command` is kept from it. */
    const beginListing = async (command: string) => {
      let letGo = () => {}
      const released = new Promise<void>((resolve) => (letGo = resolve))
      let listing: Promise<Repository[]> | undefined
      await new Promise<void>((reached) => {
        next = { command, reached, released }
        listing = source.listRepositories()
      })
      return { end: () => (letGo(), listing!) }
    }
    return { source, beginListing }
  }

  it('keeps a repository added meanwhile, and the worktree that was opened with it', async () => {
    const { inside } = await repositoryWithWorktrees('added-meanwhile')
    const other = await createScratchRepository(fixtures, 'listed-meanwhile')
    const { source, beginListing } = heldSource(inside, { id: 'other', path: other })
    const listing = await beginListing('rev-parse')
    const { repository, listed } = await source.addRepository()
    expect((await listing.end()).map(({ id }) => id)).toEqual(['other', ...listed.map(({ id }) => id)])
    expect(await source.getWorkingTreeFiles(repository!.id)).toEqual([])
    expect(await source.listRepositories()).toHaveLength(4)
  })

  it('keeps a worktree found meanwhile, by adding its repository again', async () => {
    const { main } = await repositoryWithWorktrees('again-meanwhile')
    const later = join(fixtures.root, 'again-meanwhile-later')
    const { source, beginListing } = heldSource(later, { id: 'repo', path: main })
    const listing = await beginListing('worktree')
    await addWorktree(main, later)
    const { repository } = await source.addRepository()
    expect(repository!.path).toBe(later)
    expect((await listing.end()).map(({ path }) => path)).toContain(later)
    expect(await source.getWorkingTreeFiles(repository!.id)).toEqual([])
  })

  it('keeps what a listing that began later has read', async () => {
    const { main } = await repositoryWithWorktrees('out-of-order')
    const { source, beginListing } = heldSource(main, { id: 'repo', path: main })
    const older = await beginListing('worktree')
    const later = await addWorktree(main, join(fixtures.root, 'out-of-order-later'))
    const newer = await source.listRepositories()
    expect(newer.map(({ path }) => path)).toContain(later)
    expect(await older.end()).toEqual(newer)
    expect(await source.getWorkingTreeFiles(folderId(later))).toEqual([])
  })

  it('doesn’t bring back a repository added and removed meanwhile', async () => {
    const { main, inside } = await repositoryWithWorktrees('gone-meanwhile')
    const { source, beginListing } = heldSource(main, { id: 'worktree', path: inside })
    const listing = await beginListing('worktree')
    const { repository, listed } = await source.addRepository()
    await source.removeRepository(repository!.id)
    expect(await listing.end()).toEqual([])
    for (const { id } of listed) await expect(source.getBranches(id)).rejects.toThrow('Unknown repository')
  })

  it('may end while a repository is being added', async () => {
    const { main, inside } = await repositoryWithWorktrees('ends-between')
    const library = new RepositoryLibrary(memoryCatalog([{ id: 'worktree', path: inside }]), { chooseFolder: async () => main }, () => onThisComputer(main).host)
    const source = new GitCliDataSource(library, gitParts())
    const add = library.addRepositories.bind(library)
    library.addRepositories = async (folders) => {
      await source.listRepositories()
      return add(folders)
    }
    const { listed, message } = await source.addRepository()
    expect(message).toBe('ends-between is already in the list')
    expect(namesOf(listed)).toEqual(['ends-between', 'ends-between-inside', 'ends-between-beside'])
  })
})

describe('a repository where another’s worktree used to be', () => {
  /** A repository with a remote it has fetched from, and another in the folder of a worktree it still lists. */
  async function takenOver(name: string) {
    const { main, inside, beside } = await repositoryWithWorktrees(name)
    await gitInFixture(fixtures, main, 'remote', 'add', 'origin', join(fixtures.root, 'no-such-origin.git'))
    await writeFile(join(main, '.git', 'FETCH_HEAD'), '')
    await rm(beside, { recursive: true, maxRetries: 5 })
    await createScratchRepository(fixtures, basename(beside))
    await commitInFixture(fixtures, beside, 'own.txt', 'own\n', 'Its own commit')
    return { main, inside, taken: beside }
  }

  const ownRow = (path: string) => ({ path, worktreeOf: null, currentBranch: 'main', sync: { tracking: { kind: 'no-remote' } }, lastFetch: null, problem: null })

  it('isn’t opened as that worktree, which counts as gone', async () => {
    const { main, taken } = await takenOver('taken-listed')
    const source = sourceFor({ id: 'repo', path: main })
    const row = (await source.listRepositories()).find(({ path }) => path === taken)!
    expect(row).toMatchObject({ worktreeOf: 'repo', problem: 'Folder not found', currentBranch: null })
    await expect(source.commit(row.id, { message: 'Not here', branch: 'main' })).rejects.toThrow('Folder not found')
  })

  it('is added as a repository of its own, no longer under the other, however that one is read afterwards', async () => {
    const { main, inside, taken } = await takenOver('taken-added')
    let chosen = taken
    const source = gitCliSource([{ id: 'repo', path: main }], { chooseFolder: async () => chosen })
    const before = await source.listRepositories()
    expect(before[0]!.lastFetch).not.toBeNull()

    const { repository, listed, message } = await source.addRepository()
    expect(message).toBe(`Added taken-added-beside, in ${taken}`)
    expect(repository).toMatchObject(ownRow(taken))
    expect(repository!.latestCommit).toBe((await gitInFixture(fixtures, taken, 'log', '-1', '--format=%cI')).trim())
    expect(listed).toEqual([repository])
    expect((await source.getHistory(repository!.id, 5)).commits[0]!.message).toBe('Its own commit')
    await expect(source.getBranches(folderId(taken))).rejects.toThrow('Unknown repository')

    chosen = main
    expect((await source.addRepository()).listed.map(({ path }) => path)).toEqual([main, inside])
    const rows = await source.listRepositories()
    expect(rows.map(({ path }) => path)).toEqual([main, inside, taken])
    expect(rows[2]).toEqual(repository)
    chosen = taken
    expect(await source.addRepository()).toMatchObject({ repository, message: 'taken-added-beside is already in the list' })
  })

  it('is found by a search of its folder as one that can be added', async () => {
    const { main, taken } = await takenOver('taken-found')
    const parent = join(fixtures.root, 'taken-found-in')
    await mkdir(parent)
    const moved = join(parent, 'site')
    await addWorktree(main, moved)
    await rm(moved, { recursive: true, maxRetries: 5 })
    await rename(taken, moved)
    const source = gitCliSource([{ id: 'repo', path: main }], { chooseFolder: async () => parent })
    await source.listRepositories()
    await source.addRepository()
    const found: FoundRepository[] = []
    await source.findRepositories((some) => found.push(...some))
    expect(found).toMatchObject([{ path: moved, listed: false }])
    expect(await source.addFoundRepositories([found[0]!.id])).toMatchObject([ownRow(moved)])
  })

  it('takes the worktree’s row when it is cloned there', async () => {
    const { main, inside, beside } = await repositoryWithWorktrees('taken-cloned')
    const source = gitCliSource([{ id: 'repo', path: main }], { chooseFolder: async () => fixtures.root })
    await source.listRepositories()
    await rm(beside, { recursive: true, maxRetries: 5 })
    await source.chooseCloneFolder()
    const { repository, listed } = await source.cloneRepository({ url: pathToFileURL(main).href, name: basename(beside) })
    expect(repository).toMatchObject({ path: beside, worktreeOf: null, currentBranch: 'main', problem: null })
    expect(listed).toEqual([repository])
    await expect(source.getBranches(folderId(beside))).rejects.toThrow('Unknown repository')
    expect((await source.listRepositories()).map(({ path }) => path)).toEqual([main, inside, beside])
  })
})
