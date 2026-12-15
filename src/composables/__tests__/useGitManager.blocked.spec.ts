import { describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleBlockedChanges, SampleRepository } from '@/data/sampleTypes'
import { CART_DRAWER_ON_REDESIGN } from '@/data/sampleWorkingTree'
import { NOTHING_IN_QUESTION, STASH_MOVED_SINCE } from '@/lib/stash'
import type { GitDataSource } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { changeFromTexts } from '@/services/mockWorkingTree'
import { type DraftStorage, mergeDrafts } from '../mergeDrafts'
import { useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'

// A switch, a pull or a merge that uncommitted changes are in the way of: the question asked, and what each answer does.

const CART = 'src/cart/CartDrawer.tsx'
const LOGO = 'public/logo.png'

/** storefront-web's develop, which a pull would bring two commits to, with this in the pull's way. */
function behindDevelop(pullBlockedBy: SampleBlockedChanges = { changed: [CART] }, change: (storefront: SampleRepository) => void = () => {}) {
  const repositories = structuredClone(sampleRepositories)
  const storefront = repositories.find((repo) => repo.id === 'storefront')!
  Object.assign(storefront.localBranches.find((branch) => branch.name === 'develop')!, { ahead: 0, behind: 2 })
  storefront.pullBlockedBy = pullBlockedBy
  change(storefront)
  return new MockGitDataSource(repositories, 0)
}

/** Where choices are saved: in memory, so that no test finds another's. */
function memoryStorage(): DraftStorage {
  const kept = new Map<string, string>()
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value), removeItem: (key) => void kept.delete(key) }
}

async function onStorefront(source: GitDataSource = behindDevelop()) {
  const gm = useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS }, mergeDrafts: mergeDrafts(memoryStorage()) })
  await gm.load()
  await gm.selectRepository('storefront')
  return gm
}

type Manager = Awaited<ReturnType<typeof onStorefront>>

const changedPaths = (gm: Manager) => gm.uncommittedRows.value.filter((row) => row.kind !== 'submodule').map((row) => row.path)
const raised = (gm: Manager) => gm.toasts.value.map(({ kind, message, context }) => ({ kind, message, context }))

