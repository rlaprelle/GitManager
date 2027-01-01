import { describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import { CART_DRAWER_ON_REDESIGN } from '@/data/sampleWorkingTree'
import type { SampleFileChange, SampleRepository, SampleStash, SampleWorkingTreeChange } from '@/data/sampleTypes'
import { unfinishedCommitReason } from '@/lib/commit'
import { MockGitDataSource } from '../MockGitDataSource'
import { describeGitDataSourceContract } from './gitDataSourceContract'
import { NO_COMMIT_YET } from '@/lib/commit'
import { NOTHING_TO_STASH, NO_COMMIT_TO_STASH, STASH_LIST_CHANGED, unfinishedStashReason } from '@/lib/stash'
import { BEING_FETCHED, NO_BRANCH_CHECKED_OUT } from '@/lib/remoteButtons'
import { unfinishedReason } from '@/lib/unfinished'
import { FOLDER_NOT_FOUND } from '@/lib/worktrees'
import type { CompareSide, FoundRepository, StashEntry } from '@/types/git'

/** home.txt moved to moved.txt and staged, with a new home.txt in its place. */
const MOVED_AND_REPLACED: SampleWorkingTreeChange[] = [
  {
    path: 'moved.txt',
    oldPath: 'home.txt',
    status: 'R',
    kind: 'file',
    untracked: false,
    staged: 'all',
    stagedHalf: { status: 'R', oldPath: 'home.txt' },
    unstagedHalf: null,
    conflicted: false,
    diff: { kind: 'hunks', hunks: [] },
  },
  {
    path: 'home.txt',
    status: 'A',
    kind: 'file',
    untracked: true,
    staged: 'none',
    stagedHalf: null,
    unstagedHalf: { status: 'A' },
    conflicted: false,
    diff: { kind: 'hunks', hunks: [] },
  },
]

describeGitDataSourceContract('MockGitDataSource', {
  repositories: async () => ({
    source: new MockGitDataSource(),
    comparePaths: SAMPLE_COMPARE_PATHS,
    compareBranches: { left: 'main', right: 'origin/release/2.4', path: 'pom.xml' },
  }),
  // inventory-service has feature/stock-reservations checked out, and no local release/2.4.
  checkout: async () => ({
    source: new MockGitDataSource(),
    repoId: 'inventory',
    otherLocal: 'main',
    remoteOnly: 'origin/release/2.4',
    remoteDefault: 'origin/main',
  }),
  // The samples live in the folder the mock "picks", so their names are taken.
  clone: async () => ({ source: new MockGitDataSource(undefined, 0), url: 'https://example.com/team/tools.git', takenName: 'pricing-api' }),
  folderSearch: async () => ({ source: new MockGitDataSource(undefined, 0) }),
  // build-tools, with a change of its own to stash: the one its release worktree has.
  worktrees: async () => {
    const repositories = structuredClone(sampleRepositories)
    const repo = repositories.find((candidate) => candidate.id === 'buildtools')!
    repo.workingTree = structuredClone(repo.worktrees!.find((worktree) => worktree.name === 'build-tools-release')!.workingTree)
    return {
      source: new MockGitDataSource(repositories),
      repoId: 'buildtools',
      worktree: { name: 'build-tools-gradle', branch: 'spike/gradle-9' },
      missing: { name: 'build-tools-old', branch: 'spike/bazel' },
      addOutside: async (name) => {
        repo.localBranches.push({ name, ahead: 0, behind: 0, tipHash: repo.commits[0]!.hash, upstream: null })
        repo.worktrees!.push({ id: name, name, path: `C:\\dev\\${name}`, currentBranch: name, workingTree: [] })
      },
      removeOutside: async (name) => {
        repo.worktrees = repo.worktrees!.filter((worktree) => worktree.name !== name)
      },
    }
  },
  // theme-tokens fails only when it is fetched with the others, so there is nothing to mend.
  fetchAll: async () => {
    const repositories = structuredClone(sampleRepositories)
    const worktree = 'inventory-service-main'
    repositories.find((repo) => repo.id === 'inventory')!.worktrees = [
      { id: worktree, name: worktree, path: `C:\\dev\\${worktree}`, currentBranch: 'main', workingTree: [] },
    ]
    return {
      // Its fetches take some steps, long enough for what a test does meanwhile, which takes no time at all.
      source: new MockGitDataSource(repositories, 5),
      working: 'inventory',
      worktree,
      remoteBranch: 'origin/release/2.4',
      failing: 'tokens',
      mend: async () => {},
      withoutRemote: 'dotfiles',
      hold: async () => async () => {},
    }
  },
  // inventory-service: main clashes with the checked-out feature branch, and already contains the bugfix branch.
  merge: async () => {
    const source = new MockGitDataSource()
    return {
      source,
      repoId: 'inventory',
      conflicting: 'main',
      clean: 'bugfix/sku-null-check',
      upToDate: 'origin/feature/stock-reservations',
      fastForward: async () => {
        await source.checkout('inventory', { local: 'bugfix/sku-null-check' })
        return 'main'
      },
      movedFolders: async () => ({
        branch: 'origin/main',
        places: [
          { path: 'docs/stock/counting.md', goesTo: 'docs/inventory/counting.md' },
          { path: 'scripts/reorder.sql', goesTo: null },
        ],
      }),
      deleteUpstreamOf: async (name) => {
        await source.push('inventory', name)
        const branch = { kind: 'remote', name: `origin/${name}` } as const
        const { tipHash } = await source.previewDelete('inventory', branch)
        await source.deleteBranch('inventory', { branch, tipHash })
      },
    }
  },
  // storefront-web has one uncommitted change of each kind, some staged, on develop.
  staging: async ({ identity, movedAndReplaced }) => {
    const repositories = structuredClone(sampleRepositories)
    if (movedAndReplaced) repositories.find((repo) => repo.id === 'storefront')!.workingTree.push(...MOVED_AND_REPLACED)
    const source = new MockGitDataSource(repositories, 0, identity ? { name: 'Sam Rivera', email: 'sam@example.com' } : null)
    // develop tracks origin/develop, which a push moves to its last commit.
    const pushed = async () => (await source.push('storefront', 'develop'), 'origin/develop')
    return { source, repoId: 'storefront', branch: 'develop', pushed }
  },
  // storefront-web's develop with one change, in the way of main and of the commit origin/develop has.
  inTheWay: async (what) => {
    const file = 'src/cart/CartDrawer.tsx'
    const newFile = 'src/cart/draft.ts'
    const repo = structuredClone(sampleRepositories.find((candidate) => candidate.id === 'storefront')!)
    const develop = repo.localBranches.find((branch) => branch.name === 'develop')!
    Object.assign(develop, { ahead: 0, behind: 1 })
    const change = repo.workingTree.find((candidate) => candidate.path === file)!
    const untracked = { status: 'A', untracked: true, staged: 'none', stagedHalf: null, unstagedHalf: { status: 'A' } } as const
    repo.workingTree = [what === 'untrackedFile' ? { ...change, ...untracked } : change]
    if (what === 'editAndUntrackedFile') repo.workingTree.push({ ...change, ...untracked, path: newFile })
    repo.stashes = []
    const blocker = {
      untrackedFile: { untracked: [file] },
      editAndUntrackedFile: { changed: [file], untracked: [newFile] },
      edit: { changed: [file] },
      conflictingEdit: { changed: [file], onReturn: { conflicts: [CART_DRAWER_ON_REDESIGN] } },
    }[what]
    repo.checkoutBlockedBy = { main: blocker }
    repo.pullBlockedBy = blocker
    return { source: new MockGitDataSource([repo]), repoId: 'storefront', branch: 'develop', other: 'main', file, newFile }
  },
})

/** A source on its own copy of the samples, with inventory-service (the first) changed "outside the app". */
function sourceWithInventory(change: (inventory: SampleRepository) => void): MockGitDataSource {
  const repositories = structuredClone(sampleRepositories)
  change(repositories[0]!)
  return new MockGitDataSource(repositories)
}

describe('MockGitDataSource fetching every repository', () => {
  const signInsOf = async (source: MockGitDataSource) => {
    const asked: string[] = []
    const result = await source.fetchAll((step) => void (step.kind === 'signing-in' && asked.push(step.repoId)))
    return { asked, result }
  }

  it('asks to sign in once for the samples’ private host, and no more once that was done', async () => {
    const source = new MockGitDataSource(undefined, 0)
    const { asked, result } = await signInsOf(source)
    expect(asked).toEqual(['support'])
    expect(result.ended.filter(({ fetchProblem }) => fetchProblem !== null).map(({ id }) => id)).toEqual(['tokens'])
    expect((await signInsOf(source)).asked).toEqual([])
  })

  it('signs nobody in for a sample taken off the list meanwhile, and one added back starts afresh', async () => {
    const source = new MockGitDataSource(undefined, 1)
    const asked: string[] = []
    await source.fetchAll((step) => {
      if (step.kind !== 'signing-in') return
      asked.push(step.repoId)
      if (step.repoId === 'support') void source.removeRepository('support')
    })
    expect(asked).toEqual(['support', 'warehouse'])

    const { path } = (await source.listRepositories()).find(({ id }) => id === 'tokens')!
    await source.removeRepository('tokens')
    const found: FoundRepository[] = []
    await source.addRepository()
    await source.findRepositories((some) => void found.push(...some))
    await source.addFoundRepositories(found.filter((repo) => repo.path === path).map(({ id }) => id))
    expect((await source.listRepositories()).find((repo) => repo.path === path)?.fetchProblem).toBeNull()
  })

  it('closes the pretend sign-in when cancelled, keeping what was fetched', async () => {
    const source = new MockGitDataSource(undefined, 1)
    const result = await source.fetchAll((step) => void (step.kind === 'signing-in' && source.cancelFetchAll()))
    expect(result.cancelled).toBe(true)
    expect(result.ended.map(({ id }) => id)).toContain('inventory')
    expect(result.ended.map(({ id }) => id)).not.toContain('support')
  })
})

describe('MockGitDataSource clone', () => {
  it('stops a running clone when cancelled, listing nothing', async () => {
    const source = new MockGitDataSource(undefined, 5)
    await source.chooseCloneFolder()
    const before = (await source.listRepositories()).length
    const clone = source.cloneRepository({ url: 'https://example.com/tools.git', name: 'tools' })
    await source.cancelClone()
    await expect(clone).rejects.toThrow('Clone cancelled')
    expect(await source.listRepositories()).toHaveLength(before)
  })

  it('runs one clone at a time', async () => {
    const source = new MockGitDataSource(undefined, 5)
    await source.chooseCloneFolder()
    const first = source.cloneRepository({ url: 'https://example.com/a.git', name: 'a' })
    await expect(source.cloneRepository({ url: 'https://example.com/b.git', name: 'b' })).rejects.toThrow(
      'A clone is already running',
    )
    await first
  })
})

describe('MockGitDataSource worktrees', () => {
  const rowsOf = async (source: MockGitDataSource, id: string) =>
    (await source.listRepositories()).filter((repo) => repo.id === id || repo.worktreeOf === id).map((repo) => repo.name)

  const searched = async (source: MockGitDataSource) => {
    const found: FoundRepository[] = []
    await source.addRepository()
    await source.findRepositories((some) => void found.push(...some))
    return found
  }

  const cloneAs = async (source: MockGitDataSource, name: string) => {
    await source.chooseCloneFolder()
    return (await source.cloneRepository({ url: 'https://example.com/tools.git', name })).repository!
  }

  it('finds build-tools’ worktrees that are there with it, and brings all back for one of them once it was removed', async () => {
    const source = new MockGitDataSource(undefined, 0)
    const found = async () => (await searched(source)).filter(({ name }) => name.startsWith('build-tools'))
    const rows = ['build-tools', 'build-tools-gradle', 'build-tools-old', 'build-tools-release']
    expect((await found()).map(({ name, worktreeOf, listed }) => [name, worktreeOf, listed])).toEqual([
      ['build-tools', null, true],
      ['build-tools-gradle', 'build-tools', true],
      ['build-tools-release', 'build-tools', true],
    ])
    await source.removeRepository('buildtools')
    expect(await rowsOf(source, 'buildtools')).toEqual([])
    const again = await found()
    expect(again.map(({ listed }) => listed)).toEqual([false, false, false])
    const added = await source.addFoundRepositories([again[1]!.id])
    expect(added.map(({ name }) => name)).toEqual(rows)
    expect(await rowsOf(source, 'buildtools')).toEqual(rows)
  })

  it('gives a found worktree to the repository already cloned where its own is', async () => {
    const source = new MockGitDataSource(undefined, 0)
    const clone = await cloneAs(source, 'api-gateway')
    const hotfix = async () => (await searched(source)).find(({ name }) => name === 'api-gateway-hotfix')!
    const added = await source.addFoundRepositories([(await hotfix()).id])
    expect(added.map(({ name, id, worktreeOf }) => [name, worktreeOf ?? id])).toEqual([
      ['api-gateway', clone.id],
      ['api-gateway-hotfix', clone.id],
    ])
    expect((await source.listRepositories()).filter(({ path }) => path === clone.path)).toHaveLength(1)
    // Once: a second search finds it listed.
    await source.addFoundRepositories([(await hotfix()).id])
    expect(await rowsOf(source, clone.id)).toEqual(['api-gateway', 'api-gateway-hotfix'])
  })

  it('tells a stash by its own folder’s last commit, whatever another folder has committed since', async () => {
    const repositories = structuredClone(sampleRepositories)
    const repo = repositories.find(({ id }) => id === 'buildtools')!
    repo.workingTree = structuredClone(repo.worktrees!.find(({ id }) => id === 'buildtools-release')!.workingTree)
    const source = new MockGitDataSource(repositories, 0, { name: 'Ada', email: 'ada@example.com' })
    const stashIt = async () => {
      await source.createStash('buildtools', { message: '', includeUntracked: true })
      const [{ index, hash, message }] = (await source.getStashes('buildtools')) as [StashEntry]
      return { ref: { index, hash }, message }
    }
    const { ref, message } = await stashIt()
    const { onto } = await source.previewStash('buildtools', ref)

    await source.stage('buildtools-release', ['pom.xml'])
    await source.commit('buildtools-release', { message: 'Release it', branch: 'release/2.6' })
    expect((await source.previewStash('buildtools', ref)).onto).toBe(onto)
    await source.popStash('buildtools', ref)
    expect((await stashIt()).message).toBe(message)
    // The samples don't say where a detached HEAD is, so it stands for the newest commit.
    repo.currentBranch = null
    await source.popStash('buildtools', (await source.getStashes('buildtools'))[0]!)
    expect((await stashIt()).message).toMatch(/ Release it$/)
  })

  it('says a remote branch’s local copy is checked out when a worktree has it, and counts nothing lost', async () => {
    const source = new MockGitDataSource()
    await source.push('buildtools', 'spike/gradle-9')
    const { localCopy } = await source.previewDelete('buildtools', { kind: 'remote', name: 'origin/spike/gradle-9' })
    expect(localCopy).toMatchObject({ name: 'spike/gradle-9', checkedOut: true, commitsLost: 0 })
  })

  it('finds no difference between a branch’s file asked for in the repository and in its worktree', async () => {
    const side = (repoId: string): CompareSide => ({ kind: 'repository', repoId, branch: 'main', path: 'pom.xml' })
    expect(await new MockGitDataSource().compareFiles(side('buildtools'), side('buildtools-gradle'))).toEqual([])
  })

  it('refuses to push from a worktree while its repository is being fetched with the others', async () => {
    const source = new MockGitDataSource(undefined, 1)
    let pushing: Promise<unknown> | undefined
    const asked = new Set<string>()
    await source.fetchAll((step) => {
      if (step.kind !== 'fetching') return
      asked.add(step.repoId)
      if (step.repoId === 'buildtools') pushing = source.push('buildtools-gradle', 'spike/gradle-9').catch((error: Error) => error.message)
    })
    expect(await pushing).toBe(BEING_FETCHED)
    expect([...asked].filter((id) => id.startsWith('buildtools'))).toEqual(['buildtools'])
  })

  it('won’t clone over a worktree, but gives a clone the row of one that has gone', async () => {
    const source = new MockGitDataSource(undefined, 0)
    await expect(cloneAs(source, 'build-tools-gradle')).rejects.toThrow('already exists and isn’t empty')
    const clone = await cloneAs(source, 'build-tools-old')
    expect(clone).toMatchObject({ worktreeOf: null, problem: null })
    expect(await rowsOf(source, 'buildtools')).toEqual(['build-tools', 'build-tools-gradle', 'build-tools-release'])
    await source.removeRepository(clone.id)
    expect((await source.listRepositories()).find((repo) => repo.name === 'build-tools-old')).toMatchObject({ worktreeOf: 'buildtools', problem: FOLDER_NOT_FOUND })
  })
})

describe('MockGitDataSource checkout', () => {
  it('reports the sample’s uncommitted changes as coming along', async () => {
    const result = await new MockGitDataSource().checkout('storefront', { local: 'main' })
    expect(result).toEqual({ kind: 'switched', branch: 'main', message: 'Switched to main; 7 uncommitted changes came along' })
  })

  it('never changes the sample data, or another source', async () => {
    await new MockGitDataSource().checkout('inventory', { remote: 'origin/release/2.4' })
    expect(sampleRepositories[0]!.currentBranch).toBe('feature/stock-reservations')
    expect(sampleRepositories[0]!.localBranches.map((branch) => branch.name)).not.toContain('release/2.4')
    const other = await new MockGitDataSource().listRepositories()
    expect(other[0]!.currentBranch).toBe('feature/stock-reservations')
  })

  it('refuses a remote branch that isn’t origin’s, the samples’ only remote, and changes nothing', async () => {
    const source = sourceWithInventory((inventory) => inventory.remoteBranches.push({ name: 'upstream/topic', tipHash: 'c81f5a3' }))
    await expect(source.checkout('inventory', { remote: 'upstream/topic' })).rejects.toThrow('upstream/topic belongs to no remote')
    expect((await source.listRepositories())[0]!.currentBranch).toBe('feature/stock-reservations')
    expect((await source.getBranches('inventory')).local.map((branch) => branch.name)).not.toContain('topic')
  })
})

describe('MockGitDataSource creating branches', () => {
  it('finds no twin in a branch of a remote that isn’t origin, the samples’ only remote, as real git finds none', async () => {
    const source = sourceWithInventory((inventory) => inventory.remoteBranches.push({ name: 'upstream/topic', tipHash: 'c81f5a3' }))
    await source.createBranch('inventory', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: false })
    expect((await source.getBranches('inventory')).local.map((branch) => branch.name)).toContain('topic')
  })
})

