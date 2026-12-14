import { describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { diffModeMemory } from '../diffModeMemory'
import { repositoryListMemory } from '../repositoryListMemory'
import { REPOSITORY_KEYS_REST_MS, useGitManager } from '../useGitManager'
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

/** The list with these repositories' folders gone. */
function withoutFolders(...ids: string[]) {
  return (source: MockGitDataSource) => {
    const list = source.listRepositories.bind(source)
    source.listRepositories = async () =>
      (await list()).map((repo) => (ids.includes(repo.id) ? { ...repo, currentBranch: null, problem: 'Folder not found' } : repo))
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

describe('the order of the list', () => {
  const shown = (gm: ReturnType<typeof useGitManager>) => gm.shownRepositories.value.map((repo) => repo.id)
  const BY_NAME = ['buildtools', 'dotfiles', 'inventory', 'pricing', 'storefront']

  it('is by name until another is picked', async () => {
    const { gm } = await start()
    expect(gm.repositoryOrder.value).toBe('name')
    expect(shown(gm)).toEqual(BY_NAME)
  })

  it('is by when each was last opened, moving nothing as repositories are opened until it is settled', async () => {
    const { gm, storage } = await start()
    gm.setRepositoryOrder('recent')
    const before = ['inventory', 'buildtools', 'dotfiles', 'pricing', 'storefront']
    expect(shown(gm)).toEqual(before)
    await gm.selectRepository('storefront')
    await gm.selectRepository('pricing')
    expect(shown(gm)).toEqual(before)

    gm.settleRepositoryOrder()
    expect(shown(gm)).toEqual(['pricing', 'storefront', 'inventory', 'buildtools', 'dotfiles'])
    await gm.selectRepository('dotfiles')

    // Starting the app settles it too.
    expect(shown((await start(storage)).gm)).toEqual(['dotfiles', 'pricing', 'storefront', 'inventory', 'buildtools'])
  })

  it('puts a repository added by itself in its place at once, while the others keep theirs', async () => {
    const { gm } = await start(memoryStorage(), (source) => {
      const list = source.listRepositories.bind(source)
      source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'dotfiles')
      source.addRepository = async () => ({ repository: (await list()).find((repo) => repo.id === 'dotfiles')!, message: 'Added dotfiles' })
    })
    gm.setRepositoryOrder('recent')
    await gm.selectRepository('storefront')
    await gm.addRepository()
    expect(shown(gm)).toEqual(['dotfiles', 'inventory', 'buildtools', 'pricing', 'storefront'])
  })

  it('moves nothing when a repository already listed is added again', async () => {
    const { gm } = await start(memoryStorage(), (source) => {
      const list = source.listRepositories.bind(source)
      source.addRepository = async () => ({ repository: (await list()).find((repo) => repo.id === 'storefront')!, message: 'Listed' })
    })
    gm.setRepositoryOrder('recent')
    await gm.addRepository()
    expect(gm.repository.value?.id).toBe('storefront')
    expect(shown(gm)[0]).toBe('inventory')
  })

  it('keeps the pinned ones on top, at once and after a restart, and forgets a pin with its repository', async () => {
    const { gm, storage } = await start()
    gm.togglePinnedRepository('storefront')
    gm.togglePinnedRepository('pricing')
    const pinnedFirst = ['pricing', 'storefront', 'buildtools', 'dotfiles', 'inventory']
    expect(shown(gm)).toEqual(pinnedFirst)
    expect(shown((await start(storage)).gm)).toEqual(pinnedFirst)

    gm.togglePinnedRepository('pricing')
    await gm.removeRepository('storefront')
    expect(gm.pinnedRepositories.value).toEqual([])
  })
})

describe('finding a repository', () => {
  const found = (gm: ReturnType<typeof useGitManager>) => gm.foundRepositories.value.map((repo) => repo.id)

  it('lists those that match in the list’s order, with no pin lifting one, and all of them once the text is gone', async () => {
    const { gm } = await start()
    gm.togglePinnedRepository('storefront')
    expect(found(gm)).toEqual(gm.shownRepositories.value.map((repo) => repo.id))
    gm.findText.value = 'o'
    expect(found(gm)).toEqual(['buildtools', 'dotfiles', 'inventory', 'storefront'])
    gm.findText.value = 'dev'
    expect(found(gm).at(-1)).toBe('storefront')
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

  it('is cleared by adding a repository, so that it can be seen, and not by adding one listed already', async () => {
    const { gm } = await start(memoryStorage(), (source) => {
      const list = source.listRepositories.bind(source)
      source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'dotfiles')
      const answers = ['storefront', 'dotfiles']
      source.addRepository = async () => {
        const id = answers.shift()
        return { repository: (await list()).find((repo) => repo.id === id)!, message: 'Added' }
      }
    })
    gm.findText.value = 'web'
    await gm.addRepository()
    expect(gm.findText.value).toBe('web')
    await gm.addRepository()
    expect(gm.findText.value).toBe('')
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
