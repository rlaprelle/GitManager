import { computed, ref, watch } from 'vue'
import type { GitDataSource, RepositoryOperation, RunningOperation } from '@/services/GitDataSource'
import type {
  BlockedChanges,
  Branches,
  CheckoutOptions,
  CheckoutTarget,
  CloneRequest,
  Commit,
  CommitDetails,
  CompareSide,
  CreateBranchRequest,
  FileChange,
  FileDiff,
  HistoryPage,
  Hunk,
  LocalBranch,
  OperationResult,
  PullOptions,
  Repository,
  StashEntry,
  StashMode,
  StashToResolve,
  UnfinishedOperation,
} from '@/types/git'
import { blockedElsewhereMessage, destinationOf, remotesToCheckOut } from '@/lib/checkout'
import { CLONE_CANCELLED, cloneProgressLabel, isCloneCancelled } from '@/lib/clone'
import { NOTHING_CHANGED } from '@/lib/commit'
import { errorMessage } from '@/lib/errorMessage'
import { DIFF_TOO_LARGE, type DiffSize, diffSize, isDiffTooLarge, isLargeDiff } from '@/lib/largeDiff'
import { divergedElsewhereMessage } from '@/lib/merge'
import { headLabel as describeHead, pluralize, shortHash, splitPath } from '@/lib/format'
import { lastOpenedId, repositoryMessage, repositoryToOpen } from '@/lib/repositoryList'
import { NO_BRANCH_CHECKED_OUT, REMOTE_BUTTONS_UNKNOWN, type RemoteButtons, remoteButtonsFor, whileBeingFetched } from '@/lib/remoteButtons'
import { type HeaderNote, headerTracking, syncOf, trackingOf } from '@/lib/tracking'
import { type StagingRow, keptRow, keyOf, stagingRows } from '@/lib/staging'
import { stashRefName } from '@/lib/stash'
import { type PatchDirection, runActionFor } from '@/lib/partialStaging'
import { isWorkingTreeChange } from '@/lib/workingTree'
import { repositoryIdOf } from '@/lib/worktrees'
import type { CommitDrafts } from './commitDrafts'
import { useDeleteFlow } from './deleteFlow'
import { type DiffModeMemory, diffModeMemory } from './diffModeMemory'
import { useFetchAllFlow } from './fetchAllFlow'
import { type LatestLoad, latestLoad } from './latestLoad'
import { useFolderSearchFlow } from './folderSearchFlow'
import { type MergeDrafts, mergeDrafts } from './mergeDrafts'
import { useConflictResolver } from './conflictResolver'
import { useMergeFlow } from './mergeFlow'
import { useParentFlow } from './parentFlow'
import { type ReportOptions, useReporter } from './reporter'
import { useRepositoryFinder } from './repositoryFinder'
import { type RepositoryListMemory, repositoryListMemory } from './repositoryListMemory'
import { type RowChoice, useStagingFlow } from './stagingFlow'
import { useStashFlow } from './stashFlow'
import { useStashReturnFlow } from './stashReturnFlow'

export type DiffMode = 'git' | 'simple'

/** How many of a repository's newest commits the history shows at first, and how many more each "show more" adds. */
export const HISTORY_LIMIT = 200

/**
 * How long the arrow keys must rest on a commit, a file or a branch before it is read: long enough that a
 * key held down, which repeats some thirty times a second, reads none of the rows it passes, and short
 * enough that a single press doesn't feel held back. (A held key reads two rows, not one: the first,
 * because a keyboard waits longer than this before it starts to repeat, and the one it stops on.)
 */
export const KEYS_REST_MS = 100

/**
 * How long they must rest on a repository before it is opened. Longer, because opening one is the most
 * there is to read and replaces the whole screen: at a third of a second, tapping past several
 * repositories, a press at a time, opens only the one the keys stop on.
 */
export const REPOSITORY_KEYS_REST_MS = 330

/** For a click, which is read at once: no rest at all. */
const AT_ONCE = 0

/** A changed file whose diff has no lines: git shows none for a binary file, an empty one, or a move without edits. */
export const NO_TEXT_CHANGES = 'No text changes to show: a binary file, an empty one, or moved without edits'

export interface GitManagerOptions {
  comparePaths: { left: string; right: string }
  /** Where merges being resolved are kept across restarts; localStorage unless a test says otherwise. */
  mergeDrafts?: MergeDrafts
  /** False when the host doesn't offer merging (`merge` isn't among its operations): a diverged Pull then offers nothing. */
  canMerge?: boolean
  /** Where Copy puts a hash; the browser's clipboard unless a test says otherwise. */
  clipboard?: ClipboardLike
  /** Where half-written commit messages are kept across restarts; localStorage unless a test says otherwise. */
  commitDrafts?: CommitDrafts
  /** What is remembered about the repository list across restarts; localStorage unless a test says otherwise. */
  repositoryListMemory?: RepositoryListMemory
  /** Where the diff view the user chose is kept; localStorage unless a test says otherwise. */
  diffModeMemory?: DiffModeMemory
}

/** The part of the browser's clipboard the app uses. */
export interface ClipboardLike {
  writeText(text: string): Promise<void>
}

/** A Pull that couldn't fast-forward: where it ran, the upstream that could be merged, and what the source said. */
interface DivergedPull {
  repo: Repository
  upstream: string
  message: string
}

/** A checkout waiting for the user to agree to leave a detached HEAD's commits behind. */
export interface PendingCheckout {
  target: CheckoutTarget
  /** The branch as the user clicked it: 'main', or 'origin/feature'. */
  branch: string
  /** The branch HEAD would end on: 'main', or 'feature' for origin/feature. */
  destination: string
  commitsLeft: number
}

/** A checkout or pull waiting for the user to decide whether to stash uncommitted changes that are in the way. */
export type PendingBlockedChanges =
  | ({
      kind: 'checkout'
      target: CheckoutTarget
      branch: string
      destination: string
      leaveCommits: boolean
    } & BlockedChanges)
  | ({
      kind: 'pull'
      branch: string
    } & BlockedChanges)

/** A switch or a pull that went ahead, whose stashed changes conflict where it went, and what the source said. */
interface LeftStashed {
  repo: Repository
  toResolve: StashToResolve
  message: string
}

/** A checkout the user asked for: what to switch to, the branch as they clicked it, and how. */
interface CheckoutRequest {
  target: CheckoutTarget
  branch: string
  options: CheckoutOptions
}

const NO_BRANCHES: Branches = { local: [], remote: [], remotes: [] }
const NO_HISTORY: HistoryPage = { commits: [], hasMore: false }
const NO_DIFF: FileDiff = { kind: 'hunks', hunks: [] }
/** What the diff area shows a file of when the Uncommitted changes row is selected, rather than a commit. */
const UNCOMMITTED = 'uncommitted'

/** `announce`: an explicit refresh, reported in the status bar; otherwise it is silent. */
interface RefreshOptions {
  announce?: boolean
}

