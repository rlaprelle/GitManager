import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref, watch } from 'vue'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository, SampleReturn } from '@/data/sampleTypes'
import type { StashSession } from '@/lib/resolving'
import { STASH_MOVED_SINCE, stashRefusal } from '@/lib/stash'
import type { GitDataSource } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { changeFromTexts } from '@/services/mockWorkingTree'
import type { ConflictFile, StashEntry, UnsurePlace } from '@/types/git'
import { useConflictResolver } from '../conflictResolver'
import { type DraftStorage, type MergeDrafts, mergeDraftKey, mergeDrafts } from '../mergeDrafts'
import { useReporter } from '../reporter'
import { repositoryListMemory } from '../repositoryListMemory'
import { useStashReturnFlow } from '../stashReturnFlow'
import { useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'

// Bringing a stash back: the one stash of storefront-web, which touches a file nothing else does.

const PROMO = 'Checkout promo code input'
const INPUT = 'src/checkout/PromoCodeInput.tsx'
const HINTS = 'src/checkout/hints.ts'
const KEY = mergeDraftKey('storefront')
const NOTHING_YET = 'Nothing on disk has changed yet'

/** One conflict each: the middle line. */
const clashing = (path: string): ConflictFile => ({ path, base: 'a\nb\nc\n', ours: 'a\nours\nc\n', theirs: 'a\ntheirs\nc\n' })
const CLASH: SampleReturn = { conflicts: [clashing(INPUT), clashing(HINTS)] }
const MOVED: UnsurePlace[] = [{ path: INPUT, goesTo: 'src/payment/PromoCodeInput.tsx' }]

/** Choices kept as localStorage keeps them across a restart; fresh for each test. */
let kept: Map<string, string>
const storage = (): DraftStorage => ({
  getItem: (key) => kept.get(key) ?? null,
  setItem: (key, value) => void kept.set(key, value),
  removeItem: (key) => void kept.delete(key),
})

beforeEach(() => {
  kept = new Map()
})

/** The samples, with the stash coming back as given. They outlast a source, as files outlast the app. */
function samples(onReturn?: SampleReturn) {
  const repositories = structuredClone(sampleRepositories)
  const storefront = repositories.find((repo) => repo.id === 'storefront')!
  storefront.stashes![0]!.onReturn = onReturn
  return { repositories, storefront, source: new MockGitDataSource(repositories, 0) }
}

async function onStorefront(source: GitDataSource) {
  const gm = useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS }, mergeDrafts: mergeDrafts(storage()) })
  await gm.load()
  await gm.selectRepository('storefront')
  return gm
}

type Manager = Awaited<ReturnType<typeof onStorefront>>

const messages = (gm: Manager) => gm.stashes.value.map((stash) => stash.message)
const raised = (gm: Manager) => gm.toasts.value.map(({ kind, message, context }) => ({ kind, message, context }))
const HERE = { context: 'storefront-web' }
const conflictAt = (gm: Manager) => gm.mergeFile.value!.chunks.findIndex((chunk) => chunk.kind === 'conflict')

/** The conflicts of the stash on screen, having pressed Pop or Apply and gone on from the dialog. */
async function resolving(source: GitDataSource, { pop = true } = {}) {
  const gm = await onStorefront(source)
  const stash = gm.stashes.value[0]!
  await (pop ? gm.popStash(stash) : gm.applyStash(stash))
  await gm.startStashReturn()
  return gm
}

/** Settles every conflict with what the stash has. */
function resolveAll(gm: Manager): void {
  for (const { path } of gm.mergeSession.value!.files) {
    gm.selectMergeFile(path)
    gm.toggleMergeSide(conflictAt(gm), 'theirs')
  }
}

/** Something else staged: the files are no longer those the conflicts were worked out against. */
function changeFiles(storefront: SampleRepository): void {
  const styles = storefront.workingTree.find((change) => change.path === 'src/styles/theme.css')!
  Object.assign(styles, { staged: 'all', stagedHalf: styles.unstagedHalf ?? styles.stagedHalf, unstagedHalf: null, stagedDiff: { kind: 'hunks', hunks: [] } })
}

