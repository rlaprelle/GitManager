import { afterEach, describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository } from '@/data/sampleTypes'
import { unfinishedStashReason } from '@/lib/stash'
import type { GitDataSource } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { KEYS_REST_MS, useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'

const PROMO = 'Checkout promo code input'

/** storefront-web, which has uncommitted changes and one stash, with a source over its own copy of the samples. */
function samples(change: (storefront: SampleRepository) => void = () => {}) {
  const repositories = structuredClone(sampleRepositories)
  const storefront = repositories.find((repo) => repo.id === 'storefront')!
  change(storefront)
  return { storefront, source: new MockGitDataSource(repositories, 0) }
}

async function onStorefront(source: GitDataSource = samples().source) {
  const gm = useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS } })
  await gm.load()
  await gm.selectRepository('storefront')
  return gm
}

type Manager = Awaited<ReturnType<typeof onStorefront>>

const messages = (gm: Manager) => gm.stashes.value.map((stash) => stash.message)
const raised = (gm: Manager) => gm.toasts.value.map(({ kind, message, context }) => ({ kind, message, context }))

afterEach(() => {
  vi.useRealTimers()
})

describe('going to another repository while one with a stash is being read', () => {
  const countOf = (gm: Manager, id: string) => gm.repositories.value.find((repo) => repo.id === id)!.stashCount

  it.each([
    ['opened', (gm: Manager) => gm.selectRepository('storefront')],
    ['refreshed', (gm: Manager) => gm.refresh()],
  ])('keeps the number of its stashes when it was being %s, its stashes read before its history', async (_, read) => {
    const held = heldSource(samples().source)
    const gm = await onStorefront(held.source)
    held.hold('getHistory')
    const reading = read(gm)
    await vi.waitFor(() => expect(held.callsTo('getHistory')).toHaveLength(1))
    await settle()
    held.letThrough('getHistory')
    await gm.selectRepository('inventory')

    await held.callsTo('getHistory')[0]!.release()
    await reading
    expect(gm.stashes.value).toEqual([])
    expect(countOf(gm, 'storefront')).toBe(1)
    expect(countOf(gm, 'inventory')).toBe(0)
  })

  it('doesn’t read the files of a stash picked there again', async () => {
    const held = heldSource(samples().source)
    const gm = useGitManager(held.source, { comparePaths: { ...SAMPLE_COMPARE_PATHS } })
    await gm.load()
    held.hold('getHistory')
    const refreshing = gm.refresh()
    await vi.waitFor(() => expect(held.callsTo('getHistory')).toHaveLength(1))
    await settle()
    held.letThrough('getHistory')
    await gm.selectRepository('storefront')
    // Files that couldn't be read are what a refresh of this repository would read again.
    const getStashFiles = vi.spyOn(held.source, 'getStashFiles').mockRejectedValue(new Error('disk asleep'))
    await gm.selectStash(0)

    await held.callsTo('getHistory')[0]!.release()
    await refreshing
    expect(getStashFiles).toHaveBeenCalledTimes(1)
  })
})

describe('the stashes a repository’s worktrees share', () => {
  it('are counted on every row of it that can be read, before the list is read again', async () => {
    const held = heldSource(new MockGitDataSource())
    const gm = useGitManager(held.source, { comparePaths: { ...SAMPLE_COMPARE_PATHS } })
    await gm.load()
    await gm.selectRepository('buildtools-release')
    const counts = () => gm.repositories.value.filter((repo) => repo.stashCount > 0).map((repo) => [repo.id, repo.stashCount])
    const ofOthers = counts()
    await gm.createStash({ message: 'Half a release', includeUntracked: true })
    const withStash = counts()
    expect(withStash).toEqual(expect.arrayContaining([['buildtools', 1], ['buildtools-gradle', 1], ['buildtools-release', 1]]))
    expect(withStash).toHaveLength(ofOthers.length + 3)

    held.hold('listRepositories')
    gm.askDropStash(gm.stashes.value[0]!)
    const dropping = gm.confirmDropStash()
    await vi.waitFor(() => expect(held.callsTo('listRepositories')).toHaveLength(1))
    expect(counts()).toEqual(ofOthers)
    await held.callsTo('listRepositories')[0]!.release()
    await dropping
    expect(counts()).toEqual(ofOthers)
  })
})