describe('MockGitDataSource deleting branches', () => {
  const stock = { kind: 'local', name: 'feature/stock-reservations' } as const
  const originStock = { kind: 'remote', name: 'origin/feature/stock-reservations' } as const

  it('takes a branch’s unpushed commits out of the history with it', async () => {
    const source = new MockGitDataSource()
    await source.checkout('inventory', { local: 'main' })
    const { commitsLost, tipHash } = await source.previewDelete('inventory', stock)
    expect(commitsLost).toBe(2)
    await source.deleteBranch('inventory', { branch: stock, tipHash })
    const hashes = (await source.getHistory('inventory', 100)).commits.map((commit) => commit.hash)
    expect(hashes).not.toContain('9f3a1c2')
    expect(hashes).not.toContain('4e7b0d9')
    expect(hashes).toContain('a07c3be')
  })

  it('counts what deleting both a remote branch and its local copy would lose', async () => {
    const source = new MockGitDataSource()
    const copyOf = async () => (await source.previewDelete('inventory', originStock)).localCopy
    // Nothing while it's checked out: HEAD keeps the commits.
    expect(await copyOf()).toMatchObject({ name: stock.name, checkedOut: true, commitsLost: 0 })
    await source.checkout('inventory', { local: 'main' })
    expect(await copyOf()).toMatchObject({ name: stock.name, checkedOut: false, commitsLost: 3 })
  })

  it('leaves the local copy of a deleted remote branch ahead of nothing', async () => {
    const source = new MockGitDataSource()
    const { tipHash } = await source.previewDelete('inventory', originStock)
    await source.deleteBranch('inventory', { branch: originStock, tipHash })
    const { local } = await source.getBranches('inventory')
    expect(local.find((branch) => branch.name === stock.name)).toMatchObject({ ahead: 0, behind: 0 })
  })
})