describe('a stash with nothing in question', () => {
  it('comes back without asking: kept when applied, and removed when popped', async () => {
    const gm = await onStorefront(samples().source)
    const changes = gm.repository.value!.changedFileCount
    await gm.applyStash(gm.stashes.value[0]!)
    expect(gm.status.value).toBe(`Applied stash@{0} (stash kept): ${PROMO}`)
    expect(messages(gm)).toEqual([PROMO])
    expect(gm.repository.value!.changedFileCount).toBe(changes + 1)

    await gm.createStash({ message: 'Everything', includeUntracked: true })
    await gm.popStash(gm.stashes.value[0]!)
    expect(gm.status.value).toBe('Applied and removed stash@{0}: Everything')
    expect(messages(gm)).toEqual([PROMO])
    expect(gm.stashReturn.value).toBeNull()
  })

  it('says why it couldn’t', async () => {
    const { source } = samples()
    source.applyStash = async () => Promise.reject(new Error('disk full'))
    const gm = await onStorefront(source)
    await gm.applyStash(gm.stashes.value[0]!)
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: disk full', ...HERE }])
  })
})

describe('a stash that can’t come back', () => {
  it('is refused before anything is asked, naming the files that can’t be resolved here', async () => {
    const gm = await onStorefront(samples({ ...CLASH, unresolvable: ['logo.png'] }).source)
    await gm.popStash(gm.stashes.value[0]!)
    expect(gm.stashReturn.value).toBeNull()
    expect(raised(gm)).toEqual([
      { kind: 'failure', message: expect.stringMatching(/^Failed: bringing stash@\{0\} back would conflict in logo\.png, which can’t be resolved here/), ...HERE },
    ])
    expect(messages(gm)).toEqual([PROMO])
  })

  it('is refused before its conflicts are asked about when something is in its way', async () => {
    const { source, storefront } = samples(CLASH)
    storefront.workingTree.push({ ...storefront.workingTree[0]!, path: INPUT, untracked: true })
    const gm = await onStorefront(source)
    await gm.popStash(gm.stashes.value[0]!)
    expect(gm.stashReturn.value).toBeNull()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: expect.stringContaining(`${INPUT} would be overwritten`), ...HERE }])
  })
})

describe('a stash whose files go somewhere else', () => {
  it('says so first, then comes back with nothing to resolve', async () => {
    const gm = await onStorefront(samples({ unsurePlaces: MOVED }).source)
    const before = gm.uncommittedRows.value
    await gm.popStash(gm.stashes.value[0]!)
    expect(gm.stashReturn.value).toMatchObject({ pop: true, waiting: null, problem: null, preview: { conflicts: [], unsurePlaces: MOVED } })
    expect(gm.uncommittedRows.value).toEqual(before)

    await gm.startStashReturn()
    expect(gm.stashReturn.value).toBeNull()
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.status.value).toBe(`Applied and removed stash@{0}: ${PROMO}`)
    expect(gm.uncommittedRows.value.map((row) => row.path)).toContain(MOVED[0]!.goesTo)
    expect(messages(gm)).toEqual([])
  })

  it('changes nothing when the answer is no', async () => {
    const gm = await onStorefront(samples({ unsurePlaces: MOVED }).source)
    const before = gm.uncommittedRows.value
    await gm.popStash(gm.stashes.value[0]!)
    expect(gm.status.value).toBe('Some files in stash@{0} belong to folders that have moved')
    gm.closeStashReturn()
    expect(gm.stashReturn.value).toBeNull()
    expect(gm.status.value).toBe('Your changes are still in the stash')
    await gm.startStashReturn()
    expect(gm.uncommittedRows.value).toEqual(before)
    expect(messages(gm)).toEqual([PROMO])
  })

  it('shows in the dialog why it couldn’t, and stays open', async () => {
    const { source } = samples({ unsurePlaces: MOVED })
    const gm = await onStorefront(source)
    await gm.applyStash(gm.stashes.value[0]!)
    source.applyStash = async () => Promise.reject(new Error('disk full'))
    await gm.startStashReturn()
    expect(gm.stashReturn.value?.problem).toBe('disk full')
    expect(gm.status.value).toBe('Failed: disk full')
    // The dialog is saying it, so no toast does.
    expect(raised(gm)).toEqual([])
  })

  it('stays open while it is coming back, and raises a failure that comes once another repository is open', async () => {
    const held = heldSource(samples({ unsurePlaces: MOVED }).source)
    const gm = await onStorefront(held.source)
    await gm.applyStash(gm.stashes.value[0]!)
    held.hold('applyStash')
    const starting = gm.startStashReturn()
    await settle()
    gm.closeStashReturn()
    expect(gm.stashReturn.value).not.toBeNull()

    await gm.selectRepository('inventory')
    expect(gm.stashReturn.value).toBeNull()
    await held.callsTo('applyStash')[0]!.fail(new Error('disk full'))
    await starting
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: disk full', ...HERE }])
  })

  it('asks nothing about a repository that isn’t open any more, and says where to go', async () => {
    const held = heldSource(samples({ unsurePlaces: MOVED }).source)
    const gm = await onStorefront(held.source)
    const [stash] = gm.stashes.value
    for (const [press, name] of [[gm.popStash, 'Pop'], [gm.applyStash, 'Apply']] as const) {
      held.hold('previewStash')
      const pressing = press(stash!)
      await settle()
      await gm.selectRepository('inventory')
      await held.callsTo('previewStash').at(-1)!.release()
      await pressing
      expect(gm.stashReturn.value).toBeNull()
      const message = `Bringing “${PROMO}” back needs your answer: open storefront-web and press ${name} again`
      expect(raised(gm)).toContainEqual({ kind: 'notice', message, ...HERE })
      held.letThrough('previewStash')
      await gm.selectRepository('storefront')
    }
  })
})