describe('making a stash', () => {
  it('takes the changes off the working tree into a new stash, which the repository list counts', async () => {
    const gm = await onStorefront()
    gm.openStashDialog()
    expect(gm.stashDialogOpen.value).toBe(true)
    await gm.createStash({ message: 'Cart cleanup', includeUntracked: true })
    expect(gm.stashDialogOpen.value).toBe(false)
    expect(gm.status.value).toBe('Stashed changes on develop: Cart cleanup')
    expect(messages(gm)).toEqual(['Cart cleanup', PROMO])
    expect(gm.repository.value!.stashCount).toBe(2)
    expect(gm.uncommittedRows.value.map((row) => row.kind)).toEqual(['submodule'])
  })

  it.each(['merge', 'conflicts'] as const)('says why not, opening no dialog, with a %s left unfinished', async (unfinished) => {
    const { source } = samples()
    source.getUnfinishedOperation = async () => unfinished
    const gm = await onStorefront(source)
    gm.openStashDialog()
    expect(gm.stashDialogOpen.value).toBe(false)
    expect(gm.status.value).toBe(unfinishedStashReason(unfinished))
  })

  it('keeps the dialog open while it runs, starting nothing else, and shows there why it failed', async () => {
    const held = heldSource(samples().source)
    const gm = await onStorefront(held.source)
    gm.openStashDialog()
    held.hold('createStash')
    const stashing = gm.createStash({ message: '', includeUntracked: true })
    await settle()
    gm.closeStashDialog()
    expect(gm.stashDialogOpen.value).toBe(true)
    gm.askDropStash(gm.stashes.value[0]!)
    expect(gm.pendingDropStash.value).toBeNull()

    await held.callsTo('createStash')[0]!.fail(new Error('disk full'))
    await stashing
    expect(gm.stashError.value).toBe('disk full')
    // The dialog is saying it, so no toast does.
    expect(raised(gm)).toEqual([])
    gm.closeStashDialog()
    expect(gm.stashDialogOpen.value).toBe(false)
    gm.openStashDialog()
    expect(gm.stashError.value).toBeNull()
  })

  it('raises a failure that comes once its dialog is gone, with another repository open', async () => {
    const held = heldSource(samples().source)
    const gm = await onStorefront(held.source)
    gm.openStashDialog()
    held.hold('createStash')
    const stashing = gm.createStash({ message: '', includeUntracked: true })
    await settle()
    await gm.selectRepository('inventory')
    await held.callsTo('createStash')[0]!.fail(new Error('disk full'))
    await stashing
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: disk full', context: 'storefront-web' }])
    expect(gm.stashError.value).toBeNull()
  })

  it('doesn’t open its dialog while another operation runs', async () => {
    const held = heldSource(samples().source)
    const gm = await onStorefront(held.source)
    held.hold('fetch')
    const fetching = gm.fetchRemote()
    await settle()
    gm.openStashDialog()
    expect(gm.stashDialogOpen.value).toBe(false)
    await held.callsTo('fetch')[0]!.release()
    await fetching
  })
})