describe('a switch that uncommitted changes are in the way of', () => {
  it('asks, naming the files, and changes nothing when cancelled', async () => {
    const gm = await onStorefront()
    await gm.checkoutBranch('release/1.8')
    expect(gm.pendingBlockedChanges.value).toEqual({
      kind: 'checkout',
      target: { local: 'release/1.8' },
      branch: 'release/1.8',
      destination: 'release/1.8',
      leaveCommits: false,
      changed: [CART, 'src/styles/theme.css'],
      untracked: [],
      onReturn: NOTHING_IN_QUESTION,
    })
    gm.cancelBlockedChanges()
    expect(gm.pendingBlockedChanges.value).toBeNull()
    expect(gm.currentBranch.value).toBe('develop')
    expect(gm.status.value).toBe('Checkout cancelled; nothing changed')
  })

  it('goes ahead and brings the changes back', async () => {
    const gm = await onStorefront()
    const before = changedPaths(gm)
    await gm.checkoutBranch('release/1.8')
    await gm.confirmBlockedChanges('carry')
    expect(gm.currentBranch.value).toBe('release/1.8')
    expect(gm.status.value).toBe('Switched to release/1.8 and brought your stashed changes back')
    expect(changedPaths(gm).sort()).toEqual(before.sort())
    expect(gm.toasts.value).toEqual([])
  })

  it('warns, about the repository, when the changes had to stay in their stash', async () => {
    const onReturn = { unresolvable: [LOGO] }
    const gm = await onStorefront(
      behindDevelop(undefined, (storefront) => (storefront.checkoutBlockedBy = { 'release/1.8': { changed: [CART], onReturn } })),
    )
    await gm.checkoutBranch('release/1.8')
    expect(gm.pendingBlockedChanges.value).toMatchObject({ onReturn: { unresolvable: [LOGO] } })
    await gm.confirmBlockedChanges('carry')
    expect(gm.currentBranch.value).toBe('release/1.8')
    const message = `Switched to release/1.8, but your changes are still in a stash: bringing them back would conflict in ${LOGO}`
    expect(raised(gm)).toEqual([{ kind: 'warning', message: expect.stringContaining(message), context: 'storefront-web' }])
    expect(gm.stashes.value).toHaveLength(2)
    expect(gm.mergeSession.value).toBeNull()
  })

  it('goes straight on to resolving the changes that conflict there, which stay stashed until then', async () => {
    const gm = await onStorefront()
    const before = changedPaths(gm)
    await gm.checkoutBranch('feature/cart-redesign')
    expect(gm.pendingBlockedChanges.value).toMatchObject({ onReturn: { conflicts: [CART], unresolvable: [] } })
    await gm.confirmBlockedChanges('carry')
    expect(gm.currentBranch.value).toBe('feature/cart-redesign')
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', pop: true, into: 'feature/cart-redesign', path: CART })
    expect(gm.stashes.value).toHaveLength(2)
    expect(changedPaths(gm)).toEqual([])
    expect(gm.status.value).toBe('2 conflicts to resolve in 1 file · Nothing on disk has changed yet')

    gm.mergeFile.value!.chunks.forEach((chunk, index) => chunk.kind === 'conflict' && gm.toggleMergeSide(index, 'theirs'))
    await gm.completeMerge()
    expect(gm.mergeSession.value).toBeNull()
    expect(new Set(changedPaths(gm))).toEqual(new Set(before))
    // It was partly staged; what the user chose isn't.
    expect(gm.uncommittedRows.value.filter((row) => row.path === CART).map((row) => row.group)).toEqual(['unstaged'])
    expect(gm.stashes.value).toHaveLength(1)
    expect(raised(gm).filter(({ kind }) => kind !== 'notice')).toEqual([])
  })

  it('opens the resolver from the stash and the preview the switch answered with, asking for neither again', async () => {
    const source = behindDevelop()
    const gm = await onStorefront(source)
    await gm.checkoutBranch('feature/cart-redesign')
    const previews = vi.spyOn(source, 'previewStash')
    const lists = vi.spyOn(source, 'getStashes')
    await gm.confirmBlockedChanges('carry')
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', pop: true, path: CART })
    expect(previews).not.toHaveBeenCalled()
    // Once: the reload after the switch.
    expect(lists).toHaveBeenCalledTimes(1)
  })

  it('says where the changes are when something stands where they go by the time the resolver would open', async () => {
    const found: { storefront?: SampleRepository } = {}
    const source = behindDevelop(undefined, (storefront) => (found.storefront = storefront))
    const gm = await onStorefront(source)
    await gm.checkoutBranch('feature/cart-redesign')
    const read = source.getStashConflicts.bind(source)
    source.getStashConflicts = async (repoId, stash, onto) => {
      // Edited meanwhile in an editor, not staged: what the preview was worked out against (`onto`) is the same.
      found.storefront!.workingTree.push(changeFromTexts(CART, { head: 'cart\n', index: 'cart\n', workingTree: 'edited\n' }))
      return read(repoId, stash, onto)
    }
    await gm.confirmBlockedChanges('carry')
    expect(gm.mergeSession.value).toBeNull()
    const message = `Switched to feature/cart-redesign, but your changes are still in a stash: bringing them back would conflict in ${CART}`
    expect(raised(gm)).toEqual([{ kind: 'warning', message, context: 'storefront-web' }])
  })

  it.each([
    ['during the switch', 'checkout'],
    ['while their files were read', 'getStashConflicts'],
  ] as const)('says where the changes are when another repository was opened %s', async (_when, method) => {
    const held = heldSource(behindDevelop())
    const gm = await onStorefront(held.source)
    await gm.checkoutBranch('feature/cart-redesign')
    held.hold(method)
    const switching = gm.confirmBlockedChanges('carry')
    await settle()
    await gm.selectRepository('inventory')
    await held.callsTo(method)[0]!.release()
    await switching
    expect(gm.mergeSession.value).toBeNull()
    const message = `Switched to feature/cart-redesign, but your changes are still in a stash: bringing them back would conflict in ${CART}`
    expect(raised(gm)).toEqual([{ kind: 'warning', message, context: 'storefront-web' }])
  })

  it.each<[string, (source: MockGitDataSource) => void]>([
    ['the stash can’t be read', (source) => (source.getStashConflicts = async () => Promise.reject(new Error('locked')))],
    ['the files have changed since the switch looked', (source) => (source.getStashConflicts = async () => Promise.reject(new Error(STASH_MOVED_SINCE)))],
  ])('says where the changes are when %s', async (_why, breakIt) => {
    const source = behindDevelop()
    const gm = await onStorefront(source)
    await gm.checkoutBranch('feature/cart-redesign')
    breakIt(source)
    await gm.confirmBlockedChanges('carry')
    expect(gm.mergeSession.value).toBeNull()
    expect(raised(gm)).toContainEqual({ kind: 'warning', message: expect.stringContaining('your changes are still in a stash'), context: 'storefront-web' })
  })

  it('keeps the agreement to leave a detached HEAD’s commits behind through the second question', async () => {
    const source = behindDevelop()
    const checkout = source.checkout.bind(source)
    const asked: unknown[] = []
    source.checkout = async (repoId, target, options = {}) => {
      asked.push(options)
      if (!options.leaveCommits) return { kind: 'confirm', commitsLeft: 1 }
      if (!options.stash) return { kind: 'blocked', changed: [CART], untracked: [], onReturn: NOTHING_IN_QUESTION }
      return checkout(repoId, target, options)
    }
    const gm = await onStorefront(source)
    await gm.checkoutBranch('main')
    await gm.confirmCheckout()
    await gm.confirmBlockedChanges('keep')
    expect(asked.at(-1)).toEqual({ leaveCommits: true, stash: 'keep' })
    expect(gm.currentBranch.value).toBe('main')
  })

  it('shows what is on disk after a switch that failed once the changes were stashed', async () => {
    const source = behindDevelop()
    const checkout = source.checkout.bind(source)
    source.checkout = async (repoId, target, options) => {
      if (!options?.stash) return checkout(repoId, target, options)
      await source.createStash(repoId, { message: 'Auto-stash', includeUntracked: true })
      throw new Error('no such branch; your changes are still in a stash: disk full')
    }
    const gm = await onStorefront(source)
    await gm.checkoutBranch('release/1.8')
    await gm.confirmBlockedChanges('carry')
    expect(gm.status.value).toBe('Failed: no such branch; your changes are still in a stash: disk full')
    expect(gm.currentBranch.value).toBe('develop')
    expect(changedPaths(gm)).toEqual([])
    expect(gm.stashes.value.map((stash) => stash.message)).toContain('Auto-stash')
  })
})