describe('a stash that conflicts', () => {
  it('asks only once nothing is running, so that the dialog opens with buttons the keyboard can be on', async () => {
    const gm = await onStorefront(samples(CLASH).source)
    const running: unknown[] = []
    watch(gm.stashReturn, () => running.push(gm.runningOperation.value), { flush: 'sync' })
    await gm.popStash(gm.stashes.value[0]!)
    expect(running).toEqual([null])
  })

  it('asks first, naming the files, and opens the resolver on the first of them', async () => {
    const gm = await onStorefront(samples(CLASH).source)
    const before = gm.uncommittedRows.value
    await gm.popStash(gm.stashes.value[0]!)
    expect(gm.stashReturn.value).toMatchObject({ stash: { index: 0, message: PROMO }, pop: true, preview: { conflicts: [INPUT, HINTS] } })
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.status.value).toBe('stash@{0} conflicts with your files as they are now')

    await gm.startStashReturn()
    expect(gm.stashReturn.value).toBeNull()
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', stash: { message: PROMO }, pop: true, into: 'develop', path: INPUT })
    expect(gm.mergeConflictsLeft.value).toBe(2)
    expect(gm.status.value).toBe(`2 conflicts to resolve in 2 files · ${NOTHING_YET}`)
    expect(gm.uncommittedRows.value).toEqual(before)
    expect(messages(gm)).toEqual([PROMO])
  })

  it.each([
    [true, [], `Applied and removed stash@{0}: ${PROMO}`],
    [false, [PROMO], `Applied stash@{0} (stash kept): ${PROMO}`],
  ])('brings the changes back uncommitted with the choices made (pop: %s)', async (pop, left, said) => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source, { pop })
    const commits = storefront.commits.length
    await gm.completeMerge()
    // Not before every conflict is resolved.
    expect(gm.mergeSession.value).not.toBeNull()

    const bring = vi.spyOn(source, pop ? 'popStash' : 'applyStash')
    resolveAll(gm)
    await gm.completeMerge()
    expect(bring.mock.calls[0]![2]!.files).toEqual([INPUT, HINTS].map((path) => ({ path, text: 'a\ntheirs\nc\n' })))
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.status.value).toBe(said)
    expect(gm.uncommittedRows.value.filter((row) => row.group === 'unstaged').map((row) => row.path)).toEqual(expect.arrayContaining([INPUT, HINTS]))
    expect(storefront.commits).toHaveLength(commits)
    expect(messages(gm)).toEqual(left)
    expect(kept.has(KEY)).toBe(false)
  })

  it('leaves the files and the stash as they were when left, asking first once a choice has been made', async () => {
    const gm = await resolving(samples(CLASH).source)
    const before = gm.uncommittedRows.value
    gm.toggleMergeSide(conflictAt(gm), 'ours')
    gm.discardMerge()
    expect(gm.mergeDiscardPending.value).toBe(true)
    gm.confirmDiscardMerge()
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.status.value).toBe('Your changes are still in the stash')
    expect(gm.uncommittedRows.value).toEqual(before)
    expect(messages(gm)).toEqual([PROMO])
    expect(kept.has(KEY)).toBe(false)
  })

  it('shows in the dialog why its files couldn’t be read', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await onStorefront(source)
    await gm.popStash(gm.stashes.value[0]!)
    changeFiles(storefront)
    await gm.startStashReturn()
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.stashReturn.value?.problem).toBe(STASH_MOVED_SINCE)
  })

  it('shows in the dialog that something now stands where its changes go', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await onStorefront(source)
    const { index, hash } = gm.stashes.value[0]!
    await gm.popStash(gm.stashes.value[0]!)
    // Edited in an editor meanwhile, not staged: the files the conflicts were worked out against are the same.
    storefront.workingTree.push(changeFromTexts(INPUT, { head: 'a\n', index: 'a\n', workingTree: 'mine\n' }))
    await gm.startStashReturn()
    expect(gm.mergeSession.value).toBeNull()
    const refusal = stashRefusal({ index }, await source.previewStash('storefront', { index, hash }))
    expect(refusal).toContain(INPUT)
    expect(gm.stashReturn.value?.problem).toBe(refusal)
  })

  it('opens nothing over another repository opened while its files were read', async () => {
    const held = heldSource(samples(CLASH).source)
    const gm = await onStorefront(held.source)
    await gm.popStash(gm.stashes.value[0]!)
    held.hold('getStashConflicts')
    const starting = gm.startStashReturn()
    await settle()
    await gm.selectRepository('inventory')
    await held.callsTo('getStashConflicts')[0]!.release()
    await starting
    expect(gm.mergeSession.value).toBeNull()
    expect(kept.has(KEY)).toBe(false)
  })

  it('keeps every choice when finishing fails', async () => {
    const { source } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    source.popStash = async () => Promise.reject(new Error('disk full'))
    await gm.completeMerge()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: disk full', ...HERE }])
    expect(gm.mergeSession.value?.kind).toBe('stash')
    expect(gm.mergeConflictsLeft.value).toBe(0)
  })

  it('warns when the choices can’t be saved', async () => {
    const gm = useGitManager(samples(CLASH).source, { comparePaths: { ...SAMPLE_COMPARE_PATHS }, mergeDrafts: mergeDrafts(null) })
    await gm.load()
    await gm.selectRepository('storefront')
    await gm.popStash(gm.stashes.value[0]!)
    await gm.startStashReturn()
    expect(raised(gm)).toEqual([{ kind: 'warning', message: expect.stringContaining('Your choices for this stash couldn’t be saved'), ...HERE }])
  })
})

