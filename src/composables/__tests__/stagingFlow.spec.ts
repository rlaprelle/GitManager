import { beforeEach, describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository, SampleWorkingTreeChange } from '@/data/sampleTypes'
import { changeRuns, runCount } from '@/lib/partialStaging'
import { EMPTY_SUMMARY, IDENTITY_MISSING, NOTHING_STAGED, unfinishedCommitReason } from '@/lib/commit'
import { NOTHING_TO_STAGE_ALL, changesInsideSubmodule } from '@/lib/staging'
import type { GitDataSource } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import type { CommitIdentity, StagingGroup } from '@/types/git'
import { commitDraftKey, commitDrafts } from '../commitDrafts'
import { useGitManager } from '../useGitManager'
import { heldSource, settle } from './heldSource'

const IDENTITY: CommitIdentity = { name: 'Sam Rivera', email: 'sam@example.com' }

/** Commit messages being written live here; a fresh one per test. */
let storage: Map<string, string>

beforeEach(() => {
  storage = new Map()
})

/** A source over its own copy of the samples, whose git knows who commits unless told otherwise. */
function sampleSource(options: { identity?: CommitIdentity | null; change?: (storefront: SampleRepository) => void } = {}) {
  const repositories = structuredClone(sampleRepositories)
  const storefront = repositories.find((repo) => repo.id === 'storefront')!
  options.change?.(storefront)
  return { source: new MockGitDataSource(repositories, 0, options.identity === undefined ? IDENTITY : options.identity), storefront }
}

async function onStorefront(source: GitDataSource = sampleSource().source) {
  const memory = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  }
  const gm = useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS }, commitDrafts: commitDrafts(memory) })
  await gm.load()
  await gm.selectRepository('storefront')
  return gm
}

type Manager = Awaited<ReturnType<typeof onStorefront>>

const rows = (gm: Manager) => gm.uncommittedRows.value.map((row) => `${row.group === 'staged' ? '+' : '-'} ${row.path}`)
const selected = (gm: Manager) => {
  const row = gm.uncommittedRows.value[gm.selectedFileIndex.value]
  return row && `${row.group === 'staged' ? '+' : '-'} ${row.path}`
}
const indexOf = (gm: Manager, group: StagingGroup, path: string) =>
  gm.uncommittedRows.value.findIndex((row) => row.group === group && row.path === path)

/** A sample source that keeps every list of paths it is asked to stage. */
function recordingStage() {
  const { source } = sampleSource()
  const staged: string[][] = []
  const stage = source.stage.bind(source)
  source.stage = (repoId, paths) => {
    staged.push(paths)
    return stage(repoId, paths)
  }
  return { source, staged }
}