describe('a pull that uncommitted changes are in the way of', () => {
  it('asks, and changes nothing when cancelled', async () => {
    const gm = await onStorefront()
    await gm.pull()
    expect(gm.pendingBlockedChanges.value).toEqual({ kind: 'pull', branch: 'develop', changed: [CART], untracked: [], onReturn: NOTHING_IN_QUESTION })
    gm.cancelBlockedChanges()
    expect(gm.status.value).toBe('Pull cancelled; nothing changed')
  })

  it('goes ahead and leaves the changes stashed', async () => {
    const gm = await onStorefront()
    await gm.pull()
    await gm.confirmBlockedChanges('keep')
    expect(gm.status.value).toBe('Pulled 2 commits from origin/develop; your changes were left in a stash')
    expect(changedPaths(gm)).toEqual([])
    expect(gm.toasts.value).toEqual([])
  })

  it('warns when the changes had to stay in their stash', async () => {
    const gm = await onStorefront(behindDevelop({ changed: [CART], onReturn: { unresolvable: [LOGO] } }))
    await gm.pull()
    expect(gm.pendingBlockedChanges.value).toMatchObject({ kind: 'pull', onReturn: { unresolvable: [LOGO] } })
    await gm.confirmBlockedChanges('carry')
    expect(raised(gm)).toEqual([
      { kind: 'warning', message: expect.stringContaining(`bringing them back would conflict in ${LOGO}`), context: 'storefront-web' },
    ])
  })

  it('goes straight on to resolving the changes that conflict with what it brought', async () => {
    const gm = await onStorefront(behindDevelop({ changed: [CART], onReturn: { conflicts: [CART_DRAWER_ON_REDESIGN] } }))
    await gm.pull()
    await gm.confirmBlockedChanges('carry')
    expect(gm.branches.value.local.find(({ name }) => name === 'develop')?.behind).toBe(0)
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', pop: true, into: 'develop', path: CART })
    expect(raised(gm).filter(({ kind }) => kind !== 'notice')).toEqual([])
  })

  it('opens the resolver from the stash and the preview the pull answered with, asking for neither again', async () => {
    const source = behindDevelop({ changed: [CART], onReturn: { conflicts: [CART_DRAWER_ON_REDESIGN] } })
    const gm = await onStorefront(source)
    await gm.pull()
    const previews = vi.spyOn(source, 'previewStash')
    const lists = vi.spyOn(source, 'getStashes')
    await gm.confirmBlockedChanges('carry')
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', pop: true, path: CART })
    expect(previews).not.toHaveBeenCalled()
    // Once: the reload after the pull.
    expect(lists).toHaveBeenCalledTimes(1)
  })

  it('says so, and where to go, when the user has opened another repository meanwhile', async () => {
    const held = heldSource(behindDevelop())
    const gm = await onStorefront(held.source)
    held.hold('pull')
    const pulling = gm.pull()
    await settle()
    await gm.selectRepository('inventory')
    await held.callsTo('pull')[0]!.release()
    await pulling
    expect(gm.pendingBlockedChanges.value).toBeNull()
    expect(raised(gm)).toEqual([
      {
        kind: 'notice',
        message: `Pull didn’t go ahead: it would overwrite your changes to ${CART}. Open storefront-web and press Pull again to stash them.`,
        context: 'storefront-web',
      },
    ])
  })
})

