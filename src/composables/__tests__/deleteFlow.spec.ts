import { beforeEach, describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository } from '@/data/sampleTypes'
import type { GitDataSource } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import type { ListedBranch } from '@/types/git'
import { mergeDraftKey, mergeDrafts } from '../mergeDrafts'
import { useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'

/** Saved merges live here; a fresh one per test. */
let storage: Map<string, string>
const KEY = mergeDraftKey('inventory')

beforeEach(() => {
  storage = new Map()
})

async function loaded(source: GitDataSource = new MockGitDataSource()) {
  const memory = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  }
  const gm = useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS }, mergeDrafts: mergeDrafts(memory) })
  await gm.load()
  return gm
}

type Manager = Awaited<ReturnType<typeof loaded>>

const local = (name: string): ListedBranch => ({ kind: 'local', name })
const remote = (name: string): ListedBranch => ({ kind: 'remote', name })

const FEATURE = 'feature/stock-reservations'
const BUGFIX = 'bugfix/sku-null-check'

const localNames = (gm: Manager) => gm.branches.value.local.map((branch) => branch.name)
const remoteNames = (gm: Manager) => gm.branches.value.remote.map((branch) => branch.name)

/** The samples, changed "outside the app" before the source reads them. */
function samples(change: (inventory: SampleRepository) => void = () => {}) {
  const repositories = structuredClone(sampleRepositories)
  change(repositories.find((repo) => repo.id === 'inventory')!)
  return repositories
}

/** main is checked out, so the feature branch, with two commits nobody else has, can be deleted. */
async function onMain() {
  return loaded(new MockGitDataSource(samples((inventory) => (inventory.currentBranch = 'main'))))
}

describe('deleting a local branch', () => {
  it('just goes when its commits are all elsewhere, leaving its remote branch alone', async () => {
    const gm = await loaded()
    await gm.selectBranch(BUGFIX)
    await gm.deleteBranch(local(BUGFIX))
    expect(gm.pendingDelete.value).toBeNull()
    expect(gm.status.value).toBe(`Deleted ${BUGFIX} (was 2d6e914)`)
    expect(localNames(gm)).not.toContain(BUGFIX)
    expect(remoteNames(gm)).toContain(`origin/${BUGFIX}`)
    expect(gm.toasts.value).toEqual([])
    expect(gm.runningOperation.value).toBeNull()
  })

  it('gives its selection to the checked-out branch, and keeps the commit on screen', async () => {
    const gm = await loaded()
    await gm.selectBranch(BUGFIX)
    await gm.deleteBranch(local(BUGFIX))
    expect(gm.selectedBranch.value).toBe(FEATURE)
    expect(gm.commit.value?.hash).toBe('2d6e914')
  })

  it('keeps another branch selected', async () => {
    const gm = await loaded()
    await gm.selectBranch('main')
    await gm.deleteBranch(local(BUGFIX))
    expect(gm.selectedBranch.value).toBe('main')
  })

  it('asks first when commits would be on no branch, and changes nothing until answered', async () => {
    const gm = await onMain()
    await gm.deleteBranch(local(FEATURE))
    expect(gm.pendingDelete.value).toMatchObject({
      preview: { branch: local(FEATURE), tipHash: '9f3a1c2', commitsLost: 2, localCopy: null },
      savedMerge: null,
    })
    expect(gm.status.value).toBe(`Deleting ${FEATURE} needs your answer`)
    expect(localNames(gm)).toContain(FEATURE)
    expect(gm.runningOperation.value).toBeNull()

    gm.cancelDelete()
    expect(gm.pendingDelete.value).toBeNull()
    expect(gm.status.value).toBe('Delete cancelled; nothing changed')
    expect(localNames(gm)).toContain(FEATURE)
  })

  it('deletes it, and its commits leave the history, once the user agrees', async () => {
    const gm = await onMain()
    await gm.deleteBranch(local(FEATURE))
    await gm.confirmDelete(false)
    expect(gm.pendingDelete.value).toBeNull()
    expect(gm.status.value).toBe(`Deleted ${FEATURE} (was 9f3a1c2)`)
    expect(localNames(gm)).not.toContain(FEATURE)
    expect(gm.commits.value.map((commit) => commit.hash)).not.toContain('9f3a1c2')
  })

  it('says why the source refuses', async () => {
    const gm = await loaded()
    await gm.deleteBranch(local(FEATURE))
    const message = `Failed: ${FEATURE} is checked out: check out another branch to delete it`
    expect(gm.status.value).toBe(message)
    expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message, context: 'inventory-service' }])
    expect(gm.pendingDelete.value).toBeNull()
  })

  it('is refused, and re-read, when the branch moved while the question was open', async () => {
    const repositories = samples((inventory) => (inventory.currentBranch = 'main'))
    const gm = await loaded(new MockGitDataSource(repositories))
    await gm.deleteBranch(local(FEATURE))
    repositories[0]!.localBranches.find((branch) => branch.name === FEATURE)!.tipHash = '4e7b0d9'
    await gm.confirmDelete(false)
    expect(gm.status.value).toBe(`Failed: ${FEATURE} has moved since you asked to delete it. Try again.`)
    expect(gm.branches.value.local.find((branch) => branch.name === FEATURE)?.tipHash).toBe('4e7b0d9')
  })
})