describe('staging and unstaging', () => {
  it('lists the staged halves, then the rest, a partly staged file in each group', async () => {
    const gm = await onStorefront()
    expect(rows(gm)).toEqual([
      '+ src/cart/CartDrawer.tsx',
      '+ src/cart/useCart.ts',
      '- src/cart/CartDrawer.tsx',
      '- src/styles/theme.css',
      '- src/legacy/analytics.js',
      '- vendor/design-tokens',
      '- docs/checkout/',
      '- .env.example',
    ])
    expect(gm.repository.value?.changedFileCount).toBe(7)
  })

  it('stages a file, keeping the selection in its group on the next row, and the count by path', async () => {
    const gm = await onStorefront()
    const theme = indexOf(gm, 'unstaged', 'src/styles/theme.css')
    await gm.selectFile(theme)
    await gm.moveToOtherGroup(theme)
    expect(gm.status.value).toBe('Staged src/styles/theme.css')
    expect(rows(gm)).toContain('+ src/styles/theme.css')
    expect(rows(gm)).not.toContain('- src/styles/theme.css')
    expect(selected(gm)).toBe('- src/legacy/analytics.js')
    expect(gm.file.value).toMatchObject({ group: 'unstaged', status: 'D' })
    expect(gm.activeHunks.value[0]?.lines.every((line) => line.startsWith('-'))).toBe(true)
    expect(gm.repository.value?.changedFileCount).toBe(7)
    expect(gm.runningOperation.value).toBeNull()
  })

  it('unstages a staged file the same way, and stages the rest of a partly staged one', async () => {
    const gm = await onStorefront()
    await gm.moveToOtherGroup(indexOf(gm, 'staged', 'src/cart/CartDrawer.tsx'))
    expect(gm.status.value).toBe('Unstaged src/cart/CartDrawer.tsx')
    expect(rows(gm).filter((row) => row.endsWith('CartDrawer.tsx'))).toEqual(['- src/cart/CartDrawer.tsx'])
    expect(selected(gm)).toBe('+ src/cart/useCart.ts')

    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'src/cart/CartDrawer.tsx'))
    expect(rows(gm).filter((row) => row.endsWith('CartDrawer.tsx'))).toEqual(['+ src/cart/CartDrawer.tsx'])
  })

  it('follows the file when its group is left empty', async () => {
    const gm = await onStorefront()
    await gm.unstageAll()
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    expect(selected(gm)).toBe('- src/legacy/analytics.js')
    await gm.moveToOtherGroup(indexOf(gm, 'staged', 'src/styles/theme.css'))
    expect(rows(gm).some((row) => row.startsWith('+'))).toBe(false)
    expect(selected(gm)).toBe('- src/styles/theme.css')
  })

  it('stages an untracked folder whole: its files are then listed one by one, staged', async () => {
    const gm = await onStorefront()
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'docs/checkout/'))
    expect(rows(gm)).toContain('+ docs/checkout/empty-cart.png')
    expect(rows(gm)).toContain('+ docs/checkout/flow.md')
    expect(gm.repository.value?.changedFileCount).toBe(8)
  })

  it('stages all and unstages all, keeping the selected file selected', async () => {
    const gm = await onStorefront()
    await gm.selectFile(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    await gm.stageAll()
    expect(gm.status.value).toBe('Staged 6 files')
    // A submodule's own changes inside it are committed there: staging it here takes only its commit.
    expect(rows(gm).filter((row) => row.startsWith('-'))).toEqual(['- vendor/design-tokens'])
    expect(selected(gm)).toBe('+ src/styles/theme.css')
    await gm.unstageAll()
    expect(rows(gm).every((row) => row.startsWith('-'))).toBe(true)
    expect(selected(gm)).toBe('- src/styles/theme.css')
  })

  it('stages a submodule’s commit, and then says the changes left inside it are committed there, asking git nothing', async () => {
    const { source, staged } = recordingStage()
    const gm = await onStorefront(source)
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'vendor/design-tokens'))
    expect(gm.status.value).toBe('Staged vendor/design-tokens')
    expect(rows(gm)).toContain('+ vendor/design-tokens')
    const inside = indexOf(gm, 'unstaged', 'vendor/design-tokens')
    expect(gm.uncommittedRows.value[inside]).toMatchObject({ insideSubmodule: true })

    await gm.moveToOtherGroup(inside)
    expect(gm.status.value).toBe(changesInsideSubmodule('vendor/design-tokens'))
    await gm.stageAll()
    await gm.unstageAll()
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'vendor/design-tokens'))
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'vendor/design-tokens'))
    expect(gm.status.value).toBe(changesInsideSubmodule('vendor/design-tokens'))
    expect(staged).toEqual([
      ['vendor/design-tokens'],
      ['src/cart/CartDrawer.tsx', 'src/styles/theme.css', 'src/legacy/analytics.js', 'docs/checkout/', '.env.example'],
      ['vendor/design-tokens'],
    ])
  })

  it('says, staging nothing, when Stage all has nothing it can stage', async () => {
    const { source, staged } = recordingStage()
    const gm = await onStorefront(source)
    await gm.stageAll()
    expect(rows(gm).filter((row) => row.startsWith('-'))).toEqual(['- vendor/design-tokens'])
    await gm.stageAll()
    expect(gm.status.value).toBe(NOTHING_TO_STAGE_ALL)
    expect(staged).toHaveLength(1)
  })

  it('leaves a conflicted file out of Stage all, saying so when it is all there is', async () => {
    const conflicted: SampleWorkingTreeChange = {
      path: 'clash.txt',
      status: 'M',
      kind: 'file',
      untracked: false,
      staged: 'none',
      stagedHalf: null,
      unstagedHalf: { status: 'M' },
      conflicted: true,
      diff: { kind: 'hunks', hunks: [] },
    }
    const { source } = sampleSource({ change: (storefront) => (storefront.workingTree = [conflicted]) })
    const gm = await onStorefront(source)
    await gm.stageAll()
    expect(gm.status.value).toBe(NOTHING_TO_STAGE_ALL)
    expect(rows(gm)).toEqual(['- clash.txt'])
    await gm.unstageAll()
    expect(rows(gm)).toEqual(['- clash.txt'])
    await gm.moveToOtherGroup(0)
    expect(rows(gm)).toEqual(['+ clash.txt'])
  })

  it('reports a refusal, and reads the changes again all the same', async () => {
    const { source, storefront } = sampleSource()
    source.stage = async () => {
      storefront.workingTree = storefront.workingTree.slice(0, 2)
      throw new Error('index.lock exists')
    }
    const gm = await onStorefront(source)
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    expect(gm.status.value).toBe('Failed: index.lock exists')
    expect(gm.toasts.value.map((toast) => toast.message)).toContain('Failed: index.lock exists')
    expect(rows(gm)).toEqual(['+ src/cart/CartDrawer.tsx', '+ src/cart/useCart.ts', '- src/cart/CartDrawer.tsx'])
    expect(gm.repository.value?.changedFileCount).toBe(2)
  })

  it('does nothing for a row that isn’t there', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    await gm.moveToOtherGroup(99)
    expect(held.callsTo('stage')).toEqual([])
  })

  it('is done once the rows are read again, before the next row’s diff: Enter on it at once stages it too', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    await gm.selectFile(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    held.hold('getWorkingTreeDiff')
    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    expect(gm.runningOperation.value).toBeNull()
    expect(selected(gm)).toBe('- src/legacy/analytics.js')
    expect(gm.diffLoading.value).toBe(true)

    await gm.moveToOtherGroup(gm.selectedFileIndex.value)
    expect(gm.status.value).toBe('Staged src/legacy/analytics.js')
    // The first diff asked for is no longer the one on screen: whatever it answers is dropped.
    const [stale, latest] = held.callsTo('getWorkingTreeDiff')
    await latest!.release()
    await stale!.fail(new Error('analytics.js is staged now'))
    expect(gm.diffLoading.value).toBe(false)
    expect(gm.file.value).toMatchObject({ path: 'vendor/design-tokens', group: 'unstaged' })
    expect(gm.fileDiff.value?.kind).toBe('submodule')
    expect(gm.toasts.value).toEqual([])
  })

  it('waits for a refresh already running, and runs one at a time', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('getWorkingTreeFiles')
    const refreshed = gm.refresh()
    await settle()
    held.hold('stage')
    const staging = gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    await settle()
    expect(held.callsTo('stage')).toEqual([])
    expect(gm.runningOperation.value).toBe('stage')
    expect(gm.status.value).toBe('Staging…')
    await held.callsTo('getWorkingTreeFiles')[0]!.release()
    await refreshed
    expect(held.callsTo('stage')).toHaveLength(1)
    await gm.stageAll()
    expect(held.callsTo('stage')).toHaveLength(1)
    await held.callsTo('stage')[0]!.release()
    await held.callsTo('getWorkingTreeFiles')[1]!.release()
    await staging
    expect(gm.runningOperation.value).toBeNull()
    expect(rows(gm)).toContain('+ src/styles/theme.css')
  })
})

