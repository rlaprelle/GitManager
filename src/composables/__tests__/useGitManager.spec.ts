import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import { expiryJobDiff, reservationConfigDiff, sampleCompareDiff, skuLookupDiff } from '@/data/sampleDiffs'
import { cloneCancelledLeavingFiles } from '@/lib/clone'
import { invertHunks } from '@/lib/diff'
import type { GitDataSource } from '@/services/GitDataSource'
import type { SampleRepository } from '@/data/sampleTypes'
import { storefrontWorkingTree } from '@/data/sampleWorkingTree'
import { DIFF_TOO_LARGE, LARGE_DIFF_LINES, diffSize } from '@/lib/largeDiff'
import { noteText, syncOf } from '@/lib/tracking'
import type { FileDiff, Hunk, StagingGroup } from '@/types/git'
import { stagingRows } from '@/lib/staging'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { HISTORY_LIMIT, KEYS_REST_MS, NO_TEXT_CHANGES, REPOSITORY_KEYS_REST_MS, useGitManager } from '../useGitManager'
import { commitDrafts } from '../commitDrafts'
import { mergeDraftKey, mergeDrafts } from '../mergeDrafts'
import { repositoryListMemory } from '../repositoryListMemory'
import { heldSource, settle } from './heldSource'
import { longRepository } from './longRepository'

function manager(source: GitDataSource = new MockGitDataSource()) {
  return useGitManager(source, { comparePaths: { ...SAMPLE_COMPARE_PATHS } })
}

/** The header's note about the checked-out branch, as it reads, with how loudly it is said. */
function headerNote(gm: ReturnType<typeof manager>) {
  const note = gm.headerSync.value
  return note && { text: noteText(note), tone: note.tone }
}

async function loadedManager(source?: GitDataSource) {
  const gm = manager(source)
  await gm.load()
  return gm
}

type Manager = Awaited<ReturnType<typeof loadedManager>>