describe('finishing when things have changed outside the app', () => {
  it('works the conflicts out again, keeping the choices that still apply', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    changeFiles(storefront)
    storefront.stashes![0]!.onReturn = { conflicts: [clashing(INPUT), { ...clashing(HINTS), ours: 'a\nnewer\nc\n' }] }
    await gm.completeMerge()
    expect(gm.mergeConflictsLeft.value).toBe(1)
    expect(raised(gm)).toEqual([
      {
        kind: 'notice',
        message: `Your files changed, so bringing the stash back was worked out again: 1 file needs another look · ${NOTHING_YET}`,
        ...HERE,
      },
    ])
    expect(messages(gm)).toEqual([PROMO])
  })

  it.each([
    ['apply', false],
    ['pop', true],
  ])('says when nothing conflicts any more, and leaves the stash to be brought back with %s', async (again, pop) => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source, { pop })
    resolveAll(gm)
    changeFiles(storefront)
    storefront.stashes![0]!.onReturn = undefined
    await gm.completeMerge()
    expect(gm.mergeSession.value).toBeNull()
    expect(raised(gm)).toEqual([{ kind: 'notice', message: `“${PROMO}” no longer conflicts: ${again} it again to bring it back`, ...HERE }])
    expect(kept.has(KEY)).toBe(false)
  })

  it('says what is in the way now, keeping the choices', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    changeFiles(storefront)
    storefront.workingTree.push({ ...storefront.workingTree[0]!, path: INPUT, untracked: true })
    await gm.completeMerge()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: expect.stringContaining(`${INPUT} would be overwritten`), ...HERE }])
    expect(gm.mergeConflictsLeft.value).toBe(0)
  })

  it.each([
    ['the stash fits', undefined],
    ['it conflicts too', CLASH],
  ])('waits for its branch when another was checked out in a terminal, where %s', async (_where, onReturn) => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    const choices = gm.mergeSession.value
    storefront.currentBranch = 'main'
    changeFiles(storefront)
    storefront.stashes![0]!.onReturn = onReturn
    const message = 'main is checked out now: check out develop to finish bringing the stash back, or leave it stashed'
    for (const _press of ['first', 'second']) {
      await gm.completeMerge()
      expect(raised(gm).at(-1)).toEqual({ kind: 'warning', message, ...HERE })
      expect(gm.mergeSession.value).toEqual(choices)
      expect(messages(gm)).toEqual([PROMO])
      expect(kept.has(KEY)).toBe(true)
    }
  })

  it('waits for its branch when a commit was checked out in a terminal', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    storefront.currentBranch = null
    await gm.completeMerge()
    const message = 'No branch is checked out now: check out develop to finish bringing the stash back, or leave it stashed'
    expect(raised(gm)).toEqual([{ kind: 'warning', message, ...HERE }])
    expect(gm.mergeSession.value?.kind).toBe('stash')
  })

  it('keeps the choices, saying why it failed, when its repository was taken off the list meanwhile', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    changeFiles(storefront)
    const list = source.listRepositories.bind(source)
    source.listRepositories = async () => (await list()).filter((repo) => repo.id !== 'storefront')
    await gm.completeMerge()
    expect(gm.repository.value?.id).not.toBe('storefront')
    expect(raised(gm)).toContainEqual({ kind: 'failure', message: `Failed: ${STASH_MOVED_SINCE}`, ...HERE })
    expect(kept.has(KEY)).toBe(true)
  })

  it('says when the stash has gone', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    storefront.stashes = []
    await gm.completeMerge()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: `Failed: “${PROMO}” is no longer in the list of stashes`, ...HERE }])
  })

  it('finds the stash by its hash when its number has changed', async () => {
    const { source, storefront } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    storefront.stashes!.unshift({ ...storefront.stashes![0]!, hash: '9'.repeat(40), message: 'Newer', onReturn: undefined })
    await gm.completeMerge()
    expect(gm.status.value).toBe(`Applied and removed stash@{1}: ${PROMO}`)
    expect(messages(gm)).toEqual(['Newer'])
  })

  it.each<[string, (source: MockGitDataSource) => void, string]>([
    ['the stash went meanwhile', (source) => (source.getStashes = async () => []), STASH_MOVED_SINCE],
    ['it can’t be worked out again', (source) => (source.previewStash = async () => Promise.reject(new Error('locked'))), 'locked'],
  ])('says why not when %s', async (_why, breakIt, reason) => {
    const { source } = samples(CLASH)
    const gm = await resolving(source)
    resolveAll(gm)
    source.popStash = async () => {
      breakIt(source)
      throw new Error(STASH_MOVED_SINCE)
    }
    await gm.completeMerge()
    expect(raised(gm)).toContainEqual({ kind: 'failure', message: `Failed: ${reason}`, ...HERE })
    expect(gm.mergeSession.value?.kind).toBe('stash')
  })
})