describe('MockGitDataSource fetch, pull and push', () => {
  const labelsOf = async (source: MockGitDataSource, hash: string) =>
    (await source.getHistory('inventory', 50)).commits.find((commit) => commit.hash === hash)!.refs

  it('pushes the checked-out branch’s commits, moving origin’s label to its tip', async () => {
    const source = new MockGitDataSource()
    expect(await source.push('inventory', 'feature/stock-reservations')).toEqual({
      message: 'Pushed 2 commits to origin/feature/stock-reservations',
    })
    expect(await labelsOf(source, '9f3a1c2')).toEqual(['feature/stock-reservations', 'origin/feature/stock-reservations'])
    expect(await labelsOf(source, 'a07c3be')).toEqual([])
    const { remote } = await source.getBranches('inventory')
    expect(remote.find((branch) => branch.name === 'origin/feature/stock-reservations')!.tipHash).toBe('9f3a1c2')
  })

  it('pushes a branch that tracks nothing to origin as a new branch, which it then tracks', async () => {
    const localOnly = sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/main')
      inventory.localBranches[1]!.upstream = null
    })
    expect(await localOnly.push('inventory', 'main')).toEqual({
      message: 'Pushed main to origin as a new branch; it now tracks origin/main',
    })
    const { local, remote } = await localOnly.getBranches('inventory')
    expect(remote.map((branch) => branch.name)).toContain('origin/main')
    expect(local[1]).toMatchObject({ name: 'main', upstream: { name: 'origin/main', kind: 'remote', gone: false } })
  })

  it('pushes a branch that isn’t tracking origin’s branch of its name onto that branch, which it then tracks', async () => {
    const notTracking = sourceWithInventory((inventory) => (inventory.localBranches[1]!.upstream = null))
    const remoteBranches = (await notTracking.getBranches('inventory')).remote.length
    expect(await notTracking.push('inventory', 'main')).toEqual({ message: 'Pushed main to origin/main, which it now tracks' })
    const { local, remote } = await notTracking.getBranches('inventory')
    expect(remote).toHaveLength(remoteBranches)
    expect(local[1]).toMatchObject({ name: 'main', upstream: { name: 'origin/main', kind: 'remote', gone: false } })
  })

  it('pulls nothing new from the sample remote', async () => {
    expect(await new MockGitDataSource().pull('inventory', 'feature/stock-reservations')).toEqual({
      message: 'Already up to date with origin/feature/stock-reservations',
    })
  })

  it('offers origin’s branch to merge, changing nothing, when both it and the local branch have new commits', async () => {
    const source = sourceWithInventory((inventory) => (inventory.localBranches[0]!.behind = 3))
    expect(await source.pull('inventory', 'feature/stock-reservations')).toEqual({
      message:
        'feature/stock-reservations and origin/feature/stock-reservations both have new commits, so Pull can’t just move feature/stock-reservations forward',
      mergeable: 'origin/feature/stock-reservations',
    })
    expect((await source.getBranches('inventory')).local[0]).toMatchObject({ name: 'feature/stock-reservations', ahead: 2, behind: 3 })
  })

  it('pulls the commits a branch is behind by, which is then behind by nothing', async () => {
    const source = sourceWithInventory((inventory) => (inventory.localBranches[1]!.behind = 2))
    await source.checkout('inventory', { local: 'main' })
    expect(await source.pull('inventory', 'main')).toEqual({ message: 'Pulled 2 commits from origin/main' })
    expect((await source.getBranches('inventory')).local[1]).toMatchObject({ name: 'main', behind: 0 })
  })

  it('refuses to pull a branch that is local only, in its Pull button’s words', async () => {
    const source = sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/feature/stock-reservations')
      inventory.localBranches[0]!.upstream = null
    })
    await expect(source.pull('inventory', 'feature/stock-reservations')).rejects.toThrow(
      'feature/stock-reservations is local only, so there is nothing to pull',
    )
  })

  it('refuses to pull a branch that isn’t tracking origin’s branch of its name', async () => {
    const source = sourceWithInventory((inventory) => (inventory.localBranches[0]!.upstream = null))
    await expect(source.pull('inventory', 'feature/stock-reservations')).rejects.toThrow(
      'feature/stock-reservations isn’t tracking origin/feature/stock-reservations, so there is nothing to pull',
    )
  })

  it('refuses to pull a branch whose remote branch was deleted', async () => {
    const source = sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/feature/stock-reservations')
      inventory.localBranches[0]!.upstream = { name: 'origin/feature/stock-reservations', kind: 'remote', gone: true }
    })
    await expect(source.pull('inventory', 'feature/stock-reservations')).rejects.toThrow(
      'origin/feature/stock-reservations was deleted',
    )
  })

  it('refuses to pull when no branch is checked out', async () => {
    const detached = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    await expect(detached.pull('inventory', 'main')).rejects.toThrow('No branch is checked out')
  })

  it('never changes the sample data', async () => {
    const lastFetch = sampleRepositories[0]!.lastFetch
    await new MockGitDataSource().push('inventory', 'feature/stock-reservations')
    await new MockGitDataSource().fetch('inventory')
    expect(sampleRepositories[0]!.localBranches[0]).toMatchObject({ name: 'feature/stock-reservations', ahead: 2 })
    expect(sampleRepositories[0]!.commits[0]!.refs).toEqual(['feature/stock-reservations'])
    expect(sampleRepositories[0]!.lastFetch).toBe(lastFetch)
  })
})