describe('useGitManager', () => {
  let gm: Manager

  beforeEach(async () => {
    gm = await loadedManager()
  })

  describe('after loading', () => {
    it('opens the first repository on its checked-out branch, newest commit and first file', () => {
      expect(gm.loading.value).toBe(false)
      expect(gm.repository.value?.name).toBe('inventory-service')
      expect(gm.selectedBranch.value).toBe('feature/stock-reservations')
      expect(gm.commit.value?.hash).toBe('9f3a1c2')
      expect(gm.file.value?.path).toMatch(/ReservationExpiryJob\.java$/)
      expect(gm.activeHunks.value).toEqual(expiryJobDiff)
      expect(gm.status.value).toBe('Ready')
    })

    it('has the repository’s branches, history and the commit’s files', () => {
      expect(gm.branches.value.local.map((branch) => branch.name)).toContain('main')
      expect(gm.remoteBranchNames.value).toEqual(gm.branches.value.remote.map((branch) => branch.name))
      expect(gm.remoteBranchNames.value).toContain('origin/main')
      expect(gm.commits.value).toHaveLength(10)
      expect(gm.historyHasMore.value).toBe(false)
      expect(gm.files.value.map((file) => file.status)).toEqual(['A', 'M'])
    })

    it('reports how far the checked-out branch is ahead of the branch it tracks, by name', () => {
      expect(headerNote(gm)).toEqual({ text: '↑2 vs origin/feature/stock-reservations', tone: 'warning' })
    })

    it('asks for at most HISTORY_LIMIT commits and passes on whether there are more', async () => {
      const source = new MockGitDataSource()
      const limits: number[] = []
      const getHistory = source.getHistory.bind(source)
      source.getHistory = async (repoId, limit) => {
        limits.push(limit)
        return { ...(await getHistory(repoId, limit)), hasMore: true }
      }
      const capped = await loadedManager(source)
      expect(limits).toEqual([HISTORY_LIMIT])
      expect(capped.historyHasMore.value).toBe(true)
    })
  })

  describe('selection', () => {
    it('switching repository resets to its newest commit and current branch', async () => {
      await gm.selectCommit(3)
      await gm.selectRepository('pricing')
      expect(gm.repository.value?.name).toBe('pricing-api')
      expect(gm.selectedBranch.value).toBe('main')
      expect(gm.commit.value?.hash).toBe('7c1d2e0')
      expect(gm.status.value).toBe('Opened pricing-api, in C:\\dev\\pricing-api')
    })

    it('clears what was typed to find a branch when another repository opens', async () => {
      gm.branchFindText.value = 'stock'
      await gm.selectRepository('pricing')
      expect(gm.branchFindText.value).toBe('')
    })

    it('says nothing in the header for a branch that is level with origin’s branch of its name', async () => {
      await gm.selectRepository('pricing')
      expect(gm.headerSync.value).toBeNull()
    })

    it('says in the header that a new branch is local only, once it is the one checked out', async () => {
      await gm.createBranch({ name: 'topic', start: { kind: 'local', name: 'main' }, checkout: false })
      expect(headerNote(gm)).toEqual({ text: '↑2 vs origin/feature/stock-reservations', tone: 'warning' })
      await gm.checkoutBranch('topic')
      expect(headerNote(gm)).toEqual({ text: 'local only', tone: 'muted' })
    })

    it('says in the header that the branch the checked-out one tracks was deleted', async () => {
      await gm.deleteBranch({ kind: 'remote', name: 'origin/feature/stock-reservations' })
      await gm.confirmDelete(false)
      expect(headerNote(gm)).toEqual({ text: 'origin/feature/stock-reservations was deleted', tone: 'warning' })
    })

    it('selecting a local branch jumps to its tip commit', async () => {
      await gm.selectBranch('main')
      expect(gm.commit.value?.hash).toBe('c81f5a3')
      expect(gm.status.value).toBe('Selected main (tip c81f5a3)')
    })

    it('selecting a remote branch jumps to its tip commit', async () => {
      await gm.selectBranch('origin/release/2.4')
      expect(gm.commit.value?.hash).toBe('e5d9a72')
    })

    it('selecting a branch whose tip isn’t known shows the newest commit, and says the tip is unknown', async () => {
      await gm.selectCommit(3)
      await gm.selectBranch('feature/deleted-elsewhere')
      expect(gm.selectedBranch.value).toBe('feature/deleted-elsewhere')
      expect(gm.commit.value?.hash).toBe('9f3a1c2')
      expect(gm.status.value).toBe('Selected feature/deleted-elsewhere (tip unknown)')
    })

    it('ignores a repository that isn’t on the list, and a commit that isn’t in the history', async () => {
      await gm.selectCommit(1)
      const viewing = gm.status.value
      const selected = gm.commit.value?.hash

      await gm.selectRepository('no-such-repository')
      await gm.selectCommit(99)
      expect(gm.repository.value?.name).toBe('inventory-service')
      expect(gm.commit.value?.hash).toBe(selected)
      expect(gm.status.value).toBe(viewing)
    })

    it('selecting a commit resets the file selection, closes compare and loads its first file', async () => {
      await gm.selectFile(1)
      await gm.openCompare()
      await gm.selectCommit(3)
      expect(gm.selectedFileIndex.value).toBe(0)
      expect(gm.compareOpen.value).toBe(false)
      expect(gm.file.value?.path).toMatch(/SkuLookup\.java$/)
      expect(gm.activeHunks.value).toEqual(skuLookupDiff)
      expect(gm.status.value).toBe('Viewing commit 2d6e914')
    })

    it('the active diff follows the selected file', async () => {
      await gm.selectFile(1)
      expect(gm.file.value?.path).toBe('src/main/resources/application.yml')
      expect(gm.activeHunks.value).toEqual(reservationConfigDiff)
    })
  })

  describe('loading in pieces', () => {
    it('shows each area as loading until its data arrives', async () => {
      const held = heldSource()
      held.hold('getHistory', 'getCommitFiles', 'getFileDiff')
      const slow = manager(held.source)
      const loaded = slow.load()

      await settle()
      expect(slow.repository.value?.name).toBe('inventory-service')
      expect(slow.historyLoading.value).toBe(true)
      expect(slow.commits.value).toEqual([])

      await held.callsTo('getHistory')[0]!.release()
      expect(slow.historyLoading.value).toBe(false)
      expect(slow.filesLoading.value).toBe(true)

      await held.callsTo('getCommitFiles')[0]!.release()
      expect(slow.filesLoading.value).toBe(false)
      expect(slow.diffLoading.value).toBe(true)
      expect(slow.activeHunks.value).toEqual([])

      await held.callsTo('getFileDiff')[0]!.release()
      await loaded
      expect(slow.diffLoading.value).toBe(false)
      expect(slow.activeHunks.value).toEqual(expiryJobDiff)
    })

    it('ignores a repository’s history that arrives after another repository was opened', async () => {
      const held = heldSource()
      const slow = await loadedManager(held.source)
      held.hold('getHistory')
      const first = slow.selectRepository('pricing')
      const second = slow.selectRepository('storefront')
      const [pricingCall, storefrontCall] = held.callsTo('getHistory')

      await storefrontCall!.release()
      await pricingCall!.release()
      await Promise.all([first, second])
      expect(slow.repository.value?.name).toBe('storefront-web')
      expect(slow.uncommittedSelected.value).toBe(true)
    })

    it('ignores a commit’s file list that arrives after another commit was selected', async () => {
      const held = heldSource()
      const slow = await loadedManager(held.source)
      held.hold('getCommitFiles')
      const first = slow.selectCommit(1)
      const second = slow.selectCommit(3)
      const [olderCall, newerCall] = held.callsTo('getCommitFiles')

      await newerCall!.release()
      await olderCall!.release()
      await Promise.all([first, second])
      expect(slow.file.value?.path).toMatch(/SkuLookup\.java$/)
      expect(slow.activeHunks.value).toEqual(skuLookupDiff)
    })

    it('ignores a file’s diff that arrives after another file was selected', async () => {
      const held = heldSource()
      const slow = await loadedManager(held.source)
      held.hold('getFileDiff')
      const first = slow.selectFile(0)
      const second = slow.selectFile(1)
      const [olderCall, newerCall] = held.callsTo('getFileDiff')

      await newerCall!.release()
      await olderCall!.release()
      await Promise.all([first, second])
      expect(slow.activeHunks.value).toEqual(reservationConfigDiff)
    })
  })

  describe('load failures', () => {
    it('reports a failure to load repositories', async () => {
      const source = new MockGitDataSource()
      source.listRepositories = async () => {
        throw new Error('backend offline')
      }
      const failing = await loadedManager(source)
      expect(failing.loading.value).toBe(false)
      expect(failing.repository.value).toBeUndefined()
      expect(failing.status.value).toBe("Couldn’t load repositories: backend offline")
    })

    it.each([
      ['getBranches', "Couldn’t load branches: disk error"],
      ['getHistory', "Couldn’t load history: disk error"],
      ['getCommitFiles', "Couldn’t load changed files: disk error"],
      ['getFileDiff', "Couldn’t load diff: disk error"],
    ] as const)('reports a failed %s in the status bar and leaves that area empty', async (method, message) => {
      const source = new MockGitDataSource()
      source[method] = async () => {
        throw new Error('disk error')
      }
      const failing = await loadedManager(source)
      expect(failing.status.value).toBe(message)
      expect(failing.repository.value?.name).toBe('inventory-service')
      expect(failing.historyLoading.value || failing.filesLoading.value || failing.diffLoading.value).toBe(false)
      if (method === 'getBranches') expect(failing.branches.value).toEqual({ local: [], remote: [], remotes: [] })
      if (method === 'getHistory') expect(failing.commits.value).toEqual([])
      if (method === 'getCommitFiles') expect(failing.files.value).toEqual([])
      if (method === 'getFileDiff') expect(failing.activeHunks.value).toEqual([])
    })
  })

  describe('diff mode', () => {
    it('defaults to the git diff and can switch to the simple diff', () => {
      expect(gm.diffMode.value).toBe('git')
      gm.setDiffMode('simple')
      expect(gm.diffMode.value).toBe('simple')
    })

    it('is forced to simple while comparing two files, and restored afterwards', async () => {
      await gm.openCompare()
      gm.setDiffMode('git')
      expect(gm.diffMode.value).toBe('simple')
      gm.closeCompare()
      expect(gm.diffMode.value).toBe('git')
    })
  })

  describe('compare two files', () => {
    it('loads the diff between the two paths in the open repository', async () => {
      const source = new MockGitDataSource()
      const compared: unknown[][] = []
      const compareFiles = source.compareFiles.bind(source)
      source.compareFiles = (left, right) => {
        compared.push([left, right])
        return compareFiles(left, right)
      }
      const comparing = await loadedManager(source)
      await comparing.openCompare()
      expect(comparing.compareOpen.value).toBe(true)
      expect(compared).toEqual([
        [
          { kind: 'repository', repoId: 'inventory', branch: null, path: SAMPLE_COMPARE_PATHS.left },
          { kind: 'repository', repoId: 'inventory', branch: null, path: SAMPLE_COMPARE_PATHS.right },
        ],
      ])
      expect(comparing.activeHunks.value).toEqual(sampleCompareDiff)
      expect(comparing.diffMessage.value).toBeNull()
      expect(comparing.status.value).toBe('Comparing two files')
    })

    it('swapping the paths reverses the diff', async () => {
      await gm.openCompare()
      await gm.swapComparePaths()
      expect(gm.leftPath.value).toBe(SAMPLE_COMPARE_PATHS.right)
      expect(gm.rightPath.value).toBe(SAMPLE_COMPARE_PATHS.left)
      expect(gm.activeHunks.value).toEqual(invertHunks(sampleCompareDiff))
    })

    it('closing returns to the selected commit and its diff', async () => {
      await gm.openCompare()
      gm.closeCompare()
      expect(gm.status.value).toBe('Viewing commit 9f3a1c2')
      expect(gm.activeHunks.value).toEqual(expiryJobDiff)
    })

    it('closing with no commit to return to just closes it', async () => {
      const source = new MockGitDataSource()
      source.getHistory = async () => ({ commits: [], hasMore: false })
      const empty = await loadedManager(source)
      await empty.openCompare()
      empty.closeCompare()
      expect(empty.compareOpen.value).toBe(false)
      expect(empty.status.value).toBe('Comparing two files')
    })

    it('reports a failed comparison in the status bar', async () => {
      const source = new MockGitDataSource()
      source.compareFiles = async () => {
        throw new Error('file not found')
      }
      const failing = await loadedManager(source)
      await failing.openCompare()
      expect(failing.status.value).toBe("Couldn’t compare files: file not found")
      expect(failing.activeHunks.value).toEqual([])
    })

    it('waits for both paths before comparing', async () => {
      const source = new MockGitDataSource()
      let compared = 0
      source.compareFiles = async () => {
        compared++
        return []
      }
      const empty = useGitManager(source, { comparePaths: { left: '', right: '' } })
      await empty.load()
      await empty.openCompare()
      await empty.setLeftPath('a.yml')
      expect(compared).toBe(0)
      expect(empty.status.value).toBe('Comparing two files')
      await empty.setRightPath('b.yml')
      expect(compared).toBe(1)
    })
  })

  it('shows full commit hashes shortened to seven characters in its messages', async () => {
    const source = new MockGitDataSource()
    const getHistory = source.getHistory.bind(source)
    source.getHistory = async (repoId, limit) => {
      const page = await getHistory(repoId, limit)
      return { ...page, commits: page.commits.map((commit) => ({ ...commit, hash: commit.hash.padEnd(40, '0') })) }
    }
    source.getCommitFiles = async () => []
    const getCommitDetails = source.getCommitDetails.bind(source)
    source.getCommitDetails = async (repoId, hash) => getCommitDetails(repoId, hash.slice(0, 7))
    const full = await loadedManager(source)
    await full.selectCommit(1)
    expect(full.status.value).toBe('Viewing commit 4e7b0d9')
  })

  describe('the history pane message', () => {
    it('is empty once the history has commits', () => {
      expect(gm.historyMessage.value).toBeNull()
    })

    it('says the history is loading, failed, or has no commits yet', async () => {
      const held = heldSource()
      held.hold('getHistory')
      const slow = manager(held.source)
      const loaded = slow.load()
      await settle()
      expect(slow.historyMessage.value).toBe('Loading history…')
      await held.callsTo('getHistory')[0]!.fail(new Error('Folder not found'))
      await loaded
      expect(slow.historyMessage.value).toBe('Couldn’t load history')

      const source = new MockGitDataSource()
      source.getHistory = async () => ({ commits: [], hasMore: false })
      expect((await loadedManager(source)).historyMessage.value).toBe('No commits yet')
    })
  })

  describe('the diff area message', () => {
    /** The mock, except that every file diff answers with this. */
    function diffAnswering(answer: () => Promise<Hunk[]>) {
      const source = new MockGitDataSource()
      source.getFileDiff = answer
      return source
    }

    it('is empty while the diff has lines', () => {
      expect(gm.diffMessage.value).toBeNull()
    })

    it('says a changed file has no text changes to show (binary, empty, or moved without edits)', async () => {
      const blank = await loadedManager(diffAnswering(async () => []))
      expect(blank.diffMessage.value).toBe(NO_TEXT_CHANGES)
    })

    it('says the diff couldn’t load, rather than that nothing changed', async () => {
      const failing = await loadedManager(
        diffAnswering(async () => {
          throw new Error('disk error')
        }),
      )
      expect(failing.diffMessage.value).toBe('Couldn’t load this diff')
    })

    it('says nothing while the diff loads', async () => {
      const held = heldSource(diffAnswering(async () => []))
      held.hold('getFileDiff')
      const slow = manager(held.source)
      const loaded = slow.load()
      await settle()
      expect(slow.diffMessage.value).toBeNull()
      await held.callsTo('getFileDiff')[0]!.release()
      await loaded
      expect(slow.diffMessage.value).toBe(NO_TEXT_CHANGES)
    })

    it('says two compared files are the same, or couldn’t be compared', async () => {
      const source = new MockGitDataSource()
      source.compareFiles = async () => []
      const same = await loadedManager(source)
      await same.openCompare()
      expect(same.diffMessage.value).toBe('The two files are the same')

      source.compareFiles = async () => {
        throw new Error('file not found')
      }
      await same.setRightPath('missing.yml')
      expect(same.diffMessage.value).toBe('Couldn’t compare these files')
    })

    it('says nothing in compare until both paths are filled in', async () => {
      const empty = useGitManager(new MockGitDataSource(), { comparePaths: { left: '', right: '' } })
      await empty.load()
      await empty.openCompare()
      expect(empty.diffMessage.value).toBeNull()
    })
  })

  describe('a diff too large to draw at once', () => {
    /** A diff of one new file of `count` lines: large past LARGE_DIFF_LINES. */
    function addedLines(count: number): Hunk[] {
      return [{ oldStart: 0, newStart: 1, context: '', lines: Array.from({ length: count }, (_, i) => `+line ${i}`) }]
    }

    const LARGE = addedLines(LARGE_DIFF_LINES + 1)

    /** The mock, except that every file diff and comparison answers with `hunks`. */
    function answering(hunks: Hunk[]) {
      const source = new MockGitDataSource()
      source.getFileDiff = async () => structuredClone(hunks)
      source.compareFiles = async () => structuredClone(hunks)
      return source
    }

    it('is summarised, with its lines added and removed and its size', async () => {
      const large = await loadedManager(answering(LARGE))
      expect(large.largeDiff.value).toEqual(diffSize(LARGE))
      expect(large.diffMessage.value).toBeNull()
    })

    it('leaves a diff within the limits to be drawn', async () => {
      const small = await loadedManager(answering(addedLines(LARGE_DIFF_LINES)))
      expect(small.largeDiff.value).toBeNull()
    })

    it('is drawn whole once the user asks', async () => {
      const large = await loadedManager(answering(LARGE))
      large.showLargeDiff()
      expect(large.largeDiff.value).toBeNull()
      expect(large.activeHunks.value).toEqual(LARGE)
    })

    it('is summarised again for the next file or commit', async () => {
      const large = await loadedManager(answering(LARGE))
      large.showLargeDiff()
      await large.selectFile(1)
      expect(large.largeDiff.value).not.toBeNull()

      large.showLargeDiff()
      await large.selectCommit(1)
      expect(large.largeDiff.value).not.toBeNull()
    })

    it('stays drawn when the window comes back and the comparison is read again', async () => {
      const large = await loadedManager(answering(LARGE))
      await large.openCompare()
      expect(large.largeDiff.value).not.toBeNull()
      large.showLargeDiff()
      await large.refresh()
      expect(large.largeDiff.value).toBeNull()
    })

    it('keeps a comparison summarised after a commit’s diff was shown whole, and the other way round', async () => {
      const large = await loadedManager(answering(LARGE))
      large.showLargeDiff()
      await large.openCompare()
      expect(large.largeDiff.value).not.toBeNull()

      large.showLargeDiff()
      await large.setRightPath('other.yml')
      expect(large.largeDiff.value).not.toBeNull()

      large.closeCompare()
      expect(large.largeDiff.value).toBeNull()
    })

    it('is not summarised while it loads', async () => {
      const held = heldSource(answering(LARGE))
      held.hold('getFileDiff')
      const slow = manager(held.source)
      const loaded = slow.load()
      await settle()
      expect(slow.largeDiff.value).toBeNull()
      await held.callsTo('getFileDiff')[0]!.release()
      await loaded
      expect(slow.largeDiff.value).not.toBeNull()
    })
  })

  describe('a diff larger than git’s output may be', () => {
    function tooLarge(): Promise<Hunk[]> {
      return Promise.reject(new Error(DIFF_TOO_LARGE))
    }

    it('says so in the diff area and the status bar, without a toast', async () => {
      const source = new MockGitDataSource()
      source.getFileDiff = tooLarge
      const large = await loadedManager(source)
      expect(large.diffMessage.value).toBe(DIFF_TOO_LARGE)
      expect(large.largeDiff.value).toBeNull()
      expect(large.status.value).toBe(DIFF_TOO_LARGE)
      expect(large.toasts.value).toEqual([])
    })

    it('says so for a comparison too', async () => {
      const source = new MockGitDataSource()
      source.compareFiles = tooLarge
      const large = await loadedManager(source)
      await large.openCompare()
      expect(large.diffMessage.value).toBe(DIFF_TOO_LARGE)
      expect(large.status.value).toBe(DIFF_TOO_LARGE)
      expect(large.toasts.value).toEqual([])
    })

    it('says the next diff that fails for another reason couldn’t load', async () => {
      const source = new MockGitDataSource()
      source.getFileDiff = tooLarge
      const large = await loadedManager(source)
      source.getFileDiff = () => Promise.reject(new Error('disk error'))
      await large.selectFile(1)
      expect(large.diffMessage.value).toBe('Couldn’t load this diff')
    })
  })

  describe('showing more history', () => {
    it('shows the next page on request, keeping the selected commit', async () => {
      const gm = await loadedManager(new MockGitDataSource([longRepository('long', 450)]))
      expect(gm.commits.value).toHaveLength(HISTORY_LIMIT)
      expect(gm.historyHasMore.value).toBe(true)
      await gm.selectCommit(5)

      await gm.showMoreHistory()
      expect(gm.commits.value).toHaveLength(2 * HISTORY_LIMIT)
      expect(gm.commit.value?.hash).toBe('c444')
      await gm.showMoreHistory()
      expect(gm.commits.value).toHaveLength(450)
      expect(gm.historyHasMore.value).toBe(false)
    })

    it('keeps the rows on screen while the next page loads, and says it is loading', async () => {
      const held = heldSource(new MockGitDataSource([longRepository('long', 450)]))
      const gm = await loadedManager(held.source)
      held.hold('getHistory')
      const more = gm.showMoreHistory()
      await settle()
      expect(gm.loadingMoreHistory.value).toBe(true)
      expect(gm.historyMessage.value).toBeNull()
      expect(gm.commits.value).toHaveLength(HISTORY_LIMIT)
      await held.callsTo('getHistory')[0]!.release()
      await more
      expect(gm.loadingMoreHistory.value).toBe(false)
    })

    it('asks once for the next page, however often it is asked while that page loads', async () => {
      const held = heldSource(new MockGitDataSource([longRepository('long', 450)]))
      const gm = await loadedManager(held.source)
      held.hold('getHistory')
      const more = gm.showMoreHistory()
      await settle()
      await gm.showMoreHistory()
      expect(held.callsTo('getHistory')).toHaveLength(1)
      await held.callsTo('getHistory')[0]!.release()
      await more
      expect(gm.commits.value).toHaveLength(2 * HISTORY_LIMIT)
    })

    it('asks for nothing more once the whole history is shown', async () => {
      const source = new MockGitDataSource([longRepository('short', 250)])
      const limits: number[] = []
      const getHistory = source.getHistory.bind(source)
      source.getHistory = async (repoId, limit) => (limits.push(limit), getHistory(repoId, limit))
      const gm = await loadedManager(source)
      await gm.showMoreHistory()
      expect(gm.historyHasMore.value).toBe(false)
      await gm.showMoreHistory()
      expect(limits).toEqual([HISTORY_LIMIT, 2 * HISTORY_LIMIT])
      expect(gm.commits.value).toHaveLength(250)
    })

    it('keeps the longer history through a refresh, and starts again at one page for another repository', async () => {
      const gm = await loadedManager(new MockGitDataSource([longRepository('long', 450), longRepository('other', 450)]))
      await gm.showMoreHistory()
      await gm.refresh()
      expect(gm.commits.value).toHaveLength(2 * HISTORY_LIMIT)
      await gm.selectRepository('other')
      expect(gm.commits.value).toHaveLength(HISTORY_LIMIT)
    })
  })

  describe('refreshing after changes made outside the app', () => {
    it('opens the tip of a branch the user picked while the history was still loading', async () => {
      const held = heldSource()
      const opening = manager(held.source)
      held.hold('getHistory')
      const loading = opening.load()
      await settle()
      // Branches are on screen; the history isn't yet.
      await opening.selectBranch('main')

      await held.callsTo('getHistory')[0]!.release()
      await loading
      expect(opening.selectedBranch.value).toBe('main')
      expect(opening.commit.value?.hash).toBe('c81f5a3')
      expect(opening.files.value).not.toEqual([])
    })

    it('keeps a branch the user picked while the refresh was still reading', async () => {
      const held = heldSource()
      const refreshing = await loadedManager(held.source)
      held.hold('getHistory')
      const refresh = refreshing.refresh()
      await settle()
      // The window regained focus, and the user clicks a branch before git answers.
      await refreshing.selectBranch('main')
      expect(refreshing.commit.value?.hash).toBe('c81f5a3')

      await held.callsTo('getHistory')[0]!.release()
      await refresh
      expect(refreshing.selectedBranch.value).toBe('main')
      expect(refreshing.commit.value?.hash).toBe('c81f5a3')
    })

    /** A mock over its own copy of the sample data, which the test can change "outside the app". */
    function changeableSource() {
      const repositories = structuredClone(sampleRepositories)
      return { source: new MockGitDataSource(repositories), inventory: repositories[0]! }
    }

    const newCommit = (hash: string, parent: string) => ({
      hash,
      parents: [parent],
      message: 'Made outside the app',
      author: 'You',
      date: new Date().toISOString(),
      refs: [],
      files: [{ path: 'NOTES.md', status: 'A' as const, hunks: [{ oldStart: 0, newStart: 1, context: '', lines: ['+hi'] }] }],
    })

    it('shows a new commit and keeps the selected one selected', async () => {
      const { source, inventory } = changeableSource()
      const gm = await loadedManager(source)
      await gm.selectCommit(3)
      inventory.commits.unshift(newCommit('aaaa111', '9f3a1c2'))

      await gm.refresh()
      expect(gm.commits.value[0]!.hash).toBe('aaaa111')
      expect(gm.commit.value?.hash).toBe('2d6e914')
      expect(gm.activeHunks.value).toEqual(skuLookupDiff)
    })

    it('opens the newest commit when the selected one no longer exists (amended or rebased)', async () => {
      const { source, inventory } = changeableSource()
      const gm = await loadedManager(source)
      inventory.commits[0] = { ...newCommit('bbbb222', '4e7b0d9'), message: 'Add reservation expiry job (amended)' }

      await gm.refresh()
      expect(gm.commit.value?.hash).toBe('bbbb222')
      expect(gm.files.value.map((file) => file.path)).toEqual(['NOTES.md'])
    })

    it('updates the repository list: changed files and the checked-out branch', async () => {
      const { source, inventory } = changeableSource()
      const gm = await loadedManager(source)
      inventory.workingTree = structuredClone(storefrontWorkingTree.slice(0, 2))
      inventory.currentBranch = 'main'

      await gm.refresh()
      expect(gm.repository.value?.changedFileCount).toBe(2)
      expect(gm.headLabel.value).toBe('main')
    })

    it('keeps the history on screen while it reloads, instead of showing "Loading history…"', async () => {
      const held = heldSource()
      const gm = await loadedManager(held.source)
      held.hold('getHistory')
      const refreshed = gm.refresh()
      await settle()
      expect(gm.historyMessage.value).toBeNull()
      expect(gm.commits.value).toHaveLength(10)
      await held.callsTo('getHistory')[0]!.release()
      await refreshed
    })

    it('opens the first repository when the open one has gone from the list', async () => {
      const source = new MockGitDataSource()
      const gm = await loadedManager(source)
      await source.removeRepository('inventory')
      await gm.refresh()
      expect(gm.repository.value?.name).toBe('build-tools')
    })

    it('says so when asked (F5), and stays quiet otherwise', async () => {
      await gm.refresh()
      expect(gm.status.value).toBe('Ready')
      await gm.refresh({ announce: true })
      expect(gm.status.value).toBe('Refreshed inventory-service')
    })

    it('reports a refresh that fails', async () => {
      const source = new MockGitDataSource()
      const gm = await loadedManager(source)
      source.listRepositories = async () => {
        throw new Error('disk asleep')
      }
      await gm.refresh()
      expect(gm.status.value).toBe('Couldn’t refresh: disk asleep')
      expect(gm.repository.value?.name).toBe('inventory-service')
    })

    it('re-reads the compared files, and keeps compare open', async () => {
      const source = new MockGitDataSource()
      const gm = await loadedManager(source)
      await gm.openCompare()
      const edited = [{ oldStart: 1, newStart: 1, context: '', lines: ['-old', '+edited outside the app'] }]
      source.compareFiles = async () => edited

      await gm.refresh()
      expect(gm.compareOpen.value).toBe(true)
      expect(gm.activeHunks.value).toEqual(edited)
    })

    it('keeps compare open when the selected commit has gone, and shows the newest commit behind it', async () => {
      const { source, inventory } = changeableSource()
      const gm = await loadedManager(source)
      await gm.openCompare()
      inventory.commits[0] = { ...newCommit('bbbb222', '4e7b0d9'), message: 'Amended while comparing' }

      await gm.refresh()
      expect(gm.compareOpen.value).toBe(true)
      expect(gm.activeHunks.value).toEqual(sampleCompareDiff)
      gm.closeCompare()
      expect(gm.commit.value?.hash).toBe('bbbb222')
      expect(gm.files.value.map((file) => file.path)).toEqual(['NOTES.md'])
    })

    it('tries the changed files again when they failed to load', async () => {
      const source = new MockGitDataSource()
      const getCommitFiles = source.getCommitFiles.bind(source)
      source.getCommitFiles = async () => {
        throw new Error('disk busy')
      }
      const gm = await loadedManager(source)
      expect(gm.files.value).toEqual([])

      source.getCommitFiles = getCommitFiles
      await gm.refresh()
      expect(gm.files.value).toHaveLength(2)
      expect(gm.activeHunks.value).toEqual(expiryJobDiff)
    })

    it('tries the diff again when it failed to load', async () => {
      const source = new MockGitDataSource()
      const getFileDiff = source.getFileDiff.bind(source)
      source.getFileDiff = async () => {
        throw new Error('disk busy')
      }
      const gm = await loadedManager(source)
      expect(gm.activeHunks.value).toEqual([])

      source.getFileDiff = getFileDiff
      await gm.refresh()
      expect(gm.activeHunks.value).toEqual(expiryJobDiff)
    })

    it('waits for a repository to finish opening, so a branch picked meanwhile still opens', async () => {
      const held = heldSource()
      const opening = manager(held.source)
      held.hold('getHistory')
      const loading = opening.load()
      await settle()
      await opening.selectBranch('main')
      // The window regains focus before git has answered.
      const refreshing = opening.refresh()
      await settle()

      for (const call of held.callsTo('getHistory')) await call.release()
      await Promise.all([loading, refreshing])
      expect(opening.commit.value?.hash).toBe('c81f5a3')
    })

    it('runs one refresh at a time', async () => {
      const held = heldSource()
      const gm = await loadedManager(held.source)
      held.hold('listRepositories')
      const first = gm.refresh()
      const second = gm.refresh()
      await settle()
      expect(held.callsTo('listRepositories')).toHaveLength(1)
      await held.callsTo('listRepositories')[0]!.release()
      await Promise.all([first, second])
    })
  })

  describe('adding and removing repositories', () => {
    /** The mock, except that adding returns this repository (as the desktop app's folder picker would). */
    function addingSource(addedId: string, message: string) {
      const source = new MockGitDataSource()
      source.addRepository = async () => {
        const repository = (await source.listRepositories()).find((repo) => repo.id === addedId)!
        return { repository, listed: [repository], message }
      }
      return source
    }

    /** What the list has at first: the samples and their worktrees. */
    const LISTED = sampleRepositories.flatMap((repo) => [repo, ...(repo.worktrees ?? [])]).length

    it('searches a folder in no repository, and adds what was found after a refresh already running', async () => {
      const held = heldSource(new MockGitDataSource(undefined, 0))
      const adding = await loadedManager(held.source)
      await adding.addRepository()
      await vi.waitFor(() => expect(adding.folderSearch.value?.state).toBe('finished'))
      expect(adding.folderSearch.value).toMatchObject({ folder: 'C:\\dev' })
      expect(adding.operationRunning.value).toBe(false)

      held.hold('listRepositories')
      const refreshing = adding.refresh()
      const added = adding.addTickedRepositories()
      await settle()
      expect(adding.runningOperation.value).toBe('addRepositories')
      expect(adding.repositories.value).toHaveLength(LISTED)
      await held.callsTo('listRepositories')[0]!.release()
      await Promise.all([refreshing, added])
      expect(adding.runningOperation.value).toBeNull()
      // The twelve, and the worktree one of them has.
      expect(adding.repositories.value).toHaveLength(LISTED + 13)
      expect(adding.repository.value?.name).toBe('inventory-service')
      expect(adding.status.value).toBe('Added 12 repositories')
    })

    it('keeps a removed repository off the list when a refresh read the list before', async () => {
      const source = new MockGitDataSource()
      const gm = await loadedManager(source)
      const readBefore = await source.listRepositories()
      let answer = () => {}
      vi.spyOn(source, 'listRepositories').mockReturnValueOnce(new Promise((resolve) => (answer = () => resolve(readBefore))))
      const refreshing = gm.refresh()
      await gm.removeRepository('pricing')
      answer()
      await refreshing
      expect(gm.repositories.value.map((repo) => repo.id)).not.toContain('pricing')
    })

    it('keeps a repository added, and one removed off the list, while a refresh read the list before', async () => {
      const inner = new MockGitDataSource()
      const everything = await inner.listRepositories()
      const newone = { ...everything[4]!, id: 'newone', name: 'newone' }
      inner.addRepository = async () => ({ repository: newone, listed: [newone], message: 'Added newone' })
      const held = heldSource(inner)
      const gm = await loadedManager(held.source)
      const getBranches = inner.getBranches.bind(inner)
      inner.getBranches = (id) => getBranches(id === 'newone' ? 'dotfiles' : id)
      const getHistory = inner.getHistory.bind(inner)
      inner.getHistory = (id, limit) => getHistory(id === 'newone' ? 'dotfiles' : id, limit)

      held.hold('listRepositories')
      const refreshing = gm.refresh()
      await settle()
      await gm.addRepository()
      await gm.removeRepository('pricing')
      const ids = () => gm.repositories.value.map((repo) => repo.id)
      expect(ids()).toContain('newone')

      inner.listRepositories = async () => [...everything.filter((repo) => repo.id !== 'pricing'), { ...everything[4]!, id: 'newone', name: 'newone' }]
      // The list as it was before either; the app asks again instead of showing it.
      await held.callsTo('listRepositories')[0]!.release()
      await settle()
      expect(held.callsTo('listRepositories')).toHaveLength(2)
      expect(ids()).toContain('newone')
      expect(ids()).not.toContain('pricing')
      expect(gm.repository.value?.id).toBe('newone')
      await held.callsTo('listRepositories')[1]!.release()
      await refreshing
      expect(gm.repository.value?.id).toBe('newone')
      expect(ids()).not.toContain('pricing')
    })

    it('takes what is ticked as Add is pressed, not once a refresh has ended, and can’t be cancelled meanwhile', async () => {
      const held = heldSource(new MockGitDataSource(undefined, 0))
      const adding = await loadedManager(held.source)
      await adding.addRepository()
      await vi.waitFor(() => expect(adding.folderSearch.value?.state).toBe('finished'))
      held.hold('listRepositories')
      const refreshing = adding.refresh()
      const added = adding.addTickedRepositories()
      expect(adding.folderSearch.value).toMatchObject({ adding: true })
      adding.untickAllFound()
      await adding.closeFolderSearch()
      expect(adding.folderSearch.value).not.toBeNull()
      await held.callsTo('listRepositories')[0]!.release()
      await Promise.all([refreshing, added])
      expect(adding.status.value).toBe('Added 12 repositories')
    })

    it('opens the first one added from a folder when none is open, though another is first by name', async () => {
      const source = new MockGitDataSource([], 0)
      const samples = await new MockGitDataSource().listRepositories()
      source.addFoundRepositories = async () => samples.filter((repo) => ['pricing', 'storefront'].includes(repo.id)).reverse()
      source.getHistory = async () => ({ commits: [], graph: [], hasMore: false }) as never
      const adding = await loadedManager(source)
      await adding.addRepository()
      await vi.waitFor(() => expect(adding.folderSearch.value?.state).toBe('finished'))
      await adding.addTickedRepositories()
      expect(adding.arrangedRepositories.value[0]?.id).toBe('pricing')
      expect(adding.repository.value?.id).toBe('storefront')
    })

    it('opens the first repository added from a folder when none is open', async () => {
      const adding = await loadedManager(new MockGitDataSource([], 0))
      await adding.addRepository()
      await vi.waitFor(() => expect(adding.folderSearch.value?.state).toBe('finished'))
      await adding.addTickedRepositories()
      expect(adding.repository.value?.name).toBe('api-gateway')
      expect(adding.commits.value.length).toBeGreaterThan(0)
      expect(adding.status.value).toBe('Added 12 repositories')
    })

    it('adds nothing from a folder while another operation runs', async () => {
      const held = heldSource(new MockGitDataSource(undefined, 0))
      const adding = await loadedManager(held.source)
      await adding.addRepository()
      await vi.waitFor(() => expect(adding.folderSearch.value?.state).toBe('finished'))
      held.hold('fetch')
      const fetching = adding.fetchRemote()
      await settle()
      await adding.addTickedRepositories()
      expect(adding.repositories.value).toHaveLength(LISTED)
      expect(adding.folderSearch.value).not.toBeNull()
      await held.callsTo('fetch')[0]!.release()
      await fetching
    })

    it('opens a repository that was already listed when it is added again', async () => {
      const adding = await loadedManager(addingSource('storefront', 'storefront-web is already in the list'))
      await adding.addRepository()
      expect(adding.repositories.value).toHaveLength(LISTED)
      expect(adding.repository.value?.name).toBe('storefront-web')
      expect(adding.uncommittedSelected.value).toBe(true)
      expect(adding.status.value).toBe('storefront-web is already in the list')
    })

    it('adds a new repository to the list and opens it', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      source.listRepositories = async () => (await listRepositories()).filter((repo) => repo.id !== 'dotfiles')
      source.addRepository = async () => {
        const repository = (await listRepositories()).find((repo) => repo.id === 'dotfiles')!
        return { repository, listed: [repository], message: 'Added dotfiles' }
      }
      const adding = await loadedManager(source)
      await adding.addRepository()
      expect(adding.arrangedRepositories.value.map((repo) => repo.id)).toEqual(['buildtools', 'buildtools-gradle', 'buildtools-old', 'buildtools-release', 'dotfiles', 'inventory', 'pricing', 'storefront', 'support', 'tokens', 'warehouse'])
      expect(adding.repository.value?.name).toBe('dotfiles')
      expect(adding.status.value).toBe('Added dotfiles')
    })

    it('lists a repository with its worktrees, and opens the worktree whose folder was added', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      source.listRepositories = async () => (await listRepositories()).filter((repo) => repo.id !== 'dotfiles' && repo.id !== 'tokens')
      source.addRepository = async () => {
        const all = await listRepositories()
        const main = all.find((repo) => repo.id === 'dotfiles')!
        const worktree = { ...all.find((repo) => repo.id === 'tokens')!, worktreeOf: 'dotfiles' }
        return { repository: worktree, listed: [main, worktree], message: 'Added dotfiles' }
      }
      const adding = await loadedManager(source)
      await adding.addRepository()
      expect(adding.repositories.value.slice(-2).map(({ id, worktreeOf }) => [id, worktreeOf])).toEqual([
        ['dotfiles', null],
        ['tokens', 'dotfiles'],
      ])
      expect(adding.repository.value?.id).toBe('tokens')
      expect(adding.status.value).toBe('Added dotfiles')
    })

    it('puts a repository added in the place of the row its folder had', async () => {
      const source = new MockGitDataSource()
      const [first] = await source.listRepositories()
      const listRepositories = source.listRepositories.bind(source)
      const [worktree, own] = [{ ...first!, id: 'folder-1', worktreeOf: 'storefront' }, first!]
      source.listRepositories = async () => (await listRepositories()).map((repo) => (repo.id === own.id ? worktree : repo))
      const adding = await loadedManager(source)
      expect(adding.repositories.value.map(({ id }) => id)).toContain('folder-1')
      source.addRepository = async () => ({ repository: own, listed: [own], message: 'Added it' })
      await adding.addRepository()
      expect(adding.repositories.value.filter(({ path }) => path === own.path).map(({ id }) => id)).toEqual([own.id])
      expect(adding.repository.value?.id).toBe(own.id)
    })

    it('puts it in the place of that row though git writes the folder in other capitals', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      const own = (await listRepositories())[0]!
      const worktree = { ...own, id: 'folder-1', path: own.path.toUpperCase(), worktreeOf: 'buildtools' }
      source.listRepositories = async () => (await listRepositories()).map((repo) => (repo.id === own.id ? worktree : repo))
      const adding = await loadedManager(source)
      source.addRepository = async () => ({ repository: own, listed: [own], message: 'Added it' })
      await adding.addRepository()
      expect(adding.repositories.value.map(({ id }) => id)).toContain(own.id)
      expect(adding.repositories.value.map(({ id }) => id)).not.toContain('folder-1')
    })

    it('shows a repository on the list as it is now when it is added again, in its own place', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      const all = await listRepositories()
      const now = all.find((repo) => repo.id === 'dotfiles')!
      const broken = { ...now, currentBranch: null, problem: 'Folder not found' }
      source.listRepositories = async () => (await listRepositories()).map((repo) => (repo.id === now.id ? broken : repo))
      const adding = await loadedManager(source)
      source.addRepository = async () => ({ repository: now, listed: [now], message: 'Already on the list' })
      await adding.addRepository()
      expect(adding.repositories.value.find(({ id }) => id === now.id)).toMatchObject({ problem: null, currentBranch: now.currentBranch })
      expect(adding.repositories.value.map(({ id }) => id)).toEqual(all.map(({ id }) => id))
    })

    it('keeps it so though a refresh was reading the list, from before, meanwhile', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      const now = (await listRepositories()).find((repo) => repo.id === 'dotfiles')!
      const asBroken = async () =>
        (await listRepositories()).map((repo) => (repo.id === now.id ? { ...repo, problem: 'Folder not found' } : repo))
      source.listRepositories = asBroken
      const adding = await loadedManager(source)
      let answer = () => {}
      const held = new Promise<void>((resolve) => (answer = resolve))
      source.listRepositories = async () => {
        source.listRepositories = listRepositories
        const before = await asBroken()
        await held
        return before
      }
      const refreshed = adding.refresh()
      source.addRepository = async () => ({ repository: now, listed: [now], message: 'Already on the list' })
      const added = adding.addRepository()
      await new Promise((resolve) => setTimeout(resolve))
      answer()
      await Promise.all([refreshed, added])
      expect(adding.repositories.value.find(({ id }) => id === now.id)?.problem).toBeNull()
    })

    it('puts a worktree that stood alone under the repository added with it', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      const all = await listRepositories()
      const own = all.find((repo) => repo.id === 'buildtools')!
      source.listRepositories = async () =>
        (await listRepositories()).filter((repo) => repo.id !== own.id).map((repo) => ({ ...repo, worktreeOf: null }))
      const adding = await loadedManager(source)
      source.addRepository = async () => ({ repository: own, listed: all.filter((repo) => repo.id.startsWith('buildtools')), message: 'Added it' })
      await adding.addRepository()
      expect(adding.repositories.value.filter(({ worktreeOf }) => worktreeOf === own.id)).toHaveLength(3)
      expect(adding.repositoryRows.value.filter(({ repository }) => repository.id.startsWith('buildtools')).map(({ worktreeCount }) => worktreeCount)).toEqual([3])
    })

    it('leaves everything as it was when the user cancels', async () => {
      const source = new MockGitDataSource()
      source.addRepository = async () => ({ repository: null, listed: [], message: '' })
      const adding = await loadedManager(source)
      await adding.addRepository()
      expect(adding.status.value).toBe('Ready')
      expect(adding.repository.value?.name).toBe('inventory-service')
    })

    it('reports a folder that could not be added', async () => {
      const source = new MockGitDataSource()
      source.addRepository = async () => {
        throw new Error('C:\\temp isn’t inside a git repository')
      }
      const adding = await loadedManager(source)
      await adding.addRepository()
      expect(adding.status.value).toBe('Failed: C:\\temp isn’t inside a git repository')
    })

    it('keeps a repository on the list when it couldn’t be removed, and says why, naming it', async () => {
      const source = new MockGitDataSource()
      source.removeRepository = async () => {
        throw new Error('the repository list couldn’t be saved')
      }
      const failing = await loadedManager(source)
      await failing.removeRepository('pricing')
      expect(failing.repositories.value.map((repo) => repo.id)).toContain('pricing')
      expect(failing.status.value).toBe('Failed: the repository list couldn’t be saved')
      expect(failing.toasts.value.map((toast) => toast.context)).toEqual(['pricing-api'])
    })

    it('removing another repository keeps the open one', async () => {
      await gm.removeRepository('pricing')
      expect(gm.repositories.value.map((repo) => repo.id)).not.toContain('pricing')
      expect(gm.repository.value?.name).toBe('inventory-service')
      expect(gm.status.value).toBe('Removed pricing-api from the list')
    })

    it('removing the open repository opens the first one left in the list', async () => {
      await gm.removeRepository('inventory')
      expect(gm.repository.value?.name).toBe('build-tools')
      expect(gm.commit.value?.hash).toBe(gm.commits.value[0]!.hash)
    })

    it('removing a repository takes its worktrees with it, and opens another when one of them was open', async () => {
      await gm.selectRepository('buildtools-gradle')
      await gm.removeRepository('buildtools')
      expect(gm.repositories.value.filter(({ id }) => id.startsWith('buildtools'))).toEqual([])
      expect(gm.repository.value?.id).toBe('dotfiles')
      expect(gm.commits.value).not.toHaveLength(0)
    })

    it('removing a repository forgets what was kept for each of its worktrees, and for no other', async () => {
      const kept = ['buildtools', 'buildtools-gradle', 'buildtools-release', 'pricing']
      const [commits, merges, list] = [commitDrafts(), mergeDrafts(), repositoryListMemory()]
      for (const id of kept) {
        commits.save(id, { summary: `For ${id}`, description: '' })
        localStorage.setItem(mergeDraftKey(id), 'a merge being resolved')
        list.opened(id)
      }
      const removing = useGitManager(new MockGitDataSource(), { comparePaths: { ...SAMPLE_COMPARE_PATHS }, commitDrafts: commits, mergeDrafts: merges, repositoryListMemory: list })
      await removing.load()
      await removing.removeRepository('buildtools')
      expect(kept.filter((id) => commits.load(id).summary !== '')).toEqual(['pricing'])
      expect(kept.filter((id) => localStorage.getItem(mergeDraftKey(id)) !== null)).toEqual(['pricing'])
      expect(kept.filter((id) => id in list.record.value.openedAt)).toEqual(['pricing'])
    })

    it('leaves the repository opened while one is being removed alone', async () => {
      const held = heldSource()
      const removing = await loadedManager(held.source)
      held.hold('removeRepository')
      const removed = removing.removeRepository('inventory')
      await settle()
      await removing.selectRepository('pricing')
      await removing.selectCommit(2)
      await held.callsTo('removeRepository')[0]!.release()
      await removed
      expect(removing.repository.value?.id).toBe('pricing')
      expect(removing.selectedCommitIndex.value).toBe(2)
    })

    it('a refresh that finds the open worktree gone opens its repository, not the first one', async () => {
      const source = new MockGitDataSource()
      const refreshed = await loadedManager(source)
      refreshed.togglePinnedRepository('pricing')
      await refreshed.selectRepository('buildtools-gradle')
      const listRepositories = source.listRepositories.bind(source)
      source.listRepositories = async () => (await listRepositories()).filter((repo) => repo.id !== 'buildtools-gradle')
      await refreshed.refresh()
      expect(refreshed.repository.value?.id).toBe('buildtools')
      expect(refreshed.branches.value.local).not.toHaveLength(0)
    })

    it('removing the last repository leaves nothing open', async () => {
      for (const { id } of sampleRepositories) await gm.removeRepository(id)
      expect(gm.repositories.value).toEqual([])
      expect(gm.repository.value).toBeUndefined()
      expect(gm.commits.value).toEqual([])
      expect(gm.branches.value).toEqual({ local: [], remote: [], remotes: [] })
    })
  })

  describe('repository operations', () => {
    it('checking out a branch makes it the current branch, keeping the selected commit', async () => {
      await gm.selectBranch('main')
      const selected = gm.commit.value?.hash
      await gm.checkoutBranch('main')
      expect(gm.currentBranch.value).toBe('main')
      expect(gm.selectedBranch.value).toBe('main')
      expect(gm.commit.value?.hash).toBe(selected)
      expect(gm.status.value).toBe('Switched to main')
      expect(gm.operationRunning.value).toBe(false)
    })

    it('checking out a remote branch switches to its new local branch, and lists it', async () => {
      await gm.selectBranch('origin/release/2.4')
      const selected = gm.commit.value?.hash
      expect(gm.checkoutableRemotes.value).toContain('origin/release/2.4')

      await gm.checkoutRemoteBranch('origin/release/2.4')
      expect(gm.currentBranch.value).toBe('release/2.4')
      expect(gm.selectedBranch.value).toBe('release/2.4')
      expect(gm.commit.value?.hash).toBe(selected)
      expect(gm.branches.value.local.map((branch) => branch.name)).toContain('release/2.4')
      expect(gm.checkoutableRemotes.value).not.toContain('origin/release/2.4')
      expect(gm.status.value).toBe('Switched to a new branch release/2.4, tracking origin/release/2.4')
    })

    it('runs one operation at a time, and refreshes only after it', async () => {
      const held = heldSource()
      const busy = await loadedManager(held.source)
      held.hold('checkout', 'listRepositories')
      const checkingOut = busy.checkoutBranch('main')
      await settle()
      expect(busy.operationRunning.value).toBe(true)
      expect(busy.status.value).toBe('Switching to main…')

      await busy.checkoutBranch('bugfix/sku-null-check')
      await busy.fetchRemote()
      await busy.refresh({ announce: true })
      expect(held.callsTo('checkout')).toHaveLength(1)
      expect(held.callsTo('listRepositories')).toHaveLength(0)

      await held.callsTo('checkout')[0]!.release()
      expect(held.callsTo('listRepositories')).toHaveLength(1)
      await held.callsTo('listRepositories')[0]!.release()
      await checkingOut
      expect(busy.operationRunning.value).toBe(false)
      expect(busy.currentBranch.value).toBe('main')
      expect(busy.status.value).toBe('Switched to main')
    })

    it('refreshes once an operation is over when asked to while it read again what it had changed', async () => {
      const held = heldSource()
      const busy = await loadedManager(held.source)
      held.hold('listRepositories')
      const checkingOut = busy.checkoutBranch('main')
      // What the switch did is on screen, so the user may have gone on to change something outside the app.
      await vi.waitFor(() => expect(held.callsTo('listRepositories')).toHaveLength(1))
      const getHistory = vi.spyOn(held.source, 'getHistory')
      await busy.refresh({ announce: true })
      // The window gets the focus as well: the refresh asked for out loud still says that it ran.
      await busy.refresh()
      expect(getHistory).not.toHaveBeenCalled()

      held.letThrough('listRepositories')
      await held.callsTo('listRepositories')[0]!.release()
      await checkingOut
      await vi.waitFor(() => expect(busy.status.value).toBe('Refreshed inventory-service'))
      expect(getHistory).toHaveBeenCalledTimes(1)
    })

    it('leaves the commit picked in another repository alone when the one left before it had opened is read at last', async () => {
      const held = heldSource()
      const gm = await loadedManager(held.source)
      held.hold('getBranches')
      const left = gm.selectRepository('inventory')
      await settle()
      held.letThrough('getBranches')
      await gm.selectRepository('pricing')
      await gm.selectCommit(2)

      await held.callsTo('getBranches')[0]!.release()
      await left
      expect(gm.repository.value!.id).toBe('pricing')
      expect(gm.selectedCommitIndex.value).toBe(2)
    })

    it('waits for a refresh already running before checking out', async () => {
      const held = heldSource()
      const waiting = await loadedManager(held.source)
      held.hold('listRepositories')
      const refreshing = waiting.refresh()
      await settle()
      const checkingOut = waiting.checkoutBranch('main')
      await settle()
      expect(held.callsTo('checkout')).toHaveLength(0)

      held.letThrough('listRepositories')
      await held.callsTo('listRepositories')[0]!.release()
      await Promise.all([refreshing, checkingOut])
      expect(waiting.currentBranch.value).toBe('main')
    })

    it('asks before leaving a detached HEAD’s commits, and goes ahead only when told to', async () => {
      const source = new MockGitDataSource()
      const calls: unknown[][] = []
      const checkout = source.checkout.bind(source)
      source.checkout = async (repoId, target, options) => {
        calls.push([target, options])
        return options?.leaveCommits ? checkout(repoId, target, options) : { kind: 'confirm', commitsLeft: 2 }
      }
      const asking = await loadedManager(source)
      await asking.checkoutRemoteBranch('origin/release/2.4')
      expect(asking.pendingCheckout.value).toEqual({
        target: { remote: 'origin/release/2.4' },
        branch: 'origin/release/2.4',
        destination: 'release/2.4',
        commitsLeft: 2,
      })
      expect(asking.status.value).toBe('Switching to origin/release/2.4 would leave 2 commits on no branch')
      expect(asking.currentBranch.value).toBe('feature/stock-reservations')
      expect(asking.operationRunning.value).toBe(false)

      await asking.confirmCheckout()
      expect(calls).toEqual([
        [{ remote: 'origin/release/2.4' }, {}],
        [{ remote: 'origin/release/2.4' }, { leaveCommits: true }],
      ])
      expect(asking.pendingCheckout.value).toBeNull()
      expect(asking.currentBranch.value).toBe('release/2.4')
    })

    it('goes by the remotes’ real names: team/sub/main is main’s, and team/sub/topic checks out as topic', async () => {
      const source = new MockGitDataSource()
      const getBranches = source.getBranches.bind(source)
      source.getBranches = async (repoId) => {
        const branches = await getBranches(repoId)
        const teamSub = [{ name: 'team/sub/main', tipHash: branches.remote[0]!.tipHash }, { name: 'team/sub/topic', tipHash: branches.remote[0]!.tipHash }]
        return { ...branches, remote: [...branches.remote, ...teamSub], remotes: [...branches.remotes, 'team/sub'] }
      }
      source.checkout = async () => ({ kind: 'confirm', commitsLeft: 1 })
      const slashed = await loadedManager(source)
      expect(slashed.checkoutableRemotes.value).toContain('team/sub/topic')
      expect(slashed.checkoutableRemotes.value).not.toContain('team/sub/main')

      await slashed.checkoutRemoteBranch('team/sub/topic')
      expect(slashed.pendingCheckout.value?.destination).toBe('topic')
    })

    it('cancelling the question changes nothing', async () => {
      const source = new MockGitDataSource()
      source.checkout = async () => ({ kind: 'confirm', commitsLeft: 1 })
      const asking = await loadedManager(source)
      await asking.checkoutBranch('main')
      asking.cancelCheckout()
      expect(asking.pendingCheckout.value).toBeNull()
      expect(asking.currentBranch.value).toBe('feature/stock-reservations')
      expect(asking.status.value).toBe('Checkout cancelled; nothing changed')
      await asking.confirmCheckout()
      expect(asking.currentBranch.value).toBe('feature/stock-reservations')
    })

    it('cancelling when nothing was asked says nothing', () => {
      gm.cancelCheckout()
      expect(gm.pendingCheckout.value).toBeNull()
      expect(gm.status.value).toBe('Ready')
    })

    it('drops the question when another repository is opened', async () => {
      const source = new MockGitDataSource()
      source.checkout = async () => ({ kind: 'confirm', commitsLeft: 1 })
      const asking = await loadedManager(source)
      await asking.checkoutBranch('main')
      await asking.selectRepository('pricing')
      expect(asking.pendingCheckout.value).toBeNull()
    })

    it('fetching reloads the repository, with the last-fetch time the source recorded', async () => {
      const before = Date.now()
      await gm.fetchRemote()
      expect(Date.parse(gm.repository.value!.lastFetch!)).toBeGreaterThanOrEqual(before)
      expect(gm.status.value).toBe('Fetched: everything was up to date')
    })

    it('pulls and pushes the checked-out branch, then shows what changed', async () => {
      await gm.pull()
      expect(gm.status.value).toBe('Already up to date with origin/feature/stock-reservations')
      await gm.push()
      expect(gm.status.value).toBe('Pushed 2 commits to origin/feature/stock-reservations')
      expect(gm.headerSync.value).toBeNull()
      expect(gm.branches.value.local.find((branch) => branch.name === 'feature/stock-reservations')!.ahead).toBe(0)
    })

    it('keeps the repository’s row saying what its branch list says, through a checkout, a first push and a deletion', async () => {
      const rowAgrees = () => {
        const { sync, currentBranch } = gm.repository.value!
        expect(sync).toEqual(syncOf(currentBranch, gm.branches.value))
        return sync
      }
      expect(rowAgrees()).toMatchObject({ tracking: { kind: 'usual' }, ahead: 2, behind: 0 })
      await gm.push()
      expect(rowAgrees()).toMatchObject({ tracking: { kind: 'usual' }, ahead: 0, behind: 0 })
      await gm.createBranch({ name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true })
      expect(rowAgrees()).toMatchObject({ tracking: { kind: 'local-only' } })
      await gm.push()
      expect(rowAgrees()).toMatchObject({ tracking: { kind: 'usual', upstream: 'origin/topic' } })
      await gm.checkoutBranch('main')
      expect(rowAgrees()).toMatchObject({ tracking: { kind: 'usual', upstream: 'origin/main' } })
    })

    it('takes the row’s word from the branches when they are read after the list, and never from another repository’s', async () => {
      const inner = new MockGitDataSource()
      const getBranches = inner.getBranches.bind(inner)
      // Someone commits outside the app between the two reads.
      inner.getBranches = async (id) => {
        const read = await getBranches(id)
        for (const branch of read.local) branch.ahead += 5
        return read
      }
      const held = heldSource(inner)
      const late = await loadedManager(held.source)
      const aheadIn = (id: string) => late.repositories.value.find((repo) => repo.id === id)!.sync!.ahead
      expect(aheadIn('inventory')).toBe(7)
      expect(aheadIn('storefront')).toBe(1)

      held.hold('getBranches')
      const opening = late.selectRepository('storefront')
      await settle()
      expect(aheadIn('storefront')).toBe(1)
      await held.callsTo('getBranches')[0]!.release()
      await opening
      expect(aheadIn('storefront')).toBe(6)
      expect(aheadIn('inventory')).toBe(7)

      // While the branches can't be read, the row keeps what the list read.
      inner.getBranches = () => Promise.reject(new Error('locked'))
      held.letThrough('getBranches')
      await late.refresh()
      expect(aheadIn('storefront')).toBe(1)
    })

    it('keeps what the branches of a repository just opened said, when an older reading of the list arrives after them', async () => {
      const inner = new MockGitDataSource()
      const getBranches = inner.getBranches.bind(inner)
      inner.getBranches = async (id) => {
        const read = await getBranches(id)
        for (const branch of read.local) branch.ahead += 5
        return read
      }
      const held = heldSource(inner)
      const late = await loadedManager(held.source)
      held.hold('listRepositories', 'getHistory')
      const refreshing = late.refresh()
      const opening = late.selectRepository('storefront')
      await settle()
      const ahead = () => late.repository.value!.sync!.ahead
      expect(ahead()).toBe(6)
      await held.callsTo('listRepositories')[0]!.release()
      expect(ahead()).toBe(6)
      await held.callsTo('getHistory')[0]!.release()
      await Promise.all([refreshing, opening])
      expect(ahead()).toBe(6)
    })

    it.each([
      ['a checkout', 'main', (gm: Manager) => gm.checkoutBranch('main'), { tracking: { kind: 'usual', upstream: 'origin/main' } }],
      ['a branch created', 'topic', (gm: Manager) => gm.createBranch({ name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true }), null],
    ] as const)('shows the branch at once after %s that waited for a refresh, and still when nothing can be read again', async (_, branch, switchTo, sync) => {
      const held = heldSource()
      const switching = await loadedManager(held.source)
      held.hold('listRepositories')
      const refreshing = switching.refresh()
      const switched = switchTo(switching)
      // The refresh puts a new list in place of the one the operation began with. Then nothing answers.
      held.letThrough('listRepositories')
      held.hold('getBranches')
      await held.callsTo('listRepositories')[0]!.release()
      await held.callsTo('getBranches')[0]!.release()
      await refreshing
      held.hold('listRepositories')
      await vi.waitFor(() => expect(held.callsTo('getBranches')).toHaveLength(2))
      const expectShown = () => {
        expect(switching.currentBranch.value).toBe(branch)
        const row = switching.repositories.value.find((repo) => repo.id === 'inventory')!
        expect(row.currentBranch).toBe(branch)
        if (sync) expect(row.sync).toMatchObject(sync)
        else expect(row.sync).toBeNull()
      }
      expectShown()
      await held.callsTo('getBranches')[1]!.fail(new Error('locked'))
      await vi.waitFor(() => expect(held.callsTo('listRepositories')).toHaveLength(2))
      expectShown()
      await held.callsTo('listRepositories')[1]!.fail(new Error('locked'))
      await switched
      expectShown()
    })

    it.each([
      ['a commit', (gm: Manager) => (gm.setCommitDraft({ summary: 'Show the empty cart', description: '' }), gm.commitStaged()), 'develop', 2],
      ['a push', (gm: Manager) => gm.push(), 'develop', 0],
      ['a checkout', (gm: Manager) => gm.checkoutBranch('main'), 'main', 0],
    ] as const)('has the row say what the branch list says after %s, before the list has been read and once it has', async (_, operate, branch, ahead) => {
      const inner = new MockGitDataSource(undefined, 0, { name: 'Sam Rivera', email: 'sam@example.com' })
      const listRepositories = inner.listRepositories.bind(inner)
      let commitsOutside = 0
      inner.listRepositories = async () =>
        (await listRepositories()).map((repo) => ({ ...repo, sync: repo.sync && { ...repo.sync, ahead: repo.sync.ahead + commitsOutside } }))
      const held = heldSource(inner)
      const gm = await loadedManager(held.source)
      await gm.selectRepository('storefront')
      held.hold('listRepositories')
      const operating = operate(gm)
      await vi.waitFor(() => expect(held.callsTo('listRepositories')).toHaveLength(1))
      const expectAgreement = () => {
        const { sync, currentBranch } = gm.repositories.value.find((repo) => repo.id === 'storefront')!
        expect(currentBranch).toBe(branch)
        expect(sync).toMatchObject({ tracking: { kind: 'usual' }, ahead, behind: 0 })
        expect(sync).toEqual(syncOf(branch, gm.branches.value))
      }
      expectAgreement()

      // Someone commits outside the app after the branches were read, and the list finds it.
      commitsOutside = 5
      await held.callsTo('listRepositories')[0]!.release()
      await operating
      expectAgreement()
      expect(gm.repositories.value.find((repo) => repo.id === 'inventory')!.sync!.ahead, 'another row keeps what the list read').toBe(7)
    })

    it('takes a checkout made while a repository opens for no branch picked, so the Uncommitted changes row stays', async () => {
      const held = heldSource()
      const opening = await loadedManager(held.source)
      held.hold('getHistory')
      const opened = opening.selectRepository('storefront')
      await settle()
      const switched = opening.checkoutBranch('main')
      await settle()
      held.letThrough('getHistory')
      for (const call of held.callsTo('getHistory')) await call.release()
      await Promise.all([opened, switched])
      expect(opening.currentBranch.value).toBe('main')
      expect(opening.uncommittedSelected.value).toBe(true)
    })

    it('says nothing on a row from a reading of the branches that another has taken the place of', async () => {
      const held = heldSource()
      const gm = await loadedManager(held.source)
      const row = (id: string) => gm.repositories.value.find((repo) => repo.id === id)!.sync
      const listed = { storefront: row('storefront'), pricing: row('pricing') }
      held.hold('getBranches')
      const left = gm.selectRepository('storefront')
      const opened = gm.selectRepository('pricing')
      await settle()
      const [ofTheOneLeft, ofTheOneOpened] = held.callsTo('getBranches')
      await ofTheOneOpened!.fail(new Error('locked'))
      await opened
      // Read again, its branches are neither known nor being loaded for the first time.
      const refreshing = gm.refresh()
      await settle()
      expect(held.callsTo('getBranches')).toHaveLength(3)
      await ofTheOneLeft!.release()
      await left
      expect({ storefront: row('storefront'), pricing: row('pricing') }).toEqual(listed)
      await held.callsTo('getBranches')[2]!.release()
      await refreshing
      expect(row('pricing')).toEqual(listed.pricing)
    })

    it('says nothing of a branch just checked out until it is known, rather than what the last one’s row said', async () => {
      const held = heldSource()
      const switching = await loadedManager(held.source)
      held.hold('getBranches')
      const creating = switching.createBranch({ name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true })
      await settle()
      expect(switching.repository.value).toMatchObject({ currentBranch: 'topic', sync: null })
      await held.callsTo('getBranches')[0]!.release()
      await creating
      expect(switching.repository.value!.sync).toMatchObject({ tracking: { kind: 'local-only' } })
    })

    it('says what is running, one operation at a time, and keeps the selection when it reloads', async () => {
      const held = heldSource()
      const busy = await loadedManager(held.source)
      const selected = busy.commit.value!.hash
      held.hold('push')
      const pushing = busy.push()
      await settle()
      expect(busy.runningOperation.value).toBe('push')
      expect(busy.operationRunning.value).toBe(true)
      expect(busy.status.value).toBe('Pushing…')

      await busy.fetchRemote()
      await busy.pull()
      await busy.checkoutBranch('main')
      await busy.refresh()
      expect(held.callsTo('push')).toHaveLength(1)

      held.hold('listRepositories')
      await held.callsTo('push')[0]!.release()
      // Still running while it re-reads, so nothing else starts in between.
      expect(busy.runningOperation.value).toBe('push')
      await held.callsTo('listRepositories')[0]!.release()
      await pushing
      expect(busy.runningOperation.value).toBeNull()
      expect(busy.status.value).toBe('Pushed 2 commits to origin/feature/stock-reservations')
      expect(busy.commit.value!.hash).toBe(selected)
    })

    it('waits for a refresh already running before fetching', async () => {
      const held = heldSource()
      const waiting = await loadedManager(held.source)
      held.hold('listRepositories')
      const refreshing = waiting.refresh()
      await settle()
      const fetching = waiting.fetchRemote()
      await settle()
      expect(waiting.status.value).toBe('Fetching…')
      expect(held.callsTo('fetch')).toHaveLength(0)

      held.letThrough('listRepositories')
      await held.callsTo('listRepositories')[0]!.release()
      await Promise.all([refreshing, fetching])
      expect(waiting.status.value).toBe('Fetched: everything was up to date')
    })

    it('re-reads the repository after a failure too, since a refused pull has still fetched', async () => {
      const source = new MockGitDataSource()
      const failing = await loadedManager(source)
      let reads = 0
      const listRepositories = source.listRepositories.bind(source)
      source.listRepositories = async () => (reads++, listRepositories())
      source.pull = async () => {
        throw new Error('can’t fast-forward: main and origin/main both have new commits')
      }
      await failing.pull()
      expect(failing.status.value).toBe('Failed: can’t fast-forward: main and origin/main both have new commits')
      expect(reads).toBe(1)
      expect(failing.runningOperation.value).toBeNull()
    })

    it('shows a detached HEAD as such, with nothing to say of what it tracks', async () => {
      const source = new MockGitDataSource()
      const listRepositories = source.listRepositories.bind(source)
      source.listRepositories = async () => (await listRepositories()).map((repo) => ({ ...repo, currentBranch: null }))
      const detached = await loadedManager(source)
      expect(detached.headLabel.value).toBe('detached HEAD')
      expect(detached.headerSync.value).toBeNull()
    })

    it('a failed checkout leaves the current branch alone', async () => {
      const source = new MockGitDataSource()
      source.checkout = async () => {
        throw new Error('local changes would be overwritten')
      }
      const failing = await loadedManager(source)
      await failing.checkoutBranch('main')
      expect(failing.currentBranch.value).toBe('feature/stock-reservations')
      expect(failing.status.value).toBe('Failed: local changes would be overwritten')
      expect(failing.operationRunning.value).toBe(false)
    })
  })
})

