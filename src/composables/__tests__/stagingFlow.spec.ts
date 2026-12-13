import { beforeEach, describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository, SampleWorkingTreeChange } from '@/data/sampleTypes'
import { changeRuns, runCount } from '@/lib/partialStaging'
import {
  EMPTY_SUMMARY,
  IDENTITY_MISSING,
  NOTHING_CHANGED,
  NOTHING_STAGED,
  NO_COMMIT_YET,
  amendBranchLeft,
  lastCommitMoved,
  pushedAmendWarning,
  unfinishedCommitReason,
} from '@/lib/commit'
import { NOTHING_TO_DISCARD_ALL, cannotDiscardSubmodule } from '@/lib/discard'
import { unfinishedReason } from '@/lib/unfinished'
import { NO_BRANCH_CHECKED_OUT, divergedPushNote } from '@/lib/remoteButtons'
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

describe('amending', () => {
  /** storefront-web's develop: its last commit, which origin/develop doesn't have. */
  const LAST = '5f8c2a4'

  it('fills the message from the last commit, names it on the button, and gives back the draft set aside when it ends', async () => {
    const gm = await onStorefront()
    gm.setCommitDraft({ summary: 'Half written', description: 'More' })
    expect(gm.amendToggle.value).toEqual({ available: true, note: null })
    await gm.setAmend(true)
    expect(gm.amending.value?.preview).toEqual({ hash: LAST, message: 'Ignore IDE files', onRemote: [] })
    expect(gm.commitDraft.value).toEqual({ summary: 'Ignore IDE files', description: '' })
    expect(gm.commitButton.value).toEqual({ label: `Amend ${LAST}`, state: { available: true, note: null } })
    expect(gm.status.value).toBe(`Amending ${LAST}: its message is in the box`)
    expect(gm.amendWarning.value).toBeNull()
    gm.setCommitDraft({ summary: 'Ignore IDE and OS files', description: '' })
    expect(gm.commitDraft.value.summary).toBe('Ignore IDE and OS files')
    await gm.setAmend(true)
    expect(gm.commitDraft.value.summary).toBe('Ignore IDE and OS files')

    await gm.setAmend(false)
    expect(gm.amending.value).toBeNull()
    expect(gm.commitDraft.value).toEqual({ summary: 'Half written', description: 'More' })
    expect(gm.status.value).toBe('Not amending: the message you were writing is back')
    expect(gm.uncommittedSelected.value).toBe(true)
    await gm.setAmend(false)
    expect(gm.status.value).toBe('Not amending: the message you were writing is back')
  })

  it('amends with what is staged, replacing the commit in the history, and then the draft set aside is back', async () => {
    const gm = await onStorefront()
    gm.setCommitDraft({ summary: 'Half written', description: '' })
    await gm.setAmend(true)
    gm.setCommitDraft({ summary: 'Ignore IDE files', description: 'And show the empty cart.' })
    await gm.commitStaged()
    expect(gm.status.value).toBe(`Amended ${LAST} on develop, now cc00001: Ignore IDE files`)
    expect(gm.commits.value[0]).toMatchObject({ hash: 'cc00001', message: 'Ignore IDE files' })
    expect(gm.commits.value.map((commit) => commit.hash)).not.toContain(LAST)
    expect(rows(gm).some((row) => row.startsWith('+'))).toBe(false)
    expect(gm.amending.value).toBeNull()
    expect(gm.commitDraft.value).toEqual({ summary: 'Half written', description: '' })
  })

  it('rewords with nothing staged, which a new commit couldn’t', async () => {
    const gm = await onStorefront()
    await gm.unstageAll()
    const changed = gm.repository.value?.changedFileCount
    await gm.setAmend(true)
    gm.setCommitDraft({ summary: 'Ignore editor files', description: '' })
    expect(gm.commitButton.value.state).toEqual({ available: true, note: null })
    await gm.commitStaged()
    expect(gm.commits.value[0]).toMatchObject({ hash: 'cc00001', message: 'Ignore editor files' })
    expect(gm.repository.value?.changedFileCount).toBe(changed)
  })

  it('won’t amend with an empty summary, saying why without asking git', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    await gm.setAmend(true)
    held.hold('commit')
    gm.setCommitDraft({ summary: ' ', description: 'Only this' })
    await gm.commitStaged()
    expect(gm.status.value).toBe(EMPTY_SUMMARY)
    expect(held.callsTo('commit')).toEqual([])
  })

  it('is unavailable, saying why without asking git, with a merge or rebase unfinished, no branch, or no commit yet', async () => {
    const unfinished = sampleSource().source
    unfinished.getUnfinishedOperation = async () => 'merge'
    const held = heldSource(unfinished)
    const gm = await onStorefront(held.source)
    held.hold('previewAmend')
    expect(gm.amendToggle.value).toEqual({ available: false, note: unfinishedCommitReason('merge') })
    await gm.setAmend(true)
    await gm.amendLastCommit()
    expect(gm.status.value).toBe(unfinishedCommitReason('merge'))
    expect(held.callsTo('previewAmend')).toEqual([])
    expect(gm.amending.value).toBeNull()

    const detached = await onStorefront(sampleSource({ change: (storefront) => (storefront.currentBranch = null) }).source)
    expect(detached.amendToggle.value).toEqual({ available: false, note: NO_BRANCH_CHECKED_OUT })
    const unborn = await onStorefront(sampleSource({ change: (storefront) => (storefront.currentBranch = 'new-start') }).source)
    expect(unborn.amendToggle.value).toEqual({ available: false, note: NO_COMMIT_YET })
  })

  it('doesn’t hold amend back while the branches are loading: the source says why, if anything', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('getBranches')
    const refreshing = gm.selectRepository('storefront')
    await settle()
    expect(gm.amendToggle.value).toEqual({ available: true, note: null })
    await held.callsTo('getBranches')[0]!.release()
    await refreshing
  })

  it('reports a last commit that couldn’t be read, staying out of amend mode', async () => {
    const { source } = sampleSource()
    source.previewAmend = async () => {
      throw new Error('bad object HEAD')
    }
    const gm = await onStorefront(source)
    await gm.setAmend(true)
    expect(gm.amending.value).toBeNull()
    expect(gm.status.value).toBe('Failed: bad object HEAD')
    expect(gm.amendTicked.value).toBe(false)
  })

  it('reads the last commit once when asked twice at once', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('previewAmend')
    expect(gm.amendTicked.value).toBe(false)
    const first = gm.setAmend(true)
    await gm.setAmend(true)
    expect(held.callsTo('previewAmend')).toHaveLength(1)
    // The box stays ticked while the last commit is read, so it doesn't flicker off and on again.
    expect(gm.amendTicked.value).toBe(true)
    expect(gm.amending.value).toBeNull()
    await held.callsTo('previewAmend')[0]!.release()
    await first
    expect(gm.amending.value).not.toBeNull()
    expect(gm.amendTicked.value).toBe(true)
  })

  it('drops a last commit read after another repository opened, and doesn’t show ticked there meanwhile', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('previewAmend')
    const starting = gm.setAmend(true)
    expect(gm.amendTicked.value).toBe(true)
    await gm.selectRepository('inventory')
    expect(gm.amendTicked.value).toBe(false)
    const status = gm.status.value
    await held.callsTo('previewAmend')[0]!.release()
    await starting
    expect(gm.status.value).toBe(status)
    // Amend mode was never turned on in the repository left behind, and can be there now.
    await gm.selectRepository('storefront')
    expect(gm.amending.value).toBeNull()
    expect(gm.amendTicked.value).toBe(false)
    const again = gm.setAmend(true)
    await held.callsTo('previewAmend')[1]!.release()
    await again
    expect(gm.amending.value?.preview.hash).toBe(LAST)
  })

  it('says nothing of a read that fails after the box was unticked again', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('previewAmend')
    const starting = gm.setAmend(true)
    await gm.setAmend(false)
    const status = gm.status.value
    await held.callsTo('previewAmend')[0]!.fail(new Error('bad object HEAD'))
    await starting
    expect(gm.status.value).toBe(status)
    expect(gm.toasts.value).toEqual([])
  })

  it('drops a last commit read after the box was unticked again', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    held.hold('previewAmend')
    const starting = gm.setAmend(true)
    await gm.setAmend(false)
    expect(gm.amendTicked.value).toBe(false)
    await held.callsTo('previewAmend')[0]!.release()
    await starting
    expect(gm.amending.value).toBeNull()
    expect(gm.amendTicked.value).toBe(false)
  })

  it('warns that a remote branch has the commit, and once amended Push says the branch has diverged', async () => {
    const gm = await onStorefront()
    await gm.push()
    await gm.setAmend(true)
    expect(gm.amending.value?.preview.onRemote).toEqual(['origin/develop'])
    expect(gm.amendWarning.value).toBe(pushedAmendWarning(LAST, 'develop', ['origin/develop'], 'origin/develop'))
    await gm.commitStaged()
    expect(gm.remoteButtons.value.push).toEqual({ available: true, note: divergedPushNote('develop', 'origin/develop') })
    expect(gm.commits.value.find((commit) => commit.hash === LAST)?.refs).toContain('origin/develop')
  })

  it('can’t amend once the branch has moved on, until amend mode is turned on again', async () => {
    const { source } = sampleSource()
    const gm = await onStorefront(source)
    await gm.setAmend(true)
    await source.commit('storefront', { message: 'Made in a terminal', branch: 'develop' })
    await gm.refresh()
    expect(gm.commitButton.value.state).toEqual({ available: false, note: lastCommitMoved('develop', LAST) })
    await gm.setAmend(false)
    await gm.setAmend(true)
    expect(gm.commitButton.value.label).toBe('Amend cc00001')
  })

  it('keeps the message, and shows why under it, when git refuses the amend', async () => {
    const { source } = sampleSource()
    const gm = await onStorefront(source)
    await gm.setAmend(true)
    source.commit = async () => {
      throw new Error('The commit-msg hook refused the commit:\nNo JIRA key')
    }
    await gm.commitStaged()
    expect(gm.commitFailure.value).toBe('The commit-msg hook refused the commit:\nNo JIRA key')
    expect(gm.amending.value).not.toBeNull()
    expect(gm.commitDraft.value.summary).toBe('Ignore IDE files')
  })

  it('asks who is amending when git doesn’t know, then amends', async () => {
    const { source } = sampleSource({ identity: null })
    const gm = await onStorefront(source)
    await gm.setAmend(true)
    await gm.commitStaged()
    expect(gm.identityQuestion.value).not.toBeNull()
    await gm.saveIdentity(IDENTITY)
    expect(gm.status.value).toBe(`Amended ${LAST} on develop, now cc00001: Ignore IDE files`)
  })

  it('stays on through a checkout, with its message and warning about its own branch, and won’t amend another, saying why', async () => {
    const held = heldSource(sampleSource().source)
    const gm = await onStorefront(held.source)
    await gm.push()
    await gm.setAmend(true)
    gm.setCommitDraft({ summary: 'Ignore IDE and OS files', description: '' })
    const warning = pushedAmendWarning(LAST, 'develop', ['origin/develop'], 'origin/develop')
    expect(gm.amendWarning.value).toBe(warning)

    await gm.checkoutBranch('main')
    expect(gm.repository.value?.currentBranch).toBe('main')
    expect(gm.amending.value?.preview.hash).toBe(LAST)
    expect(gm.commitDraft.value.summary).toBe('Ignore IDE and OS files')
    expect(gm.amendWarning.value).toBe(warning)
    expect(gm.commitButton.value).toEqual({ label: `Amend ${LAST}`, state: { available: false, note: amendBranchLeft('develop', 'main') } })
    held.hold('commit')
    await gm.commitStaged()
    expect(gm.status.value).toBe(amendBranchLeft('develop', 'main'))
    expect(held.callsTo('commit')).toEqual([])

    // Back on develop, it amends develop's last commit, and says so to the source.
    await gm.checkoutBranch('develop')
    const amending = gm.commitStaged()
    await settle()
    expect(held.callsTo('commit')[0]!.args).toEqual(['storefront', { message: 'Ignore IDE and OS files', branch: 'develop', amend: LAST }])
    await held.callsTo('commit')[0]!.release()
    await amending
    expect(gm.status.value).toBe(`Amended ${LAST} on develop, now cc00001: Ignore IDE and OS files`)
  })

  it('says so when a refresh finds another branch checked out outside the app', async () => {
    const { source } = sampleSource()
    const gm = await onStorefront(source)
    await gm.setAmend(true)
    await source.checkout('storefront', { local: 'main' }, {})
    await gm.refresh()
    expect(gm.commitButton.value.state).toEqual({ available: false, note: amendBranchLeft('develop', 'main') })
    expect(gm.commitDraft.value.summary).toBe('Ignore IDE files')
  })

  it('won’t amend a new branch made from the commit, which has the same last commit', async () => {
    const gm = await onStorefront()
    await gm.setAmend(true)
    await gm.createBranch({ name: 'copy', start: { kind: 'local', name: 'develop' }, checkout: true })
    expect(gm.repository.value?.currentBranch).toBe('copy')
    expect(gm.commitButton.value.state).toEqual({ available: false, note: amendBranchLeft('develop', 'copy') })
  })

  it('is kept per repository, with the message being written, as a new commit’s draft is', async () => {
    const gm = await onStorefront()
    gm.setCommitDraft({ summary: 'Half written', description: '' })
    await gm.setAmend(true)
    gm.setCommitDraft({ summary: 'Ignore IDE and OS files', description: 'Reworded.' })
    await gm.selectRepository('inventory')
    expect(gm.amending.value).toBeNull()
    expect(gm.commitButton.value.label).not.toMatch(/^Amend/)

    await gm.selectRepository('storefront')
    expect(gm.amending.value?.preview.hash).toBe(LAST)
    expect(gm.commitDraft.value).toEqual({ summary: 'Ignore IDE and OS files', description: 'Reworded.' })
    await gm.setAmend(false)
    expect(gm.commitDraft.value).toEqual({ summary: 'Half written', description: '' })
  })


  describe('in a repository with nothing changed', () => {
    async function onInventory() {
      const gm = await onStorefront()
      await gm.selectRepository('inventory')
      return gm
    }

    it('opens the Uncommitted changes row from the commit header’s Amend…, saying nothing has changed', async () => {
      const gm = await onInventory()
      expect(gm.hasUncommitted.value).toBe(false)
      await gm.amendLastCommit()
      expect(gm.amending.value?.preview.hash).toBe('9f3a1c2')
      expect(gm.hasUncommitted.value).toBe(true)
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(gm.uncommittedRows.value).toEqual([])
      expect(gm.diffMessage.value).toBe(NOTHING_CHANGED)
      expect(gm.commitButton.value).toMatchObject({ label: 'Amend 9f3a1c2', state: { available: true } })
    })

    it('keeps the row through a refresh, and leaves it for the newest commit when amend mode ends', async () => {
      const gm = await onInventory()
      await gm.amendLastCommit()
      await gm.refresh({ announce: true })
      expect(gm.status.value).toBe('Refreshed inventory-service')
      expect(gm.toasts.value).toEqual([])
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(gm.diffMessage.value).toBe(NOTHING_CHANGED)
      await gm.setAmend(false)
      expect(gm.hasUncommitted.value).toBe(false)
      expect(gm.uncommittedSelected.value).toBe(false)
      expect(gm.commit.value?.hash).toBe('9f3a1c2')
    })

    it('rewords the commit, and opens it once amended', async () => {
      const gm = await onInventory()
      await gm.amendLastCommit()
      gm.setCommitDraft({ summary: 'Reserve stock for an order', description: '' })
      await gm.commitStaged()
      expect(gm.uncommittedSelected.value).toBe(false)
      expect(gm.commit.value).toMatchObject({ hash: 'cc00001', message: 'Reserve stock for an order' })
    })

    it('opens on the Uncommitted changes row again, still amending, when the repository is opened again', async () => {
      const gm = await onInventory()
      await gm.amendLastCommit()
      gm.setCommitDraft({ summary: 'Reserve stock for an order', description: '' })
      await gm.selectRepository('storefront')
      await gm.selectRepository('inventory')
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(gm.diffMessage.value).toBe(NOTHING_CHANGED)
      expect(gm.commitDraft.value.summary).toBe('Reserve stock for an order')
      expect(gm.commitButton.value).toMatchObject({ label: 'Amend 9f3a1c2', state: { available: true } })
    })

    it('stays on the commit when Amend… can’t start', async () => {
      const { source } = sampleSource()
      source.getUnfinishedOperation = async () => 'rebase'
      const gm = await onStorefront(source)
      await gm.selectRepository('inventory')
      await gm.amendLastCommit()
      expect(gm.uncommittedSelected.value).toBe(false)
    })
  })
})