describe('staging and unstaging a block of a file', () => {
  const CART = 'src/cart/CartDrawer.tsx'
  /** The runs of the selected file's diff, by their hunk. */
  const runsOnScreen = (gm: Manager) => gm.activeHunks.value.flatMap((hunk, hunkIndex) => changeRuns(hunk).map((run) => ({ hunkIndex, run })))

  it('stages one block, keeping the file’s row selected, and the block is then among its staged lines', async () => {
    const gm = await onStorefront()
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    expect(gm.runAction.value).toBe('stage')
    const runs = runsOnScreen(gm)
    expect(runs).toHaveLength(4)
    await gm.moveRunToOtherGroup(runs[1]!.hunkIndex, runs[1]!.run)
    expect(gm.status.value).toBe(`Staged a block of ${CART}`)
    expect(selected(gm)).toBe(`- ${CART}`)
    expect(runCount(gm.activeHunks.value)).toBe(3)
    expect(gm.runningOperation.value).toBeNull()
    await gm.selectFile(indexOf(gm, 'staged', CART))
    expect(gm.runAction.value).toBe('unstage')
    expect(runCount(gm.activeHunks.value)).toBe(3)
    expect(gm.activeHunks.value.flatMap((hunk) => hunk.lines)).toContain('+    <Drawer open={open} onClose={onClose} title="Your cart">')
  })

  it('unstages block by block: once the last has gone the row follows the file to the other group', async () => {
    const gm = await onStorefront()
    await gm.selectFile(indexOf(gm, 'staged', CART))
    const [first] = runsOnScreen(gm)
    await gm.moveRunToOtherGroup(first!.hunkIndex, first!.run)
    expect(gm.status.value).toBe(`Unstaged a block of ${CART}`)
    expect(selected(gm)).toBe(`+ ${CART}`)
    const [last, ...none] = runsOnScreen(gm)
    expect(none).toEqual([])
    await gm.moveRunToOtherGroup(last!.hunkIndex, last!.run)
    expect(rows(gm)).not.toContain(`+ ${CART}`)
    expect(selected(gm)).toBe(`- ${CART}`)
    expect(gm.repository.value?.changedFileCount).toBe(7)
  })

  it('offers no blocks for a folder, a submodule, a commit’s file, or a comparison', async () => {
    const gm = await onStorefront()
    await gm.selectFile(indexOf(gm, 'unstaged', 'docs/checkout/'))
    expect(gm.runAction.value).toBeNull()
    await gm.selectFile(indexOf(gm, 'unstaged', 'vendor/design-tokens'))
    expect(gm.runAction.value).toBeNull()
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    await gm.openCompare()
    expect(gm.runAction.value).toBeNull()
    gm.closeCompare()
    expect(gm.runAction.value).toBe('stage')
    await gm.selectCommit(0)
    expect(gm.runAction.value).toBeNull()
  })

  it('reports a refusal, and reads the changes again all the same', async () => {
    const { source, storefront } = sampleSource()
    source.stageRun = async () => {
      storefront.workingTree = storefront.workingTree.slice(0, 2)
      throw new Error(`${CART} has changed since its diff was shown: look at it again`)
    }
    const gm = await onStorefront(source)
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    const [run] = runsOnScreen(gm)
    await gm.moveRunToOtherGroup(run!.hunkIndex, run!.run)
    expect(gm.status.value).toBe(`Failed: ${CART} has changed since its diff was shown: look at it again`)
    expect(rows(gm)).toEqual([`+ ${CART}`, '+ src/cart/useCart.ts', `- ${CART}`])
    expect(selected(gm)).toBe(`- ${CART}`)
  })

  it('runs until the diff is read again, so a second block pressed at once isn’t one of the old hunks', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    const [first, second] = runsOnScreen(gm)
    held.hold('getWorkingTreeDiff')
    const moving = gm.moveRunToOtherGroup(first!.hunkIndex, first!.run)
    await settle()
    // The rows are read again, the diff not yet: the old hunks are still on screen, so their buttons must wait.
    expect(held.callsTo('getWorkingTreeDiff')).toHaveLength(1)
    expect(gm.runningOperation.value).toBe('stage')
    await gm.moveRunToOtherGroup(second!.hunkIndex, second!.run)
    await held.callsTo('getWorkingTreeDiff')[0]!.release()
    await moving
    expect(gm.runningOperation.value).toBeNull()
    expect(gm.toasts.value).toEqual([])
    expect(gm.status.value).toBe('Staged a block of src/cart/CartDrawer.tsx')

    // The diff as it is now: its next block can be pressed at once.
    held.letThrough('getWorkingTreeDiff')
    const [next] = runsOnScreen(gm)
    await gm.moveRunToOtherGroup(next!.hunkIndex, next!.run)
    expect(gm.toasts.value).toEqual([])
    expect(runCount(gm.activeHunks.value)).toBe(2)
  })

  it('does nothing for a hunk that isn’t on screen', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('stageRun')
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    await gm.moveRunToOtherGroup(5, { start: 0, end: 1 })
    expect(held.callsTo('stageRun')).toEqual([])
    expect(gm.runningOperation.value).toBeNull()
  })
})