describe('a half-finished one, after a restart', () => {
  /** One of the two conflicts resolved, and the app closed; `change` is what happens before it starts again. */
  async function restarted(change: (storefront: SampleRepository) => void = () => {}) {
    const { repositories, storefront, source } = samples(CLASH)
    const before = await resolving(source)
    before.toggleMergeSide(conflictAt(before), 'ours')
    change(storefront)
    const again = new MockGitDataSource(repositories, 0)
    return { storefront, source: again, gm: await onStorefront(again) }
  }

  it('comes back on screen with the choices made', async () => {
    const { gm } = await restarted()
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', pop: true, path: INPUT })
    expect(gm.mergeConflictsLeft.value).toBe(1)
    expect(raised(gm)).toEqual([])
  })

  it('is worked out again when the files have changed', async () => {
    const { gm } = await restarted(changeFiles)
    expect(gm.mergeConflictsLeft.value).toBe(1)
    expect(raised(gm)).toEqual([{ kind: 'notice', message: expect.stringContaining('worked out again: 0 files need another look'), ...HERE }])
  })

  it('waits while another branch is checked out, and comes back with its own', async () => {
    const { gm, storefront } = await restarted((repo) => (repo.currentBranch = 'main'))
    expect(gm.mergeSession.value).toBeNull()
    const waiting = { kind: 'notice', message: `Your choices for the stash “${PROMO}” are waiting: check out develop to continue`, ...HERE }
    expect(raised(gm)).toEqual([waiting])
    // A refresh looking again says nothing more.
    await gm.refresh()
    expect(raised(gm)).toEqual([waiting])

    storefront.currentBranch = 'develop'
    await gm.refresh()
    expect(gm.mergeSession.value?.kind).toBe('stash')
    expect(raised(gm)).toEqual([])
  })

  it('comes back on another branch once its own has gone', async () => {
    const { gm } = await restarted((repo) => {
      repo.currentBranch = 'main'
      repo.localBranches = repo.localBranches.filter((branch) => branch.name !== 'develop')
    })
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', into: 'main' })
  })

  it('waits when the branches can’t be read, whose own may still be there', async () => {
    const { repositories, storefront, source } = samples(CLASH)
    await resolving(source)
    storefront.currentBranch = 'main'
    storefront.stashes![0]!.onReturn = undefined
    const again = new MockGitDataSource(repositories, 0)
    again.getBranches = async () => Promise.reject(new Error('locked'))
    const gm = await onStorefront(again)
    expect(raised(gm)).toContainEqual({ kind: 'notice', message: expect.stringContaining('are waiting: check out develop to continue'), ...HERE })
    expect(kept.has(KEY)).toBe(true)
  })

  describe('made on a detached HEAD', () => {
    async function detached({ sameFiles }: { sameFiles: boolean }) {
      const { repositories, storefront, source } = samples(CLASH)
      storefront.currentBranch = null
      const before = await resolving(source)
      const session = before.mergeSession.value!
      storefront.currentBranch = 'main'
      const again = new MockGitDataSource(repositories, 0)
      const preview = await again.previewStash('storefront', { index: 0, hash: before.stashes.value[0]!.hash })
      const onto = sameFiles && session.kind === 'stash' ? session.onto : preview.onto
      again.previewStash = async () => ({ ...preview, conflicts: sameFiles ? preview.conflicts : [], onto })
      return onStorefront(again)
    }

    it('comes back on a branch whose files are the same: one started there, say', async () => {
      const gm = await detached({ sameFiles: true })
      expect(gm.mergeSession.value?.kind).toBe('stash')
    })

    it('waits on a branch whose files are others', async () => {
      const gm = await detached({ sameFiles: false })
      expect(gm.mergeSession.value).toBeNull()
      const message = `Your choices for the stash “${PROMO}” are waiting: check out the commit you made them on to continue`
      expect(raised(gm)).toEqual([{ kind: 'notice', message, ...HERE }])
      expect(kept.has(KEY)).toBe(true)
    })
  })

  it('is dropped, saying so, when the stash has gone', async () => {
    const { gm } = await restarted((repo) => (repo.stashes = []))
    expect(gm.mergeSession.value).toBeNull()
    const message = `Your choices for the stash “${PROMO}” were dropped: it is no longer in the list`
    expect(raised(gm)).toEqual([{ kind: 'warning', message, ...HERE }])
    expect(kept.has(KEY)).toBe(false)
  })

  it('is dropped when the stash has gone, whatever branch is checked out', async () => {
    const { gm, storefront } = await restarted((repo) => (repo.currentBranch = 'main'))
    storefront.stashes = []
    await gm.refresh()
    // What it said about waiting for its branch goes too.
    const message = `Your choices for the stash “${PROMO}” were dropped: it is no longer in the list`
    expect(raised(gm)).toEqual([{ kind: 'warning', message, ...HERE }])
    expect(kept.has(KEY)).toBe(false)
  })

  it('waits while something is in its way, saying what', async () => {
    const { gm } = await restarted((repo) => repo.workingTree.push({ ...repo.workingTree[0]!, path: INPUT, untracked: true }))
    expect(gm.mergeSession.value).toBeNull()
    expect(raised(gm)).toEqual([
      { kind: 'notice', message: expect.stringMatching(/^Couldn’t continue bringing back “.*” yet: .*PromoCodeInput.*\. Your choices are saved$/), ...HERE },
    ])
    expect(kept.has(KEY)).toBe(true)
  })

  it('waits when it can’t be read', async () => {
    const { repositories, source } = samples(CLASH)
    await resolving(source)
    const again = new MockGitDataSource(repositories, 0)
    again.previewStash = async () => Promise.reject(new Error('locked'))
    const gm = await onStorefront(again)
    expect(gm.mergeSession.value).toBeNull()
    expect(raised(gm)).toEqual([
      { kind: 'notice', message: `Couldn’t continue bringing back “${PROMO}” yet: locked. Your choices are saved`, ...HERE },
    ])
  })

  /** The app opened again with the choices kept, but not on storefront: the test opens it, to act meanwhile. */
  const startedElsewhere = (source: GitDataSource) =>
    useGitManager(source, {
      comparePaths: { ...SAMPLE_COMPARE_PATHS },
      mergeDrafts: mergeDrafts(storage()),
      repositoryListMemory: repositoryListMemory(null),
    })

  it('stays off screen under a dialog opened while it was being read, and is asked about there', async () => {
    const { repositories, source } = samples(CLASH)
    await resolving(source)
    const held = heldSource(new MockGitDataSource(repositories, 0))
    held.hold('previewStash')
    const gm = startedElsewhere(held.source)
    await gm.load()
    const opening = gm.selectRepository('storefront')
    await settle()
    gm.openMergeDialog()
    await held.callsTo('previewStash')[0]!.release()
    await opening
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.mergeDialog.value?.waiting).toEqual({ kind: 'stash', message: PROMO })

    held.letThrough('previewStash')
    gm.closeMergeDialog()
    await settle()
    expect(gm.mergeSession.value?.kind).toBe('stash')
  })

  it('isn’t put on screen twice by two looks at it that overlap', async () => {
    const { repositories, storefront, source } = samples(CLASH)
    await resolving(source)
    changeFiles(storefront)
    const held = heldSource(new MockGitDataSource(repositories, 0))
    held.hold('getStashConflicts')
    const gm = startedElsewhere(held.source)
    await gm.load()
    const opening = gm.selectRepository('storefront')
    await settle()
    // Another repository, and back, before the first look has finished.
    await gm.selectRepository('inventory')
    const back = gm.selectRepository('storefront')
    await settle()
    const [first, second] = held.callsTo('getStashConflicts')
    await first!.release()
    const shown = gm.mergeSession.value
    expect(shown?.kind).toBe('stash')
    await second!.release()
    await Promise.all([opening, back])
    expect(gm.mergeSession.value).toBe(shown)
  })
})

