import { describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { RepositoryFilter } from '@/lib/repositoryFilter'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { diffModeMemory } from '../diffModeMemory'
import { repositoryListMemory } from '../repositoryListMemory'
import { REPOSITORY_KEYS_REST_MS, useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'
import { memoryStorage } from './storages'

// The app closed and opened again: what comes back, and what opens when that can't.

/** Starts the app; the same storage again is the same user coming back. */
async function start(storage = memoryStorage(), change: (source: MockGitDataSource) => void = () => {}) {
  const source = new MockGitDataSource()
  change(source)
  const gm = useGitManager(source, {
    comparePaths: { ...SAMPLE_COMPARE_PATHS },
    repositoryListMemory: repositoryListMemory(storage),
    diffModeMemory: diffModeMemory(storage),
  })
  await gm.load()
  return { gm, storage }
}

/** The list with these repositories' folders gone: their worktrees, whose git folder was in them, are no longer found. */
function withoutFolders(...ids: string[]) {
  return (source: MockGitDataSource) => {
    const list = source.listRepositories.bind(source)
    source.listRepositories = async () =>
      (await list())
        .filter((repo) => repo.worktreeOf === null || !ids.includes(repo.worktreeOf))
        .map((repo) => (ids.includes(repo.id) ? { ...repo, currentBranch: null, problem: 'Folder not found' } : repo))
  }
}

describe('opening the app again', () => {
  it('opens the first repository added while nothing has been remembered', async () => {
    const { gm } = await start()
    expect(gm.repository.value?.name).toBe('inventory-service')
    expect(gm.status.value).toBe('Ready')
  })

  it('opens the repository that was open, at its checked-out branch and newest commit', async () => {
    const { gm, storage } = await start()
    await gm.selectRepository('pricing')
    await gm.selectCommit(2)

    const { gm: reopened } = await start(storage)
    expect(reopened.repository.value?.name).toBe('pricing-api')
    expect(reopened.selectedCommitIndex.value).toBe(0)
    expect(reopened.status.value).toBe('Ready')
  })

  it('opens the one the arrow keys rested on, not those they passed', async () => {
    const { gm, storage } = await start()
    void gm.moveToRepository('pricing')
    const resting = gm.moveToRepository('storefront')
    expect((await start(storage)).gm.repository.value?.name).toBe('inventory-service')

    await resting
    expect(REPOSITORY_KEYS_REST_MS).toBeLessThan(1000)
    expect((await start(storage)).gm.repository.value?.name).toBe('storefront-web')
  })

  it('opens the one the arrow keys rested on, though a refresh that began before ended on the way', async () => {
    let answer = () => {}
    const { gm, storage } = await start(undefined, (source) => {
      const list = source.listRepositories.bind(source)
      let readings = 0
      source.listRepositories = async () => {
        const listed = await list()
        if (++readings > 1) await new Promise<void>((resolve) => (answer = resolve))
        return listed
      }
    })
    const refreshing = gm.refresh()
    await new Promise((resolve) => setTimeout(resolve))
    const resting = gm.moveToRepository('storefront')
    answer()
    await Promise.all([refreshing, resting])
    expect(gm.repository.value?.name).toBe('storefront-web')
    expect(gm.commits.value).not.toHaveLength(0)
    expect((await start(storage)).gm.repository.value?.name).toBe('storefront-web')
  })

  it('opens the first one shown when the one that was open has been taken off the list meanwhile', async () => {
    const { gm, storage } = await start()
    await gm.selectRepository('pricing')
    const { gm: reopened } = await start(storage, (source) => {
      const list = source.listRepositories.bind(source)
      source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'pricing')
    })
    expect(reopened.repository.value?.name).toBe('build-tools')
  })

  it('opens the first one that can be read when the folder of the one that was open has gone', async () => {
    const { gm, storage } = await start()
    await gm.selectRepository('storefront')
    const { gm: reopened } = await start(storage, withoutFolders('storefront', 'buildtools'))
    expect(reopened.repository.value?.name).toBe('dotfiles')
  })

  it('opens the first one shown when none can be read', async () => {
    const everyId = sampleRepositories.map((repo) => repo.id)
    const { gm } = await start(memoryStorage(), withoutFolders(...everyId))
    expect(gm.repository.value?.name).toBe('build-tools')
  })

  it('replaces the open repository, when it is removed, by the first that can be read, and forgets it', async () => {
    const { gm, storage } = await start(memoryStorage(), withoutFolders('buildtools'))
    await gm.selectRepository('storefront')
    await gm.removeRepository('storefront')
    expect(gm.repository.value?.name).toBe('dotfiles')
    expect((await start(storage)).gm.repository.value?.name).toBe('dotfiles')
  })
})

describe('opening the app again on a worktree', () => {
  const rows = (gm: ReturnType<typeof useGitManager>) => gm.repositoryRows.value.map((row) => row.repository.id)

  it('opens the one that was open, every repository folded', async () => {
    const { gm, storage } = await start()
    gm.toggleFold('buildtools')
    await gm.selectRepository('buildtools-gradle')
    expect(rows(gm).slice(0, 5)).toEqual(['buildtools', 'buildtools-gradle', 'buildtools-old', 'buildtools-release', 'dotfiles'])

    const { gm: reopened } = await start(storage)
    expect(reopened.repository.value).toMatchObject({ id: 'buildtools-gradle', currentBranch: 'spike/gradle-9' })
    expect(rows(reopened).slice(0, 3)).toEqual(['buildtools', 'buildtools-gradle', 'dotfiles'])
  })
})

describe('the order of the list', () => {
  const shown = (gm: ReturnType<typeof useGitManager>) => gm.arrangedRepositories.value.map((repo) => repo.id)
  const BY_NAME = ['buildtools', 'buildtools-gradle', 'buildtools-old', 'buildtools-release', 'dotfiles', 'inventory', 'pricing', 'storefront', 'support', 'tokens', 'warehouse']

  const BUILD_TOOLS = ['buildtools', 'buildtools-gradle', 'buildtools-old', 'buildtools-release']

  it('is by name until another is picked', async () => {
    const { gm } = await start()
    expect(gm.repositoryOrder.value).toBe('name')
    expect(shown(gm)).toEqual(BY_NAME)
  })

  it('is by the latest commit once picked, whatever is opened, also after a restart', async () => {
    const { gm, storage } = await start()
    gm.setRepositoryOrder('commit')
    // Each sample's latest commit is older than the one added before it.
    const byCommit = ['inventory', 'pricing', 'storefront', ...BUILD_TOOLS, 'dotfiles', 'support', 'tokens', 'warehouse']
    expect(shown(gm)).toEqual(byCommit)
    await gm.selectRepository('dotfiles')
    await gm.moveToRepository('buildtools')
    expect(shown(gm)).toEqual(byCommit)
    const { gm: restarted } = await start(storage)
    expect(restarted.repositoryOrder.value).toBe('commit')
    expect(shown(restarted)).toEqual(byCommit)
  })

  it('moves a repository up once a commit is made in it', async () => {
    // Later than every sample commit, at any time of day.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * 24 * 3600_000 })
    try {
      const { gm } = await start(memoryStorage(), (source) => {
        void source.setCommitIdentity('storefront', { name: 'Sam Rivera', email: 'sam@example.com' })
      })
      gm.setRepositoryOrder('commit')
      await gm.selectRepository('storefront')
      gm.setCommitDraft({ summary: 'Show the empty cart', description: '' })
      await gm.commitStaged()
      expect(shown(gm)).toEqual(['storefront', 'inventory', 'pricing', ...BUILD_TOOLS, 'dotfiles', 'support', 'tokens', 'warehouse'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('puts a repository added where its latest commit belongs, not at the top', async () => {
    const { gm } = await start(memoryStorage(), (source) => {
      const list = source.listRepositories.bind(source)
      source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'pricing')
      source.addRepository = async () => {
        const repository = (await list()).find((repo) => repo.id === 'pricing')!
        return { repository, listed: [repository], message: 'Added pricing-api' }
      }
    })
    gm.setRepositoryOrder('commit')
    await gm.addRepository()
    expect(gm.repository.value?.id).toBe('pricing')
    expect(shown(gm)).toEqual(['inventory', 'pricing', 'storefront', ...BUILD_TOOLS, 'dotfiles', 'support', 'tokens', 'warehouse'])
  })

  it('keeps the pinned ones on top, at once and after a restart, and forgets a pin with its repository', async () => {
    const { gm, storage } = await start()
    gm.togglePinnedRepository('storefront')
    gm.togglePinnedRepository('pricing')
    const pinnedFirst = ['pricing', 'storefront', ...BY_NAME.filter((id) => id !== 'pricing' && id !== 'storefront')]
    expect(shown(gm)).toEqual(pinnedFirst)
    expect(shown((await start(storage)).gm)).toEqual(pinnedFirst)

    gm.togglePinnedRepository('pricing')
    await gm.removeRepository('storefront')
    expect(gm.pinnedRepositories.value).toEqual([])
  })
})

describe('finding a repository', () => {
  const found = (gm: ReturnType<typeof useGitManager>) => gm.repositoryRows.value.map((row) => row.repository.id)

  it('lists those that match in the list’s order, with no pin lifting one, and all of them once the text is gone', async () => {
    const { gm } = await start()
    gm.togglePinnedRepository('storefront')
    // Those with a place of their own: the worktrees are folded away.
    expect(found(gm)).toEqual(['storefront', 'buildtools', 'dotfiles', 'inventory', 'pricing', 'support', 'tokens', 'warehouse'])
    gm.findText.value = 'o'
    expect(found(gm)).toEqual(['buildtools', 'buildtools-gradle', 'buildtools-old', 'buildtools-release', 'dotfiles', 'inventory', 'storefront', 'support', 'tokens', 'warehouse'])
    gm.findText.value = 'dev'
    expect(found(gm)[0]).toBe('buildtools')
    gm.findText.value = ''
    expect(found(gm)[0]).toBe('storefront')
  })

  it('leaves the open repository open when the text hides it, and keeps the text through a refresh', async () => {
    const { gm } = await start()
    gm.findText.value = 'pricing'
    await gm.refresh()
    expect(gm.repository.value?.id).toBe('inventory')
    expect(gm.findText.value).toBe('pricing')
    expect(found(gm)).toEqual(['pricing'])
  })

  it('goes by a filter too, which is kept through a refresh and while others are opened, and not at the next start', async () => {
    const { gm, storage } = await start()
    expect(gm.filterCounts.value).toEqual({ any: 6, changes: 2, push: 3, pull: 1, problem: 2 })
    gm.repositoryFilter.value = 'push'
    const toPush = ['inventory', 'storefront', 'warehouse']
    expect(found(gm)).toEqual(toPush)
    await gm.refresh()
    await gm.selectRepository('storefront')
    await gm.moveToRepository('warehouse')
    expect(found(gm)).toEqual(toPush)
    const { gm: restarted } = await start(storage)
    expect(restarted.repositoryFilter.value).toBeNull()
  })

  it('keeps the open repository’s row when a push leaves it nothing to push, until another is opened', async () => {
    const { gm } = await start()
    gm.repositoryFilter.value = 'push'
    await gm.push()
    expect(gm.filterCounts.value.push).toBe(2)
    expect(found(gm)).toEqual(['inventory', 'storefront', 'warehouse'])
    await gm.refresh()
    expect(found(gm)).toEqual(['inventory', 'storefront', 'warehouse'])
    await gm.selectRepository('warehouse')
    expect(found(gm)).toEqual(['storefront', 'warehouse'])
  })

  describe('while an operation reads again what it changed', () => {
    /** The app with a repository open and a filter on that it matches; then the answers named are held back. */
    async function filtering(id: string, filter: RepositoryFilter) {
      // Without the submodule with changes of its own inside, which no commit takes.
      const samples = structuredClone(sampleRepositories).map((repo) => ({ ...repo, workingTree: repo.workingTree.filter((change) => !change.path.endsWith('design-tokens')) }))
      const mock = new MockGitDataSource(samples)
      await mock.setCommitIdentity(id, { name: 'Sam Rivera', email: 'sam@example.com' })
      const held = heldSource(mock)
      const gm = useGitManager(held.source, { comparePaths: { ...SAMPLE_COMPARE_PATHS }, repositoryListMemory: repositoryListMemory(memoryStorage()) })
      await gm.load()
      await gm.selectRepository(id)
      gm.repositoryFilter.value = filter
      return { gm, held }
    }

    it('counts a push once the branches say so, before the list is read, and keeps the row throughout', async () => {
      const { gm, held } = await filtering('inventory', 'push')
      held.hold('getBranches', 'listRepositories')
      const pushing = gm.push()
      const states: unknown[] = []
      const look = () => states.push([gm.filterCounts.value.push, found(gm).includes('inventory')])
      await settle()
      look()
      await held.callsTo('getBranches')[0]!.release()
      await settle()
      look()
      await held.callsTo('listRepositories')[0]!.release()
      await pushing
      look()
      expect(states).toEqual([[3, true], [2, true], [2, true]])
      held.letThrough('getBranches', 'listRepositories')
      await gm.selectRepository('storefront')
      expect(found(gm)).toEqual(['storefront', 'warehouse'])
    })

    it('counts a commit of everything once the changes are read, before the list is, and keeps the row throughout', async () => {
      const { gm, held } = await filtering('storefront', 'changes')
      await gm.stageAll()
      gm.setCommitDraft({ summary: 'Show the empty cart', description: '' })
      held.hold('getWorkingTreeFiles', 'listRepositories')
      const committing = gm.commitStaged()
      await settle()
      expect([gm.filterCounts.value.changes, found(gm)]).toEqual([2, ['buildtools', 'buildtools-release', 'storefront']])
      await held.callsTo('getWorkingTreeFiles')[0]!.release()
      await settle()
      expect([gm.filterCounts.value.changes, found(gm)]).toEqual([1, ['buildtools', 'buildtools-release', 'storefront']])
      held.letThrough('getWorkingTreeFiles')
      await held.callsTo('listRepositories')[0]!.release()
      await committing
      expect([gm.filterCounts.value.changes, found(gm)]).toEqual([1, ['buildtools', 'buildtools-release', 'storefront']])
    })

    it('keeps the row through a checkout of a branch with nothing to push, and while the branches are not known', async () => {
      const { gm, held } = await filtering('inventory', 'push')
      held.hold('getBranches', 'listRepositories')
      // Opened again, so its branches are being read: a checkout leaves nothing to say of the new branch until they are.
      const opening = gm.selectRepository('inventory')
      const switching = gm.checkoutBranch('main')
      await settle()
      expect(gm.repository.value).toMatchObject({ currentBranch: 'main', sync: null })
      expect([gm.filterCounts.value.push, found(gm).includes('inventory')]).toEqual([2, true])
      held.letThrough('getBranches', 'listRepositories')
      for (const call of [...held.callsTo('getBranches'), ...held.callsTo('listRepositories')]) await call.release()
      await Promise.all([opening, switching])
      expect(gm.repository.value!.sync).not.toBeNull()
      expect([gm.filterCounts.value.push, found(gm).includes('inventory')]).toEqual([2, true])
      // Back on the branch with commits to push, it counts again.
      await gm.checkoutBranch('feature/stock-reservations')
      expect([gm.filterCounts.value.push, found(gm)]).toEqual([3, ['inventory', 'storefront', 'warehouse']])
    })
  })

  it('leaves the filter on when the open repository is removed, and opens what it would open without one', async () => {
    const { gm } = await start()
    gm.repositoryFilter.value = 'push'
    await gm.removeRepository('inventory')
    expect(gm.repository.value?.id).toBe('buildtools')
    expect(found(gm)).toEqual(['storefront', 'warehouse'])
  })

  it('is cleared by adding a repository, so that it can be seen, and not by adding one listed already', async () => {
    const { gm } = await start(memoryStorage(), (source) => {
      const list = source.listRepositories.bind(source)
      source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'dotfiles')
      const answers = ['storefront', 'dotfiles']
      source.addRepository = async () => {
        const id = answers.shift()
        const repository = (await list()).find((repo) => repo.id === id)!
        return { repository, listed: [repository], message: 'Added' }
      }
    })
    gm.findText.value = 'web'
    gm.repositoryFilter.value = 'push'
    await gm.addRepository()
    expect([gm.findText.value, gm.repositoryFilter.value]).toEqual(['web', 'push'])
    await gm.addRepository()
    expect([gm.findText.value, gm.repositoryFilter.value]).toEqual(['', null])
  })
})

describe('the diff view', () => {
  it('is the one the user chose last, in every repository', async () => {
    const { gm, storage } = await start()
    expect(gm.diffMode.value).toBe('git')
    gm.setDiffMode('simple')
    expect((await start(storage)).gm.diffMode.value).toBe('simple')
  })

  it('isn’t changed by comparing two files, which are only ever shown side by side', async () => {
    const { gm, storage } = await start()
    await gm.openCompare()
    expect(gm.diffMode.value).toBe('simple')
    gm.setDiffMode('simple')
    expect((await start(storage)).gm.diffMode.value).toBe('git')
  })
})