describe('the commit message', () => {
  it('is kept per repository, and across restarts', async () => {
    const gm = await onStorefront()
    expect(gm.commitDraft.value).toEqual({ summary: '', description: '' })
    gm.setCommitDraft({ summary: 'Show the empty cart', description: 'With a way back.' })
    await gm.selectRepository('inventory')
    expect(gm.commitDraft.value).toEqual({ summary: '', description: '' })
    await gm.selectRepository('storefront')
    expect(gm.commitDraft.value.summary).toBe('Show the empty cart')

    const restarted = await onStorefront()
    expect(restarted.commitDraft.value).toEqual({ summary: 'Show the empty cart', description: 'With a way back.' })
  })

  it('goes with its repository when that is taken off the list', async () => {
    const gm = await onStorefront()
    gm.setCommitDraft({ summary: 'Draft', description: '' })
    await gm.removeRepository('storefront')
    expect(storage.has(commitDraftKey('storefront'))).toBe(false)
  })

  it('is nothing with no repository open', async () => {
    const gm = useGitManager(new MockGitDataSource([]), { comparePaths: { ...SAMPLE_COMPARE_PATHS }, commitDrafts: commitDrafts(null) })
    await gm.load()
    gm.setCommitDraft({ summary: 'Lost', description: '' })
    expect(gm.commitDraft.value).toEqual({ summary: '', description: '' })
  })
})