describe('only one set of choices is kept for a repository', () => {
  /** The stash's choices saved and waiting on develop, with main checked out and a second stash that conflicts too. */
  async function withChoicesWaiting() {
    const { repositories, storefront, source } = samples(CLASH)
    await resolving(source)
    storefront.currentBranch = 'main'
    storefront.stashes!.push({ ...storefront.stashes![0]!, hash: '9'.repeat(40), message: 'Older' })
    const gm = await onStorefront(new MockGitDataSource(repositories, 0))
    return { gm, saved: kept.get(KEY)! }
  }

  it('asks before another stash’s replace them, and keeps them when the answer is no', async () => {
    const { gm, saved } = await withChoicesWaiting()
    await gm.popStash(gm.stashes.value[1]!)
    expect(gm.stashReturn.value?.waiting).toEqual({ kind: 'stash', message: PROMO })
    await gm.startStashReturn()
    expect(gm.replacePending.value).toEqual({ kind: 'stash', message: PROMO })
    gm.cancelReplaceMerge()
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.stashReturn.value).not.toBeNull()
    expect(kept.get(KEY)).toBe(saved)

    await gm.startStashReturn()
    await gm.confirmReplaceMerge()
    expect(gm.mergeSession.value).toMatchObject({ kind: 'stash', stash: { message: 'Older' } })
  })

  it('doesn’t ask about the choices made for the same stash, which it keeps', async () => {
    const { repositories, storefront, source } = samples(CLASH)
    const before = await resolving(source)
    before.selectMergeFile(HINTS)
    before.toggleMergeSide(conflictAt(before), 'ours')
    storefront.currentBranch = 'main'
    const gm = await onStorefront(new MockGitDataSource(repositories, 0))
    await gm.applyStash(gm.stashes.value[0]!)
    expect(gm.stashReturn.value?.waiting).toBeNull()
    await gm.startStashReturn()
    expect(gm.mergeSession.value).toMatchObject({ pop: false, into: 'main', path: HINTS })
    expect(gm.mergeConflictsLeft.value).toBe(1)
  })

  it('asks after a switch that would go straight on to resolving', async () => {
    const { repositories, storefront, source } = samples(CLASH)
    await resolving(source)
    storefront.currentBranch = 'main'
    storefront.checkoutBlockedBy = { 'release/1.8': { changed: ['src/cart/CartDrawer.tsx'], onReturn: { conflicts: [clashing('src/cart/CartDrawer.tsx')] } } }
    const gm = await onStorefront(new MockGitDataSource(repositories, 0))
    await gm.checkoutBranch('release/1.8')
    await gm.confirmBlockedChanges('carry')
    expect(gm.currentBranch.value).toBe('release/1.8')
    expect(gm.mergeSession.value).toBeNull()
    expect(gm.stashReturn.value).toMatchObject({ pop: true, waiting: { kind: 'stash', message: PROMO } })
    expect(gm.status.value).toContain('Switched to release/1.8, but your changes are still in a stash')
  })

  it('forgets the choices once the stash is deleted, or comes back without them', async () => {
    const deleting = await withChoicesWaiting()
    deleting.gm.askDropStash(deleting.gm.stashes.value[1]!)
    await deleting.gm.confirmDropStash()
    expect(kept.get(KEY)).toBe(deleting.saved)
    deleting.gm.askDropStash(deleting.gm.stashes.value[0]!)
    await deleting.gm.confirmDropStash()
    expect(kept.has(KEY)).toBe(false)
  })
})