describe('answering when nothing was asked', () => {
  it('does nothing', async () => {
    const gm = await onStorefront()
    const before = gm.status.value
    await gm.confirmBlockedChanges('carry')
    gm.cancelBlockedChanges()
    expect(gm.status.value).toBe(before)
    expect(gm.stashes.value).toHaveLength(1)
  })
})

describe('a merge that uncommitted changes are in the way of', () => {
  /** The Merge dialog on release/1.8, with develop picked, which the changes are in the way of. */
  async function mergingDevelop(source: GitDataSource = behindDevelop()) {
    const gm = await onStorefront(source)
    await gm.checkoutBranch('release/1.8')
    await gm.confirmBlockedChanges('carry')
    gm.openMergeDialog()
    await gm.chooseMergeBranch('develop')
    return gm
  }

  it('can go ahead once they are stashed', async () => {
    const gm = await mergingDevelop()
    expect(gm.mergeBlocked.value).toContain(CART)
    expect(gm.mergeCanStash.value).toBe(true)
    await gm.stashForMerge()
    expect(gm.mergeBlocked.value).toBeNull()
    expect(gm.mergeCanStash.value).toBe(false)
    expect(gm.stashes.value[0]!.message).toBe('Auto-stash before merging develop')
  })

  it('isn’t offered a stash that wouldn’t let it go ahead', async () => {
    const source = behindDevelop()
    const previewMerge = source.previewMerge.bind(source)
    let also: Partial<Awaited<ReturnType<typeof previewMerge>>> = {}
    source.previewMerge = async (...args) => ({ ...(await previewMerge(...args)), ...also })
    const gm = await mergingDevelop(source)
    for (also of [{ outcome: 'up-to-date' }, { outcome: 'fast-forward-only' }, { unresolvable: ['logo.png'] }] as (typeof also)[]) {
      await gm.chooseMergeBranch('develop')
      expect(gm.mergePreview.value!.blockedBy).toEqual([CART])
      expect(gm.mergeCanStash.value).toBe(false)
      await gm.stashForMerge()
      expect(gm.stashes.value).toHaveLength(1)
    }
  })

  it('shows in the dialog why the changes couldn’t be stashed', async () => {
    const source = behindDevelop()
    const gm = await mergingDevelop(source)
    source.createStash = async () => Promise.reject(new Error('disk full'))
    await gm.stashForMerge()
    expect(gm.mergeDialog.value?.problem).toBe('disk full')
  })

  it('previews nothing for a dialog that closed while the changes were being stashed', async () => {
    const held = heldSource(behindDevelop())
    const gm = await mergingDevelop(held.source)
    held.hold('createStash')
    const stashing = gm.stashForMerge()
    await settle()
    await gm.selectRepository('inventory')
    await held.callsTo('createStash')[0]!.release()
    await stashing
    expect(gm.mergeDialog.value).toBeNull()
    expect(gm.mergePreview.value).toBeNull()
  })
})
