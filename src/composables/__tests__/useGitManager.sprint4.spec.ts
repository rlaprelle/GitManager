import { afterEach, describe, expect, it, vi } from 'vitest'
import { sampleRepositories } from '@/data/sampleRepositories'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { changeRuns } from '@/lib/partialStaging'
import type { UnfinishedOperation } from '@/types/git'
import { KEYS_REST_MS, useGitManager } from '../useGitManager'

const COMPARE_PATHS = { left: 'a.yml', right: 'b.yml' }

function makeManager(source = new MockGitDataSource(structuredClone(sampleRepositories), 0)) {
  return { source, gm: useGitManager(source, { comparePaths: COMPARE_PATHS }) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('useGitManager Sprint 4: discard, stash, and blocked changes', () => {
  it('discards a single file, a single run, or all files only after confirmation, and refuses during unfinished merge', async () => {
    const repos = structuredClone(sampleRepositories)
    let unfinished: UnfinishedOperation | null = null
    const source = new MockGitDataSource(repos, 0)
    source.getUnfinishedOperation = async () => unfinished
    const { gm } = makeManager(source)
    await gm.load()
    await gm.selectRepository('storefront')
    expect(gm.uncommittedSelected.value).toBe(true)

    const initialCount = gm.repository.value!.changedFileCount
    expect(initialCount).toBeGreaterThan(2)

    // Ask to discard a file, then cancel -> nothing changes.
    gm.askDiscardFile(0)
    expect(gm.pendingDiscard.value?.kind).toBe('files')
    gm.cancelDiscard()
    expect(gm.pendingDiscard.value).toBeNull()
    expect(gm.status.value).toBe('Nothing was discarded')
    expect(gm.repository.value!.changedFileCount).toBe(initialCount)

    // Discard one run of an unstaged tracked file first.
    const cartIndex = gm.uncommittedRows.value.findIndex((row) => row.path === 'src/cart/CartDrawer.tsx' && row.group === 'unstaged')
    expect(cartIndex).toBeGreaterThanOrEqual(0)
    await gm.selectFile(cartIndex)
    expect(gm.canDiscardSelectedRun.value).toBe(true)
    const run = changeRuns(gm.activeHunks.value[0]!)[0]!
    gm.askDiscardRun(0, run)
    expect(gm.pendingDiscard.value?.kind).toBe('run')
    await gm.confirmDiscard()
    expect(gm.status.value).toContain('Discarded a block of src/cart/CartDrawer.tsx')

    // Confirm discarding one file -> count drops.
    gm.askDiscardFile(0)
    await gm.confirmDiscard()
    expect(gm.repository.value!.changedFileCount).toBe(initialCount - 1)

    // Unfinished merge blocks discarding files, all, or runs, naming why.
    unfinished = 'merge'
    await gm.refresh()
    gm.askDiscardFile(0)
    expect(gm.pendingDiscard.value).toBeNull()
    expect(gm.status.value).toContain('A merge is in progress here')
    gm.askDiscardAll()
    expect(gm.pendingDiscard.value).toBeNull()
    gm.askDiscardRun(0, run)
    expect(gm.pendingDiscard.value).toBeNull()

    // Clear unfinished merge and discard all remaining discardable files.
    unfinished = null
    await gm.refresh()
    gm.askDiscardAll()
    expect(gm.pendingDiscard.value?.kind).toBe('files')
    await gm.confirmDiscard()
    // Submodule remains (not discardable), all other changes are gone.
    expect(gm.uncommittedRows.value.every((row) => row.kind === 'submodule')).toBe(true)
  })

  it('creates, inspects, applies, pops, and drops stashes, handles conflicts and external drops on refresh', async () => {
    vi.useFakeTimers()
    const repos = structuredClone(sampleRepositories)
    const storefront = repos.find((r) => r.id === 'storefront')!
    const source = new MockGitDataSource(repos, 0)
    const { gm } = makeManager(source)
    await gm.load()
    await gm.selectRepository('storefront')

    // Starts with 1 sample stash; repo list count matches.
    expect(gm.stashes.value).toHaveLength(1)
    expect(gm.repository.value!.stashCount).toBe(1)
    expect(gm.hasUntracked.value).toBe(true)

    // Create a new stash with a custom message.
    gm.openStashDialog()
    expect(gm.stashDialogOpen.value).toBe(true)
    await gm.createStash({ message: 'WIP cart cleanup', includeUntracked: true })
    expect(gm.stashDialogOpen.value).toBe(false)
    expect(gm.stashes.value).toHaveLength(2)
    expect(gm.repository.value!.stashCount).toBe(2)
    expect(gm.uncommittedRows.value.every((row) => row.kind === 'submodule')).toBe(true)

    // Select a stash via click and keyboard move.
    await gm.selectStash(0)
    expect(gm.selectedStash.value?.message).toBe('WIP cart cleanup')
    expect(gm.commit.value).toBeUndefined()
    expect(gm.files.value.length).toBeGreaterThan(0)

    // Opening and closing compare while viewing a stash reports the stash in status.
    await gm.openCompare()
    gm.closeCompare()
    expect(gm.status.value).toContain('Viewing stash@{0}: WIP cart cleanup')

    // Arrow key move to second stash waits KEYS_REST_MS before reading.
    const moved = gm.moveToStash(1)
    await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
    await moved
    expect(gm.selectedStash.value?.message).toBe('Checkout promo code input')

    // Apply keeps the stash and restores uncommitted changes.
    await gm.applyStash(gm.selectedStash.value!)
    expect(gm.stashes.value).toHaveLength(2)
    expect(gm.repository.value!.changedFileCount).toBeGreaterThan(0)

    // Ask to drop, cancel keeps it; confirm drops it and falls back to newest commit.
    gm.askDropStash(gm.selectedStash.value!)
    expect(gm.pendingDropStash.value?.message).toBe('Checkout promo code input')
    gm.cancelDropStash()
    expect(gm.status.value).toBe('Stash kept')

    gm.askDropStash(gm.selectedStash.value!)
    await gm.confirmDropStash()
    expect(gm.stashes.value).toHaveLength(1)
    expect(gm.selectedStash.value).toBeNull()
    expect(gm.commit.value).toBeDefined()

    // Pop with conflict keeps the stash and raises a warning toast.
    await gm.selectStash(0)
    storefront.stashes![0]!.conflictFiles = ['src/cart/CartDrawer.tsx']
    await gm.popStash(gm.selectedStash.value!)
    expect(gm.stashes.value).toHaveLength(1)
    expect(gm.toasts.value.some((toast) => toast.kind === 'warning' && toast.message.includes('CartDrawer.tsx'))).toBe(true)

    // If a stash disappears outside the app, refresh leaves it cleanly.
    storefront.stashes = []
    await gm.refresh()
    expect(gm.selectedStash.value).toBeNull()
    expect(gm.commit.value).toBeDefined()
  })

  it('offers stash-and-keep, stash-and-carry, and cancel when checkout or pull is blocked, and stashes to unblock merge', async () => {
    const repos = structuredClone(sampleRepositories)
    const storefront = repos.find((r) => r.id === 'storefront')!
    storefront.localBranches.find((b) => b.name === 'develop')!.behind = 2
    storefront.localBranches.find((b) => b.name === 'develop')!.ahead = 0
    storefront.pullBlockedBy = { files: ['src/cart/CartDrawer.tsx'] }

    const source = new MockGitDataSource(repos, 0)
    const { gm } = makeManager(source)
    await gm.load()
    await gm.selectRepository('storefront')

    // 1. Blocked checkout: cancel leaves everything untouched.
    await gm.checkoutBranch('release/1.8')
    expect(gm.pendingBlockedChanges.value).toMatchObject({ kind: 'checkout', destination: 'release/1.8' })
    expect(gm.currentBranch.value).toBe('develop')
    gm.cancelBlockedChanges()
    expect(gm.pendingBlockedChanges.value).toBeNull()
    expect(gm.status.value).toBe('Checkout cancelled; nothing changed')

    // 2. Blocked checkout -> stash, switch, and bring back cleanly.
    await gm.checkoutBranch('release/1.8')
    await gm.confirmBlockedChanges('carry')
    expect(gm.currentBranch.value).toBe('release/1.8')
    expect(gm.status.value).toBe('Switched to release/1.8 and brought your stashed changes back')
    expect(gm.repository.value!.changedFileCount).toBeGreaterThan(0)

    // 3. MergeDialog blockedBy on release/1.8 merging develop -> Stash changes unblocks preview immediately.
    gm.openMergeDialog()
    await gm.chooseMergeBranch('develop')
    expect(gm.mergeCanStash.value).toBe(true)
    await gm.stashForMerge()
    expect(gm.mergeCanStash.value).toBe(false)
    expect(gm.mergeBlocked.value).toBeNull()
    gm.closeMergeDialog()

    // Bring stashed changes back for remaining tests.
    await gm.popStash(gm.stashes.value[0]!)

    // 4. Blocked checkout with conflict on return -> keeps stash and warns.
    await gm.checkoutBranch('feature/cart-redesign')
    await gm.confirmBlockedChanges('carry')
    expect(gm.currentBranch.value).toBe('feature/cart-redesign')
    expect(gm.toasts.value.some((toast) => toast.kind === 'warning' && toast.message.includes('The stash was kept.'))).toBe(true)

    // 5. Switch back to develop, test blocked pull -> cancel, then keep stashed.
    await gm.checkoutBranch('develop')
    await gm.pull()
    expect(gm.pendingBlockedChanges.value).toMatchObject({ kind: 'pull', branch: 'develop', files: ['src/cart/CartDrawer.tsx'] })
    gm.cancelBlockedChanges()
    expect(gm.status.value).toBe('Pull cancelled; nothing changed')

    await gm.pull()
    await gm.confirmBlockedChanges('keep')
    expect(gm.status.value).toContain('your changes were left in a stash')
    expect(gm.uncommittedRows.value.every((row) => row.kind === 'submodule')).toBe(true)
  })

  it('covers error, busy, unfinished, and guard branches across stashFlow, discard, merge-stash, and blocked pull/checkout', async () => {
    const repos = structuredClone(sampleRepositories)
    const storefront = repos.find((r) => r.id === 'storefront')!
    storefront.localBranches.find((b) => b.name === 'develop')!.behind = 1
    storefront.localBranches.find((b) => b.name === 'develop')!.ahead = 0
    storefront.pullBlockedBy = { files: ['src/cart/CartDrawer.tsx'], conflictsOnReturn: ['src/cart/CartDrawer.tsx'] }

    let unfinished: UnfinishedOperation | null = null
    const source = new MockGitDataSource(repos, 0)
    source.getUnfinishedOperation = async () => unfinished
    const { gm } = makeManager(source)
    await gm.load()
    await gm.selectRepository('storefront')

    // Guard no-ops when nothing is pending.
    await gm.confirmDiscard()
    gm.cancelDiscard()
    await gm.confirmDropStash()
    gm.cancelDropStash()
    await gm.confirmBlockedChanges('carry')
    gm.cancelBlockedChanges()
    await gm.stashForMerge()
    await gm.selectStash(99)

    // Discard edge guards: invalid index, submodule row, invalid run.
    gm.askDiscardFile(99)
    const subIndex = gm.uncommittedRows.value.findIndex((r) => r.kind === 'submodule')
    gm.askDiscardFile(subIndex)
    expect(gm.pendingDiscard.value).toBeNull()
    gm.askDiscardRun(0, { start: 0, end: 1 })
    expect(gm.pendingDiscard.value).toBeNull()

    // Discard failure reports failure toast.
    const origDiscard = source.discard.bind(source)
    source.discard = async () => {
      throw new Error('disk locked')
    }
    gm.askDiscardFile(0)
    await gm.confirmDiscard()
    expect(gm.status.value).toBe('Failed: disk locked')
    source.discard = origDiscard

    // Unfinished merge blocks openStashDialog.
    unfinished = 'merge'
    await gm.refresh()
    gm.openStashDialog()
    expect(gm.stashDialogOpen.value).toBe(false)
    expect(gm.status.value).toContain('A merge is in progress here')
    unfinished = null
    await gm.refresh()

    // Stash dialog open/close and createStash error stays in dialog.
    gm.openStashDialog()
    expect(gm.stashDialogOpen.value).toBe(true)
    const origCreateStash = source.createStash.bind(source)
    let holdStash: (() => void) | null = null
    source.createStash = async () =>
      new Promise((_, reject) => {
        holdStash = () => reject(new Error('stash failed'))
      })
    const pendingCreate = gm.createStash({ message: 'x', includeUntracked: true })
    await Promise.resolve()
    // While running: closeStashDialog, openStashDialog, askDropStash, askDiscardFile/All/Run are ignored.
    gm.closeStashDialog()
    expect(gm.stashDialogOpen.value).toBe(true)
    gm.openStashDialog()
    gm.askDropStash(gm.stashes.value[0]!)
    expect(gm.pendingDropStash.value).toBeNull()
    gm.askDiscardFile(0)
    gm.askDiscardAll()
    holdStash!()
    await pendingCreate
    expect(gm.stashError.value).toBe('stash failed')
    gm.closeStashDialog()
    expect(gm.stashDialogOpen.value).toBe(false)

    // createStash failure when dialog is closed still reports failure without setting stashError.
    source.createStash = async () => {
      throw new Error('bg stash failed')
    }
    await gm.createStash({ message: 'y', includeUntracked: true })
    expect(gm.status.value).toBe('Failed: bg stash failed')
    source.createStash = origCreateStash

    // applyStash & dropStash errors report failure.
    const origApply = source.applyStash.bind(source)
    const origDrop = source.dropStash.bind(source)
    source.applyStash = async () => {
      throw new Error('apply boom')
    }
    source.dropStash = async () => {
      throw new Error('drop boom')
    }
    await gm.applyStash(gm.stashes.value[0]!)
    expect(gm.status.value).toBe('Failed: apply boom')
    gm.askDropStash(gm.stashes.value[0]!)
    await gm.confirmDropStash()
    expect(gm.status.value).toBe('Failed: drop boom')
    source.applyStash = origApply
    source.dropStash = origDrop

    // Blocked pull with carry conflict warns via toast.
    await gm.pull()
    await gm.confirmBlockedChanges('carry')
    expect(gm.toasts.value.some((t) => t.kind === 'warning' && t.message.includes('The stash was kept.'))).toBe(true)

    // Blocked checkout preserving leaveCommits: true.
    const origCheckout = source.checkout.bind(source)
    const checkoutCalls: unknown[][] = []
    source.checkout = async (repoId, target, opts) => {
      checkoutCalls.push([target, opts])
      if (!opts?.leaveCommits) return { kind: 'confirm', commitsLeft: 1 }
      if (!opts?.stash) return { kind: 'blocked', files: ['a.ts'], untracked: false }
      return origCheckout(repoId, target, opts)
    }
    await gm.checkoutBranch('main')
    await gm.confirmCheckout()
    expect(gm.pendingBlockedChanges.value).toMatchObject({ kind: 'checkout', leaveCommits: true })
    await gm.confirmBlockedChanges('keep')
    expect(checkoutCalls.at(-1)?.[1]).toEqual({ leaveCommits: true, stash: 'keep' })
    source.checkout = origCheckout

    // MergeDialog stashForMerge failure sets dialog problem.
    await gm.checkoutBranch('release/1.8')
    await gm.applyStash(gm.stashes.value[0]!)
    gm.openMergeDialog()
    await gm.chooseMergeBranch('develop')
    source.createStash = async () => {
      throw new Error('cannot stash for merge')
    }
    await gm.stashForMerge()
    expect(gm.mergeDialog.value?.problem).toBe('cannot stash for merge')
    gm.closeMergeDialog()
    source.createStash = origCreateStash

    // Stash file load failure is retried on refresh while the stash stays selected; getStashes failure and count mismatch are handled cleanly.
    const origStashFiles = source.getStashFiles.bind(source)
    let failFiles = true
    source.getStashFiles = async (repoId, ref) => {
      if (failFiles) throw new Error('read failed')
      return origStashFiles(repoId, ref)
    }
    await gm.selectStash(0)
    expect(gm.files.value).toEqual([])
    failFiles = false
    const origGetStashes = source.getStashes.bind(source)
    source.getStashes = async () => {
      throw new Error('stashes unreadable')
    }
    await gm.refresh()
    const beforeCount = gm.repository.value!.stashCount
    source.getStashes = async (repoId) => {
      const list = await origGetStashes(repoId)
      return [...list, { ...list[0]!, index: list.length, hash: '9'.repeat(40) }]
    }
    await gm.refresh()
    expect(gm.repository.value!.stashCount).toBe(beforeCount + 1)
    source.getStashes = origGetStashes
    await gm.refresh()
    expect(gm.files.value.length).toBeGreaterThan(0)
    source.getStashFiles = origStashFiles

    // Closing MergeDialog while stashForMerge is in flight skips re-previewing the closed dialog.
    await gm.checkoutBranch('release/1.8')
    await gm.applyStash(gm.stashes.value[0]!)
    gm.openMergeDialog()
    await gm.chooseMergeBranch('develop')
    let finishStash: (() => void) | null = null
    source.createStash = async (repoId, req) =>
      new Promise((resolve) => {
        finishStash = () => resolve(origCreateStash(repoId, req))
      })
    const stashingForMerge = gm.stashForMerge()
    await Promise.resolve()
    await gm.selectRepository('inventory')
    finishStash!()
    await stashingForMerge
    expect(gm.mergeDialog.value).toBeNull()
    source.createStash = origCreateStash
    await gm.selectRepository('storefront')

    // Discard all when only non-discardable submodule remains reports NOTHING_TO_DISCARD_ALL.
    await gm.checkoutBranch('develop')
    await gm.applyStash(gm.stashes.value[0]!)
    await gm.selectUncommitted()
    gm.askDiscardAll()
    await gm.confirmDiscard()
    gm.askDiscardAll()
    expect(gm.status.value).toBe('Nothing here can be discarded')

    // Blocked pull completing after user switches repositories raises a notice toast rather than opening dialog on wrong repo.
    await gm.applyStash(gm.stashes.value[0]!)
    storefront.localBranches.find((b) => b.name === 'develop')!.behind = 1
    storefront.localBranches.find((b) => b.name === 'develop')!.ahead = 0
    storefront.pullBlockedBy = { files: ['src/cart/CartDrawer.tsx'] }
    const origPull = source.pull.bind(source)
    let finishPull: (() => void) | null = null
    source.pull = async (repoId, branch, opts) =>
      new Promise((resolve) => {
        finishPull = () => resolve(origPull(repoId, branch, opts))
      })
    const pulling = gm.pull()
    await Promise.resolve()
    await gm.selectRepository('inventory')
    finishPull!()
    await pulling
    expect(gm.pendingBlockedChanges.value).toBeNull()
    expect(
      gm.toasts.value.some(
        (toast) => toast.kind === 'notice' && toast.context === 'storefront-web' && toast.message.includes('Open storefront-web and press Pull again'),
      ),
    ).toBe(true)
  })
})
