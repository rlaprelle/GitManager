import { describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS } from '@/data/sampleRepositories'
import type { GitDataSource } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { PARENT_SEARCH_LIMIT } from '../parentFlow'
import { HISTORY_LIMIT, useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'
import { longRepository } from './longRepository'

async function loadedManager(source: GitDataSource = new MockGitDataSource()) {
  const gm = useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS } })
  await gm.load()
  return gm
}

/** A source over one long repository (see longRepository), and the history limits it was asked for. */
function longSource(count: number, ...more: number[]) {
  const source = new MockGitDataSource([longRepository('long', count), ...more.map((n, i) => longRepository(`other-${i}`, n))])
  const limits: number[] = []
  const getHistory = source.getHistory.bind(source)
  source.getHistory = (repoId, limit) => {
    limits.push(limit)
    return getHistory(repoId, limit)
  }
  return { source, limits }
}

describe('going to a commit’s parent', () => {
  it('selects a parent the history has, as a click on it would, without looking for it', async () => {
    const source = new MockGitDataSource()
    const locate = vi.spyOn(source, 'locateCommit')
    const gm = await loadedManager(source)
    await gm.selectParent('4e7b0d9')
    expect(gm.commit.value?.hash).toBe('4e7b0d9')
    expect(gm.status.value).toBe('Viewing commit 4e7b0d9')
    expect(gm.commitDetails.value?.hash).toBe('4e7b0d9')
    expect(locate).not.toHaveBeenCalled()
  })

  it('loads the next page for a parent just past the history, then selects it', async () => {
    const { source, limits } = longSource(450)
    const gm = await loadedManager(source)
    await gm.selectCommit(HISTORY_LIMIT - 1)
    limits.length = 0
    await gm.selectParent('c249')
    expect(limits).toEqual([2 * HISTORY_LIMIT])
    expect(gm.commits.value).toHaveLength(2 * HISTORY_LIMIT)
    expect(gm.commit.value?.hash).toBe('c249')
    expect(gm.selectedCommitIndex.value).toBe(HISTORY_LIMIT)
    expect(gm.loadingMoreHistory.value).toBe(false)
  })

  it('reads a parent several pages back in one read of whole pages', async () => {
    const { source, limits } = longSource(450)
    const gm = await loadedManager(source)
    limits.length = 0
    await gm.selectParent('c0')
    expect(limits).toEqual([3 * HISTORY_LIMIT])
    expect(gm.commit.value?.hash).toBe('c0')
    expect(gm.historyHasMore.value).toBe(false)
  })

  it('says the history is loading while it looks, and looks for one parent at a time', async () => {
    const held = heldSource(longSource(450).source)
    held.hold('locateCommit')
    const gm = await loadedManager(held.source)
    const going = gm.selectParent('c0')
    await settle()
    expect(gm.loadingMoreHistory.value).toBe(true)
    expect(gm.status.value).toBe('Looking further back for c0…')
    await gm.selectParent('c1')
    await gm.showMoreHistory()
    expect(held.callsTo('locateCommit')).toHaveLength(1)
    expect(gm.commits.value).toHaveLength(HISTORY_LIMIT)

    await held.callsTo('locateCommit')[0]!.release()
    await going
    expect(gm.loadingMoreHistory.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('c0')
  })

  it(`asks before looking more than ${PARENT_SEARCH_LIMIT} commits back, and goes on when told to`, async () => {
    const { source, limits } = longSource(PARENT_SEARCH_LIMIT + 100)
    const gm = await loadedManager(source)
    limits.length = 0
    await gm.selectParent('c0')
    expect(gm.pendingParent.value).toEqual({ hash: 'c0' })
    expect(gm.status.value).toBe('c0 is more than 5,000 commits back')
    expect(limits).toEqual([])
    expect(gm.commit.value?.hash).toBe(`c${PARENT_SEARCH_LIMIT + 99}`)

    await gm.confirmParentSearch()
    expect(gm.pendingParent.value).toBeNull()
    expect(limits).toEqual([PARENT_SEARCH_LIMIT + 200])
    expect(gm.commit.value?.hash).toBe('c0')
  })

  it('leaves the history as it was when the user doesn’t want to look that far', async () => {
    const { source, limits } = longSource(PARENT_SEARCH_LIMIT + 100)
    const gm = await loadedManager(source)
    limits.length = 0
    await gm.selectParent('c0')
    gm.cancelParentSearch()
    expect(gm.pendingParent.value).toBeNull()
    expect(gm.status.value).toBe('Didn’t look further back for c0')
    expect(limits).toEqual([])
    expect(gm.commits.value).toHaveLength(HISTORY_LIMIT)
  })

  it('does nothing to confirm or cancel when nothing is waiting', async () => {
    const gm = await loadedManager()
    await gm.confirmParentSearch()
    gm.cancelParentSearch()
    expect(gm.status.value).toBe('Ready')
  })

  it('forgets the question when another repository opens', async () => {
    const gm = await loadedManager(longSource(PARENT_SEARCH_LIMIT + 100, 10).source)
    await gm.selectParent('c0')
    await gm.selectRepository('other-0')
    expect(gm.pendingParent.value).toBeNull()
  })

  it('warns when the parent isn’t in the history at all', async () => {
    const gm = await loadedManager()
    // The oldest sample commit names a parent the sample stops short of.
    await gm.selectParent('0d4c2aa')
    expect(gm.toasts.value).toMatchObject([
      { kind: 'warning', message: '0d4c2aa isn’t in this repository’s history', context: 'inventory-service' },
    ])
    expect(gm.commit.value?.hash).toBe('9f3a1c2')
  })

  it('reports a search that failed, and selects nothing', async () => {
    const held = heldSource(longSource(450).source)
    held.hold('locateCommit')
    const gm = await loadedManager(held.source)
    const going = gm.selectParent('c0')
    await settle()
    await held.callsTo('locateCommit')[0]!.fail(new Error('git crashed'))
    await going
    expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message: 'Couldn’t find c0: git crashed', context: 'long' }])
    expect(gm.loadingMoreHistory.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('c449')
  })

  it('keeps a commit clicked while it looks, and doesn’t jump', async () => {
    const held = heldSource(longSource(450).source)
    held.hold('locateCommit')
    const gm = await loadedManager(held.source)
    const going = gm.selectParent('c0')
    await settle()
    await gm.selectCommit(3)
    await held.callsTo('locateCommit')[0]!.release()
    await going
    expect(gm.commit.value?.hash).toBe('c446')
    expect(gm.commits.value).toHaveLength(HISTORY_LIMIT)
  })

  it('keeps a commit clicked while the history grows', async () => {
    const held = heldSource(longSource(450).source)
    const gm = await loadedManager(held.source)
    held.hold('getHistory')
    const going = gm.selectParent('c0')
    await settle()
    await gm.selectCommit(3)
    await held.callsTo('getHistory')[0]!.release()
    await going
    expect(gm.commit.value?.hash).toBe('c446')
    expect(gm.commits.value).toHaveLength(450)
  })

  it('doesn’t jump into another repository opened while it looks', async () => {
    const held = heldSource(longSource(450, 10).source)
    held.hold('locateCommit')
    const gm = await loadedManager(held.source)
    const going = gm.selectParent('c0')
    await settle()
    await gm.selectRepository('other-0')
    await held.callsTo('locateCommit')[0]!.release()
    await going
    expect(gm.repository.value?.id).toBe('other-0')
    expect(gm.commit.value?.hash).toBe('c9')
  })

  it('selects nothing when the longer history fails to load, which says so itself', async () => {
    const held = heldSource(longSource(450).source)
    const gm = await loadedManager(held.source)
    held.hold('getHistory')
    const going = gm.selectParent('c0')
    await settle()
    await held.callsTo('getHistory')[0]!.fail(new Error('disk full'))
    await going
    expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message: 'Couldn’t load history: disk full' }])
    expect(gm.commit.value).toBeUndefined()
  })

  it('selects nothing when the commit has gone from the history by the time it loads', async () => {
    const repo = longRepository('long', 450)
    const gm = await loadedManager(new MockGitDataSource([repo]))
    // Rewritten outside the app between finding the commit and reading the history: c0 is no more.
    const going = gm.selectParent('c0')
    repo.commits.pop()
    await going
    expect(gm.commit.value?.hash).toBe('c449')
    expect(gm.commits.value).toHaveLength(449)
  })
})