describe('MockGitDataSource merging', () => {
  it('names the files that still have conflicts, one or several', async () => {
    const source = new MockGitDataSource()
    const preview = await source.previewMerge('inventory', 'main')
    expect(preview.conflicts).toEqual(['src/main/resources/application.yml', 'pom.xml'])
    await expect(source.merge('inventory', preview, [])).rejects.toThrow(
      'src/main/resources/application.yml, pom.xml still have conflicts to resolve',
    )
    await expect(source.merge('inventory', preview, [{ path: 'pom.xml', text: '<project/>\n' }])).rejects.toThrow(
      'src/main/resources/application.yml still has conflicts to resolve',
    )
  })

  it('has no conflicted files to give for a merge that is clean', async () => {
    const source = new MockGitDataSource()
    const preview = await source.previewMerge('inventory', 'bugfix/sku-null-check')
    expect(preview).toMatchObject({ outcome: 'merge-commit', conflicts: [] })
    expect(await source.getMergeConflicts('inventory', preview)).toEqual([])
  })

  it('refuses to preview a merge when no branch is checked out to merge into', async () => {
    const detached = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    await expect(detached.previewMerge('inventory', 'main')).rejects.toThrow(
      'no branch is checked out: check out the branch to merge into first',
    )
  })
})

describe('MockGitDataSource staging a block of a file', () => {
  it('refuses one of several runs of a sample that has only its diff, with no texts to apply it to', async () => {
    const repositories = structuredClone(sampleRepositories)
    const storefront = repositories.find((repo) => repo.id === 'storefront')!
    const hunk = { oldStart: 1, newStart: 1, context: '', lines: ['-a', '+b', ' c', '-d'] }
    storefront.workingTree = [
      {
        path: 'notes.txt',
        status: 'M',
        kind: 'file',
        untracked: false,
        staged: 'none',
        stagedHalf: null,
        unstagedHalf: { status: 'M' },
        conflicted: false,
        diff: { kind: 'hunks', hunks: [hunk] },
      },
    ]
    const source = new MockGitDataSource(repositories)
    await expect(source.stageRun('storefront', { path: 'notes.txt', hunk, run: { start: 3, end: 4 } })).rejects.toThrow(
      'The samples have only the diff of notes.txt',
    )
  })
})