describe('useGitManager creating a branch', () => {
  const fromMain = { kind: 'local', name: 'main' } as const

  it('creates a branch without switching, closes the dialog, and selects the branch at its tip', async () => {
    const gm = await loadedManager()
    gm.openNewBranchDialog()
    expect(gm.newBranchDialogOpen.value).toBe(true)
    await gm.createBranch({ name: 'topic', start: fromMain, checkout: false })
    expect(gm.newBranchDialogOpen.value).toBe(false)
    expect(gm.status.value).toBe('Created topic from main')
    expect(gm.currentBranch.value).toBe('feature/stock-reservations')
    expect(gm.branches.value.local.map((branch) => branch.name)).toContain('topic')
    expect(gm.selectedBranch.value).toBe('topic')
    expect(gm.commit.value?.hash).toBe('c81f5a3')
    expect(gm.commit.value?.refs).toContain('topic')
    expect(gm.runningOperation.value).toBeNull()
  })

  it('switches to the new branch when asked', async () => {
    const gm = await loadedManager()
    gm.openNewBranchDialog()
    await gm.createBranch({ name: 'topic', start: { kind: 'commit', hash: '4e7b0d9' }, checkout: true })
    expect(gm.currentBranch.value).toBe('topic')
    expect(gm.headLabel.value).toBe('topic')
    expect(gm.status.value).toBe('Switched to a new branch topic, from 4e7b0d9')
    expect(gm.commit.value?.hash).toBe('4e7b0d9')
  })

  it('keeps the selected commit, and compare, when the new branch starts there', async () => {
    const gm = await loadedManager()
    await gm.openCompare()
    gm.openNewBranchDialog()
    await gm.createBranch({ name: 'topic', start: { kind: 'local', name: 'feature/stock-reservations' }, checkout: false })
    expect(gm.selectedBranch.value).toBe('topic')
    expect(gm.commit.value?.hash).toBe('9f3a1c2')
    expect(gm.compareOpen.value).toBe(true)
  })

  it('leaves the uncommitted changes for the new branch’s tip, the newest commit as much as any other', async () => {
    const gm = await loadedManager()
    await gm.selectRepository('storefront')
    expect(gm.uncommittedSelected.value).toBe(true)
    gm.openNewBranchDialog()
    await gm.createBranch({ name: 'topic', start: { kind: 'local', name: 'develop' }, checkout: false })
    expect(gm.selectedBranch.value).toBe('topic')
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('5f8c2a4')
    expect(gm.files.value.map((file) => file.path)).toEqual(['.gitignore'])
  })

  it('keeps the selected commit when the new branch’s tip isn’t in the history on screen', async () => {
    const source = new MockGitDataSource()
    const getHistory = source.getHistory.bind(source)
    source.getHistory = (repoId) => getHistory(repoId, 2)
    const gm = await loadedManager(source)
    await gm.selectCommit(1)
    gm.openNewBranchDialog()
    await gm.createBranch({ name: 'topic', start: fromMain, checkout: false })
    expect(gm.selectedBranch.value).toBe('topic')
    expect(gm.commit.value?.hash).toBe('4e7b0d9')
  })

  it('keeps the dialog open with the reason when the source refuses, and opens it again without it', async () => {
    const gm = await loadedManager()
    gm.openNewBranchDialog()
    await gm.createBranch({ name: 'main', start: fromMain, checkout: true })
    expect(gm.newBranchDialogOpen.value).toBe(true)
    expect(gm.newBranchError.value).toBe('A local branch main already exists')
    expect(gm.status.value).toBe('Failed: A local branch main already exists')
    // The dialog shows the reason: no toast on top of it.
    expect(gm.toasts.value).toEqual([])
    expect(gm.currentBranch.value).toBe('feature/stock-reservations')
    expect(gm.runningOperation.value).toBeNull()

    gm.closeNewBranchDialog()
    expect(gm.newBranchDialogOpen.value).toBe(false)
    gm.openNewBranchDialog()
    expect(gm.newBranchError.value).toBeNull()
  })

  it('closes the dialog, forgetting its failure, when another repository opens or the last one closes', async () => {
    // Two repositories the test can take away "outside the app", as a refresh would then find.
    const repositories = structuredClone(sampleRepositories.slice(0, 2))
    const gm = await loadedManager(new MockGitDataSource(repositories))
    gm.openNewBranchDialog()
    await gm.createBranch({ name: 'main', start: fromMain, checkout: false })
    expect(gm.newBranchError.value).not.toBeNull()

    repositories.shift()
    await gm.refresh()
    expect(gm.repository.value?.id).toBe(repositories[0]!.id)
    expect(gm.newBranchDialogOpen.value).toBe(false)
    expect(gm.newBranchError.value).toBeNull()

    gm.openNewBranchDialog()
    repositories.shift()
    await gm.refresh()
    expect(gm.repository.value).toBeUndefined()
    expect(gm.newBranchDialogOpen.value).toBe(false)
  })

  it('raises a failure the dialog can no longer show: a refresh found the repository gone and opened another', async () => {
    const repositories = structuredClone(sampleRepositories.slice(0, 2))
    const held = heldSource(new MockGitDataSource(repositories))
    const gm = await loadedManager(held.source)
    gm.openNewBranchDialog()
    held.hold('listRepositories')
    const refreshing = gm.refresh()
    await settle()
    const creating = gm.createBranch({ name: 'topic', start: fromMain, checkout: false })
    await settle()

    // Taken off the list outside this window (a second window of the app), which the refresh now finds.
    const [gone] = repositories.splice(0, 1)
    held.letThrough('listRepositories')
    await held.callsTo('listRepositories')[0]!.release()
    await Promise.all([refreshing, creating])

    expect(gm.repository.value?.id).toBe(repositories[0]!.id)
    expect(gm.newBranchDialogOpen.value).toBe(false)
    expect(gm.newBranchError.value).toBeNull()
    const message = `Failed: Unknown repository: ${gone!.id}`
    expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message, context: gone!.name }])
  })

  it('won’t close the dialog while the branch is being created, and runs no other operation meanwhile', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    gm.openNewBranchDialog()
    held.hold('createBranch')
    const creating = gm.createBranch({ name: 'topic', start: fromMain, checkout: false })
    await settle()
    expect(gm.runningOperation.value).toBe('createBranch')
    expect(gm.status.value).toBe('Creating topic…')
    gm.closeNewBranchDialog()
    expect(gm.newBranchDialogOpen.value).toBe(true)
    await gm.fetchRemote()
    expect(held.callsTo('fetch')).toHaveLength(0)

    await held.callsTo('createBranch')[0]!.release()
    await creating
    expect(gm.newBranchDialogOpen.value).toBe(false)
  })

  it('neither opens the dialog nor creates a branch while another operation runs', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    held.hold('fetch')
    const fetching = gm.fetchRemote()
    await settle()
    gm.openNewBranchDialog()
    expect(gm.newBranchDialogOpen.value).toBe(false)
    await gm.createBranch({ name: 'topic', start: fromMain, checkout: false })
    expect(gm.runningOperation.value).toBe('fetch')

    await held.callsTo('fetch')[0]!.release()
    await fetching
    expect(gm.branches.value.local.map((branch) => branch.name)).not.toContain('topic')
  })

  it('waits for a refresh already running before creating the branch', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    held.hold('listRepositories')
    const refreshing = gm.refresh()
    await settle()
    gm.openNewBranchDialog()
    const creating = gm.createBranch({ name: 'topic', start: fromMain, checkout: true })
    await settle()
    expect(gm.currentBranch.value).toBe('feature/stock-reservations')

    held.letThrough('listRepositories')
    await held.callsTo('listRepositories')[0]!.release()
    await Promise.all([refreshing, creating])
    expect(gm.currentBranch.value).toBe('topic')
  })
})

