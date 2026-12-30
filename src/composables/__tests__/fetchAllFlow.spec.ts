import { describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS } from '@/data/sampleRepositories'
import { FETCHING_ALL } from '@/lib/fetchAllWords'
import { BEING_FETCHED } from '@/lib/remoteButtons'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import type { FetchAllResult, FetchAllStep, Repository } from '@/types/git'
import { useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'

/** The app on the samples, with fetching every repository played by the test: it tells the steps and ends it. */
async function start() {
  const mock = new MockGitDataSource(undefined, 0)
  const held = heldSource(mock)
  let tell: (step: FetchAllStep) => void = () => {}
  let end: (result: FetchAllResult) => void = () => {}
  let fail: (error: Error) => void = () => {}
  mock.fetchAll = vi.fn((onStep) => {
    tell = onStep
    return new Promise<FetchAllResult>((resolve, reject) => ((end = resolve), (fail = reject)))
  })
  mock.cancelFetchAll = vi.fn(async () => {})
  const gm = useGitManager(held.source, { comparePaths: { ...SAMPLE_COMPARE_PATHS } })
  await gm.load()
  const rowOf = (id: string) => gm.repositories.value.find((repo) => repo.id === id)!
  return {
    gm,
    mock,
    held,
    rowOf,
    step: (kind: 'waiting' | 'fetching' | 'signing-in', ...ids: string[]) => ids.forEach((repoId) => tell({ kind, repoId })),
    /** The repository's fetch ends, with this about it different from its row. */
    ended: (id: string, change: Partial<Repository> = {}, worktrees: Repository[] = []) =>
      tell({ kind: 'ended', repository: { ...rowOf(id), ...change }, worktrees }),
    async end(result: Partial<FetchAllResult> = {}) {
      end({ cancelled: false, total: 2, ended: [], worktrees: [], partlyFetched: [], ...result })
      await settle()
    },
    async fail(error: Error) {
      fail(error)
      await settle()
    },
  }
}

const FETCHED_NOW = '2026-12-19T12:00:00.000Z'

describe('fetching every repository', () => {
  it('shows where each repository is and how far it has come, until it ends', async () => {
    const { gm, step, ended, end, rowOf } = await start()
    expect([gm.fetchingAll.value, gm.fetchAllProgress.value]).toEqual([false, null])
    const run = gm.fetchAll()
    expect(gm.fetchingAll.value).toBe(true)
    expect(gm.status.value).toBe(FETCHING_ALL)
    expect(gm.fetchAllProgress.value).toBeNull()

    step('waiting', 'pricing', 'support')
    step('fetching', 'pricing')
    expect(gm.fetchSteps.value).toEqual({ pricing: 'fetching', support: 'waiting' })
    expect(gm.fetchAllProgress.value).toEqual({ done: 0, total: 2 })
    ended('pricing', { lastFetch: FETCHED_NOW })
    expect(gm.fetchSteps.value).toEqual({ support: 'waiting' })
    expect(gm.fetchAllProgress.value).toEqual({ done: 1, total: 2 })

    await end({ ended: [rowOf('pricing'), rowOf('support')] })
    await run
    expect([gm.fetchingAll.value, gm.fetchSteps.value, gm.fetchAllProgress.value]).toEqual([false, {}, null])
    expect(gm.status.value).toBe('Fetched 2 repositories')
    expect(gm.toasts.value).toEqual([])
  })

  it('names at the end what wasn’t fetched, in a message that stays', async () => {
    const { gm, end, rowOf } = await start()
    void gm.fetchAll()
    await end({ ended: [rowOf('pricing'), { ...rowOf('tokens'), fetchProblem: 'no such host' }] })
    expect(gm.toasts.value).toMatchObject([{ message: 'Couldn’t fetch theme-tokens: no such host. The other one was fetched.' }])
  })

  it('says why it couldn’t run at all', async () => {
    const { gm, fail } = await start()
    void gm.fetchAll()
    await fail(new Error('The list can’t be read'))
    expect(gm.status.value).toBe('Failed: The list can’t be read')
    expect(gm.fetchingAll.value).toBe(false)
  })

  it('runs once at a time, and is cancelled by the source, which then ends it', async () => {
    const { gm, mock, end } = await start()
    void gm.fetchAll()
    await gm.fetchAll()
    expect(mock.fetchAll).toHaveBeenCalledTimes(1)
    await gm.cancelFetchAll()
    expect(mock.cancelFetchAll).toHaveBeenCalledTimes(1)
    await end({ cancelled: true })
    expect(gm.status.value).toBe('Fetching was cancelled. 0 of 2 were fetched before that.')
    expect(gm.toasts.value).toEqual([])
  })

  it('changes on a row only what a fetch does, and no counts of a branch no longer checked out', async () => {
    const { gm, ended, rowOf } = await start()
    void gm.fetchAll()
    const pricing = rowOf('pricing')
    const sync = { ...pricing.sync!, behind: 3 }
    ended('pricing', { lastFetch: FETCHED_NOW, sync, changedFileCount: 9, stashCount: 9 })
    expect(rowOf('pricing')).toEqual({ ...pricing, lastFetch: FETCHED_NOW, sync })
    ended('pricing', { currentBranch: 'elsewhere', sync: null, fetchProblem: 'no such host' })
    expect(rowOf('pricing')).toEqual({ ...pricing, lastFetch: FETCHED_NOW, sync, fetchProblem: 'no such host' })
  })

  it('keeps what a fetch found when the list was being read meanwhile', async () => {
    const { gm, held, ended, rowOf } = await start()
    void gm.fetchAll()
    held.hold('listRepositories')
    const refreshing = gm.refresh()
    ended('pricing', { lastFetch: FETCHED_NOW })
    held.letThrough('listRepositories')
    await held.callsTo('listRepositories')[0]!.release()
    await refreshing
    expect(rowOf('pricing').lastFetch).toBe(FETCHED_NOW)
  })

  it('brings the rows of a repository’s worktrees up to date with it, counting the repository alone', async () => {
    const { gm, step, ended, rowOf } = await start()
    void gm.fetchAll()
    step('waiting', 'buildtools', 'pricing')
    const worktree = rowOf('buildtools-gradle')
    const sync = { ...rowOf('buildtools').sync!, behind: 2 }
    ended('buildtools', { lastFetch: FETCHED_NOW }, [{ ...worktree, lastFetch: FETCHED_NOW, sync }])
    expect(rowOf('buildtools').lastFetch).toBe(FETCHED_NOW)
    expect(rowOf('buildtools-gradle')).toEqual({ ...worktree, lastFetch: FETCHED_NOW, sync })
    expect(gm.fetchAllProgress.value).toEqual({ done: 1, total: 2 })
  })

  it('leaves the last fetch on the row of a worktree that could no longer be read after it', async () => {
    const { gm, ended, rowOf } = await start()
    void gm.fetchAll()
    const worktree = rowOf('buildtools-gradle')
    expect(worktree.lastFetch).not.toBeNull()
    ended('buildtools', {}, [{ ...worktree, problem: 'Folder not found', currentBranch: null, sync: null, lastFetch: null }])
    expect(rowOf('buildtools-gradle')).toEqual(worktree)
  })

  it('no longer counts a repository taken off the list', async () => {
    const { gm, step, ended } = await start()
    void gm.fetchAll()
    step('waiting', 'pricing', 'support')
    ended('support')
    await gm.removeRepository('pricing')
    expect(gm.fetchAllProgress.value).toEqual({ done: 1, total: 1 })
  })
})

describe('fetching every repository while one is open', () => {
  it('holds Fetch, Pull and Push back, saying why, only while the open one is being fetched', async () => {
    const { gm, mock, step, ended } = await start()
    const fetch = vi.spyOn(mock, 'fetch')
    void gm.fetchAll()
    step('waiting', 'inventory', 'pricing')
    step('fetching', 'pricing')
    expect(gm.remoteButtons.value.fetch.available).toBe(true)
    for (const kind of ['fetching', 'signing-in'] as const) {
      step(kind, 'inventory')
      for (const name of ['fetch', 'pull', 'push'] as const) expect(gm.remoteButtons.value[name]).toMatchObject({ available: false, note: BEING_FETCHED })
    }
    await gm.fetchRemote()
    expect(fetch).not.toHaveBeenCalled()
    expect(gm.status.value).toBe(BEING_FETCHED)
    ended('inventory')
    expect(gm.remoteButtons.value.fetch.available).toBe(true)
  })

  it('holds them back in an open worktree while its repository is being fetched, and reads the worktree again after it', async () => {
    const { gm, mock, step, ended, rowOf } = await start()
    await gm.selectRepository('buildtools-gradle')
    const getBranches = vi.spyOn(mock, 'getBranches')
    void gm.fetchAll()
    step('waiting', 'buildtools')
    expect(gm.remoteButtons.value.fetch.note).not.toBe(BEING_FETCHED)
    for (const kind of ['fetching', 'signing-in'] as const) {
      step(kind, 'buildtools')
      expect(gm.remoteButtons.value.fetch).toMatchObject({ available: false, note: BEING_FETCHED })
    }
    ended('buildtools', {}, [rowOf('buildtools-gradle')])
    await settle()
    expect(gm.remoteButtons.value.fetch.available).toBe(true)
    expect(getBranches.mock.calls).toEqual([['buildtools-gradle']])
  })

  it('reads the open one again without emptying anything, keeping what is selected, and its row agrees with its branches', async () => {
    const { gm, mock, held, ended, rowOf } = await start()
    await gm.selectCommit(2)
    const selected = gm.commit.value!.hash
    const before = rowOf('inventory').sync!
    const fetched = { ...(await mock.getBranches('inventory')) }
    fetched.local = fetched.local.map((branch) => (branch.name === 'feature/stock-reservations' ? { ...branch, behind: 7 } : branch))
    mock.getBranches = async () => fetched
    held.hold('getBranches', 'getHistory')
    void gm.fetchAll()
    ended('inventory', { sync: { ...before, behind: 7 } })
    await settle()
    expect(gm.historyLoading.value).toBe(false)
    expect(gm.commits.value).not.toHaveLength(0)
    // Until the branches are read, the row says what they and the header still do.
    expect(rowOf('inventory').sync).toEqual(before)
    await Promise.all(['getBranches', 'getHistory'].map((method) => held.callsTo(method as 'getHistory')[0]!.release()))
    expect(rowOf('inventory').sync).toMatchObject({ behind: 7 })
    expect(gm.branches.value.local.find((branch) => branch.name === gm.currentBranch.value)!.behind).toBe(7)
    expect(gm.commit.value!.hash).toBe(selected)
  })

  it('reads nothing again for a repository that isn’t open', async () => {
    const { gm, mock, ended } = await start()
    const getBranches = vi.spyOn(mock, 'getBranches')
    void gm.fetchAll()
    ended('pricing')
    await settle()
    expect(getBranches).not.toHaveBeenCalled()
  })

  it('waits for an operation under way to end before it reads the open one again', async () => {
    const { gm, mock, held, ended } = await start()
    const getHistory = vi.spyOn(mock, 'getHistory')
    held.hold('checkout')
    const switching = gm.checkoutBranch('main')
    await settle()
    void gm.fetchAll()
    ended('inventory')
    await settle()
    expect(getHistory).not.toHaveBeenCalled()
    await held.callsTo('checkout')[0]!.release()
    await switching
    await settle()
    // Once for the checkout, and once for the fetch.
    expect(getHistory).toHaveBeenCalledTimes(2)
    expect(gm.currentBranch.value).toBe('main')
  })

  it('reads the open one once at a time, when it was fetched twice during one operation', async () => {
    const { gm, mock, held, ended, end } = await start()
    let reading = 0
    let mostAtOnce = 0
    const getBranches = mock.getBranches.bind(mock)
    mock.getBranches = async (repoId) => {
      mostAtOnce = Math.max(mostAtOnce, ++reading)
      await new Promise((resolve) => setTimeout(resolve))
      reading--
      return getBranches(repoId)
    }
    held.hold('checkout')
    const switching = gm.checkoutBranch('main')
    await settle()
    for (let run = 0; run < 2; run++) {
      void gm.fetchAll()
      ended('inventory')
      await end()
    }
    void held.callsTo('checkout')[0]!.release()
    await switching
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(mostAtOnce).toBe(1)
  })

  it('shows what had been fetched of one that was stopped halfway', async () => {
    const { gm, mock, rowOf, end } = await start()
    const getBranches = vi.spyOn(mock, 'getBranches')
    void gm.fetchAll()
    await end({ cancelled: true, partlyFetched: [{ ...rowOf('inventory'), lastFetch: FETCHED_NOW }, { ...rowOf('pricing'), lastFetch: FETCHED_NOW }] })
    expect(rowOf('inventory').lastFetch).toBe(FETCHED_NOW)
    expect(rowOf('pricing').lastFetch).toBe(FETCHED_NOW)
    expect(getBranches.mock.calls).toEqual([['inventory']])
    expect(gm.status.value).toContain('0 of 2 were fetched')
  })

  it('doesn’t wait for a clone, which has nothing to do with it', async () => {
    const { gm, mock, held, ended } = await start()
    const getHistory = vi.spyOn(mock, 'getHistory')
    held.hold('cloneRepository')
    void gm.cloneRepository({ url: 'https://example.com/tools.git', name: 'tools' })
    void gm.fetchAll()
    ended('inventory')
    await settle()
    expect(getHistory).toHaveBeenCalledTimes(1)
  })

  it('waits for the repository to have opened, and leaves another opened meanwhile alone', async () => {
    const { gm, mock, held, ended } = await start()
    const getHistory = vi.spyOn(mock, 'getHistory')
    held.hold('getHistory')
    const opening = gm.selectRepository('pricing')
    void gm.fetchAll()
    ended('pricing')
    await settle()
    expect(held.callsTo('getHistory')).toHaveLength(1)
    held.letThrough('getHistory')
    await held.callsTo('getHistory')[0]!.release()
    await opening
    await settle()
    expect(getHistory.mock.calls.map(([id]) => id)).toEqual(['pricing', 'pricing'])

    held.hold('getHistory')
    const openingAnother = gm.selectRepository('support')
    ended('support')
    held.letThrough('getHistory')
    await gm.selectRepository('storefront')
    await held.callsTo('getHistory')[1]!.release()
    await openingAnother
    await settle()
    expect(gm.repository.value?.id).toBe('storefront')
    expect(getHistory.mock.calls.filter(([id]) => id === 'support')).toHaveLength(1)
  })
})