describe('MockGitDataSource amending', () => {
  it('refuses to preview an amend with no branch checked out, and on a branch the samples don’t list', async () => {
    const detached = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    await expect(detached.previewAmend('inventory')).rejects.toThrow(NO_BRANCH_CHECKED_OUT)
    const unborn = sourceWithInventory((inventory) => (inventory.currentBranch = 'new-start'))
    await expect(unborn.previewAmend('inventory')).rejects.toThrow(NO_COMMIT_YET)
  })

  it('keeps the amended commit while another local branch still has it, counting nothing new against a branch that tracks nothing', async () => {
    const source = sourceWithInventory((inventory) => {
      const checkedOut = inventory.localBranches.find((local) => local.name === inventory.currentBranch)!
      inventory.localBranches.push({ name: 'copy', ahead: 0, behind: 0, tipHash: checkedOut.tipHash, upstream: null })
      checkedOut.upstream = null
    })
    const [repo] = await source.listRepositories()
    const before = (await source.getBranches('inventory')).local.find((branch) => branch.name === repo!.currentBranch)!
    const { hash } = await source.previewAmend('inventory')
    await source.setCommitIdentity('inventory', { name: 'Sam', email: 'sam@example.com' })
    await source.commit('inventory', { message: 'Reworded', branch: repo!.currentBranch!, amend: hash })
    const { commits } = await source.getHistory('inventory', 100)
    expect(commits.map((commit) => commit.hash)).toContain(hash)
    const local = (await source.getBranches('inventory')).local.find((branch) => branch.name === repo!.currentBranch)
    expect(local).toMatchObject({ ahead: before.ahead, behind: before.behind })
  })
})