describe('useGitManager cloning', () => {
  const request = { url: 'https://example.com/team/tools.git', name: 'tools' }

  async function cloningManager(stepMs = 0) {
    const source = new MockGitDataSource(undefined, stepMs)
    const gm = await loadedManager(source)
    gm.openCloneDialog()
    await gm.chooseCloneFolder()
    return { gm, source }
  }

  it('remembers the folder the user picked', async () => {
    const { gm } = await cloningManager()
    expect(gm.cloneFolder.value).toBe('C:\\dev')
  })

  it('shows progress while cloning, then lists and opens the clone and closes the dialog', async () => {
    const { gm } = await cloningManager(1)
    const progress: string[] = []
    const clone = gm.cloneRepository(request)
    expect(gm.runningOperation.value).toBe('clone')
    const timer = setInterval(() => progress.push(gm.cloneProgress.value ?? ''), 1)
    await clone
    clearInterval(timer)
    expect(progress).toContain('Cloning tools… Receiving objects 40%')
    expect(gm.cloneDialogOpen.value).toBe(false)
    expect(gm.repository.value?.name).toBe('tools')
    expect(gm.repositories.value.map((repo) => repo.name)).toContain('tools')
    expect(gm.status.value).toBe('Cloned tools, in C:\\dev\\tools')
    expect(gm.cloneProgress.value).toBeNull()
    expect(gm.runningOperation.value).toBeNull()
  })

  it('takes the text and the filter off the repository list, so that the clone can be seen', async () => {
    const { gm } = await cloningManager()
    gm.findText.value = 'pricing'
    gm.repositoryFilter.value = 'problem'
    await gm.cloneRepository(request)
    expect([gm.findText.value, gm.repositoryFilter.value]).toEqual(['', null])
    expect(gm.repositoryRows.value.map((row) => row.repository.name)).toContain('tools')
  })

  it('keeps the dialog open with the reason when the clone fails, so it can be corrected', async () => {
    const { gm } = await cloningManager()
    await gm.cloneRepository({ url: 'https://example.com/pricing-api.git', name: 'pricing-api' })
    expect(gm.cloneDialogOpen.value).toBe(true)
    expect(gm.cloneError.value).toBe('C:\\dev\\pricing-api already exists and isn’t empty')
    expect(gm.status.value).toBe('Failed: C:\\dev\\pricing-api already exists and isn’t empty')
    expect(gm.repository.value?.name).toBe('inventory-service')
  })

  it('cancelling stops the clone and says so, without calling it a failure', async () => {
    const { gm } = await cloningManager(20)
    const clone = gm.cloneRepository(request)
    await gm.cancelClone()
    await clone
    expect(gm.status.value).toBe('Clone cancelled')
    expect(gm.cloneError.value).toBeNull()
    expect(gm.repositories.value.map((repo) => repo.name)).not.toContain('tools')
  })

  it('a cancel that left files behind warns, naming the folder, and is still no failure', async () => {
    const { gm, source } = await cloningManager()
    const leftovers = cloneCancelledLeavingFiles('C:\\dev\\tools')
    source.cloneRepository = async () => {
      throw new Error(leftovers)
    }
    await gm.cloneRepository(request)
    expect(gm.status.value).toBe(leftovers)
    expect(gm.cloneError.value).toBeNull()
    expect(gm.cloneDialogOpen.value).toBe(true)
    expect(gm.toasts.value).toMatchObject([{ kind: 'warning', message: leftovers }])
  })

  it('won’t close the dialog while its clone runs, and runs no other operation meanwhile', async () => {
    const { gm } = await cloningManager(5)
    const clone = gm.cloneRepository(request)
    gm.closeCloneDialog()
    expect(gm.cloneDialogOpen.value).toBe(true)
    await gm.fetchRemote()
    expect(gm.status.value).toMatch(/^Cloning tools…/)
    await clone
  })

  it('closes the dialog on request when no clone is running, and opens it again without the last failure', async () => {
    const { gm } = await cloningManager()
    await gm.cloneRepository({ url: 'https://example.com/pricing-api.git', name: 'pricing-api' })
    expect(gm.cloneError.value).not.toBeNull()
    gm.closeCloneDialog()
    expect(gm.cloneDialogOpen.value).toBe(false)
    gm.openCloneDialog()
    expect(gm.cloneDialogOpen.value).toBe(true)
    expect(gm.cloneError.value).toBeNull()
  })

  it('keeps the folder already picked when the folder picker is cancelled', async () => {
    const { gm, source } = await cloningManager()
    source.chooseCloneFolder = async () => null
    await gm.chooseCloneFolder()
    expect(gm.cloneFolder.value).toBe('C:\\dev')
  })

  it('starts no clone while another operation runs', async () => {
    const held = heldSource(new MockGitDataSource(undefined, 0))
    const gm = await loadedManager(held.source)
    gm.openCloneDialog()
    await gm.chooseCloneFolder()
    held.hold('fetch')
    const fetching = gm.fetchRemote()
    await settle()
    await gm.cloneRepository(request)
    expect(gm.runningOperation.value).toBe('fetch')
    expect(gm.cloneDialogOpen.value).toBe(true)
    await held.callsTo('fetch')[0]!.release()
    await fetching
    expect(gm.repositories.value.map((repo) => repo.name)).not.toContain('tools')
  })

  it('asks the source to cancel nothing once no clone is running', async () => {
    const { gm, source } = await cloningManager()
    let cancels = 0
    source.cancelClone = async () => void cancels++
    await gm.cloneRepository(request)
    await gm.cancelClone()
    expect(cancels).toBe(0)
    expect(gm.repository.value?.name).toBe('tools')
  })

  it('clones from the first-run screen, with no repository open', async () => {
    const empty = new MockGitDataSource([], 0)
    const gm = await loadedManager(empty)
    expect(gm.repository.value).toBeUndefined()
    await gm.chooseCloneFolder()
    await gm.cloneRepository(request)
    expect(gm.repository.value?.name).toBe('tools')
    expect(gm.branches.value.local.map((branch) => branch.name)).toContain('main')
    expect(gm.commits.value.length).toBeGreaterThan(0)
  })

  it('reports a failed folder pick in the status bar', async () => {
    const source = new MockGitDataSource(undefined, 0)
    source.chooseCloneFolder = async () => {
      throw new Error('picker unavailable')
    }
    const gm = await loadedManager(source)
    await gm.chooseCloneFolder()
    expect(gm.status.value).toBe('Failed: picker unavailable')
    expect(gm.cloneFolder.value).toBeNull()
  })
})