export function useGitManager(source: GitDataSource, options: GitManagerOptions) {
  const repositories = ref<Repository[]>([])
  const loading = ref(true)
  /**
   * Everything the app tells the user goes through `report`, by what it means (info, notice, warn,
   * failure); the reporter decides where each appears. `status` and `toasts` are what it shows.
   */
  const { report, status, toasts, dismissToast } = useReporter()

  const selectedRepoId = ref<string | null>(null)
  const selectedBranch = ref<string | null>(null)
  const selectedCommitIndex = ref(0)
  /** The history's Uncommitted changes row is selected, rather than the commit at `selectedCommitIndex`. */
  const uncommittedSelected = ref(false)
  /** A stash in the sidebar is selected (identified by its commit hash), rather than a commit or uncommitted changes. */
  const selectedStashHash = ref<string | null>(null)
  const selectedFileIndex = ref(0)
  const listMemory = options.repositoryListMemory ?? repositoryListMemory()
  const rememberedDiffMode = options.diffModeMemory ?? diffModeMemory()
  const chosenDiffMode = ref<DiffMode>(rememberedDiffMode.load())

  // Each area loads separately when its selection changes; see latestLoad.
  const branchesLoad = latestLoad<Branches>(NO_BRANCHES)
  const historyLoad = latestLoad<HistoryPage>(NO_HISTORY)
  const stashesLoad = latestLoad<StashEntry[]>([])
  /** The selected commit's files, a stash's files, or the uncommitted changes (`WorkingTreeChange`s) while their row is selected. */
  const filesLoad = latestLoad<FileChange[]>([])
  const detailsLoad = latestLoad<CommitDetails | null>(null)
  const diffLoad = latestLoad<FileDiff>(NO_DIFF)
  const compareLoad = latestLoad<Hunk[]>([])
  /** Whether the latest failure of each diff area was DIFF_TOO_LARGE; read only while that area has `failed`. */
  const diffTooLarge = ref(false)
  const compareTooLarge = ref(false)
  /** The user asked to see the large diff each area shows; a new file, commit or pair of files asks again. */
  const diffShownWhole = ref(false)
  const compareShownWhole = ref(false)
  const unfinishedLoad = latestLoad<UnfinishedOperation | null>(null)

  /** How many commits the open repository's history asks for; grows with showMoreHistory. */
  const historyLimit = ref(HISTORY_LIMIT)
  const loadingMoreHistory = ref(false)

  /** The operation running now (one at a time), or null. */
  const runningOperation = ref<RunningOperation | null>(null)
  const operationRunning = computed(() => runningOperation.value !== null)
  const pendingCheckout = ref<PendingCheckout | null>(null)
  const pendingBlockedChanges = ref<PendingBlockedChanges | null>(null)

  const cloneDialogOpen = ref(false)
  /** The folder clones go into, once the user has picked one. */
  const cloneFolder = ref<string | null>(null)
  /** While a clone runs: 'Cloning tools… Receiving objects 42%'. */
  const cloneProgress = ref<string | null>(null)
  /** Why the last clone failed, shown in the dialog so the user can correct it and try again. */
  const cloneError = ref<string | null>(null)
  /** Cancel was pressed before the source had started the clone (it waits for a refresh first). */
  let cloneCancelRequested = false

  const newBranchDialogOpen = ref(false)
  /** Why the last attempt to create a branch failed, shown in the dialog so the user can correct it. */
  const newBranchError = ref<string | null>(null)

  const compareOpen = ref(false)
  const leftSide = ref<CompareChoice>(workingTreeChoice(options.comparePaths.left))
  const rightSide = ref<CompareChoice>(workingTreeChoice(options.comparePaths.right))
  const leftPath = computed(() => leftSide.value.path)
  const rightPath = computed(() => rightSide.value.path)
  /** Other repositories' branches, for a side that compares a file from one; the open one's are `branches`. */
  const otherBranches = ref<Record<string, Branches>>({})
  /** The in-app list of a branch's files, open for one side. */
  const branchFilePicker = ref<BranchFilePicker | null>(null)

  // ---- derived state ----

  const repository = computed<Repository | undefined>(
    () => repositories.value.find((r) => r.id === selectedRepoId.value),
  )

  /** What the repository list shows, and what narrows it: the text typed and the filter. */
  const finder = useRepositoryFinder({ repositories, open: repository, record: listMemory.record })
  const { arrangedRepositories } = finder

  const branches = computed(() => branchesLoad.value.value)
  /** What the user typed to find a branch; cleared when another repository opens, whose branches it wasn't about. */
  const branchFindText = ref('')
  /** Remote branches the sidebar offers to check out (those with no local branch of their name). */
  const checkoutableRemotes = computed(() => remotesToCheckOut(branches.value))
  const remoteBranchNames = computed(() => branches.value.remote.map((branch) => branch.name))
  const commits = computed<Commit[]>(() => historyLoad.value.value.commits)
  const historyHasMore = computed(() => historyLoad.value.value.hasMore)
  const stashes = computed<StashEntry[]>(() => stashesLoad.value.value)
  const selectedStash = computed<StashEntry | null>(() =>
    selectedStashHash.value === null ? null : (stashes.value.find((entry) => entry.hash === selectedStashHash.value) ?? null),
  )

  /** The selected commit; undefined while the Uncommitted changes row or a stash is selected, or there are no commits. */
  const commit = computed<Commit | undefined>(() => {
    if (uncommittedSelected.value || selectedStash.value !== null) return undefined
    const list = commits.value
    return list[Math.min(selectedCommitIndex.value, list.length - 1)]
  })

  /**
   * The open repository has uncommitted changes, so the history shows their row. Its count is the repository
   * list's, which the row's own reading of them updates (`agreeOnCount`): the two never disagree. Amend mode
   * shows the row too, with nothing changed, since its message box is where the last commit is reworded.
   */
  const hasUncommitted = computed(() => Boolean(repository.value?.changedFileCount) || staging.amending.value !== null)

  /** The open repository's branches have been read; false while they load, and when they couldn't be. */
  const branchesKnown = computed(() => !branchesLoad.loading.value && !branchesLoad.failed.value)

  /** The checked-out branch as the branch list has it: null when it isn't listed (no commit yet), undefined while unknown. */
  const checkedOutListed = computed<LocalBranch | null | undefined>(() => {
    const name = repository.value?.currentBranch
    if (!name || !branchesKnown.value) return undefined
    return branches.value.local.find((local) => local.name === name) ?? null
  })

  /** The uncommitted changes, each path once, while their row is selected; empty otherwise. */
  const workingTreeChanges = computed(() => (uncommittedSelected.value ? filesLoad.value.value.filter(isWorkingTreeChange) : []))
  /** True unless the uncommitted changes are loaded on screen and contain no untracked files or folders. */
  const hasUntracked = computed(() => !uncommittedSelected.value || workingTreeChanges.value.some((change) => change.untracked))

  /** The uncommitted changes as their list shows them, staged rows first; empty unless their row is selected. */
  const uncommittedRows = computed<StagingRow[]>(() => stagingRows(workingTreeChanges.value))

  /**
   * The rows of the file list: the selected commit's files, or the uncommitted changes' rows (a partly staged
   * file twice, once in each group). `selectedFileIndex` is a place among these.
   */
  const files = computed<FileChange[]>(() => (uncommittedSelected.value ? uncommittedRows.value : filesLoad.value.value))

  const file = computed<FileChange | undefined>(() => {
    const list = files.value
    return list[Math.min(selectedFileIndex.value, list.length - 1)]
  })

  /** The checked-out branch's name, or '' when HEAD is detached. */
  const currentBranch = computed(() => repository.value?.currentBranch ?? '')
  /** What the header and status bar call HEAD: the branch, or 'detached HEAD'. */
  const headLabel = computed(() => describeHead(repository.value?.currentBranch ?? null))

  /**
   * What the header says beside the checked-out branch: '↑2 vs origin/main', or why it has no counts
   * ('local only'). Null when there is nothing to say, or no branch is checked out.
   */
  const headerSync = computed<HeaderNote | null>(() => {
    const local = branches.value.local.find((b) => b.name === currentBranch.value)
    return local ? headerTracking(local, trackingOf(local, branches.value)) : null
  })

  /**
   * Whether Fetch, Pull and Push can work in the open repository, and what each button says of itself.
   * Until its branches are known (they are loading, or couldn't be read) nothing is held back, and
   * the data source has the last word. While it is being fetched with the others, none of the three can.
   */
  const remoteButtons = computed<RemoteButtons>(() => {
    const repo = repository.value
    const buttons = repo && branchesKnown.value ? remoteButtonsFor(branches.value, repo.currentBranch) : REMOTE_BUTTONS_UNKNOWN
    return fetching.openIsFetched.value ? whileBeingFetched(buttons) : buttons
  })

  /** What the history pane says instead of rows: loading, couldn't load, or no commits; null when it has rows. */
  const historyMessage = computed<string | null>(() => {
    if (historyLoad.loading.value) return 'Loading history…'
    if (historyLoad.failed.value) return 'Couldn’t load history'
    if (repository.value && commits.value.length === 0) return 'No commits yet'
    return null
  })

  /** Two arbitrary files have no shared history, so only the simple diff applies. */
  const diffMode = computed<DiffMode>(() => (compareOpen.value ? 'simple' : chosenDiffMode.value))

  /** What the diff area shows for the selected file: its hunks, an untracked folder's files, or a submodule's commits. */
  const fileDiff = computed<FileDiff>(() => diffLoad.value.value)
  const fileHunks = computed<Hunk[]>(() => (fileDiff.value.kind === 'hunks' ? fileDiff.value.hunks : []))

  const activeHunks = computed<Hunk[]>(() => (compareOpen.value ? compareLoad.value.value : fileHunks.value))

  /**
   * What each run's button in the diff does: stage it, from a row not staged, or unstage it, from a staged one. Null
   * (no buttons) unless an uncommitted change is selected and compare is closed (`runActionFor` says which files).
   */
  const runAction = computed<PatchDirection | null>(() => {
    if (!uncommittedSelected.value || compareOpen.value) return null
    return runActionFor(file.value as StagingRow | undefined)
  })

  /**
   * What the diff area says instead of lines; null when it has lines, or while they load. Empty
   * lines mean "nothing to show" only when the load worked: a failed one leaves them empty too.
   */
  const diffMessage = computed<string | null>(() => (compareOpen.value ? compareMessage() : commitDiffMessage()))

  function commitDiffMessage(): string | null {
    if (filesLoad.loading.value || diffLoad.loading.value) return null
    // Amend mode shows the Uncommitted changes row with nothing in it.
    if (uncommittedSelected.value && files.value.length === 0 && !filesLoad.failed.value) return NOTHING_CHANGED
    if (!file.value) return null
    if (diffLoad.failed.value) return diffTooLarge.value ? DIFF_TOO_LARGE : 'Couldn’t load this diff'
    return fileDiff.value.kind === 'hunks' && fileHunks.value.length === 0 ? NO_TEXT_CHANGES : null
  }

  function compareMessage(): string | null {
    if (compareLoad.loading.value || !bothSidesChosen()) return null
    if (compareLoad.failed.value) return compareTooLarge.value ? DIFF_TOO_LARGE : 'Couldn’t compare these files'
    return compareLoad.value.value.length === 0 ? 'The two files are the same' : null
  }

  /**
   * The size of the diff on screen when it is too large to draw at once (`isLargeDiff`), so the diff area
   * summarises it instead; null when it is drawn, and once the user has asked to see it anyway.
   */
  const largeDiff = computed<DiffSize | null>(() => {
    const shownWhole = compareOpen.value ? compareShownWhole.value : diffShownWhole.value
    if (shownWhole) return null
    const size = diffSize(activeHunks.value)
    return isLargeDiff(size) ? size : null
  })

  /** Draws the large diff on screen whole, until another file, commit or pair of files is shown. */
  function showLargeDiff(): void {
    if (compareOpen.value) compareShownWhole.value = true
    else diffShownWhole.value = true
  }

  // ---- loading ----

  async function load(): Promise<void> {
    const listed = await readRepositoryList()
    // The first one added, until one has been opened: the order shown may differ, and nothing says it is wanted first.
    if (listed) await openRepositoryOrClose(lastOpenedId(listMemory.record.value) ?? repositories.value[0]?.id)
  }

  /** The first read of the list, which `loading` covers. Resolves whether it succeeded. */
  async function readRepositoryList(): Promise<boolean> {
    loading.value = true
    try {
      repositories.value = await source.listRepositories()
      return true
    } catch (error) {
      report.failure(`Couldn’t load repositories: ${errorMessage(error)}`)
      return false
    } finally {
      loading.value = false
    }
  }

  /** What a load of the open repository reports when it fails: the area it empties gives no reason. */
  function reportFailure(what: string): (error: unknown) => void {
    return (error) => report.failure(`Couldn’t load ${what}: ${errorMessage(error)}`, about(repository.value))
  }

  /** Says which repository a message is about (nothing, when it isn't about one). */
  function about(repo: Repository | undefined): ReportOptions {
    return repo ? { repository: repo.name } : {}
  }

  /** The first reads of the repository opened last, which may have ended. */
  let openingReads: Promise<unknown> = Promise.resolve()

  /**
   * Waits until the repository opened last has been read: not at all, when it has. Resolves whether it is still the
   * one opened last, rather than another (or the same one again) opened meanwhile.
   */
  async function openingFinished(): Promise<boolean> {
    const waitedFor = openingReads
    await waitedFor
    return waitedFor === openingReads
  }

  /** Loads branches, stashes and history, then opens the newest commit. */
  async function openRepository(repo: Repository, restMs = AT_ONCE): Promise<void> {
    selectedRepoId.value = repo.id
    selectedBranch.value = repo.currentBranch
    branchFindText.value = ''
    pendingCheckout.value = null
    pendingBlockedChanges.value = null
    deleting.resetDelete()
    resetNewBranchDialog()
    resetResolving()
    staging.resetStaging()
    stashing.resetStash()
    historyLimit.value = HISTORY_LIMIT
    const readHistory = () => {
      // Read now, so opened: one the arrow keys only passed never gets here.
      listMemory.opened(repo.id)
      return source.getHistory(repo.id, historyLimit.value)
    }
    parents.resetParentSearch()
    // A repository with uncommitted changes (or in amend mode) opens on them. They don't need the history, so they
    // are read beside it, and stay readable when it fails; a commit's files wait for it.
    resetCommitView(0, hasUncommitted.value)
    const readingUncommitted = uncommittedSelected.value ? openUncommitted(restMs) : clearCommitAreas()
    const reading = Promise.all([
      agreeingOnSync(start(branchesLoad, restMs, () => source.getBranches(repo.id), reportFailure('branches'))),
      start(historyLoad, restMs, readHistory, reportFailure('history')),
      start(unfinishedLoad, restMs, () => source.getUnfinishedOperation(repo.id), reportFailure('the repository’s state')),
      countingStashes(repo, start(stashesLoad, restMs, () => source.getStashes(repo.id), reportFailure('stashes'))),
    ])
    openingReads = reading
    const [, historyLoaded] = await reading
    // Another opened meanwhile, though this one's history came in time: what is selected now is the other's.
    if (!historyLoaded || openingReads !== reading) return readingUncommitted
    // A branch picked while the history was loading had no commits to jump to yet: jump now.
    // (The list's entry, not the one opened: a checkout made meanwhile picked none.)
    if (selectedBranch.value !== repository.value?.currentBranch) resetCommitView(tipIndexOf(selectedBranch.value))
    // Still on the uncommitted changes, they are being read. Otherwise a commit is selected: a branch was picked
    // meanwhile, or the changes had gone before the history came, with no newest commit to open yet.
    const opening = uncommittedSelected.value ? readingUncommitted : openSelection()
    await Promise.all([opening, resumeSaved(repo)])
  }

  /** Empties the panes that show the selected commit, until there is one to read. */
  async function clearCommitAreas(): Promise<void> {
    filesLoad.clear()
    detailsLoad.clear()
    diffLoad.clear()
  }

  function tipHashOf(name: string | null): string | undefined {
    return [...branches.value.local, ...branches.value.remote].find((b) => b.name === name)?.tipHash
  }

  /** Where a branch's tip is in the history; the newest commit when it isn't there. */
  function tipIndexOf(name: string | null): number {
    const tipHash = tipHashOf(name)
    return Math.max(
      commits.value.findIndex((c) => c.hash === tipHash),
      0,
    )
  }

  /** Opens what the history has selected: the Uncommitted changes row, or a commit. */
  async function openSelection(restMs = AT_ONCE): Promise<void> {
    await (uncommittedSelected.value ? openUncommitted(restMs) : openCommit(restMs))
  }

  /** The uncommitted changes have no details of their own: only their files, and then the selected file's diff. */
  async function openUncommitted(restMs = AT_ONCE): Promise<void> {
    detailsLoad.clear()
    await openFiles(restMs)
  }

  /**
   * Loads the selected commit's details, and its files and then the selected file's diff. The panes say
   * they are loading at once; with a rest, the commit is read only if it is still the selected one once the
   * arrow keys have rested that long, so a key held down through fifty commits doesn't read the ones it passes.
   */
  async function openCommit(restMs = AT_ONCE): Promise<void> {
    await Promise.all([openDetails(restMs), openFiles(restMs)])
  }

  async function openDetails(restMs = AT_ONCE): Promise<void> {
    const repo = repository.value
    const target = commit.value
    if (!repo || !target) return
    await start(detailsLoad, restMs, () => source.getCommitDetails(repo.id, target.hash), reportFailure('commit details'))
  }

  async function openFiles(restMs = AT_ONCE): Promise<void> {
    const repo = repository.value
    const read = repo && filesReader(repo)
    diffLoad.clear()
    if (!read) return filesLoad.clear()
    const filesLoaded = await start(filesLoad, restMs, read, reportFailure(filesArea()))
    if (!filesLoaded) return
    if (uncommittedSelected.value) await showReadWorkingTree(repo)
    else await openFile()
  }

  /** Reads the files of what is selected: the uncommitted changes, a stash, or the commit; null when there is none. */
  function filesReader(repo: Repository): (() => Promise<FileChange[]>) | null {
    if (uncommittedSelected.value) return () => source.getWorkingTreeFiles(repo.id)
    if (selectedStash.value) {
      const stash = selectedStash.value
      return () => source.getStashFiles(repo.id, { index: stash.index, hash: stash.hash })
    }
    const target = commit.value
    return target ? () => source.getCommitFiles(repo.id, target.hash) : null
  }

  function filesArea(): string {
    if (uncommittedSelected.value) return 'uncommitted changes'
    return selectedStash.value ? 'stashed files' : 'changed files'
  }

  /**
   * The uncommitted changes as just read: their count becomes the repository's, and the selected file's diff is
   * read. With none left (they were committed or discarded since the count), the newest commit is shown instead.
   */
  async function showReadWorkingTree(repo: Repository): Promise<void> {
    agreeOnCount(repo.id, workingTreeChanges.value.length)
    if (!hasUncommitted.value) return showNewestCommit()
    await openFile()
  }

  /** The repository list says as many changes as the row lists, whichever was read last. */
  function agreeOnCount(repoId: string, count: number): void {
    repositories.value = repositories.value.map((listed) =>
      listed.id === repoId && listed.changedFileCount !== count ? { ...listed, changedFileCount: count } : listed,
    )
  }

  /**
   * The repository list says as many stashes as the open repository lists, whichever was read last. So does each row of
   * the same repository, whose worktrees share its stashes; one that can't be read has no count.
   */
  function agreeOnStashCount(read: Repository, count: number): void {
    const shares = (listed: Repository) => repositoryIdOf(listed) === repositoryIdOf(read) && listed.problem === null
    repositories.value = repositories.value.map((listed) =>
      shares(listed) && listed.stashCount !== count ? { ...listed, stashCount: count } : listed,
    )
  }

  /**
   * The open repository's row says of its checked-out branch what the branch list and the header say, whichever was read
   * last. Until the branches are known, the row keeps what the list read.
   */
  function agreeOnSync(): void {
    const open = repository.value
    if (!open || !branchesKnown.value) return
    const sync = syncOf(open.currentBranch, branches.value)
    repositories.value = repositories.value.map((listed) => (listed.id === open.id ? { ...listed, sync } : listed))
  }

  /**
   * Has the row agree with a reading of the branches as it arrives. Not with one that failed or that another took the
   * place of: the branches may be empty then, waiting to be read again.
   */
  async function agreeingOnSync(reading: Promise<boolean>): Promise<boolean> {
    const loaded = await reading
    if (loaded) agreeOnSync()
    return loaded
  }

  /**
   * Has the list agree with a reading of a repository's stashes as it arrives. Not later, once what is read beside
   * it has arrived too: the stashes on screen may be another repository's by then.
   */
  async function countingStashes(repo: Repository, reading: Promise<boolean>): Promise<boolean> {
    const loaded = await reading
    if (loaded) agreeOnStashCount(repo, stashes.value.length)
    return loaded
  }

  async function openFile(restMs = AT_ONCE): Promise<void> {
    const repo = repository.value
    const changed = file.value
    const shown = uncommittedSelected.value ? UNCOMMITTED : (selectedStash.value ?? commit.value)
    if (!repo || !changed || !shown) return
    diffShownWhole.value = false
    await start(diffLoad, restMs, diffReader(repo, shown, changed), reportDiffFailure)
  }

  /** Reads one file's diff: the half of an uncommitted change its row is in, a stash's file, or a commit's file against its parent. */
  function diffReader(
    repo: Repository,
    shown: Commit | StashEntry | typeof UNCOMMITTED,
    changed: FileChange,
  ): () => Promise<FileDiff> {
    if (shown === UNCOMMITTED) return () => source.getWorkingTreeDiff(repo.id, changed.path, (changed as StagingRow).group)
    if ('index' in shown) {
      const target = { index: shown.index, hash: shown.hash }
      return async () => ({ kind: 'hunks', hunks: await source.getStashFileDiff(repo.id, target, changed.path) })
    }
    return async () => ({ kind: 'hunks', hunks: await source.getFileDiff(repo.id, shown.hash, changed.path) })
  }

  /** A diff too large for git to answer is said in the diff area, as the reason; any other failure is reported as a failed load. */
  function reportDiffFailure(error: unknown): void {
    diffTooLarge.value = isDiffTooLarge(error)
    if (diffTooLarge.value) report.warn(DIFF_TOO_LARGE, { ...about(repository.value), alreadyShown: true })
    else reportFailure('diff')(error)
  }

  /**
   * Starts a load that replaces what an area shows: at once, or when the arrow keys have rested for
   * `restMs` on what they selected. Either way the area empties and says it is loading straight away.
   */
  function start<T>(area: LatestLoad<T>, restMs: number, load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean> {
    return restMs === AT_ONCE ? area.run(load, onError) : area.runAfter(restMs, load, onError)
  }

  // ---- selection ----

  /** Selects a commit by its index, or the Uncommitted changes row (`uncommitted`), at its first file. */
  function resetCommitView(commitIndex = 0, uncommitted = false): void {
    uncommittedSelected.value = uncommitted
    selectedStashHash.value = null
    selectedCommitIndex.value = commitIndex
    selectedFileIndex.value = 0
    compareOpen.value = false
  }

  /** A repository was clicked: it is opened at once, whatever state its row says it is in. */
  async function selectRepository(id: string): Promise<void> {
    const repo = repositories.value.find((r) => r.id === id)
    if (!repo) return
    report.info(repositoryMessage('Opened', repo))
    await openRepository(repo)
  }

  /**
   * The arrow keys moved to a repository. It is the open one at once (the highlight, the header, the
   * emptied panes), and is read when the keys stop. A repository whose row shows a problem is passed
   * over: the keys rest on it, so that it can be removed, but opening it is for a click or Enter to try.
   */
  async function moveToRepository(id: string): Promise<void> {
    const repo = repositories.value.find((r) => r.id === id)
    if (!repo || repo.problem) return
    report.info(repositoryMessage('Opened', repo))
    await openRepository(repo, REPOSITORY_KEYS_REST_MS)
  }

  /** A branch was clicked: it is selected, and its newest commit read at once. */
  async function selectBranch(name: string): Promise<void> {
    await showBranch(name, AT_ONCE)
  }

  /** The arrow keys moved to a branch: selected at once, its newest commit read when the keys stop. */
  async function moveToBranch(name: string): Promise<void> {
    await showBranch(name, KEYS_REST_MS)
  }

  async function showBranch(name: string, restMs: number): Promise<void> {
    const tipHash = tipHashOf(name)
    selectedBranch.value = name
    resetCommitView(tipIndexOf(name))
    report.info(`Selected ${name} (tip ${tipHash ? shortHash(tipHash) : 'unknown'})`)
    await openCommit(restMs)
  }

  /** A commit was clicked: it is selected and read at once. */
  async function selectCommit(index: number): Promise<void> {
    await showCommit(index, AT_ONCE)
  }

  /**
   * The arrow keys moved to a commit. The highlight moves at once, and so does everything that says
   * which commit is selected; its files and diff are read when the keys stop.
   */
  async function moveToCommit(index: number): Promise<void> {
    await showCommit(index, KEYS_REST_MS)
  }

  async function showCommit(index: number, restMs: number): Promise<void> {
    const target = commits.value[index]
    if (!target) return
    resetCommitView(index)
    report.info(`Viewing commit ${shortHash(target.hash)}`)
    await openCommit(restMs)
  }

  /** The Uncommitted changes row was clicked: it is selected, and its files read at once. */
  async function selectUncommitted(): Promise<void> {
    await showUncommitted(AT_ONCE)
  }

  /** The arrow keys moved to the Uncommitted changes row: selected at once, its files read when the keys stop. */
  async function moveToUncommitted(): Promise<void> {
    await showUncommitted(KEYS_REST_MS)
  }

  async function showUncommitted(restMs: number): Promise<void> {
    if (!hasUncommitted.value) return
    resetCommitView(0, true)
    report.info('Viewing uncommitted changes')
    await openUncommitted(restMs)
  }

  /** A stash was clicked: it is selected, and its files and first diff read at once. */
  async function selectStash(index: number): Promise<void> {
    await showStash(index, AT_ONCE)
  }

  /** The arrow keys moved to a stash: selected at once, its files read when the keys stop. */
  async function moveToStash(index: number): Promise<void> {
    await showStash(index, KEYS_REST_MS)
  }

  async function showStash(index: number, restMs: number): Promise<void> {
    const target = stashes.value[index]
    if (!target) return
    uncommittedSelected.value = false
    selectedStashHash.value = target.hash
    selectedFileIndex.value = 0
    compareOpen.value = false
    detailsLoad.clear()
    report.info(`Viewing ${stashRefName(target.index)}: ${target.message}`)
    await openFiles(restMs)
  }

  /** A changed file was clicked: it is selected and its diff read at once. */
  async function selectFile(index: number): Promise<void> {
    selectedFileIndex.value = index
    await openFile()
  }

  /** The arrow keys moved to a changed file: selected at once, its diff read when the keys stop. */
  async function moveToFile(index: number): Promise<void> {
    selectedFileIndex.value = index
    await openFile(KEYS_REST_MS)
  }

  function setDiffMode(mode: DiffMode): void {
    if (compareOpen.value) return
    chosenDiffMode.value = mode
    rememberedDiffMode.save(mode)
  }

  // ---- compare two files ----

  async function refreshCompare(): Promise<void> {
    const sides = comparedSides()
    // Desktop starts with both inputs empty; there's nothing to compare until both are filled in.
    if (!sides) {
      compareLoad.clear()
      return
    }
    compareShownWhole.value = false
    const compared = await compareLoad.run(() => source.compareFiles(...sides), reportCompareFailure)
    // A side changed mid-way (a branch picked before its file) may have failed; once it works, say so.
    if (compared && compareFailureReported) reportComparing()
  }

  /** The last thing said about the comparison was that it failed. */
  let compareFailureReported = false

  function reportComparing(): void {
    compareFailureReported = false
    report.info('Comparing two files')
  }

  function bothSidesChosen(): boolean {
    return leftSide.value.path.trim() !== '' && rightSide.value.path.trim() !== ''
  }

  /** What to send the source for each side, once both are chosen; a side with no repository is the open one. */
  function comparedSides(): [CompareSide, CompareSide] | null {
    const open = repository.value
    if (!open || !bothSidesChosen()) return null
    return [toCompareSide(leftSide.value, open.id), toCompareSide(rightSide.value, open.id)]
  }

  function sideRef(which: CompareWhich) {
    return which === 'left' ? leftSide : rightSide
  }

  async function updateSide(which: CompareWhich, change: Partial<CompareChoice>): Promise<void> {
    const side = sideRef(which)
    side.value = { ...side.value, ...change }
    await refreshCompare()
  }

  /** A typed path is the repository's (working tree or branch), never a picked file. */
  async function setComparePath(which: CompareWhich, path: string): Promise<void> {
    await updateSide(which, { path, fileId: null })
  }

  /** Another repository's files: its working tree to start with, and its branches for the Version list. */
  async function setCompareRepository(which: CompareWhich, repoId: string | null): Promise<void> {
    const keep = sideRef(which).value
    const path = keep.fileId === null ? keep.path : ''
    const other = repoId !== null && repoId !== repository.value?.id ? repoId : null
    if (other !== null) await loadOtherBranches(other)
    await updateSide(which, { repoId: other, branch: null, fileId: null, path })
  }

  async function setCompareBranch(which: CompareWhich, branch: string | null): Promise<void> {
    const keep = sideRef(which).value
    await updateSide(which, { branch, fileId: null, path: keep.fileId === null ? keep.path : '' })
  }

  async function loadOtherBranches(repoId: string): Promise<void> {
    if (otherBranches.value[repoId]) return
    try {
      const loaded = await source.getBranches(repoId)
      otherBranches.value = { ...otherBranches.value, [repoId]: loaded }
    } catch (error) {
      report.failure(`Couldn’t load branches: ${errorMessage(error)}`, about(repositoryWithId(repoId)))
    }
  }

  /** The branches a side may compare from: the open repository's, or the other repository's it names. */
  function compareBranchesOf(which: CompareWhich): string[] {
    const repoId = sideRef(which).value.repoId
    const listed = repoId === null ? branches.value : otherBranches.value[repoId]
    return listed ? [...listed.local, ...listed.remote].map((branch) => branch.name) : []
  }
  const leftBranches = computed(() => compareBranchesOf('left'))
  const rightBranches = computed(() => compareBranchesOf('right'))

  /** A file anywhere on disk, through the host's file picker (desktop only). */
  async function chooseCompareFile(which: CompareWhich): Promise<void> {
    await attempt(async () => {
      const picked = await source.chooseCompareFile()
      if (picked) await updateSide(which, { repoId: null, branch: null, path: picked.path, fileId: picked.fileId })
    })
  }

  /** Opens the in-app list of the side's branch's files (the file picker can't see inside git). */
  async function openBranchFilePicker(which: CompareWhich): Promise<void> {
    const side = sideRef(which).value
    const repoId = side.repoId ?? repository.value?.id
    if (!repoId || side.branch === null) return
    branchFilePicker.value = { which, branch: side.branch, files: [], loading: true }
    try {
      const files = await source.listBranchFiles(repoId, side.branch)
      const picker = branchFilePicker.value
      if (picker?.which === which) branchFilePicker.value = { ...picker, files, loading: false }
    } catch (error) {
      branchFilePicker.value = null
      report.failure(`Couldn’t list the files on ${side.branch}: ${errorMessage(error)}`, about(repositoryWithId(repoId)))
    }
  }

  async function pickBranchFile(path: string): Promise<void> {
    const picker = branchFilePicker.value
    if (!picker) return
    branchFilePicker.value = null
    await setComparePath(picker.which, path)
  }

  function closeBranchFilePicker(): void {
    branchFilePicker.value = null
  }

  /**
   * Where each side comes from, for the diff's column headings, as short as says it: the file name, after
   * its branch if it has one, after its repository if that isn't the open one ('pricing-api · main · pom.xml').
   */
  const compareLabels = computed(() => ({ left: labelOf(leftSide.value), right: labelOf(rightSide.value) }))

  function labelOf(side: CompareChoice): string {
    const name = splitPath(side.path).name
    if (side.fileId !== null) return name
    const otherRepo = side.repoId === null ? null : repositories.value.find((repo) => repo.id === side.repoId)?.name
    return [otherRepo, side.branch, name].filter(Boolean).join(' · ')
  }

  /**
   * The diff area itself says the files couldn't be compared, and a path fails on the way to being
   * typed right: this is the reason, for the record, not news.
   */
  function reportCompareFailure(error: unknown): void {
    compareFailureReported = true
    compareTooLarge.value = isDiffTooLarge(error)
    if (compareTooLarge.value) return report.warn(DIFF_TOO_LARGE, { alreadyShown: true })
    report.failure(`${COMPARE_FAILED}: ${errorMessage(error)}`, { alreadyShown: true })
  }

  async function openCompare(): Promise<void> {
    compareOpen.value = true
    reportComparing()
    await refreshCompare()
  }

  function closeCompare(): void {
    compareOpen.value = false
    compareFailureReported = false
    if (selectedStash.value) report.info(`Viewing ${stashRefName(selectedStash.value.index)}: ${selectedStash.value.message}`)
    else if (commit.value) report.info(`Viewing commit ${shortHash(commit.value.hash)}`)
  }

  async function setLeftPath(path: string): Promise<void> {
    await setComparePath('left', path)
  }

  async function setRightPath(path: string): Promise<void> {
    await setComparePath('right', path)
  }

  /** Swaps everything about the two sides: repository, version and file. */
  async function swapComparePaths(): Promise<void> {
    ;[leftSide.value, rightSide.value] = [rightSide.value, leftSide.value]
    await refreshCompare()
  }

  // ---- repository operations ----

  /** Switches to a local branch. */
  async function checkoutBranch(name: string): Promise<void> {
    await runCheckout({ target: { local: name }, branch: name, options: {} })
  }

  /** Checkout was pressed on a branch that can't be checked out here: it stays usable so that it can say why. */
  function checkoutRefused(reason: string): void {
    report.info(reason)
  }

  /** Creates the local branch that tracks a remote one, and switches to it. */
  async function checkoutRemoteBranch(name: string): Promise<void> {
    await runCheckout({ target: { remote: name }, branch: name, options: {} })
  }

  /** Goes ahead with the checkout that was waiting, leaving the detached HEAD's commits behind. */
  async function confirmCheckout(): Promise<void> {
    const pending = pendingCheckout.value
    if (!pending) return
    await runCheckout({ target: pending.target, branch: pending.branch, options: { leaveCommits: true } })
  }

  function cancelCheckout(): void {
    if (!pendingCheckout.value) return
    pendingCheckout.value = null
    report.info('Checkout cancelled; nothing changed')
  }

  async function runCheckout(request: CheckoutRequest): Promise<void> {
    const found: { left?: LeftStashed } = {}
    await runOperation('checkout', `Switching to ${request.branch}…`, async (repo) => {
      const switched = await attempt(async () => {
        found.left = await switchBranch(repo, request)
      }, repo)
      // The changes stashed for it may not have come back.
      if (!switched && request.options.stash) await reload()
    })
    if (found.left) await returning.resolveAfterMove(found.left.repo, found.left.toResolve, found.left.message)
  }

  /**
   * Asks the source to switch, then reloads what the switch changed. The source decides
   * whether it needs the user's agreement first (`pendingCheckout` for a detached HEAD, or
   * `pendingBlockedChanges` when uncommitted changes would be overwritten). A refresh already
   * running finishes first, so what it read before the switch can't land after it. Answers with the
   * changes stashed for it, when they conflict where it went and can be resolved.
   */
  async function switchBranch(repo: Repository, request: CheckoutRequest): Promise<LeftStashed | undefined> {
    pendingCheckout.value = null
    pendingBlockedChanges.value = null
    await refreshInFlight
    const result = await source.checkout(repo.id, request.target, request.options)
    if (result.kind === 'confirm') {
      askToLeaveCommits(request, result.commitsLeft)
      return undefined
    }
    if (result.kind === 'blocked') {
      const destination = destinationOf(request.target, branches.value.remotes)
      pendingBlockedChanges.value = {
        kind: 'checkout',
        target: request.target,
        branch: request.branch,
        destination,
        leaveCommits: Boolean(request.options.leaveCommits),
        changed: result.changed,
        untracked: result.untracked,
        onReturn: result.onReturn,
      }
      report.info(`Uncommitted changes are in the way of switching to ${destination}`)
      return undefined
    }
    showCheckedOut(repo.id, result.branch)
    selectedBranch.value = result.branch
    const left = reportMove(repo, result)
    await reload()
    return left
  }

  /**
   * The branch is checked out now. What its row says of it goes too: that was the last one's, until the branches are read.
   * By id: a refresh the operation waited for has put other objects in the list than the one the operation was given.
   */
  function showCheckedOut(repoId: string, branch: string): void {
    repositories.value = repositories.value.map((listed) => (listed.id === repoId ? { ...listed, currentBranch: branch, sync: null } : listed))
    agreeOnSync()
  }

  /**
   * Says what a switch, or an operation on the remote, did. Changes it stashed that conflict where it went are
   * answered instead: what resolves them says it (`resolveAfterMove`), or warns that they are still stashed.
   */
  function reportMove(repo: Repository, { message, stashKept, toResolve }: OperationResult): LeftStashed | undefined {
    if (toResolve) return { repo, toResolve, message }
    if (stashKept) report.warn(message, about(repo))
    else report.info(message)
    return undefined
  }

  function askToLeaveCommits({ target, branch }: CheckoutRequest, commitsLeft: number): void {
    pendingCheckout.value = { target, branch, destination: destinationOf(target, branches.value.remotes), commitsLeft }
    // The dialog that opens asks the question; this is its line in the commentary.
    report.info(`Switching to ${branch} would leave ${pluralize(commitsLeft, 'commit', 'commits')} on no branch`)
  }

  /** Goes ahead with a blocked checkout or pull by stashing uncommitted changes first (`carry` or `keep`). */
  async function confirmBlockedChanges(mode: StashMode): Promise<void> {
    const pending = pendingBlockedChanges.value
    if (!pending) return
    pendingBlockedChanges.value = null
    if (pending.kind === 'checkout') {
      const options: CheckoutOptions = pending.leaveCommits ? { leaveCommits: true, stash: mode } : { stash: mode }
      await runCheckout({ target: pending.target, branch: pending.branch, options })
      return
    }
    await pull({ stash: mode })
  }

  function cancelBlockedChanges(): void {
    const pending = pendingBlockedChanges.value
    if (!pending) return
    pendingBlockedChanges.value = null
    report.info(pending.kind === 'checkout' ? 'Checkout cancelled; nothing changed' : 'Pull cancelled; nothing changed')
  }

  // ---- creating a branch ----

  function openNewBranchDialog(): void {
    if (operationRunning.value) return
    newBranchError.value = null
    newBranchDialogOpen.value = true
  }

  /**
   * The dialog belongs to the repository it was opened over: opening another (a refresh can, when the
   * open one has gone) or closing the last closes it, so it never shows one repository's branches over another.
   */
  function resetNewBranchDialog(): void {
    newBranchDialogOpen.value = false
    newBranchError.value = null
  }

  /** Closes the dialog, unless its branch is being created. */
  function closeNewBranchDialog(): void {
    if (runningOperation.value === 'createBranch') return
    newBranchDialogOpen.value = false
  }

  /**
   * Creates the branch (and switches to it, when asked), closes the dialog, reloads what changed and
   * selects the new branch. A failure stays in the dialog, which is where the user is looking.
   */
  async function createBranch(request: CreateBranchRequest): Promise<void> {
    await runOperation('createBranch', `Creating ${request.name}…`, async (repo) => {
      newBranchError.value = null
      try {
        await refreshInFlight
        const { message } = await source.createBranch(repo.id, request)
        newBranchDialogOpen.value = false
        if (request.checkout) showCheckedOut(repo.id, request.name)
        report.info(message)
      } catch (error) {
        const reason = errorMessage(error)
        // The dialog shows the reason while it is open. A refresh that was running may have found this
        // repository gone and opened another, which closes it: then nothing else would show the failure.
        const inDialog = newBranchDialogOpen.value
        report.failure(`Failed: ${reason}`, { ...about(repo), alreadyShown: inDialog })
        if (inDialog) newBranchError.value = reason
        return
      }
      await reload()
      await showNewBranch(request.name)
    })
  }

  /** Selects a branch just created, and its tip commit when the history has it. */
  async function showNewBranch(name: string): Promise<void> {
    selectedBranch.value = name
    const tipHash = tipHashOf(name)
    const tipIndex = commits.value.findIndex((candidate) => candidate.hash === tipHash)
    // Already on its tip: nothing to move to. The Uncommitted changes row is never a branch's tip.
    if (tipIndex < 0 || (!uncommittedSelected.value && tipIndex === selectedCommitIndex.value)) return
    resetCommitView(tipIndex)
    await openCommit()
  }

  async function fetchRemote(): Promise<void> {
    await runRemoteOperation('fetch', 'Fetching…', (repo) => source.fetch(repo.id))
  }

  /**
   * Brings the checked-out branch level with its upstream (fast-forward only). When both have new
   * commits the source says which upstream could be merged instead, and the Merge dialog offers it.
   * When uncommitted changes are in the way, offers to stash them first.
   */
  async function pull(pullOptions?: PullOptions): Promise<void> {
    const found: {
      diverged?: DivergedPull
      blocked?: { repo: Repository; branch: string } & BlockedChanges
    } = {}
    const left = await runRemoteOperation('pull', 'Pulling…', async (repo) => {
      const branch = checkedOutBranch(repo)
      const result = pullOptions === undefined ? await source.pull(repo.id, branch) : await source.pull(repo.id, branch, pullOptions)
      if (result.mergeable) found.diverged = { repo, upstream: result.mergeable, message: result.message }
      if (result.blocked) found.blocked = { repo, branch, ...result.blocked }
      return result
    })
    if (found.blocked) {
      if (repository.value?.id === found.blocked.repo.id) {
        pendingBlockedChanges.value = {
          kind: 'pull',
          branch: found.blocked.branch,
          changed: found.blocked.changed,
          untracked: found.blocked.untracked,
          onReturn: found.blocked.onReturn,
        }
      } else {
        report.notice(blockedElsewhereMessage(found.blocked.repo.name, found.blocked), about(found.blocked.repo))
      }
    }
    if (found.diverged && options.canMerge !== false) await offerMergeAfterPull(found.diverged)
    if (left) await returning.resolveAfterMove(left.repo, left.toResolve, left.message)
  }

  /**
   * The pull may have taken a while, and the user may be looking at another repository by now. The
   * dialog would then be about the wrong one, so they are told what happened, and where, instead.
   */
  async function offerMergeAfterPull({ repo, upstream, message }: DivergedPull): Promise<void> {
    if (repository.value?.id === repo.id) await merging.offerMerge(upstream)
    else report.notice(divergedElsewhereMessage(repo.name, message), about(repo))
  }

  async function push(): Promise<void> {
    await runRemoteOperation('push', 'Pushing…', (repo) => source.push(repo.id, checkedOutBranch(repo)))
  }

  /**
   * Fetch, Pull and Push: one operation at a time, after a refresh already running. The source
   * may take a while (git can be waiting for the user to sign in), so `progress` shows meanwhile.
   * Everything is re-read afterwards even when it failed: a pull refused after fetching, or a
   * fetch that failed for one remote of several, still moved remote branches. The last fetch
   * time comes back from the source with the rest.
   *
   * One that can't work here doesn't reach the source: its button stays usable so that pressing it
   * can say why, as the bin of a branch that can't be deleted does.
   *
   * Answers with the changes a pull stashed, when they conflict with what it brought and can be resolved.
   */
  async function runRemoteOperation(
    name: keyof RemoteButtons,
    progress: string,
    operation: (repo: Repository) => Promise<OperationResult>,
  ): Promise<LeftStashed | undefined> {
    const button = remoteButtons.value[name]
    if (!button.available) {
      report.info(button.note)
      return undefined
    }
    const found: { left?: LeftStashed } = {}
    await runOperation(name, progress, async (repo) => {
      await attempt(async () => {
        await refreshInFlight
        found.left = reportMove(repo, await operation(repo))
      }, repo)
      await reload()
    })
    return found.left
  }

  // ---- fetching every repository (see fetchAllFlow.ts) ----

  const fetching = useFetchAllFlow({ source, report, repositories, repository, showFetched })

  /** Those whose fetch ended since the list began to be read, which may have read them before. */
  const fetchedMeanwhile = new Map<string, Repository>()

  /** A repository has been fetched with the others, or couldn't be: its row says so, and the open one is read again. */
  function showFetched(fetched: Repository): void {
    fetchedMeanwhile.set(fetched.id, fetched)
    repositories.value = repositories.value.map((listed) => afterFetch(listed, fetched))
    if (repository.value?.id !== fetched.id) return
    // The branch list on screen is still the one read before: the row says the same until both are read again.
    agreeOnSync()
    void rereadFetched(fetched.id)
  }

  /**
   * Reads the open repository again after its fetch, as a refresh does: nothing on screen goes blank, and the selection
   * stays. An operation, a refresh or an opening under way comes first: each reads for itself, and would be in its way.
   */
  async function rereadFetched(repoId: string): Promise<void> {
    // Here rather than in a function of its own: between its answer and the next line another could take the place.
    while (refreshInFlight || openingRepository() || openChanging.value) {
      if (openChanging.value) await operationOver()
      else await (refreshInFlight ?? openingReads)
    }
    const open = repository.value
    if (open?.id !== repoId) return
    refreshInFlight = reread(() => rereadOpenRepository(open))
    await refreshInFlight
    refreshInFlight = null
  }

  /** An operation is changing the open repository. A clone, which may take minutes, has nothing to do with it. */
  const openChanging = computed(() => operationRunning.value && runningOperation.value !== 'clone')

  function operationOver(): Promise<void> {
    return new Promise((resolve) => {
      const stop = watch(openChanging, () => (stop(), resolve()), { flush: 'sync' })
    })
  }

  /** Runs one repository operation, unless one is running already; `runningOperation` names it until `work` ends. */
  async function runOperation(
    name: RepositoryOperation,
    progress: string,
    work: (repo: Repository) => Promise<void>,
  ): Promise<void> {
    const repo = repository.value
    if (!repo || operationRunning.value) return
    runningOperation.value = name
    report.info(progress)
    try {
      await work(repo)
    } finally {
      runningOperation.value = null
      runRefreshAskedMeanwhile()
    }
  }

  /**
   * Runs `work`; when it fails, reports "Failed: …", about `repo` when it was done to one. Resolves
   * whether it succeeded.
   */
  async function attempt(work: () => Promise<void>, repo?: Repository): Promise<boolean> {
    try {
      await work()
      return true
    } catch (error) {
      report.failure(`Failed: ${errorMessage(error)}`, about(repo))
      return false
    }
  }

  // ---- the repository list ----

  /** Adds the repository the user picks and opens it, or searches the folder they pick for repositories. */
  async function addRepository(): Promise<void> {
    await attempt(addChosenRepository)
  }

  async function addChosenRepository(): Promise<void> {
    const { repository: added, listed, message, folderToSearch } = await source.addRepository()
    if (message) report.info(message)
    if (added) await listAndOpen(listed, added)
    // Not waited for: adding is over, and the search goes on in its dialog.
    if (folderToSearch !== undefined) void adding.searchFolder(folderToSearch)
  }

  // ---- adding the repositories under a folder (see folderSearchFlow.ts) ----

  const adding = useFolderSearchFlow({ source, report, runAdding, listAdded })

  async function runAdding(work: (refreshed: Promise<void>) => Promise<void>): Promise<void> {
    if (operationRunning.value) return
    runningOperation.value = 'addRepositories'
    try {
      await work(refreshInFlight ?? Promise.resolve())
    } finally {
      runningOperation.value = null
    }
  }

  async function listAdded(added: Repository[]): Promise<void> {
    for (const repo of added) list(repo)
    if (!repository.value) await openRepositoryOrClose(added[0]?.id)
  }

  // ---- cloning ----

  function openCloneDialog(): void {
    cloneError.value = null
    cloneDialogOpen.value = true
  }

  /** Closes the dialog, unless its clone is running: Cancel stops the clone first. */
  function closeCloneDialog(): void {
    if (runningOperation.value === 'clone') return
    cloneDialogOpen.value = false
  }

  async function chooseCloneFolder(): Promise<void> {
    await attempt(async () => {
      const chosen = await source.chooseCloneFolder()
      if (chosen !== null) cloneFolder.value = chosen
    })
  }

  /**
   * Clones, showing git's progress in the dialog and the status bar, then lists and opens the clone
   * and closes the dialog. Works with no repository open (the first-run screen). A failure stays in
   * the dialog; a cancelled clone just says so.
   */
  async function cloneRepository(request: CloneRequest): Promise<void> {
    if (operationRunning.value) return
    runningOperation.value = 'clone'
    cloneError.value = null
    cloneCancelRequested = false
    const showProgress = (label: string) => {
      cloneProgress.value = label
      report.info(label)
    }
    try {
      await refreshInFlight
      if (cloneCancelRequested) throw new Error(CLONE_CANCELLED)
      showProgress(cloneProgressLabel(request.name, null))
      const { repository: cloned, listed, message } = await source.cloneRepository(
        { url: request.url, name: request.name },
        (progress) => showProgress(cloneProgressLabel(request.name, progress)),
      )
      cloneDialogOpen.value = false
      if (cloned) await listAndOpen(listed, cloned)
      report.info(message)
    } catch (error) {
      const reason = errorMessage(error)
      const cancelled = isCloneCancelled(reason)
      if (reason === CLONE_CANCELLED) report.info(CLONE_CANCELLED)
      // Cancelled, but files it made are still there: the user has to delete them, so it stays on screen.
      else if (cancelled) report.warn(reason)
      // The dialog stays open with the reason, and that is where the user is looking.
      else report.failure(`Failed: ${reason}`, { alreadyShown: true })
      cloneError.value = cancelled ? null : reason
    } finally {
      cloneProgress.value = null
      runningOperation.value = null
    }
  }

  async function cancelClone(): Promise<void> {
    if (runningOperation.value !== 'clone') return
    cloneCancelRequested = true
    await source.cancelClone()
  }

  /** Puts the rows the source just added on the list (each once), and opens one of them. */
  async function listAndOpen(added: readonly Repository[], toOpen: Repository): Promise<void> {
    for (const repo of added) list(repo)
    await openRepository(repositoryWithId(toOpen.id)!)
  }

  function list(added: Repository): void {
    listChanges++
    if (repositoryWithId(added.id)) {
      // As the source read it just now: it may be readable again, or a worktree of a repository added with it.
      repositories.value = repositories.value.map((repo) => (repo.id === added.id ? added : repo))
      return
    }
    // A repository made where another's worktree used to be takes that worktree's row. Git may have kept the folder in
    // other capitals.
    const folder = added.path.toLowerCase()
    repositories.value = [...repositories.value.filter((repo) => repo.path.toLowerCase() !== folder), added]
    // So that it can be seen.
    finder.showEverything()
  }

  /** Takes a repository off the list, and its worktrees with it; if one of them was open, opens another. */
  async function removeRepository(id: string): Promise<void> {
    const isOfIt = (repo: Repository) => repositoryIdOf(repo) === id
    // Now: a refresh may take the rows away before the source has answered.
    const folders = repositories.value.filter(isOfIt)
    const removed = await attempt(async () => {
      report.info((await source.removeRepository(id)).message)
    }, repositoryWithId(id))
    if (!removed) return
    for (const folder of folders) {
      resolving.control.forgetSaved(folder.id)
      staging.forgetCommitDraft(folder.id)
      listMemory.forget(folder.id)
    }
    repositories.value = repositories.value.filter((repo) => !isOfIt(repo))
    listChanges++
    if (!repository.value) await openRepositoryOrClose()
  }

  function repositoryWithId(id: string): Repository | undefined {
    return repositories.value.find((repo) => repo.id === id)
  }

  /** Opens the repository wanted, or the one to open in its place (`repositoryToOpen`), or shows none when the list is empty. */
  async function openRepositoryOrClose(wantedId?: string): Promise<void> {
    const repo = repositoryToOpen(arrangedRepositories.value, wantedId)
    if (repo) await openRepository(repo)
    else closeRepository()
  }

  // ---- refreshing ----

  /** How often a repository has been added to the list (one already on it too: its row is replaced) or removed from it. */
  let listChanges = 0

  /** Whether the running operation has begun to read again what it changed. Its result is on screen before it ends. */
  let reloading = false

  /** The refresh asked for meanwhile, if any, which runs once the operation is over. */
  let refreshAfterReload: RefreshOptions | null = null

  /** The refresh running now, if any. */
  let refreshInFlight: Promise<void> | null = null

  /**
   * Re-reads what may have changed outside the app (commits, branches, the checked-out branch,
   * uncommitted files) without disturbing the view: the history stays on screen while it
   * reloads, and the selected commit stays selected if it still exists. `announce` reports it
   * in the status bar (an explicit refresh); otherwise it's silent (the window regaining focus).
   * Skipped while an operation runs, since it reloads what it changed itself (one asked for during that reload,
   * which may have read too early for it, waits for the operation to end instead), and while a repository
   * opens, since its reload would replace the opening one and lose a branch picked meanwhile; one that begins
   * to open while the list is read is left to itself too.
   */
  async function refresh(options: RefreshOptions = {}): Promise<void> {
    if (reloading) refreshAfterReload = { announce: Boolean(options.announce || refreshAfterReload?.announce) }
    if (refreshInFlight || loading.value || operationRunning.value || openingRepository()) return
    refreshInFlight = reread(() => refreshFromList(options.announce))
    try {
      await refreshInFlight
    } finally {
      refreshInFlight = null
    }
  }

  /** openRepository's first reads are still running (a refresh keeps `loading` false). */
  function openingRepository(): boolean {
    return branchesLoad.loading.value || historyLoad.loading.value
  }

  /**
   * Re-reads everything an operation may have changed. Only the open repository's own part is what the user is waiting
   * to see, so it comes first: the list reads every repository on it, which takes seconds when there are many. A
   * repository still opening is read again too, once it has opened: it may have been read before the operation changed it.
   * One opened during that wait isn't, since the operation was over by then.
   */
  async function reload(): Promise<void> {
    reloading = true
    await reread(async () => {
      const stillOpen = await openingFinished()
      if (stillOpen && repository.value) await rereadOpenRepository(repository.value)
      const open = await rereadList()
      // The branches were read before the list, which has a reading of its own.
      agreeOnSync()
      if (!open) return
      await leaveEmptyUncommittedRow()
      await resumeSaved(open, { quietly: true })
    })
  }

  /** An operation is over: a refresh that came too late for what it read again runs now. */
  function runRefreshAskedMeanwhile(): void {
    const asked = refreshAfterReload
    reloading = false
    refreshAfterReload = null
    if (asked) void refresh(asked)
  }

  /** A refresh: the list first, since what is open may have been taken off it or changed outside the app. */
  async function refreshFromList(announce = false): Promise<void> {
    const open = await rereadList()
    if (open) {
      await rereadOpenRepository(open)
      // What was waiting to be resolved may be able to continue now (its branch checked out again, say).
      await resumeSaved(open, { quietly: true })
    } else {
      // The branches of the one opening may have come before the list did.
      agreeOnSync()
    }
    if (announce && repository.value) report.info(`Refreshed ${repository.value.name}`)
  }

  async function reread(work: () => Promise<void>): Promise<void> {
    try {
      await work()
    } catch (error) {
      report.failure(`Couldn’t refresh: ${errorMessage(error)}`)
    }
  }

  /**
   * Reads the list, and answers the open repository as it is there. Null when there is nothing more to read: it has gone
   * from the list, so another was opened (its repository, when it was a worktree), or the user went to another (or added
   * one) while the list was read. That one is being read already, and reloading it would take its place.
   */
  async function rereadList(): Promise<Repository | null> {
    const listed = await listedNow()
    const before = repository.value
    repositories.value = listed
    const open = repository.value
    if (!open) await openRepositoryOrClose(before && repositoryIdOf(before))
    return open && !openingRepository() ? open : null
  }

  /**
   * The list, read again if a repository was added or removed meanwhile: reading a long one takes seconds, and what was
   * read before would take the one added off the screen, or put the one removed back on it. The folder picker makes this
   * common: closing it gives the window the focus, which starts a refresh.
   */
  async function listedNow(): Promise<Repository[]> {
    for (;;) {
      const before = listChanges
      fetchedMeanwhile.clear()
      const listed = await source.listRepositories()
      if (listChanges === before) return listed.map((repo) => afterFetch(repo, fetchedMeanwhile.get(repo.id)))
    }
  }

  /** Reads the open repository's own areas again, each kept on screen until its new answer arrives. */
  async function rereadOpenRepository(open: Repository): Promise<void> {
    const [, , stashesLoaded] = await Promise.all([
      agreeingOnSync(branchesLoad.refresh(() => source.getBranches(open.id), reportFailure('branches'))),
      unfinishedLoad.refresh(() => source.getUnfinishedOperation(open.id), reportFailure('the repository’s state')),
      countingStashes(open, stashesLoad.refresh(() => source.getStashes(open.id), reportFailure('stashes'))),
      reloadHistoryKeepingSelection(open.id),
      rereadComparedFiles(),
    ])
    // A stash selected in another repository, opened meanwhile, is nothing these readings know about.
    if (!stashesLoaded || selectedStashHash.value === null || repository.value?.id !== open.id) return
    if (selectedStash.value) await retryFailedFileLoads()
    else await showNewestCommit()
  }

  /** Compared files may be working-tree files or branches, which may have changed while the window was away. */
  async function rereadComparedFiles(): Promise<void> {
    const sides = comparedSides()
    if (!compareOpen.value || !sides) return
    await compareLoad.refresh(() => source.compareFiles(...sides), reportCompareFailure)
  }

  /**
   * Reloads the history (as many commits as `historyLimit` says) while the current one stays
   * on screen, then reselects the selected commit by hash; if it's gone, opens the newest.
   */
  async function reloadHistoryKeepingSelection(repoId: string): Promise<boolean> {
    const shown = commits.value
    const loaded = await historyLoad.refresh(
      () => source.getHistory(repoId, historyLimit.value),
      reportFailure('history'),
    )
    if (!loaded) return false
    // Read only now: the user may have picked another commit or branch in the list on screen
    // while git was reading, and that choice is the one to keep.
    if (selectedStashHash.value !== null) return true
    if (uncommittedSelected.value) {
      await rereadUncommitted(repoId)
      return true
    }
    const selectedHash = shown[selectedCommitIndex.value]?.hash
    const stillThere = commits.value.findIndex((candidate) => candidate.hash === selectedHash)
    if (stillThere < 0) await showNewestCommit()
    else {
      selectedCommitIndex.value = stillThere
      await retryFailedCommitLoads()
    }
    return true
  }

  /**
   * Unlike a commit, the uncommitted changes change outside the app: their files and the file on screen are
   * read again, kept on screen meanwhile, and the row stays selected, by its group and path, while it is still
   * there (`choose` may pick another: the row after one moved to the other group). The row is the one selected
   * when they arrive, in the list that stayed on screen, so a click made meanwhile is kept.
   */
  async function rereadUncommitted(repoId: string, choose: RowChoice = keptRow, diff: 'wait' | 'after' = 'wait'): Promise<void> {
    if (!hasUncommitted.value) return showNewestCommit()
    const shown = uncommittedRows.value
    const loaded = await filesLoad.refresh(() => source.getWorkingTreeFiles(repoId), reportFailure('uncommitted changes'))
    const repo = repository.value
    if (!loaded || !uncommittedSelected.value || repo?.id !== repoId) return
    const shownRow = shown[selectedFileIndex.value]
    agreeOnCount(repoId, workingTreeChanges.value.length)
    if (!hasUncommitted.value) return showNewestCommit()
    const rows = uncommittedRows.value
    // Amend mode keeps the row with nothing changed: there is no file to show.
    if (rows.length === 0) return diffLoad.clear()
    const chosen = Math.min(choose(rows, shownRow && keyOf(shownRow)), rows.length - 1)
    selectedFileIndex.value = chosen
    const row = rows[chosen]!
    // Another row (the selected one has gone, or moved): opened as a click would open it, so a large diff is
    // summarised again. The same row: its diff read again, kept on screen meanwhile.
    const reading =
      row.group !== shownRow?.group || row.path !== shownRow.path
        ? openFile()
        : diffLoad.refresh(() => source.getWorkingTreeDiff(repoId, row.path, row.group), reportDiffFailure)
    if (diff === 'wait') await reading
  }

  /**
   * The selected commit (or stash) has gone. Unlike picking a commit, this leaves compare open: a refresh
   * happens just by coming back to the window, and mustn't close what the user is looking at.
   */
  async function showNewestCommit(): Promise<void> {
    uncommittedSelected.value = false
    selectedStashHash.value = null
    selectedCommitIndex.value = 0
    selectedFileIndex.value = 0
    await openCommit()
  }

  /** A commit never changes, so its details, files and diff on screen are still right; only a failed load needs reading again. */
  async function retryFailedCommitLoads(): Promise<void> {
    await Promise.all([detailsLoad.failed.value && openDetails(), retryFailedFileLoads()])
  }

  async function retryFailedFileLoads(): Promise<void> {
    if (filesLoad.failed.value) return openFiles()
    if (diffLoad.failed.value) return openFile()
  }

  // ---- showing more history ----

  /** Adds the next HISTORY_LIMIT commits to the history, keeping the selection. */
  async function showMoreHistory(): Promise<void> {
    const repo = repository.value
    if (!repo || loadingMoreHistory.value || !historyHasMore.value) return
    historyLimit.value += HISTORY_LIMIT
    loadingMoreHistory.value = true
    try {
      await reloadHistoryKeepingSelection(repo.id)
    } finally {
      loadingMoreHistory.value = false
    }
  }

  /**
   * Grows the history to the first whole number of HISTORY_LIMIT pages that holds `count` commits, in one
   * read, keeping the selection. Resolves whether the history loaded.
   */
  async function showHistoryUpTo(count: number): Promise<boolean> {
    const repo = repository.value
    if (!repo) return false
    historyLimit.value = Math.max(historyLimit.value, Math.ceil(count / HISTORY_LIMIT) * HISTORY_LIMIT)
    return reloadHistoryKeepingSelection(repo.id)
  }

  // ---- the selected commit's details ----

  /** Puts a commit's full hash on the clipboard. */
  async function copyHash(hash: string): Promise<void> {
    try {
      await (options.clipboard ?? navigator.clipboard).writeText(hash)
      report.info(`Copied the full hash of ${shortHash(hash)}`)
    } catch (error) {
      report.failure(`Couldn’t copy the hash: ${errorMessage(error)}`)
    }
  }

  function closeRepository(): void {
    selectedRepoId.value = null
    selectedBranch.value = null
    pendingBlockedChanges.value = null
    resetCommitView()
    parents.resetParentSearch()
    for (const area of [branchesLoad, historyLoad, stashesLoad, filesLoad, detailsLoad, diffLoad, compareLoad, unfinishedLoad]) area.clear()
    deleting.resetDelete()
    resetNewBranchDialog()
    resetResolving()
    stashing.resetStash()
  }

  // ---- resolving conflicts (see conflictResolver.ts) ----

  const resolving = useConflictResolver({ report, repository, operationRunning, drafts: options.mergeDrafts ?? mergeDrafts() })
  const { session: resolvingSession } = resolving.control

  /** Whether choices saved for this repository may come on screen: it is open, and nothing else is being asked or resolved. */
  function mayShowSaved(repo: Repository): boolean {
    const asking = merging.screen.mergeDialog.value !== null || returning.screen.stashReturn.value !== null
    return repository.value?.id === repo.id && resolvingSession.value === null && !asking
  }

  /**
   * Conflicts left half resolved in this repository come back, with the user's choices. Whatever stands in the way for
   * now leaves them saved: their work is only ever dropped by them, or when there's nothing left it could apply to.
   * `quietly`: a refresh looking for them, which says nothing if they can't come back yet. A refresh can also finish
   * after another repository was opened: the branches on screen then say nothing about this one's.
   */
  async function resumeSaved(repo: Repository, { quietly = false } = {}): Promise<void> {
    if (!mayShowSaved(repo)) return
    const saved = resolving.control.saved(repo.id)
    if (saved?.kind === 'merge') await merging.resumeMerge(repo, saved, { quietly })
    if (saved?.kind === 'stash') await returning.resumeStashReturn(repo, saved, { quietly })
  }

  /** Finishes what is on screen, once every conflict is resolved: only now do files change. */
  async function completeMerge(): Promise<void> {
    const session = resolvingSession.value
    if (!session || resolving.screen.mergeConflictsLeft.value > 0) return
    if (session.kind === 'merge') await merging.completeMerge(session)
    else await returning.completeStashReturn(session)
  }

  function resetResolving(): void {
    merging.resetMerge()
    returning.resetStashReturn()
    resolving.control.reset()
  }

  // ---- bringing stashes back (see stashReturnFlow.ts) ----

  const returning = useStashReturnFlow({
    source,
    report,
    repository,
    branches,
    operationRunning,
    runOperation,
    refreshFinished: () => refreshInFlight,
    reload,
    resolver: resolving.control,
    mayShowSaved,
    resumeSaved,
  })

  // ---- merging (see mergeFlow.ts) ----

  const merging = useMergeFlow({
    source,
    report,
    repository,
    branches,
    currentBranch,
    operationRunning,
    runOperation,
    refreshFinished: () => refreshInFlight,
    reload,
    resolver: resolving.control,
    mayShowSaved,
    resumeSaved,
  })

  // ---- going to a commit's parent (see parentFlow.ts) ----

  const parents = useParentFlow({
    source,
    report,
    repository,
    commits,
    commit,
    loadingMoreHistory,
    selectCommit,
    showHistoryUpTo,
  })

  // ---- staging and committing (see stagingFlow.ts) ----

  const staging = useStagingFlow({
    source,
    report,
    repository,
    changes: workingTreeChanges,
    rows: uncommittedRows,
    selectedRow: computed(() => (uncommittedSelected.value ? (file.value as StagingRow | undefined) : undefined)),
    hunks: fileHunks,
    unfinished: unfinishedLoad.value,
    runOperation,
    refreshFinished: () => refreshInFlight,
    reload,
    // A whole file's staging is done once the rows are read again: the diff of the row selected then follows, and a
    // key pressed meanwhile (Enter on the next row) is a staging of its own rather than one refused for this one. A
    // run's waits for the diff too (the flow says which), since its buttons name the hunks on screen.
    rereadUncommitted,
    rereadUnfinished: async (repoId) => {
      await unfinishedLoad.refresh(() => source.getUnfinishedOperation(repoId), reportFailure('the repository’s state'))
    },
    composerShown: (repo) => uncommittedSelected.value && repository.value?.id === repo.id,
    checkedOut: checkedOutListed,
    openUncommittedRow: () => showUncommitted(AT_ONCE),
    amendEnded: leaveEmptyUncommittedRow,
    drafts: options.commitDrafts,
  })

  /** The Uncommitted changes row, if it has nothing in it any more, goes, and the newest commit is shown. */
  async function leaveEmptyUncommittedRow(): Promise<void> {
    if (uncommittedSelected.value && !hasUncommitted.value) await showNewestCommit()
  }

  // ---- stashing (see stashFlow.ts) ----

  const stashing = useStashFlow({
    source,
    report,
    repository,
    operationRunning,
    runningOperation,
    unfinished: unfinishedLoad.value,
    runOperation,
    refreshFinished: () => refreshInFlight,
    reload,
    forgetStash: resolving.control.forgetStash,
  })

  // ---- deleting branches (see deleteFlow.ts) ----

  const deleting = useDeleteFlow({
    source,
    report,
    repository,
    branches,
    selectedBranch,
    runOperation,
    refreshFinished: () => refreshInFlight,
    reload,
    savedMergeOf: merging.savedMergeOf,
    forgetSavedMerge: resolving.control.forgetSaved,
  })

  return {
    ...merging.screen,
    ...resolving.screen,
    completeMerge,
    ...deleting,
    ...fetching.screen,
    ...staging,
    ...stashing,
    ...returning.screen,
    ...parents,
    toasts,
    dismissToast,
    unfinishedOperation: unfinishedLoad.value,
    // state
    repositories,
    loading,
    status,
    selectedBranch,
    selectedCommitIndex,
    uncommittedSelected,
    selectedFileIndex,
    compareOpen,
    leftPath,
    rightPath,
    leftSide,
    rightSide,
    leftBranches,
    rightBranches,
    compareLabels,
    branchFilePicker,
    setComparePath,
    setCompareRepository,
    setCompareBranch,
    chooseCompareFile,
    openBranchFilePicker,
    pickBranchFile,
    closeBranchFilePicker,
    historyLoading: historyLoad.loading,
    loadingMoreHistory,
    runningOperation,
    operationRunning,
    pendingCheckout,
    pendingBlockedChanges,
    filesLoading: filesLoad.loading,
    commitDetails: detailsLoad.value,
    detailsLoading: detailsLoad.loading,
    diffLoading: diffLoad.loading,
    // derived
    repository,
    branches,
    checkoutableRemotes,
    remoteBranchNames,
    commits,
    historyHasMore,
    stashes,
    selectedStash,
    commit,
    hasUncommitted,
    hasUntracked,
    files,
    uncommittedRows,
    file,
    fileDiff,
    currentBranch,
    headLabel,
    headerSync,
    remoteButtons,
    historyMessage,
    diffMode,
    activeHunks,
    runAction,
    diffMessage,
    largeDiff,
    // actions
    load,
    selectRepository,
    moveToRepository,
    selectBranch,
    moveToBranch,
    selectCommit,
    moveToCommit,
    selectUncommitted,
    moveToUncommitted,
    selectStash,
    moveToStash,
    selectFile,
    moveToFile,
    setDiffMode,
    showLargeDiff,
    openCompare,
    closeCompare,
    setLeftPath,
    setRightPath,
    swapComparePaths,
    checkoutBranch,
    checkoutRefused,
    checkoutRemoteBranch,
    confirmCheckout,
    cancelCheckout,
    confirmBlockedChanges,
    cancelBlockedChanges,
    fetchRemote,
    pull,
    push,
    addRepository,
    folderSearch: adding.folderSearch,
    stopFolderSearch: adding.stopSearch,
    toggleFound: adding.toggleFound,
    tickAllFound: adding.tickAllFound,
    untickAllFound: adding.untickAllFound,
    addTickedRepositories: adding.addTicked,
    closeFolderSearch: adding.closeFolderSearch,
    arrangedRepositories,
    repositoryRows: finder.rows,
    toggleFold: finder.toggleFold,
    findText: finder.findText,
    repositoryFilter: finder.repositoryFilter,
    filterCounts: finder.filterCounts,
    branchFindText,
    repositoryView: computed(() => listMemory.record.value.view),
    repositoryOrder: computed(() => listMemory.record.value.order),
    pinnedRepositories: computed(() => listMemory.record.value.pinned),
    setRepositoryView: listMemory.setView,
    setRepositoryOrder: listMemory.setOrder,
    togglePinnedRepository: listMemory.togglePin,
    removeRepository,
    newBranchDialogOpen,
    newBranchError,
    openNewBranchDialog,
    closeNewBranchDialog,
    createBranch,
    cloneDialogOpen,
    cloneFolder,
    cloneProgress,
    cloneError,
    openCloneDialog,
    closeCloneDialog,
    chooseCloneFolder,
    cloneRepository,
    cancelClone,
    refresh,
    showMoreHistory,
    copyHash,
  }
}

function checkedOutBranch(repo: Repository): string {
  if (repo.currentBranch === null) throw new Error(NO_BRANCH_CHECKED_OUT)
  return repo.currentBranch
}

/**
 * A row once its repository's fetch is over: only what a fetch changes, since the rest may have been changed here
 * meanwhile. The counts are about the branch that was checked out when they were read.
 */
function afterFetch(listed: Repository, fetched: Repository | undefined): Repository {
  if (fetched?.id !== listed.id) return listed
  const { fetchProblem } = fetched
  // One that could no longer be read has none, which isn't to say that it was never fetched.
  const lastFetch = fetched.problem === null ? fetched.lastFetch : listed.lastFetch
  const sync = fetched.currentBranch === listed.currentBranch ? fetched.sync : listed.sync
  return { ...listed, lastFetch, fetchProblem, sync }
}

const COMPARE_FAILED = 'Couldn’t compare files'

export type CompareWhich = 'left' | 'right'

/** What the user chose for one side of a comparison. */
export interface CompareChoice {
  /** null: the open repository (and it follows when another is opened). */
  repoId: string | null
  /** null: the working tree. */
  branch: string | null
  /** In the repository; or the picked file's path, to show. */
  path: string
  /** Set when the file was picked on disk; the source knows it by this id. */
  fileId: string | null
}

export interface BranchFilePicker {
  which: CompareWhich
  branch: string
  files: string[]
  loading: boolean
}

function workingTreeChoice(path: string): CompareChoice {
  return { repoId: null, branch: null, path, fileId: null }
}

function toCompareSide(choice: CompareChoice, openRepoId: string): CompareSide {
  if (choice.fileId !== null) return { kind: 'file', fileId: choice.fileId }
  return { kind: 'repository', repoId: choice.repoId ?? openRepoId, branch: choice.branch, path: choice.path }
}