describe('deleting a remote branch', () => {
  it('always asks, even when nothing would be lost', async () => {
    const gm = await loaded()
    await gm.deleteBranch(remote('origin/release/2.4'))
    expect(gm.pendingDelete.value?.preview).toMatchObject({ commitsLost: 0, localCopy: null })
    expect(remoteNames(gm)).toContain('origin/release/2.4')
    await gm.confirmDelete(false)
    expect(gm.status.value).toBe('Deleted origin/release/2.4 (was e5d9a72)')
    expect(remoteNames(gm)).not.toContain('origin/release/2.4')
  })

  it('leaves the local copy unless the user wants it gone too', async () => {
    const gm = await loaded()
    await gm.deleteBranch(remote(`origin/${BUGFIX}`))
    expect(gm.pendingDelete.value?.preview.localCopy).toMatchObject({ name: BUGFIX, checkedOut: false })
    await gm.confirmDelete(false)
    expect(remoteNames(gm)).not.toContain(`origin/${BUGFIX}`)
    expect(localNames(gm)).toContain(BUGFIX)
  })

  it('deletes both, saying so for each', async () => {
    const gm = await loaded()
    await gm.deleteBranch(remote(`origin/${BUGFIX}`))
    await gm.confirmDelete(true)
    expect(gm.status.value).toBe(`Deleted origin/${BUGFIX} (was 2d6e914) · Deleted ${BUGFIX} (was 2d6e914)`)
    expect(localNames(gm)).not.toContain(BUGFIX)
    expect(remoteNames(gm)).not.toContain(`origin/${BUGFIX}`)
  })

  it('keeps the local copy when the remote refuses', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    await gm.deleteBranch(remote(`origin/${BUGFIX}`))
    held.hold('deleteBranch')
    const deleting = gm.confirmDelete(true)
    await settle()
    expect(gm.runningOperation.value).toBe('deleteBranch')
    expect(gm.status.value).toBe(`Deleting origin/${BUGFIX}…`)
    await held.callsTo('deleteBranch')[0]!.fail(new Error('the remote refused'))
    await deleting
    expect(held.callsTo('deleteBranch')).toHaveLength(1)
    expect(gm.status.value).toBe('Failed: the remote refused')
    expect(localNames(gm)).toContain(BUGFIX)
  })

  it('says what has already gone when only the local copy couldn’t be deleted', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    await gm.deleteBranch(remote(`origin/${BUGFIX}`))
    held.hold('deleteBranch')
    const deleting = gm.confirmDelete(true)
    await settle()
    await held.callsTo('deleteBranch')[0]!.release()
    await held.callsTo('deleteBranch')[1]!.fail(new Error('used by worktree at C:/elsewhere'))
    await deleting
    expect(gm.status.value).toBe(
      `Failed: couldn’t delete ${BUGFIX}: used by worktree at C:/elsewhere. Already done: Deleted origin/${BUGFIX} (was 2d6e914)`,
    )
    expect(remoteNames(gm)).not.toContain(`origin/${BUGFIX}`)
    expect(localNames(gm)).toContain(BUGFIX)
  })

  it('keeps a checked-out local copy whatever it is asked, rather than fail half-way', async () => {
    const gm = await loaded()
    await gm.deleteBranch(remote(`origin/${FEATURE}`))
    expect(gm.pendingDelete.value?.preview.localCopy?.checkedOut).toBe(true)
    await gm.confirmDelete(true)
    expect(gm.status.value).toBe(`Deleted origin/${FEATURE} (was a07c3be)`)
    expect(gm.toasts.value).toEqual([])
    expect(localNames(gm)).toContain(FEATURE)
  })

  it('ignores the wish to delete a local copy there isn’t', async () => {
    const gm = await loaded()
    await gm.deleteBranch(remote('origin/release/2.4'))
    await gm.confirmDelete(true)
    expect(gm.status.value).toBe('Deleted origin/release/2.4 (was e5d9a72)')
  })

  it('asks about the branch listed as its remote’s default too, saying so, and passes on the remote’s refusal', async () => {
    const gm = await loaded()
    await gm.deleteBranch(remote('origin/release/2.4'))
    expect(gm.pendingDelete.value?.listedAsDefault).toBe(false)
    gm.cancelDelete()

    await gm.deleteBranch(remote('origin/main'))
    expect(gm.pendingDelete.value?.listedAsDefault).toBe(true)
    await gm.confirmDelete(false)
    const message = 'Failed: origin/main is its remote’s default branch, which can’t be deleted here'
    expect(gm.status.value).toBe(message)
    expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message, context: 'inventory-service' }])
    expect(remoteNames(gm)).toContain('origin/main')
  })
})