describe('useGitManager comparing files from branches, repositories and disk', () => {
  async function comparing(source = new MockGitDataSource()) {
    const gm = await loadedManager(source)
    await gm.openCompare()
    return gm
  }

  it('compares a file as it is on two branches, and says where each side comes from', async () => {
    const gm = await comparing()
    await gm.setCompareBranch('left', 'main')
    await gm.setComparePath('left', 'pom.xml')
    await gm.setCompareBranch('right', 'origin/release/2.4')
    await gm.setComparePath('right', 'pom.xml')
    expect(gm.activeHunks.value.length).toBeGreaterThan(0)
    expect(gm.compareLabels.value).toEqual({ left: 'main · pom.xml', right: 'origin/release/2.4 · pom.xml' })
    expect(gm.leftBranches.value).toContain('origin/release/2.4')
  })

  it('compares with another repository, offering that repository’s branches', async () => {
    const gm = await comparing()
    await gm.setCompareRepository('right', 'pricing')
    expect(gm.rightSide.value.repoId).toBe('pricing')
    expect(gm.rightBranches.value).toEqual(expect.arrayContaining(['main', 'origin/main']))
    expect(gm.rightBranches.value).not.toContain('feature/stock-reservations')
    expect(gm.compareLabels.value.right).toBe('pricing-api · application-prod.yml')
    // Choosing the open repository again means "whichever is open".
    await gm.setCompareRepository('right', 'inventory')
    expect(gm.rightSide.value.repoId).toBeNull()
  })

  it('picks a branch’s file from the in-app list', async () => {
    const gm = await comparing()
    await gm.setCompareBranch('left', 'main')
    await gm.openBranchFilePicker('left')
    expect(gm.branchFilePicker.value).toMatchObject({ which: 'left', branch: 'main', loading: false })
    expect(gm.branchFilePicker.value!.files).toContain('pom.xml')
    await gm.pickBranchFile('pom.xml')
    expect(gm.branchFilePicker.value).toBeNull()
    expect(gm.leftSide.value).toMatchObject({ branch: 'main', path: 'pom.xml' })
  })

  it('closes the list of a branch’s files without picking, and ignores the list if it arrives after that', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    await gm.openCompare()
    await gm.setCompareBranch('left', 'main')
    const before = gm.leftSide.value
    held.hold('listBranchFiles')
    const opening = gm.openBranchFilePicker('left')
    await settle()
    expect(gm.branchFilePicker.value).toEqual({ which: 'left', branch: 'main', files: [], loading: true })

    gm.closeBranchFilePicker()
    await held.callsTo('listBranchFiles')[0]!.release()
    await opening
    expect(gm.branchFilePicker.value).toBeNull()
    // A file "picked" from a list that is no longer open changes nothing.
    await gm.pickBranchFile('pom.xml')
    expect(gm.leftSide.value).toEqual(before)
  })

  it('offers no branch list for a working-tree side', async () => {
    const gm = await comparing()
    await gm.openBranchFilePicker('left')
    expect(gm.branchFilePicker.value).toBeNull()
  })

  it('compares a file picked on disk by the id the source gave it, until the side changes', async () => {
    const source = new MockGitDataSource()
    source.chooseCompareFile = async () => ({ fileId: 'picked-1', path: 'D:\\notes\\old.yml' })
    const sent: unknown[] = []
    source.compareFiles = async (left) => (sent.push(left), [])
    const gm = await comparing(source)
    await gm.chooseCompareFile('left')
    expect(sent.at(-1)).toEqual({ kind: 'file', fileId: 'picked-1' })
    expect(gm.compareLabels.value.left).toBe('old.yml')
    await gm.setCompareBranch('left', 'main')
    expect(gm.leftSide.value).toEqual({ repoId: null, branch: 'main', path: '', fileId: null })
  })

  it('leaves a side as it was when the file picker is cancelled', async () => {
    const gm = await comparing()
    const before = gm.leftSide.value
    await gm.chooseCompareFile('left')
    expect(gm.leftSide.value).toEqual(before)
  })

  it('starts a side that held a file picked on disk without a path when a repository is chosen for it', async () => {
    const source = new MockGitDataSource()
    source.chooseCompareFile = async () => ({ fileId: 'picked-1', path: 'D:\\notes\\old.yml' })
    const gm = await comparing(source)
    await gm.chooseCompareFile('left')
    await gm.setCompareRepository('left', 'pricing')
    expect(gm.leftSide.value).toEqual({ repoId: 'pricing', branch: null, path: '', fileId: null })
  })

  it('asks for another repository’s branches once, however often that repository is chosen', async () => {
    const source = new MockGitDataSource()
    const asked: string[] = []
    const getBranches = source.getBranches.bind(source)
    source.getBranches = async (repoId) => (asked.push(repoId), getBranches(repoId))
    const gm = await comparing(source)
    await gm.setCompareRepository('left', 'pricing')
    await gm.setCompareRepository('right', 'pricing')
    expect(asked.filter((repoId) => repoId === 'pricing')).toHaveLength(1)
    expect(gm.rightBranches.value).toEqual(gm.leftBranches.value)
    expect(gm.rightBranches.value).toContain('origin/main')
  })

  it('drops a failed comparison’s message once a comparison works', async () => {
    const gm = await comparing()
    await gm.setCompareBranch('left', 'main')
    expect(gm.status.value).toMatch(/^Couldn’t compare files: .* isn’t on main$/)
    await gm.setComparePath('left', 'pom.xml')
    expect(gm.status.value).toBe('Comparing two files')
  })

  it('swaps everything about the two sides', async () => {
    const gm = await comparing()
    await gm.setCompareBranch('left', 'main')
    await gm.setCompareRepository('right', 'pricing')
    const [left, right] = [gm.leftSide.value, gm.rightSide.value]
    await gm.swapComparePaths()
    expect(gm.leftSide.value).toEqual(right)
    expect(gm.rightSide.value).toEqual(left)
  })
})