describe('MockGitDataSource committing', () => {
  it('refuses while git is in the middle of something, as git and the Commit button do', async () => {
    const source = new MockGitDataSource(undefined, 0, { name: 'Sam Rivera', email: 'sam@example.com' })
    source.getUnfinishedOperation = async () => 'merge'
    await expect(source.commit('storefront', { message: 'Summary', branch: 'develop' })).rejects.toThrow(unfinishedCommitReason('merge'))
  })

  it('refuses to amend, or to read the commit to amend, while git is in the middle of something', async () => {
    const source = new MockGitDataSource(undefined, 0, { name: 'Sam Rivera', email: 'sam@example.com' })
    const { hash } = await source.previewAmend('storefront')
    source.getUnfinishedOperation = async () => 'rebase'
    await expect(source.previewAmend('storefront')).rejects.toThrow(unfinishedCommitReason('rebase'))
    await expect(source.commit('storefront', { message: 'Summary', branch: 'develop', amend: hash })).rejects.toThrow(unfinishedCommitReason('rebase'))
  })
})

describe('MockGitDataSource discarding, stashing, and blocked checkout/pull', () => {
  describe('discarding a block', () => {
    const HUNK = { oldStart: 1, newStart: 1, context: '', lines: [' a', '-b', '+c'] }
    const RUN = { start: 1, end: 3 }

    /** storefront-web with one more change, and a source over it. */
    function withChange(change: Partial<SampleWorkingTreeChange> & { path: string }): MockGitDataSource {
      const repositories = structuredClone(sampleRepositories)
      repositories.find((repo) => repo.id === 'storefront')!.workingTree.push({
        status: 'M',
        kind: 'file',
        untracked: false,
        staged: 'none',
        stagedHalf: null,
        unstagedHalf: { status: 'M' },
        conflicted: false,
        diff: { kind: 'hunks', hunks: [HUNK] },
        ...change,
      })
      return new MockGitDataSource(repositories, 0)
    }
    const changeAt = async (source: MockGitDataSource, path: string) =>
      (await source.getWorkingTreeFiles('storefront')).find((change) => change.path === path)

    it('keeps what is staged when the block was all that wasn’t, for a sample with diffs but no texts', async () => {
      const source = withChange({
        path: 'partly.txt',
        staged: 'part',
        stagedHalf: { status: 'M' },
        unstagedDiff: { kind: 'hunks', hunks: [HUNK] },
      })
      await source.discardRun('storefront', { path: 'partly.txt', hunk: HUNK, run: RUN })
      expect(await changeAt(source, 'partly.txt')).toMatchObject({ staged: 'all', unstagedHalf: null })
    })

    it('leaves no change when the block was the only one', async () => {
      const source = withChange({ path: 'once.txt' })
      await source.discardRun('storefront', { path: 'once.txt', hunk: HUNK, run: RUN })
      expect(await changeAt(source, 'once.txt')).toBeUndefined()
    })

    it('refuses a block of something that has no lines', async () => {
      const source = withChange({ path: 'logo.bin', diff: { kind: 'folder', files: [], more: 0 } })
      await expect(source.discardRun('storefront', { path: 'logo.bin', hunk: HUNK, run: RUN })).rejects.toThrow(
        'has changed since its diff was shown',
      )
    })
  })

  it('discards nothing in the middle of a merge', async () => {
    const source = new MockGitDataSource(undefined, 0)
    const before = await source.getWorkingTreeFiles('storefront')
    source.getUnfinishedOperation = async () => 'merge'
    await expect(source.discard('storefront', ['.env.example'])).rejects.toThrow(unfinishedReason('merge'))
    const run = { path: 'src/styles/theme.css', hunk: { oldStart: 1, newStart: 1, context: '', lines: [] }, run: { start: 0, end: 1 } }
    await expect(source.discardRun('storefront', run)).rejects.toThrow(unfinishedReason('merge'))
    expect(await source.getWorkingTreeFiles('storefront')).toEqual(before)
  })
})