describe('the branch being deleted', () => {
  it('is named while its delete runs, and not while the branch is only being looked at', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    held.hold('previewDelete', 'deleteBranch')
    const deleting = gm.deleteBranch(local(BUGFIX))
    await settle()
    expect(gm.runningOperation.value).toBe('deleteBranch')
    expect(gm.deletingBranch.value).toBeNull()

    await held.callsTo('previewDelete')[0]!.release()
    expect(gm.deletingBranch.value).toEqual(local(BUGFIX))
    await held.callsTo('deleteBranch')[0]!.release()
    await deleting
    expect(gm.deletingBranch.value).toBeNull()
  })

  it('is each in turn when a remote branch and its copy both go, and none once a delete has failed', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    await gm.deleteBranch(remote(`origin/${BUGFIX}`))
    held.hold('deleteBranch')
    const deleting = gm.confirmDelete(true)
    await settle()
    expect(gm.deletingBranch.value).toEqual(remote(`origin/${BUGFIX}`))
    await held.callsTo('deleteBranch')[0]!.release()
    expect(gm.deletingBranch.value).toEqual(local(BUGFIX))
    await held.callsTo('deleteBranch')[1]!.fail(new Error('refused'))
    await deleting
    expect(gm.deletingBranch.value).toBeNull()
  })
})

describe('a branch that can’t be deleted', () => {
  it('says why in the status bar when its bin is pressed anyway, without a toast', async () => {
    const gm = await loaded()
    gm.deleteRefused(`${FEATURE} is checked out: check out another branch to delete it`)
    expect(gm.status.value).toBe(`${FEATURE} is checked out: check out another branch to delete it`)
    expect(gm.toasts.value).toEqual([])
  })
})

describe('the question whether to delete', () => {
  it('goes when another repository opens, or the last one closes', async () => {
    const repositories = samples().slice(0, 2)
    const gm = await loaded(new MockGitDataSource(repositories))
    await gm.deleteBranch(remote('origin/release/2.4'))
    await gm.selectRepository('pricing')
    expect(gm.pendingDelete.value).toBeNull()

    await gm.deleteBranch(remote('origin/develop'))
    expect(gm.pendingDelete.value).not.toBeNull()
    repositories.length = 0
    await gm.refresh()
    expect(gm.pendingDelete.value).toBeNull()
  })

  it('isn’t asked over another repository opened meanwhile: nothing is deleted, and the user is told', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    held.hold('previewDelete')
    const deleting = gm.deleteBranch(remote('origin/release/2.4'))
    await settle()
    await gm.selectRepository('pricing')
    await held.callsTo('previewDelete')[0]!.release()
    await deleting
    expect(gm.pendingDelete.value).toBeNull()
    expect(gm.toasts.value).toMatchObject([
      {
        kind: 'notice',
        message: 'origin/release/2.4 wasn’t deleted: that needs your answer, and another repository is open now',
        context: 'inventory-service',
      },
    ])
  })

  it('leaves the selection alone in a repository opened while the delete ran', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    held.hold('deleteBranch')
    const deleting = gm.deleteBranch(local(BUGFIX))
    await settle()
    await gm.selectRepository('pricing')
    await gm.selectBranch('origin/develop')
    await held.callsTo('deleteBranch')[0]!.release()
    await deleting
    expect(gm.repository.value?.id).toBe('pricing')
    expect(gm.selectedBranch.value).toBe('origin/develop')
  })

  it('ignores answers nobody was asked for', async () => {
    const gm = await loaded()
    await gm.confirmDelete(true)
    gm.cancelDelete()
    expect(gm.status.value).toBe('Ready')
  })

  it('waits for a refresh already running', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    held.hold('getHistory', 'previewDelete')
    const refreshing = gm.refresh()
    await settle()
    const deleting = gm.deleteBranch(local(BUGFIX))
    await settle()
    expect(held.callsTo('previewDelete')).toHaveLength(0)
    held.letThrough('previewDelete', 'getHistory')
    await held.callsTo('getHistory')[0]!.release()
    await Promise.all([refreshing, deleting])
    expect(localNames(gm)).not.toContain(BUGFIX)
  })

  it('isn’t opened while another operation runs', async () => {
    const held = heldSource()
    const gm = await loaded(held.source)
    held.hold('fetch')
    const fetching = gm.fetchRemote()
    await settle()
    await gm.deleteBranch(remote('origin/release/2.4'))
    expect(gm.pendingDelete.value).toBeNull()
    await held.callsTo('fetch')[0]!.release()
    await fetching
  })
})