describe('useGitManager saying why Fetch, Pull and Push can’t run', () => {
  const AVAILABLE = { available: true, note: null }
  const ALL_AVAILABLE = { fetch: AVAILABLE, pull: AVAILABLE, push: AVAILABLE }
  const unavailable = (note: string) => ({ available: false, note })
  const CHECKED_OUT = 'feature/stock-reservations'

  /** The sample source with its first repository changed, and a record of the fetches, pulls and pushes that reach it. */
  function sourceWithInventory(change: (inventory: SampleRepository) => void) {
    const repositories = structuredClone(sampleRepositories)
    change(repositories[0]!)
    const source = new MockGitDataSource(repositories)
    const reached: string[] = []
    const { fetch, pull, push } = source
    source.fetch = async (repoId) => (reached.push('fetch'), fetch.call(source, repoId))
    source.pull = async (repoId, branch) => (reached.push('pull'), pull.call(source, repoId, branch))
    source.push = async (repoId, branch) => (reached.push('push'), push.call(source, repoId, branch))
    return { source, reached }
  }

  /** The checked-out sample branch as one that tracks nothing, or whose remote branch has gone. */
  function withoutRemoteBranch(upstream: SampleRepository['localBranches'][number]['upstream']) {
    return sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== `origin/${CHECKED_OUT}`)
      Object.assign(inventory.localBranches[0]!, { ahead: 0, behind: 0, upstream })
    })
  }

  it('holds nothing back for a branch that tracks a remote’s branch, nor before a repository is open', async () => {
    expect(manager().remoteButtons.value).toEqual(ALL_AVAILABLE)
    expect((await loadedManager()).remoteButtons.value).toEqual(ALL_AVAILABLE)
  })

  it('holds Pull back for a local-only branch, saying why when it is pressed, and says where Push will create it', async () => {
    const { source, reached } = withoutRemoteBranch(null)
    const gm = await loadedManager(source)
    expect(gm.remoteButtons.value).toEqual({
      fetch: AVAILABLE,
      pull: unavailable(`${CHECKED_OUT} is local only, so there is nothing to pull`),
      push: { available: true, note: `Push will create origin/${CHECKED_OUT} and track it` },
    })

    await gm.pull()
    expect(gm.status.value).toBe(`${CHECKED_OUT} is local only, so there is nothing to pull`)
    // Said in the status bar, as commentary: nothing failed, and nothing ran.
    expect(gm.toasts.value).toEqual([])
    expect(gm.runningOperation.value).toBeNull()
    expect(reached).toEqual([])

    await gm.push()
    expect(gm.status.value).toBe(`Pushed ${CHECKED_OUT} to origin as a new branch; it now tracks origin/${CHECKED_OUT}`)
    expect(gm.remoteButtons.value).toEqual(ALL_AVAILABLE)
  })

  it('holds Pull back when the remote branch was deleted, and says Push will create it again', async () => {
    const { source, reached } = withoutRemoteBranch({ name: `origin/${CHECKED_OUT}`, kind: 'remote', gone: true })
    const gm = await loadedManager(source)
    expect(gm.remoteButtons.value).toEqual({
      fetch: AVAILABLE,
      pull: unavailable(`origin/${CHECKED_OUT} was deleted`),
      push: { available: true, note: `Push will create origin/${CHECKED_OUT} again` },
    })

    await gm.pull()
    expect(gm.status.value).toBe(`origin/${CHECKED_OUT} was deleted`)
    expect(reached).toEqual([])

    await gm.push()
    expect(gm.status.value).toBe(`Pushed ${CHECKED_OUT}, creating origin/${CHECKED_OUT} again`)
    expect(gm.remoteButtons.value).toEqual(ALL_AVAILABLE)
  })

  it('holds Pull and Push back with a detached HEAD, and Fetch still runs', async () => {
    const { source, reached } = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    const gm = await loadedManager(source)
    const reason = unavailable('No branch is checked out')
    expect(gm.remoteButtons.value).toEqual({ fetch: AVAILABLE, pull: reason, push: reason })

    await gm.pull()
    expect(gm.status.value).toBe('No branch is checked out')
    await gm.fetchRemote()
    expect(gm.status.value).toBe('Fetched: everything was up to date')
    await gm.push()
    expect(gm.status.value).toBe('No branch is checked out')
    expect(reached).toEqual(['fetch'])
    expect(gm.toasts.value).toEqual([])
  })

  it('holds all three back in a repository with no remote', async () => {
    const { source, reached } = sourceWithInventory(() => {})
    const getBranches = source.getBranches.bind(source)
    source.getBranches = async (repoId) => {
      const { local } = await getBranches(repoId)
      return { local: local.map((branch) => ({ ...branch, ahead: 0, behind: 0, upstream: null })), remote: [], remotes: [] }
    }
    const gm = await loadedManager(source)
    const reason = unavailable('This repository has no remote')
    expect(gm.remoteButtons.value).toEqual({ fetch: reason, pull: reason, push: reason })

    for (const press of [gm.fetchRemote, gm.pull, gm.push]) {
      await gm.selectCommit(1)
      await press()
      expect(gm.status.value).toBe('This repository has no remote')
    }
    expect(reached).toEqual([])
  })

  it('holds nothing back while the branches load, then goes by them', async () => {
    const held = heldSource(sourceWithInventory((inventory) => (inventory.currentBranch = null)).source)
    held.hold('getBranches')
    const opening = manager(held.source)
    const loaded = opening.load()
    await settle()
    expect(opening.repository.value?.name).toBe('inventory-service')
    expect(opening.remoteButtons.value).toEqual(ALL_AVAILABLE)

    await held.callsTo('getBranches')[0]!.release()
    await loaded
    expect(opening.remoteButtons.value.pull).toEqual(unavailable('No branch is checked out'))
  })

  it('leaves the answer to the source when the branches couldn’t be read', async () => {
    const { source, reached } = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    source.getBranches = async () => {
      throw new Error('unreadable')
    }
    const gm = await loadedManager(source)
    expect(gm.remoteButtons.value).toEqual(ALL_AVAILABLE)

    // The buttons know nothing, so the press goes ahead; there is still no branch to pull into.
    await gm.pull()
    expect(gm.toasts.value.map((toast) => toast.message)).toContain('Failed: No branch is checked out')
    expect(reached).toEqual([])
  })
})