describe('looking at a stash', () => {
  it('shows its files in place of a commit’s or the uncommitted changes', async () => {
    const gm = await onStorefront()
    await gm.selectStash(0)
    expect(gm.selectedStash.value?.message).toBe(PROMO)
    expect(gm.commit.value).toBeUndefined()
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.files.value.map((file) => file.path)).toEqual(['src/checkout/PromoCodeInput.tsx'])
    expect(gm.activeHunks.value[0]!.lines[0]).toContain('PromoCodeInput')
    expect(gm.status.value).toBe(`Viewing stash@{0}: ${PROMO}`)
  })

  it('says it is back to the stash when a compare opened over it closes', async () => {
    const gm = await onStorefront()
    await gm.selectStash(0)
    await gm.openCompare()
    gm.closeCompare()
    expect(gm.status.value).toBe(`Viewing stash@{0}: ${PROMO}`)
  })

  it('selects at once the stash the arrow keys move to, and reads it when they rest', async () => {
    const { source } = samples()
    const gm = await onStorefront(source)
    const read = vi.spyOn(source, 'getStashFiles')
    vi.useFakeTimers()
    const moved = gm.moveToStash(0)
    expect(gm.selectedStash.value?.message).toBe(PROMO)
    await vi.advanceTimersByTimeAsync(KEYS_REST_MS - 1)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await moved
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('stays where it was for a stash the list doesn’t have', async () => {
    const gm = await onStorefront()
    await gm.selectStash(99)
    expect(gm.selectedStash.value).toBeNull()
    expect(gm.uncommittedSelected.value).toBe(true)
  })
})

describe('a refresh while a stash is selected', () => {
  it('reads its files again if they couldn’t be read before', async () => {
    const { source } = samples()
    const gm = await onStorefront(source)
    const getStashFiles = source.getStashFiles.bind(source)
    source.getStashFiles = async () => Promise.reject(new Error('locked'))
    await gm.selectStash(0)
    expect(gm.files.value).toEqual([])
    expect(gm.status.value).toBe('Couldn’t load stashed files: locked')
    source.getStashFiles = getStashFiles
    await gm.refresh()
    expect(gm.files.value).toHaveLength(1)
  })

  it('goes to the newest commit when the stash has gone', async () => {
    const { source, storefront } = samples()
    const gm = await onStorefront(source)
    await gm.selectStash(0)
    storefront.stashes = []
    await gm.refresh()
    expect(gm.selectedStash.value).toBeNull()
    expect(gm.commit.value?.hash).toBe('5f8c2a4')
    expect(gm.repository.value!.stashCount).toBe(0)
  })

  it('keeps the stashes on screen when they can’t be read', async () => {
    const { source } = samples()
    const gm = await onStorefront(source)
    await gm.selectStash(0)
    source.getStashes = async () => Promise.reject(new Error('locked'))
    await gm.refresh()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Couldn’t load stashes: locked', context: 'storefront-web' }])
  })

  it('counts the stashes listed, when the repository list was read before one was made', async () => {
    const { source } = samples()
    const gm = await onStorefront(source)
    const [only] = await source.getStashes('storefront')
    source.getStashes = async () => [only!, { ...only!, index: 1, hash: '9'.repeat(40) }]
    await gm.refresh()
    expect(gm.repository.value!.stashCount).toBe(2)
  })
})

describe('deleting a stash', () => {
  it('asks first, and keeps it when the answer is no', async () => {
    const gm = await onStorefront()
    gm.askDropStash(gm.stashes.value[0]!)
    expect(gm.pendingDropStash.value?.message).toBe(PROMO)
    expect(messages(gm)).toEqual([PROMO])
    gm.cancelDropStash()
    expect(gm.pendingDropStash.value).toBeNull()
    expect(gm.status.value).toBe('Stash kept')
  })

  it('deletes it when the answer is yes', async () => {
    const gm = await onStorefront()
    gm.askDropStash(gm.stashes.value[0]!)
    await gm.confirmDropStash()
    expect(gm.status.value).toBe(`Deleted stash@{0}: ${PROMO}`)
    expect(messages(gm)).toEqual([])
  })

  it('says why it couldn’t', async () => {
    const { source } = samples()
    source.dropStash = async () => Promise.reject(new Error('disk full'))
    const gm = await onStorefront(source)
    gm.askDropStash(gm.stashes.value[0]!)
    await gm.confirmDropStash()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: disk full', context: 'storefront-web' }])
  })

  it('does nothing when it hadn’t asked', async () => {
    const gm = await onStorefront()
    const before = gm.status.value
    await gm.confirmDropStash()
    gm.cancelDropStash()
    expect(gm.status.value).toBe(before)
    expect(messages(gm)).toEqual([PROMO])
  })
})