describe('the Commit button', () => {
  it('names the staged files and the branch', async () => {
    const gm = await onStorefront()
    gm.setCommitDraft({ summary: 'Show the empty cart', description: '' })
    expect(gm.commitButton.value).toEqual({ label: 'Commit 2 files to develop', state: { available: true, note: null } })
  })

  it('says why it can’t be pressed, and pressing it says so without asking git', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    expect(gm.commitButton.value.state).toEqual({ available: false, note: EMPTY_SUMMARY })
    await gm.commitStaged()
    expect(gm.status.value).toBe(EMPTY_SUMMARY)
    expect(held.callsTo('commit')).toEqual([])
    gm.setCommitDraft({ summary: 'Draft', description: '' })
    await gm.unstageAll()
    expect(gm.commitButton.value.state).toEqual({ available: false, note: NOTHING_STAGED })
  })

  it('can’t be pressed while git is in the middle of something started outside the app', async () => {
    const { source } = sampleSource()
    source.getUnfinishedOperation = async () => 'rebase'
    const gm = await onStorefront(source)
    gm.setCommitDraft({ summary: 'Draft', description: '' })
    expect(gm.commitButton.value.state).toEqual({ available: false, note: unfinishedCommitReason('rebase') })
  })

  it('can be pressed once the last conflicted file is staged: a stage reads git’s state again', async () => {
    const conflicted: SampleWorkingTreeChange = {
      path: 'clash.txt',
      status: 'M',
      kind: 'file',
      untracked: false,
      staged: 'none',
      stagedHalf: null,
      unstagedHalf: { status: 'M' },
      conflicted: true,
      diff: { kind: 'hunks', hunks: [] },
    }
    const { source, storefront } = sampleSource({ change: (storefront) => storefront.workingTree.push(conflicted) })
    // As git after a stash pop stopped on conflicts: 'conflicts' while any file is still conflicted.
    source.getUnfinishedOperation = async () => (storefront.workingTree.some((change) => change.conflicted) ? 'conflicts' : null)
    const gm = await onStorefront(source)
    gm.setCommitDraft({ summary: 'Draft', description: '' })
    expect(gm.commitButton.value.state).toEqual({ available: false, note: unfinishedCommitReason('conflicts') })

    await gm.moveToOtherGroup(indexOf(gm, 'unstaged', 'clash.txt'))
    expect(rows(gm)).toContain('+ clash.txt')
    expect(gm.commitButton.value.state).toEqual({ available: true, note: null })
  })
})