describe('useGitManager following the arrow keys', () => {
  /**
   * The sample source, and what was read from it for a selection: a commit's files or a file's diff
   * (`read`), and the repositories whose history was asked for (`opened`).
   */
  function recordingSource() {
    const source = new MockGitDataSource()
    const read: string[] = []
    const opened: string[] = []
    const getHistory = source.getHistory.bind(source)
    source.getHistory = (repoId, limit) => {
      opened.push(repoId)
      return getHistory(repoId, limit)
    }
    const getCommitFiles = source.getCommitFiles.bind(source)
    source.getCommitFiles = (repoId, hash) => {
      read.push(`files of ${hash}`)
      return getCommitFiles(repoId, hash)
    }
    const getFileDiff = source.getFileDiff.bind(source)
    source.getFileDiff = (repoId, hash, path) => {
      read.push(`diff of ${path}`)
      return getFileDiff(repoId, hash, path)
    }
    return { source, read, opened }
  }

  /** A loaded manager, and the lists of what it reads from here on. */
  async function followingKeys(prepare: (source: MockGitDataSource) => void = () => {}) {
    const { source, read, opened } = recordingSource()
    prepare(source)
    const gm = await loadedManager(source)
    read.length = 0
    opened.length = 0
    return { gm, read, opened }
  }

  const keysRest = () => vi.advanceTimersByTimeAsync(KEYS_REST_MS)
  const keysRestOnRepository = () => vi.advanceTimersByTimeAsync(REPOSITORY_KEYS_REST_MS)

  /** Lists the pricing repository as one whose folder has gone. */
  function withPricingMissing(source: MockGitDataSource): void {
    const listRepositories = source.listRepositories.bind(source)
    source.listRepositories = async () =>
      (await listRepositories()).map((repo) => (repo.id === 'pricing' ? { ...repo, problem: 'Folder not found' } : repo))
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('moving to a commit selects it at once, as a click would, and reads it only when the keys have rested', async () => {
    const { gm, read } = await followingKeys()
    await gm.selectFile(1)
    await gm.openCompare()
    read.length = 0

    void gm.moveToCommit(3)
    expect(gm.commit.value?.hash).toBe('2d6e914')
    expect(gm.status.value).toBe('Viewing commit 2d6e914')
    expect(gm.selectedFileIndex.value).toBe(0)
    expect(gm.compareOpen.value).toBe(false)
    expect(gm.filesLoading.value).toBe(true)
    expect(gm.files.value).toEqual([])

    await vi.advanceTimersByTimeAsync(KEYS_REST_MS - 1)
    expect(read).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(read).toEqual(['files of 2d6e914', 'diff of src/main/java/com/example/inventory/catalog/SkuLookup.java'])
    expect(gm.filesLoading.value).toBe(false)
    expect(gm.file.value?.path).toMatch(/SkuLookup\.java$/)
    expect(gm.activeHunks.value).toEqual(skuLookupDiff)
  })

  it('reads only the commit the keys stop on, however many they passed', async () => {
    const { gm, read } = await followingKeys()
    for (const index of [1, 2, 3, 4]) {
      void gm.moveToCommit(index)
      // A key held down repeats well inside the time the keys must rest.
      await vi.advanceTimersByTimeAsync(KEYS_REST_MS / 3)
    }
    await keysRest()

    const stoppedOn = gm.commits.value[4]!.hash
    expect(gm.commit.value?.hash).toBe(stoppedOn)
    expect(read.filter((entry) => entry.startsWith('files of'))).toEqual([`files of ${stoppedOn}`])
    expect(gm.files.value.length).toBeGreaterThan(0)
  })

  it('a click while the keys rest is read at once, and the commit the keys were on never is', async () => {
    const { gm, read } = await followingKeys()
    void gm.moveToCommit(3)
    await gm.selectCommit(1)
    const clicked = gm.commits.value[1]!.hash
    expect(read[0]).toBe(`files of ${clicked}`)

    await keysRest()
    expect(read).not.toContain('files of 2d6e914')
    expect(gm.commit.value?.hash).toBe(clicked)
    expect(gm.filesLoading.value).toBe(false)
  })

  it('a commit the keys left for another repository is never read into it', async () => {
    const { gm, read } = await followingKeys()
    void gm.moveToCommit(3)
    await gm.selectRepository('storefront')
    await keysRest()

    expect(read).not.toContain('files of 2d6e914')
    expect(gm.uncommittedSelected.value).toBe(true)
    expect(gm.files.value.length).toBeGreaterThan(0)
  })

  it('a refresh while the keys rest neither reads the commit early nor reads it twice', async () => {
    const { gm, read } = await followingKeys()
    void gm.moveToCommit(3)
    await gm.refresh()
    expect(read).toEqual([])
    expect(gm.commit.value?.hash).toBe('2d6e914')

    await keysRest()
    expect(read.filter((entry) => entry.startsWith('files of'))).toEqual(['files of 2d6e914'])
  })

  it('ignores a move to a commit that isn’t in the history', async () => {
    const { gm, read } = await followingKeys()
    await gm.moveToCommit(99)
    await keysRest()
    expect(gm.commit.value?.hash).toBe('9f3a1c2')
    expect(gm.status.value).toBe('Ready')
    expect(read).toEqual([])
  })

  it('moving to a file selects it at once and reads its diff only when the keys have rested', async () => {
    const { gm, read } = await followingKeys()
    void gm.moveToFile(1)
    expect(gm.file.value?.path).toBe('src/main/resources/application.yml')
    expect(gm.diffLoading.value).toBe(true)
    expect(gm.activeHunks.value).toEqual([])
    expect(read).toEqual([])

    await keysRest()
    expect(read).toEqual(['diff of src/main/resources/application.yml'])
    expect(gm.diffLoading.value).toBe(false)
    expect(gm.activeHunks.value).toEqual(reservationConfigDiff)
  })

  it('reads only the file the keys stop on, and a clicked file at once', async () => {
    const { gm, read } = await followingKeys()
    void gm.moveToFile(1)
    void gm.moveToFile(0)
    await keysRest()
    expect(read).toEqual(['diff of src/main/java/com/example/inventory/reservation/ReservationExpiryJob.java'])
    expect(gm.activeHunks.value).toEqual(expiryJobDiff)

    read.length = 0
    void gm.moveToFile(0)
    await gm.selectFile(1)
    expect(read).toEqual(['diff of src/main/resources/application.yml'])
    await keysRest()
    expect(read).toHaveLength(1)
    expect(gm.activeHunks.value).toEqual(reservationConfigDiff)
  })

  it('says so when the commit the keys stopped on can’t be read', async () => {
    const { source } = recordingSource()
    const gm = await loadedManager(source)
    source.getCommitFiles = async () => {
      throw new Error('object file is empty')
    }
    void gm.moveToCommit(3)
    await keysRest()
    expect(gm.status.value).toBe('Couldn’t load changed files: object file is empty')
    expect(gm.filesLoading.value).toBe(false)
    expect(gm.files.value).toEqual([])
  })

  it('moving to a branch selects it at once, as a click would, and reads its newest commit when the keys have rested', async () => {
    const { gm, read } = await followingKeys()
    void gm.moveToBranch('main')
    expect(gm.selectedBranch.value).toBe('main')
    expect(gm.commit.value?.hash).toBe('c81f5a3')
    expect(gm.status.value).toBe('Selected main (tip c81f5a3)')
    expect(gm.filesLoading.value).toBe(true)
    expect(read).toEqual([])

    await keysRest()
    expect(read[0]).toBe('files of c81f5a3')
    expect(gm.files.value.length).toBeGreaterThan(0)
  })

  it('reads only the branch the keys stop on, and a clicked branch at once', async () => {
    const { gm, read } = await followingKeys()
    for (const branch of ['main', 'bugfix/sku-null-check', 'origin/release/2.4']) void gm.moveToBranch(branch)
    await keysRest()
    expect(read.filter((entry) => entry.startsWith('files of'))).toEqual(['files of e5d9a72'])

    read.length = 0
    void gm.moveToBranch('main')
    await gm.selectBranch('bugfix/sku-null-check')
    expect(read[0]).toBe('files of 2d6e914')
    await keysRest()
    expect(read).not.toContain('files of c81f5a3')
    expect(gm.selectedBranch.value).toBe('bugfix/sku-null-check')
  })

  it('moving to a repository makes it the open one at once, and reads it when the keys have rested a third of a second', async () => {
    const { gm, opened } = await followingKeys()
    void gm.moveToRepository('storefront')
    expect(gm.repository.value?.name).toBe('storefront-web')
    expect(gm.status.value).toBe('Opened storefront-web, in C:\\dev\\storefront-web')
    expect(gm.selectedBranch.value).toBe('develop')
    expect(gm.historyLoading.value).toBe(true)
    expect(gm.commits.value).toEqual([])
    expect(gm.branches.value.local).toEqual([])

    // The rest that is long enough for a commit is not long enough for a repository.
    await keysRest()
    expect(opened).toEqual([])
    await vi.advanceTimersByTimeAsync(REPOSITORY_KEYS_REST_MS - KEYS_REST_MS - 1)
    expect(opened).toEqual([])

    await vi.advanceTimersByTimeAsync(1)
    expect(opened).toEqual(['storefront'])
    expect(gm.historyLoading.value).toBe(false)
    expect(gm.uncommittedSelected.value).toBe(true)
    expect(gm.branches.value.local.map((branch) => branch.name)).toContain('develop')
    expect(gm.files.value.length).toBeGreaterThan(0)
  })

  it('opens only the repository the keys stop on, however many they were tapped past', async () => {
    const { gm, opened } = await followingKeys()
    for (const id of ['pricing', 'storefront', 'buildtools']) {
      void gm.moveToRepository(id)
      // A tap at a time: slower than a held key, and still inside the time the keys must rest.
      await vi.advanceTimersByTimeAsync(REPOSITORY_KEYS_REST_MS - 80)
    }
    expect(opened).toEqual([])
    await keysRestOnRepository()
    expect(opened).toEqual(['buildtools'])
    expect(gm.repository.value?.name).toBe('build-tools')
  })

  it('a click on a repository while the keys rest opens it at once, and the one the keys were on never opens', async () => {
    const { gm, opened } = await followingKeys()
    void gm.moveToRepository('storefront')
    await gm.selectRepository('pricing')
    expect(opened).toEqual(['pricing'])
    await keysRestOnRepository()
    expect(opened).toEqual(['pricing'])
    expect(gm.repository.value?.name).toBe('pricing-api')
  })

  it('passes over a repository whose row shows a problem, which a click still tries to open', async () => {
    const { gm, opened } = await followingKeys(withPricingMissing)
    await gm.moveToRepository('pricing')
    await keysRestOnRepository()
    expect(gm.repository.value?.name).toBe('inventory-service')
    expect(gm.status.value).toBe('Ready')
    expect(opened).toEqual([])

    await gm.selectRepository('pricing')
    expect(gm.repository.value?.name).toBe('pricing-api')
    expect(gm.status.value).toBe('Opened pricing-api, in C:\\dev\\pricing-api')
    expect(opened).toEqual(['pricing'])
  })

  it('still opens the repository the keys were on before they came to rest on one that can’t be opened', async () => {
    const { gm, opened } = await followingKeys(withPricingMissing)
    void gm.moveToRepository('storefront')
    void gm.moveToRepository('pricing')
    await keysRestOnRepository()
    // The highlight never left storefront-web, so that is what the screen must show.
    expect(opened).toEqual(['storefront'])
    expect(gm.repository.value?.name).toBe('storefront-web')
  })

  it('skips a refresh while the keys rest on a repository, as it does while one opens', async () => {
    const { gm, opened } = await followingKeys()
    void gm.moveToRepository('storefront')
    await gm.refresh({ announce: true })
    expect(gm.status.value).toBe('Opened storefront-web, in C:\\dev\\storefront-web')
    expect(opened).toEqual([])

    await keysRestOnRepository()
    expect(opened).toEqual(['storefront'])
  })

  it('ignores a move to a repository that isn’t on the list', async () => {
    const { gm, opened } = await followingKeys()
    await gm.moveToRepository('no-such-repository')
    await keysRestOnRepository()
    expect(gm.repository.value?.name).toBe('inventory-service')
    expect(opened).toEqual([])
  })
})

describe('useGitManager telling the user things', () => {
  type Manager = Awaited<ReturnType<typeof loadedManager>>
  /** What has been raised for the user to dismiss, without the ids. */
  const raised = (gm: Manager) => gm.toasts.value.map(({ kind, message, context }) => ({ kind, message, context }))
  const failing = (reason: string) => async (): Promise<never> => {
    throw new Error(reason)
  }

  it('keeps routine commentary to the status bar', async () => {
    const gm = await loadedManager()
    await gm.selectCommit(1)
    await gm.selectBranch('main')
    await gm.fetchRemote()
    await gm.checkoutBranch('main')
    await gm.refresh({ announce: true })
    expect(gm.status.value).toBe('Refreshed inventory-service')
    expect(gm.toasts.value).toEqual([])
  })

  it('raises a failed operation for the user to dismiss, naming the repository', async () => {
    const source = new MockGitDataSource()
    source.fetch = failing('could not reach origin')
    const gm = await loadedManager(source)
    await gm.fetchRemote()
    expect(gm.status.value).toBe('Failed: could not reach origin')
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: could not reach origin', context: 'inventory-service' }])
  })

  it('names the repository an operation ran in, even when another has been opened since', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    held.hold('push')
    const pushing = gm.push()
    await settle()
    await gm.selectRepository('pricing')
    await held.callsTo('push')[0]!.fail(new Error('the remote refused the push'))
    await pushing
    expect(gm.repository.value?.name).toBe('pricing-api')
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: the remote refused the push', context: 'inventory-service' }])
  })

  it('says a failure once, however often it happens, until it is dismissed', async () => {
    const source = new MockGitDataSource()
    source.fetch = failing('could not reach origin')
    const gm = await loadedManager(source)
    await gm.fetchRemote()
    await gm.fetchRemote()
    expect(gm.toasts.value).toHaveLength(1)
    gm.dismissToast(gm.toasts.value[0]!.id)
    await gm.fetchRemote()
    expect(gm.toasts.value).toHaveLength(1)
  })

  it('raises a failed load with its reason, which the emptied area doesn’t give', async () => {
    const source = new MockGitDataSource()
    source.getHistory = failing('disk error')
    const gm = await loadedManager(source)
    expect(gm.historyMessage.value).toBe('Couldn’t load history')
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Couldn’t load history: disk error', context: 'inventory-service' }])
  })

  it('raises another repository’s branches that can’t be read, naming that repository, and offers none for it', async () => {
    const source = new MockGitDataSource()
    const getBranches = source.getBranches.bind(source)
    source.getBranches = async (repoId) => (repoId === 'pricing' ? failing('Folder not found')() : getBranches(repoId))
    const gm = await loadedManager(source)
    await gm.openCompare()
    await gm.setCompareRepository('right', 'pricing')
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Couldn’t load branches: Folder not found', context: 'pricing-api' }])
    expect(gm.rightSide.value.repoId).toBe('pricing')
    expect(gm.rightBranches.value).toEqual([])
  })

  it('raises a branch whose files can’t be listed, naming its repository, and closes the list', async () => {
    const source = new MockGitDataSource()
    const gm = await loadedManager(source)
    await gm.openCompare()
    await gm.setCompareRepository('left', 'pricing')
    await gm.setCompareBranch('left', 'main')
    source.listBranchFiles = failing('not a valid object name')
    await gm.openBranchFilePicker('left')
    expect(gm.branchFilePicker.value).toBeNull()
    expect(gm.status.value).toBe('Couldn’t list the files on main: not a valid object name')
    expect(raised(gm)).toEqual([
      { kind: 'failure', message: 'Couldn’t list the files on main: not a valid object name', context: 'pricing-api' },
    ])
  })

  it('raises a repository list that can’t be read, and a refresh that fails, about no repository in particular', async () => {
    const offline = new MockGitDataSource()
    offline.listRepositories = failing('backend offline')
    expect(raised(await loadedManager(offline))).toEqual([{ kind: 'failure', message: 'Couldn’t load repositories: backend offline', context: null }])

    const source = new MockGitDataSource()
    const gm = await loadedManager(source)
    source.listRepositories = failing('disk asleep')
    await gm.refresh()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Couldn’t refresh: disk asleep', context: null }])
  })

  it('raises a failure that isn’t in a repository without naming one', async () => {
    const source = new MockGitDataSource()
    source.addRepository = failing('C:\\temp isn’t inside a git repository')
    const gm = await loadedManager(source)
    await gm.addRepository()
    expect(raised(gm)).toEqual([{ kind: 'failure', message: 'Failed: C:\\temp isn’t inside a git repository', context: null }])
  })

  it('doesn’t raise again what the user is already being shown: a failed clone in its dialog, a comparison in the diff area', async () => {
    const source = new MockGitDataSource()
    source.cloneRepository = failing('C:\\dev\\tools already exists and isn’t empty')
    source.compareFiles = failing('file not found')
    const gm = await loadedManager(source)

    gm.openCloneDialog()
    await gm.cloneRepository({ url: 'https://host/tools.git', name: 'tools' })
    expect(gm.cloneError.value).toBe('C:\\dev\\tools already exists and isn’t empty')
    expect(gm.status.value).toBe('Failed: C:\\dev\\tools already exists and isn’t empty')

    await gm.openCompare()
    expect(gm.diffMessage.value).toBe('Couldn’t compare these files')
    expect(gm.status.value).toBe('Couldn’t compare files: file not found')

    expect(gm.toasts.value).toEqual([])
  })

  it('says a comparison works again once it does, after having said it failed', async () => {
    const source = new MockGitDataSource()
    const compareFiles = source.compareFiles.bind(source)
    source.compareFiles = failing('file not found')
    const gm = await loadedManager(source)
    await gm.openCompare()
    expect(gm.status.value).toBe('Couldn’t compare files: file not found')

    source.compareFiles = compareFiles
    await gm.swapComparePaths()
    expect(gm.status.value).toBe('Comparing two files')
  })
})