describe('deleting a branch a saved merge is about', () => {
  /**
   * A merge of main into the feature branch, with conflicts, left waiting: `current` is checked out
   * outside the app afterwards.
   */
  async function withMergeWaiting(current: string, change: (inventory: SampleRepository) => void = () => {}) {
    const repositories = samples()
    const before = await loaded(new MockGitDataSource(repositories))
    before.openMergeDialog()
    await before.chooseMergeBranch('main')
    await before.startMerge()
    expect(storage.has(KEY)).toBe(true)
    repositories[0]!.currentBranch = current
    change(repositories[0]!)
    return loaded(new MockGitDataSource(repositories))
  }

  const SAVED = { branch: 'main', into: FEATURE }

  it('asks, although no commits would be lost, and drops the merge with the branch', async () => {
    const gm = await withMergeWaiting(BUGFIX)
    await gm.deleteBranch(local('main'))
    expect(gm.pendingDelete.value).toMatchObject({ preview: { commitsLost: 0 }, savedMerge: SAVED })
    expect(storage.has(KEY)).toBe(true)
    await gm.confirmDelete(false)
    expect(storage.has(KEY)).toBe(false)
    // The notice that the merge was waiting no longer holds, and nothing says it was dropped unasked.
    expect(gm.toasts.value).toEqual([])
  })

  it('drops it with the branch it merges into', async () => {
    const gm = await withMergeWaiting('main')
    await gm.deleteBranch(local(FEATURE))
    expect(gm.pendingDelete.value?.savedMerge).toEqual(SAVED)
    await gm.confirmDelete(false)
    expect(storage.has(KEY)).toBe(false)
  })

  it('keeps it when the answer is no, when the delete fails, and when another branch goes', async () => {
    const held = heldSource(await waitingSource())
    const gm = await loaded(held.source)
    await gm.deleteBranch(local('main'))
    gm.cancelDelete()
    expect(storage.has(KEY)).toBe(true)

    await gm.deleteBranch(local('main'))
    held.hold('deleteBranch')
    const deleting = gm.confirmDelete(false)
    await settle()
    await held.callsTo('deleteBranch')[0]!.fail(new Error('refused'))
    await deleting
    expect(storage.has(KEY)).toBe(true)

    held.letThrough('deleteBranch')
    await gm.deleteBranch(remote('origin/release/2.4'))
    expect(gm.pendingDelete.value).toMatchObject({ savedMerge: null, savedMergeWithCopy: null })
    await gm.confirmDelete(false)
    expect(storage.has(KEY)).toBe(true)
  })

  /** The same waiting merge, over a source the test can wrap. */
  async function waitingSource() {
    const repositories = samples()
    const before = await loaded(new MockGitDataSource(repositories))
    before.openMergeDialog()
    await before.chooseMergeBranch('main')
    await before.startMerge()
    repositories[0]!.currentBranch = BUGFIX
    return new MockGitDataSource(repositories)
  }

  it('drops it with a local copy deleted alongside its remote branch, and not with the remote branch alone', async () => {
    const both = await withMergeWaiting('main')
    await both.deleteBranch(remote(`origin/${FEATURE}`))
    expect(both.pendingDelete.value).toMatchObject({ savedMerge: null, savedMergeWithCopy: SAVED })
    await both.confirmDelete(false)
    expect(storage.has(KEY)).toBe(true)

    const again = await withMergeWaiting('main')
    await again.deleteBranch(remote(`origin/${FEATURE}`))
    await again.confirmDelete(true)
    expect(storage.has(KEY)).toBe(false)
  })

  it('takes a name two branches share to mean the local one, as the merge does', async () => {
    const repositories = samples((inventory) => {
      inventory.localBranches.push({ name: 'origin/release/2.4', ahead: 0, behind: 0, tipHash: '2d6e914', upstream: null })
      inventory.mergeConflicts = { ...inventory.mergeConflicts, 'origin/release/2.4': inventory.mergeConflicts!['main']! }
    })
    const gm = await loaded(new MockGitDataSource(repositories))
    gm.openMergeDialog()
    await gm.chooseMergeBranch('origin/release/2.4')
    await gm.startMerge()
    expect(storage.has(KEY)).toBe(true)
    await gm.deleteBranch(remote('origin/release/2.4'))
    expect(gm.pendingDelete.value?.savedMerge).toBeNull()
    gm.cancelDelete()
    await gm.deleteBranch(local('origin/release/2.4'))
    expect(gm.pendingDelete.value?.savedMerge).toEqual({ branch: 'origin/release/2.4', into: FEATURE })
  })
})