describe('discarding', () => {
  const CART = 'src/cart/CartDrawer.tsx'
  const THEME = 'src/styles/theme.css'

  it('asks first, naming the file, and discards nothing when the answer is no', async () => {
    const gm = await onStorefront()
    gm.askDiscardFile(indexOf(gm, 'unstaged', THEME))
    expect(gm.pendingDiscard.value).toMatchObject({ kind: 'files', changes: [{ path: THEME }], all: false })
    gm.cancelDiscard()
    expect(gm.pendingDiscard.value).toBeNull()
    expect(gm.status.value).toBe('Nothing was discarded')
    expect(rows(gm)).toContain(`- ${THEME}`)
  })

  it('discards both halves of a partly staged file, whichever row was asked about', async () => {
    const gm = await onStorefront()
    gm.askDiscardFile(indexOf(gm, 'unstaged', CART))
    await gm.confirmDiscard()
    expect(gm.status.value).toBe(`Discarded ${CART}`)
    expect(rows(gm).filter((row) => row.endsWith(CART))).toEqual([])
    expect(gm.repository.value!.changedFileCount).toBe(6)
  })

  it('asks about both changes of a path git was told to forget and that is still there', async () => {
    const { source } = sampleSource({
      change: (storefront) => {
        const theme = storefront.workingTree.find((change) => change.path === THEME)!
        const forgotten: SampleWorkingTreeChange = { ...theme, status: 'D', staged: 'all', stagedHalf: { status: 'D' }, unstagedHalf: null }
        const stillThere: SampleWorkingTreeChange = { ...theme, status: 'A', untracked: true, unstagedHalf: { status: 'A' } }
        storefront.workingTree = [forgotten, stillThere]
      },
    })
    const gm = await onStorefront(source)
    gm.askDiscardFile(0)
    expect(gm.pendingDiscard.value).toMatchObject({ changes: [{ status: 'D' }, { status: 'A', untracked: true }] })
  })

  it('discards one block of the selected file', async () => {
    const gm = await onStorefront()
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    expect(gm.canDiscardSelectedRun.value).toBe(true)
    const before = runCount(gm.activeHunks.value)
    gm.askDiscardRun(0, changeRuns(gm.activeHunks.value[0]!)[0]!)
    expect(gm.pendingDiscard.value).toMatchObject({ kind: 'run', path: CART })
    await gm.confirmDiscard()
    expect(gm.status.value).toBe(`Discarded a block of ${CART}`)
    expect(runCount(gm.activeHunks.value)).toBe(before - 1)
  })

  it('discards everything but a submodule, and then says there is nothing left to', async () => {
    const gm = await onStorefront()
    gm.askDiscardAll()
    expect(gm.pendingDiscard.value).toMatchObject({ kind: 'files', all: true })
    await gm.confirmDiscard()
    expect(rows(gm)).toEqual(['- vendor/design-tokens'])
    gm.askDiscardAll()
    expect(gm.pendingDiscard.value).toBeNull()
    expect(gm.status.value).toBe(NOTHING_TO_DISCARD_ALL)
  })

  it('says why a submodule can’t be discarded here', async () => {
    const gm = await onStorefront()
    gm.askDiscardFile(indexOf(gm, 'unstaged', 'vendor/design-tokens'))
    expect(gm.pendingDiscard.value).toBeNull()
    expect(gm.status.value).toBe(cannotDiscardSubmodule('vendor/design-tokens'))
  })

  it('asks nothing in the middle of a merge, and says why', async () => {
    const { source } = sampleSource()
    source.getUnfinishedOperation = async () => 'merge'
    const gm = await onStorefront(source)
    await gm.selectFile(indexOf(gm, 'unstaged', CART))
    const run = changeRuns(gm.activeHunks.value[0]!)[0]!
    for (const ask of [() => gm.askDiscardFile(0), () => gm.askDiscardAll(), () => gm.askDiscardRun(0, run)]) {
      gm.status.value = ''
      ask()
      expect(gm.pendingDiscard.value).toBeNull()
      expect(gm.status.value).toBe(unfinishedReason('merge'))
    }
  })

  it('asks nothing about a row, a block or an answer there isn’t', async () => {
    const gm = await onStorefront()
    const before = gm.status.value
    gm.askDiscardFile(99)
    gm.askDiscardRun(99, { start: 0, end: 1 })
    expect(gm.pendingDiscard.value).toBeNull()
    await gm.confirmDiscard()
    gm.cancelDiscard()
    expect(gm.status.value).toBe(before)
  })

  it('says why it couldn’t, and reads again what is there', async () => {
    const { source } = sampleSource()
    const discard = source.discard.bind(source)
    source.discard = async (repoId, paths) => {
      await discard(repoId, paths)
      throw new Error('couldn’t move a.ts to the Recycle Bin: in use')
    }
    const gm = await onStorefront(source)
    gm.askDiscardFile(indexOf(gm, 'unstaged', THEME))
    await gm.confirmDiscard()
    expect(gm.toasts.value).toMatchObject([
      { kind: 'failure', message: 'Failed: couldn’t move a.ts to the Recycle Bin: in use', context: 'storefront-web' },
    ])
    expect(rows(gm)).not.toContain(`- ${THEME}`)
  })
})