describe('going straight on to resolving after a switch or a pull', () => {
  /** The flow on its own host, whose refresh is still running when it starts: it waits for that before it looks. */
  async function withRefreshRunning() {
    const { source } = samples(CLASH)
    const repositories = await source.listRepositories()
    const open = ref(repositories.find((repo) => repo.id === 'storefront')!)
    const other = repositories.find((repo) => repo.id === 'inventory')!
    const { report, toasts } = useReporter()
    const repository = computed(() => open.value)
    const operationRunning = computed(() => false)
    // Choices saved for another stash: resolving this one would replace them, so it asks first.
    const older: StashSession = { kind: 'stash', stash: { hash: '9'.repeat(40), message: 'Older' }, onto: 'f00d', pop: true, into: 'develop', files: [], path: '' }
    const drafts: MergeDrafts = { load: () => older, save: () => true, clear: () => {} }
    const refresh = { finish: () => {} }
    const refreshing = new Promise<void>((resolve) => (refresh.finish = resolve))
    const flow = useStashReturnFlow({
      source,
      report,
      repository,
      branches: computed(() => ({ local: [], remote: [], remotes: [] })),
      operationRunning,
      runOperation: (_name, _progress, work) => work(open.value),
      refreshFinished: () => refreshing,
      reload: async () => {},
      resolver: useConflictResolver({ report, repository, operationRunning, drafts }).control,
      mayShowSaved: () => true,
      resumeSaved: async () => {},
    })
    const [stash] = (await source.getStashes('storefront')) as [StashEntry]
    const toResolve = { stash, preview: await source.previewStash('storefront', stash) }
    return { flow, open, other, toasts, refresh, toResolve }
  }

  it('says where the changes are, about the repository they are in, when another was opened before it could look', async () => {
    const { flow, open, other, toasts, refresh, toResolve } = await withRefreshRunning()
    const message = 'Switched to develop, but your changes are still in a stash: bringing them back would conflict in two files'
    const resolving = flow.resolveAfterMove(open.value, toResolve, message)
    open.value = other
    refresh.finish()
    await resolving
    expect(flow.screen.stashReturn.value).toBeNull()
    expect(toasts.value.map(({ kind, message, context }) => ({ kind, message, context }))).toEqual([{ kind: 'warning', message, ...HERE }])
  })
})