describe('useGitManager showing a commit’s details', () => {
  it('loads the selected commit’s details with its files, and the next commit’s when another is picked', async () => {
    const gm = await loadedManager()
    expect(gm.commitDetails.value).toMatchObject({ hash: '9f3a1c2', subject: 'Add reservation expiry job', parents: ['4e7b0d9'] })
    expect(gm.commitDetails.value?.body).toContain('Refs: INV-212')
    expect(gm.detailsLoading.value).toBe(false)
    await gm.selectCommit(2)
    expect(gm.commitDetails.value).toMatchObject({ hash: 'c81f5a3', parents: ['6b2f0e1', '2d6e914'] })
  })

  it('drops details that arrive after another commit was picked', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    held.hold('getCommitDetails')
    const first = gm.selectCommit(1)
    const second = gm.selectCommit(2)
    await settle()
    expect(gm.detailsLoading.value).toBe(true)
    expect(gm.commitDetails.value).toBeNull()
    await held.callsTo('getCommitDetails')[1]!.release()
    await held.callsTo('getCommitDetails')[0]!.release()
    await Promise.all([first, second])
    expect(gm.commitDetails.value?.hash).toBe('c81f5a3')
  })

  it('reports details that couldn’t load, empties only them, and reads them again on the next refresh', async () => {
    const held = heldSource()
    const gm = await loadedManager(held.source)
    held.hold('getCommitDetails')
    const selecting = gm.selectCommit(1)
    await settle()
    await held.callsTo('getCommitDetails')[0]!.fail(new Error('git crashed'))
    await selecting
    expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message: 'Couldn’t load commit details: git crashed', context: 'inventory-service' }])
    expect(gm.commitDetails.value).toBeNull()
    expect(gm.files.value.length).toBeGreaterThan(0)

    held.letThrough('getCommitDetails')
    await gm.refresh()
    expect(gm.commitDetails.value?.hash).toBe('4e7b0d9')
  })

  it('doesn’t read details again on a refresh when they loaded: a commit never changes', async () => {
    const source = new MockGitDataSource()
    const gm = await loadedManager(source)
    const details = vi.spyOn(source, 'getCommitDetails')
    await gm.refresh()
    expect(details).not.toHaveBeenCalled()
    expect(gm.commitDetails.value?.hash).toBe('9f3a1c2')
  })

  it('has no details once the last repository is taken off the list', async () => {
    const gm = await loadedManager()
    for (const repo of [...gm.repositories.value]) await gm.removeRepository(repo.id)
    expect(gm.commitDetails.value).toBeNull()
  })

  describe('following the arrow keys', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('reads only the details of the commit the keys stop on', async () => {
      const source = new MockGitDataSource()
      const gm = await loadedManager(source)
      const details = vi.spyOn(source, 'getCommitDetails')
      for (const index of [1, 2, 3]) {
        void gm.moveToCommit(index)
        expect(gm.commitDetails.value).toBeNull()
        await vi.advanceTimersByTimeAsync(KEYS_REST_MS / 3)
      }
      await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
      expect(details.mock.calls.map(([, hash]) => hash)).toEqual(['2d6e914'])
      expect(gm.commitDetails.value?.hash).toBe('2d6e914')
    })
  })

  describe('copying the hash', () => {
    it('puts the full hash on the clipboard and says so', async () => {
      const copied: string[] = []
      const gm = useGitManager(new MockGitDataSource(), {
        comparePaths: { ...SAMPLE_COMPARE_PATHS },
        clipboard: { writeText: async (text) => void copied.push(text) },
      })
      const full = '9f3a1c2d4e5f60718293a4b5c6d7e8f901234567'
      await gm.copyHash(full)
      expect(copied).toEqual([full])
      expect(gm.status.value).toBe('Copied the full hash of 9f3a1c2')
    })

    it('uses the browser’s clipboard unless told otherwise', async () => {
      const writeText = vi.fn(async () => {})
      vi.stubGlobal('navigator', { clipboard: { writeText } })
      try {
        await manager().copyHash('9f3a1c2')
        expect(writeText).toHaveBeenCalledWith('9f3a1c2')
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('reports a clipboard that refused', async () => {
      const gm = useGitManager(new MockGitDataSource(), {
        comparePaths: { ...SAMPLE_COMPARE_PATHS },
        clipboard: { writeText: async () => Promise.reject(new Error('Document is not focused')) },
      })
      await gm.copyHash('9f3a1c2')
      expect(gm.toasts.value).toMatchObject([{ kind: 'failure', message: 'Couldn’t copy the hash: Document is not focused' }])
    })
  })
})

describe('useGitManager showing the uncommitted changes', () => {
  /** A source over copies of the samples, and storefront-web's working tree, which a test may change as the user would. */
  function changeableSource() {
    const repositories = structuredClone(sampleRepositories)
    const storefront = repositories.find((repo) => repo.id === 'storefront')!
    return { source: new MockGitDataSource(repositories), storefront }
  }

  async function openedOnStorefront(source: GitDataSource = new MockGitDataSource()) {
    const gm = await loadedManager(source)
    await gm.selectRepository('storefront')
    return gm
  }

  const paths = (gm: ReturnType<typeof manager>) => gm.files.value.map((file) => file.path)
  /** storefront-web's rows: the staged halves, then the rest; a partly staged file is in both. */
  const ROWS = stagingRows(storefrontWorkingTree)
  const rowOf = (group: StagingGroup, path: string) => ROWS.findIndex((row) => row.group === group && row.path === path)
  const hunksOf = (diff: FileDiff | undefined) => (diff?.kind === 'hunks' ? diff.hunks : undefined)

  it('opens a repository with uncommitted changes on them: their files, and the first one’s diff', async () => {
    const gm = await openedOnStorefront()
    expect(gm.hasUncommitted.value).toBe(true)
    expect(gm.uncommittedSelected.value).toBe(true)
    expect(gm.commit.value).toBeUndefined()
    expect(gm.commitDetails.value).toBeNull()
    expect(paths(gm)).toEqual(ROWS.map((row) => row.path))
    expect(new Set(paths(gm)).size).toBe(gm.repository.value?.changedFileCount)
    expect(gm.file.value).toMatchObject({ path: 'src/cart/CartDrawer.tsx', staged: 'part', group: 'staged' })
    expect(gm.activeHunks.value).toEqual(hunksOf(storefrontWorkingTree[0]!.stagedDiff))
    expect(gm.status.value).toBe('Opened storefront-web, in C:\\dev\\storefront-web')
  })

  it('opens a clean repository on its newest commit, with no row for uncommitted changes', async () => {
    const gm = await loadedManager()
    expect(gm.hasUncommitted.value).toBe(false)
    expect(gm.uncommittedSelected.value).toBe(false)
    await gm.selectUncommitted()
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('9f3a1c2')
  })

  it('goes back to the uncommitted changes from a commit, closing compare as any selection does', async () => {
    const gm = await openedOnStorefront()
    await gm.selectCommit(1)
    await gm.openCompare()
    expect(gm.commit.value?.hash).toBe('b3e7d10')

    await gm.selectUncommitted()
    expect(gm.uncommittedSelected.value).toBe(true)
    expect(gm.compareOpen.value).toBe(false)
    expect(gm.selectedFileIndex.value).toBe(0)
    expect(paths(gm)).toHaveLength(ROWS.length)
    expect(gm.status.value).toBe('Viewing uncommitted changes')
  })

  it('selecting a commit or a branch leaves the uncommitted changes', async () => {
    const gm = await openedOnStorefront()
    await gm.selectCommit(0)
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('5f8c2a4')
    expect(paths(gm)).toEqual(['.gitignore'])

    await gm.selectUncommitted()
    await gm.selectBranch('main')
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('92d0f6c')
  })

  it('shows an untracked folder’s files and a submodule’s commits, which have no lines to draw', async () => {
    const gm = await openedOnStorefront()
    await gm.selectFile(paths(gm).indexOf('docs/checkout/'))
    expect(gm.fileDiff.value).toEqual({ kind: 'folder', files: ['docs/checkout/empty-cart.png', 'docs/checkout/flow.md'], more: 0 })
    expect(gm.activeHunks.value).toEqual([])
    expect(gm.diffMessage.value).toBeNull()

    await gm.selectFile(paths(gm).indexOf('vendor/design-tokens'))
    expect(gm.fileDiff.value).toMatchObject({ kind: 'submodule', changesInside: true })
    expect(gm.diffMessage.value).toBeNull()
  })

  it('reports uncommitted changes that couldn’t be read, and empties only the file list', async () => {
    const source = new MockGitDataSource()
    source.getWorkingTreeFiles = async () => {
      throw new Error('index.lock exists')
    }
    const gm = await openedOnStorefront(source)
    expect(gm.status.value).toBe('Couldn’t load uncommitted changes: index.lock exists')
    expect(gm.files.value).toEqual([])
    expect(gm.uncommittedSelected.value).toBe(true)
    expect(gm.commits.value).toHaveLength(3)
  })

  it('makes the repository’s count agree with the changes the row read, whichever is newer', async () => {
    const { source, storefront } = changeableSource()
    const gm = await loadedManager(source)
    // Committed outside the app after the list was read, before the row read them.
    const listed = (await source.listRepositories()).find((repo) => repo.id === 'storefront')!
    source.listRepositories = async () => [listed]
    storefront.workingTree = storefront.workingTree.slice(0, 2)
    await gm.selectRepository('storefront')
    // Counted by path: the partly staged file is a row in each group.
    expect(paths(gm)).toHaveLength(3)
    expect(gm.repository.value?.changedFileCount).toBe(2)
  })

  it('shows the newest commit when the changes it was about to show have all gone', async () => {
    const { source, storefront } = changeableSource()
    const gm = await loadedManager(source)
    const listed = (await source.listRepositories()).find((repo) => repo.id === 'storefront')!
    source.listRepositories = async () => [listed]
    storefront.workingTree = []
    await gm.selectRepository('storefront')
    expect(gm.uncommittedSelected.value).toBe(false)
    expect(gm.hasUncommitted.value).toBe(false)
    expect(gm.commit.value?.hash).toBe('5f8c2a4')
    expect(paths(gm)).toEqual(['.gitignore'])
  })

  describe('read beside the history, which they don’t need', () => {
    it('reads them while the history is still loading', async () => {
      const held = heldSource()
      const gm = await loadedManager(held.source)
      held.hold('getHistory')
      const opened = gm.selectRepository('storefront')
      await settle()
      expect(gm.historyLoading.value).toBe(true)
      expect(paths(gm)).toHaveLength(ROWS.length)
      expect(gm.filesLoading.value).toBe(false)
      expect(gm.activeHunks.value).not.toEqual([])
      await held.callsTo('getHistory')[0]!.release()
      await opened
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(paths(gm)).toHaveLength(ROWS.length)
    })

    it('shows them though the history couldn’t be read', async () => {
      const source = new MockGitDataSource()
      const getHistory = source.getHistory.bind(source)
      source.getHistory = async (repoId, limit) => {
        if (repoId === 'storefront') throw new Error('bad object HEAD')
        return getHistory(repoId, limit)
      }
      const gm = await openedOnStorefront(source)
      expect(gm.historyMessage.value).toBe('Couldn’t load history')
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(paths(gm)).toHaveLength(ROWS.length)
      expect(gm.file.value?.path).toBe('src/cart/CartDrawer.tsx')
      expect(gm.activeHunks.value).not.toEqual([])
    })

    it('opens the newest commit once the history comes, when the changes had gone before it', async () => {
      const { source, storefront } = changeableSource()
      const held = heldSource(source)
      const gm = await loadedManager(held.source)
      const listed = (await source.listRepositories()).find((repo) => repo.id === 'storefront')!
      source.listRepositories = async () => [listed]
      storefront.workingTree = []
      held.hold('getHistory')
      const opened = gm.selectRepository('storefront')
      await settle()
      expect(gm.uncommittedSelected.value).toBe(false)
      await held.callsTo('getHistory')[0]!.release()
      await opened
      expect(gm.commit.value?.hash).toBe('5f8c2a4')
      expect(paths(gm)).toEqual(['.gitignore'])
    })
  })

  describe('kept up to date by a refresh', () => {
    it('reads the files and the selected file’s diff again, keeping that file selected by its path', async () => {
      const { source, storefront } = changeableSource()
      const gm = await openedOnStorefront(source)
      await gm.selectFile(paths(gm).indexOf('src/styles/theme.css'))
      const edited = { oldStart: 1, newStart: 1, context: '', lines: ['-a', '+b'] }
      storefront.workingTree = [
        {
          path: 'README.md',
          status: 'M',
          kind: 'file',
          untracked: false,
          staged: 'none',
          stagedHalf: null,
          unstagedHalf: { status: 'M' },
          conflicted: false,
          diff: { kind: 'hunks', hunks: [] },
        },
        { ...storefront.workingTree[2]!, diff: { kind: 'hunks', hunks: [edited] } },
      ]

      await gm.refresh()
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(paths(gm)).toEqual(['README.md', 'src/styles/theme.css'])
      expect(gm.file.value?.path).toBe('src/styles/theme.css')
      expect(gm.activeHunks.value).toEqual([edited])
      expect(gm.repository.value?.changedFileCount).toBe(2)
    })

    it('keeps the files on screen while they are read again', async () => {
      const held = heldSource()
      const gm = await openedOnStorefront(held.source)
      const shown = paths(gm)
      held.hold('getWorkingTreeFiles')
      const refreshed = gm.refresh()
      await settle()
      expect(held.callsTo('getWorkingTreeFiles')).toHaveLength(1)
      expect(gm.filesLoading.value).toBe(false)
      expect(paths(gm)).toEqual(shown)
      await held.callsTo('getWorkingTreeFiles')[0]!.release()
      await refreshed
    })

    it('keeps a file clicked while the files are read again', async () => {
      const held = heldSource()
      const gm = await openedOnStorefront(held.source)
      held.hold('getWorkingTreeFiles')
      const refreshed = gm.refresh()
      await settle()
      await gm.selectFile(rowOf('unstaged', 'src/legacy/analytics.js'))
      await held.callsTo('getWorkingTreeFiles')[0]!.release()
      await refreshed

      expect(gm.file.value?.path).toBe('src/legacy/analytics.js')
      expect(gm.activeHunks.value).toEqual(hunksOf(storefrontWorkingTree[3]!.diff))
    })

    it('summarises the first file’s large diff again when the one drawn anyway has no changes any more', async () => {
      const { source, storefront } = changeableSource()
      const large = Array.from({ length: LARGE_DIFF_LINES + 1 }, (_, i) => `+line ${i}`)
      source.getWorkingTreeDiff = async () => ({ kind: 'hunks', hunks: [{ oldStart: 0, newStart: 1, context: '', lines: large }] })
      const gm = await openedOnStorefront(source)
      await gm.selectFile(3)
      gm.showLargeDiff()
      expect(gm.largeDiff.value).toBeNull()
      storefront.workingTree = storefront.workingTree.slice(0, 2)

      await gm.refresh()
      expect(gm.file.value?.path).toBe('src/cart/CartDrawer.tsx')
      expect(gm.largeDiff.value).not.toBeNull()
    })

    it('selects the first file when the selected one has no changes any more', async () => {
      const { source, storefront } = changeableSource()
      const gm = await openedOnStorefront(source)
      await gm.selectFile(3)
      storefront.workingTree = storefront.workingTree.slice(0, 2)

      await gm.refresh()
      expect(gm.selectedFileIndex.value).toBe(0)
      expect(gm.file.value?.path).toBe('src/cart/CartDrawer.tsx')
    })

    it('shows the newest commit once everything is committed or discarded', async () => {
      const { source, storefront } = changeableSource()
      const gm = await openedOnStorefront(source)
      storefront.workingTree = []

      await gm.refresh()
      expect(gm.hasUncommitted.value).toBe(false)
      expect(gm.uncommittedSelected.value).toBe(false)
      expect(gm.commit.value?.hash).toBe('5f8c2a4')
      expect(paths(gm)).toEqual(['.gitignore'])
    })

    it('shows the newest commit when the changes went between reading the list and reading them', async () => {
      const { source, storefront } = changeableSource()
      const held = heldSource(source)
      const gm = await openedOnStorefront(held.source)
      held.hold('getWorkingTreeFiles')
      const refreshed = gm.refresh()
      await settle()
      expect(gm.repository.value?.changedFileCount).toBe(storefrontWorkingTree.length)
      storefront.workingTree = []
      await held.callsTo('getWorkingTreeFiles')[0]!.release()
      await refreshed

      expect(gm.repository.value?.changedFileCount).toBe(0)
      expect(gm.uncommittedSelected.value).toBe(false)
      expect(gm.commit.value?.hash).toBe('5f8c2a4')
    })

    it('reports changes that couldn’t be read again, and reads no diff for them', async () => {
      const held = heldSource()
      const gm = await openedOnStorefront(held.source)
      held.hold('getWorkingTreeFiles')
      held.hold('getWorkingTreeDiff')
      const refreshed = gm.refresh()
      await settle()
      await held.callsTo('getWorkingTreeFiles')[0]!.fail(new Error('index.lock exists'))
      await refreshed

      expect(gm.status.value).toBe('Couldn’t load uncommitted changes: index.lock exists')
      expect(held.callsTo('getWorkingTreeDiff')).toEqual([])
      expect(gm.uncommittedSelected.value).toBe(true)
    })

    it('shows the row for changes made outside the app, without moving the selection to it', async () => {
      const repositories = structuredClone(sampleRepositories)
      const inventory = repositories[0]!
      const gm = await loadedManager(new MockGitDataSource(repositories))
      inventory.workingTree = structuredClone(storefrontWorkingTree.slice(0, 1))

      await gm.refresh()
      expect(gm.hasUncommitted.value).toBe(true)
      expect(gm.uncommittedSelected.value).toBe(false)
      expect(gm.commit.value?.hash).toBe('9f3a1c2')
    })
  })

  describe('following the arrow keys', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('moving to the row selects it at once, and reads its files only when the keys have rested', async () => {
      const source = new MockGitDataSource()
      const gm = await openedOnStorefront(source)
      await gm.selectCommit(0)
      const reads: string[] = []
      const getWorkingTreeFiles = source.getWorkingTreeFiles.bind(source)
      source.getWorkingTreeFiles = (repoId) => (reads.push(repoId), getWorkingTreeFiles(repoId))

      void gm.moveToUncommitted()
      expect(gm.uncommittedSelected.value).toBe(true)
      expect(gm.commit.value).toBeUndefined()
      expect(reads).toEqual([])
      await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
      expect(reads).toEqual(['storefront'])
      expect(paths(gm)).toHaveLength(ROWS.length)
    })
  })
})