describe('committing', () => {
  async function readyToCommit(source?: GitDataSource) {
    const gm = await onStorefront(source)
    gm.setCommitDraft({ summary: 'Show the empty cart', description: 'With a way back to the shop.' })
    return gm
  }

  it('commits what is staged at the top of the history, and shows what is left', async () => {
    const gm = await readyToCommit()
    await gm.selectFile(indexOf(gm, 'unstaged', 'src/styles/theme.css'))
    await gm.commitStaged()
    expect(gm.status.value).toBe('Committed cc00001 to develop: Show the empty cart')
    expect(gm.commits.value[0]).toMatchObject({ hash: 'cc00001', message: 'Show the empty cart', author: 'Sam Rivera' })
    expect(gm.commits.value[0]!.refs).toContain('develop')
    expect(gm.uncommittedSelected.value).toBe(true)
    expect(rows(gm).some((row) => row.startsWith('+'))).toBe(false)
    expect(selected(gm)).toBe('- src/styles/theme.css')
    expect(gm.repository.value?.changedFileCount).toBe(6)
    expect(gm.commitDraft.value).toEqual({ summary: '', description: '' })
    expect(storage.size).toBe(0)
  })

  it('commits a message written before a restart, as it was saved', async () => {
    const before = await onStorefront()
    before.setCommitDraft({ summary: 'Written yesterday', description: '' })
    const gm = await onStorefront()
    await gm.commitStaged()
    expect(gm.status.value).toBe('Committed cc00001 to develop: Written yesterday')
  })

  it('opens the new commit when nothing is left uncommitted', async () => {
    const { source } = sampleSource({
      change: (storefront) => (storefront.workingTree = storefront.workingTree.filter((change) => change.kind !== 'submodule')),
    })
    const gm = await readyToCommit(source)
    await gm.stageAll()
    await gm.commitStaged()
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('cc00001')
  })

  it('keeps the message, and shows why under it, when git refuses', async () => {
    const { source } = sampleSource()
    source.commit = async () => {
      throw new Error('The pre-commit hook refused the commit:\nlint failed')
    }
    const gm = await readyToCommit(source)
    await gm.commitStaged()
    expect(gm.commitFailure.value).toBe('The pre-commit hook refused the commit:\nlint failed')
    expect(gm.status.value).toBe('Failed: The pre-commit hook refused the commit:\nlint failed')
    expect(gm.toasts.value).toEqual([])
    expect(gm.commitDraft.value.summary).toBe('Show the empty cart')
    gm.dismissCommitFailure()
    expect(gm.commitFailure.value).toBeNull()
  })

  it('raises the refusal as a toast when the message isn’t on screen any more', async () => {
    const held = heldSource(sampleSource().source)
    held.source.commit = async () => {
      throw new Error('gpg failed to sign the data')
    }
    const gm = await readyToCommit(held.source)
    held.hold('getCommitIdentity')
    const committing = gm.commitStaged()
    await settle()
    await gm.selectCommit(0)
    await held.callsTo('getCommitIdentity')[0]!.release()
    await committing
    expect(gm.toasts.value.map((toast) => toast.message)).toEqual(['Failed: gpg failed to sign the data'])
  })

  it('reports git’s config that couldn’t be read, committing nothing', async () => {
    const { source } = sampleSource()
    source.getCommitIdentity = async () => {
      throw new Error('bad config line 3')
    }
    const gm = await readyToCommit(source)
    await gm.commitStaged()
    expect(gm.commitFailure.value).toBe('bad config line 3')
    expect(gm.commits.value[0]?.hash).not.toBe('cc00001')
  })

  describe('when git doesn’t know who is committing', () => {
    it('asks, starting from what git’s config has, and commits once the answers are saved', async () => {
      const { source } = sampleSource({ identity: null })
      const gm = await readyToCommit(source)
      await gm.commitStaged()
      expect(gm.identityQuestion.value).toEqual({ name: '', email: '', error: null })
      expect(gm.status.value).toBe(IDENTITY_MISSING)
      expect(gm.commits.value[0]?.hash).not.toBe('cc00001')

      await gm.saveIdentity({ name: 'Ada Lovelace', email: 'ada@example.com' })
      expect(gm.identityQuestion.value).toBeNull()
      expect(gm.commits.value[0]).toMatchObject({ hash: 'cc00001', author: 'Ada Lovelace' })
      expect(await source.getCommitIdentity('storefront')).toEqual({ ready: true, name: 'Ada Lovelace', email: 'ada@example.com' })
    })

    it('keeps asking while an answer won’t do, or git won’t save it', async () => {
      const { source } = sampleSource({ identity: null })
      const gm = await readyToCommit(source)
      await gm.commitStaged()
      await gm.saveIdentity({ name: 'Ada', email: ' ' })
      expect(gm.identityQuestion.value).toEqual({ name: 'Ada', email: ' ', error: 'Enter your email' })
      source.setCommitIdentity = async () => {
        throw new Error('could not lock config file')
      }
      await gm.saveIdentity({ name: 'Ada', email: 'ada@example.com' })
      expect(gm.identityQuestion.value?.error).toBe('could not lock config file')
      expect(gm.status.value).toBe('Failed: could not lock config file')
      expect(gm.toasts.value).toEqual([])
    })

    it('commits nothing when the questions are cancelled, keeping the message', async () => {
      const { source } = sampleSource({ identity: null })
      const gm = await readyToCommit(source)
      await gm.commitStaged()
      gm.cancelIdentity()
      expect(gm.identityQuestion.value).toBeNull()
      expect(gm.status.value).toBe('Nothing was committed')
      expect(gm.commitDraft.value.summary).toBe('Show the empty cart')
      gm.cancelIdentity()
      await gm.saveIdentity(IDENTITY)
      expect(gm.commits.value[0]?.hash).not.toBe('cc00001')
    })

    it('drops the questions when another repository opens', async () => {
      const { source } = sampleSource({ identity: null })
      const gm = await readyToCommit(source)
      await gm.commitStaged()
      await gm.selectRepository('inventory')
      expect(gm.identityQuestion.value).toBeNull()
    })
  })
})
