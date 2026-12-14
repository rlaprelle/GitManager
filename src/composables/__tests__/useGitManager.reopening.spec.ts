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

  it('opens the first one shown when the one that was open has been taken off the list meanwhile', async () => {
    const { gm, storage } = await start()
    await gm.selectRepository('pricing')
    const { gm: reopened } = await start(storage, (source) => {
      const list = source.listRepositories.bind(source)
      source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'pricing')
    })
    expect(reopened.repository.value?.name).toBe('inventory-service')
  })

  it('opens the first one that can be read when the folder of the one that was open has gone', async () => {
    const { gm, storage } = await start()
    await gm.selectRepository('storefront')
    const { gm: reopened } = await start(storage, withoutFolders('storefront', 'inventory'))
    expect(reopened.repository.value?.name).toBe('pricing-api')
  })

  it('opens the first one when none can be read', async () => {
    const everyId = sampleRepositories.map((repo) => repo.id)
    const { gm } = await start(memoryStorage(), withoutFolders(...everyId))
    expect(gm.repository.value?.name).toBe('inventory-service')
  })

  it('replaces the open repository, when it is removed, by the first that can be read, and forgets it', async () => {
    const { gm, storage } = await start(memoryStorage(), withoutFolders('inventory'))
    await gm.selectRepository('storefront')
    await gm.removeRepository('storefront')
    expect(gm.repository.value?.name).toBe('pricing-api')
    expect((await start(storage)).gm.repository.value?.name).toBe('pricing-api')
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