describe('MockGitDataSource stashing', () => {
  /** storefront-web with these stashes, and a source over it. */
  function storefrontWith(change: (storefront: SampleRepository) => void = () => {}): MockGitDataSource {
    const repositories = structuredClone(sampleRepositories)
    change(repositories.find((repo) => repo.id === 'storefront')!)
    return new MockGitDataSource(repositories, 0)
  }
  const stashed = (entry: Partial<SampleStash>): SampleStash => ({
    hash: '1'.repeat(40),
    message: 'Set aside',
    branch: 'develop',
    date: '2026-04-01T00:00:00Z',
    files: [],
    ...entry,
  })
  const ref = { index: 0, hash: '1'.repeat(40) }

  it('makes the first stash of a repository that has none', async () => {
    const source = storefrontWith((storefront) => delete storefront.stashes)
    expect(await source.getStashes('storefront')).toEqual([])
    await expect(source.applyStash('storefront', { index: 0, hash: '1'.repeat(40) })).rejects.toThrow(STASH_LIST_CHANGED)
    await source.createStash('storefront', { message: 'First', includeUntracked: true })
    expect((await source.getStashes('storefront')).map((stash) => stash.message)).toEqual(['First'])
  })

  it('refuses with nothing to stash, and before a first commit', async () => {
    await expect(new MockGitDataSource().createStash('inventory', { message: '', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)
    const unborn = storefrontWith((storefront) => (storefront.commits = []))
    await expect(unborn.createStash('storefront', { message: '', includeUntracked: true })).rejects.toThrow(NO_COMMIT_TO_STASH)
  })

  it('refuses to stash, or bring a stash back, in the middle of an operation or with conflicts left over', async () => {
    const source = storefrontWith((storefront) => (storefront.stashes = [stashed({})]))
    for (const unfinished of ['merge', 'conflicts'] as const) {
      source.getUnfinishedOperation = async () => unfinished
      const reason = unfinishedStashReason(unfinished)
      await expect(source.createStash('storefront', { message: '', includeUntracked: true })).rejects.toThrow(reason)
      await expect(source.applyStash('storefront', ref)).rejects.toThrow(reason)
    }
  })

  it('refuses to bring a stash back over tracked changes to the same file', async () => {
    const path = 'src/styles/theme.css'
    const source = storefrontWith((storefront) => (storefront.stashes = [stashed({ files: [{ path, status: 'M', hunks: [] }] })]))
    await expect(source.applyStash('storefront', ref)).rejects.toThrow(
      `your changes to ${path} would be overwritten by bringing the stash back. Commit or stash them first.`,
    )
  })

  it('brings back a stash that lists only its files, a rename with its old path', async () => {
    const renamed = { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'R' } as const
    const source = storefrontWith((storefront) => (storefront.stashes = [stashed({ files: [{ ...renamed, hunks: [] }] })]))
    expect(await source.getStashFiles('storefront', ref)).toEqual([renamed])
    await source.applyStash('storefront', ref)
    expect((await source.getWorkingTreeFiles('storefront')).find((change) => change.path === 'src/new.ts')).toMatchObject(renamed)
  })

  it('refuses, changing nothing, a stash that would conflict', async () => {
    const files: SampleFileChange[] = [{ path: 'src/only-in-stash.ts', status: 'M', hunks: [] }]
    const clash = { path: 'src/only-in-stash.ts', base: 'base\n', ours: 'ours\n', theirs: 'theirs\n' }
    const source = storefrontWith((storefront) => (storefront.stashes = [stashed({ files, onReturn: { conflicts: [clash] } })]))
    const before = await source.getWorkingTreeFiles('storefront')
    await expect(source.popStash('storefront', ref)).rejects.toThrow(
      'bringing stash@{0} back would conflict in src/only-in-stash.ts. Nothing was changed, and the stash is still there.',
    )
    expect(await source.getWorkingTreeFiles('storefront')).toEqual(before)
    expect(await source.getStashes('storefront')).toHaveLength(1)
  })

  it('refuses a stash with a conflict it can’t resolve, and can’t bring one back after a switch either', async () => {
    const onReturn = { unresolvable: ['logo.png'] }
    const source = storefrontWith((storefront) => {
      storefront.stashes = [stashed({ onReturn })]
      storefront.checkoutBlockedBy = { main: { changed: ['src/cart/CartDrawer.tsx'], onReturn } }
    })
    await expect(source.popStash('storefront', ref)).rejects.toThrow('would conflict in logo.png, which can’t be resolved here')
    const result = await source.checkout('storefront', { local: 'main' }, { stash: 'carry' })
    expect(result).toMatchObject({ stashKept: true, message: expect.stringContaining('would conflict in logo.png, which can’t be resolved here') })
    expect(result).not.toHaveProperty('toResolve')
  })

  it('puts a file whose folder has moved where the preview said it would go', async () => {
    const file = (path: string): SampleFileChange => ({ path, status: 'A', hunks: [] })
    const unsurePlaces = [
      { path: 'utils/money.ts', goesTo: 'lib/money.ts' },
      { path: 'tools/tax.ts', goesTo: null },
    ]
    const files = [file('utils/money.ts'), file('tools/tax.ts')]
    const source = storefrontWith((storefront) => Object.assign(storefront, { workingTree: [], stashes: [stashed({ files, onReturn: { unsurePlaces } })] }))
    expect(await source.previewStash('storefront', ref)).toMatchObject({ conflicts: [], unsurePlaces })
    await source.popStash('storefront', ref)
    expect((await source.getWorkingTreeFiles('storefront')).map((change) => change.path)).toEqual(['lib/money.ts', 'tools/tax.ts'])
  })
})

describe('MockGitDataSource with nothing uncommitted', () => {
  it('has nothing in the way of a merge, a switch or a pull, and makes no stash for one', async () => {
    const repositories = structuredClone(sampleRepositories)
    const storefront = repositories.find((repo) => repo.id === 'storefront')!
    Object.assign(storefront, { workingTree: [], stashes: [], currentBranch: 'develop' })
    Object.assign(storefront.localBranches.find((branch) => branch.name === 'develop')!, { ahead: 0, behind: 1 })
    const source = new MockGitDataSource(repositories, 0)

    expect(await source.pull('storefront', 'develop', { stash: 'carry' })).toEqual({ message: 'Pulled 1 commit from origin/develop' })
    expect(await source.pull('storefront', 'develop', { stash: 'carry' })).toEqual({ message: 'Already up to date with origin/develop' })
    expect(await source.checkout('storefront', { local: 'release/1.8' }, { stash: 'carry' })).toMatchObject({ message: 'Switched to release/1.8' })
    expect((await source.previewMerge('storefront', 'develop')).blockedBy).toEqual([])
    expect(await source.getStashes('storefront')).toEqual([])
  })
})
