import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import { type SampleFolderRepository, sampleFolder } from '@/data/sampleFolder'
import { sampleCompareDiff } from '@/data/sampleDiffs'
import type { SampleBlockedChanges, SampleCommit, SampleFileChange, SampleRepository, SampleStash, SampleWorkingTreeChange, SampleWorktree } from '@/data/sampleTypes'
import { NO_FOLDER_CHOSEN, NOT_FOUND_BY_SEARCH } from '@/lib/addFolder'
import { autoStashMessage, localNameOf, switchedMessage } from '@/lib/checkout'
import { checkedOutRefusal, defaultBranchRefusal, deletedMessage, movedSincePreview } from '@/lib/deleteBranch'
import { branchNameProblem, createdBranchMessage } from '@/lib/newBranch'
import { CLONE_CANCELLED, cloneUrlProblem, folderNameProblem } from '@/lib/clone'
import { invertHunks } from '@/lib/diff'
import {
  MOVED_SINCE,
  divergedMessage,
  mergeCommitMessage,
  mergeRefusal,
  mergedMessage,
  movedForwardMessage,
  resolutionsProblem,
} from '@/lib/merge'
import { BEING_FETCHED, NO_BRANCH_CHECKED_OUT, divergedPushRefusal, nothingToPull, upstreamDeletedReason, whyNoFetch } from '@/lib/remoteButtons'
import {
  fetchedMessage,
  firstPushMessage,
  nowTrackingMessage,
  pulledMessage,
  pushedMessage,
  recreatedMessage,
} from '@/lib/remoteOperations'
import { NO_REMOTE, syncOf, untrackedOn } from '@/lib/tracking'
import { noUncommittedChanges } from '@/lib/workingTree'
import { stagedMessage, unstagedMessage } from '@/lib/staging'
import { discardedMessage, runDiscardedMessage } from '@/lib/discard'
import { overwriteRefusal } from '@/lib/overwrite'
import { compareNames, repositoryMessage } from '@/lib/repositoryList'
import {
  BRINGING_STASH_BACK,
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  STASH_MOVED_SINCE,
  type StashedChanges,
  bringingBackWouldConflict,
  bringingBackWouldOverwrite,
  keptStashResult,
  stashAppliedMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashPoppedMessage,
  stashRefName,
  stashRefusal,
  stashWouldConflict,
  unfinishedStashReason,
  withStashedChanges,
} from '@/lib/stash'
import { isBlockingUnfinished, unfinishedReason } from '@/lib/unfinished'
import { runStagedMessage, runUnstagedMessage } from '@/lib/partialStaging'
import { FOLDER_NOT_FOUND, WORKTREE_STAYS_LISTED, checkoutHeldRefusal, deleteHeldRefusal } from '@/lib/worktrees'
import {
  IDENTITY_MISSING,
  amendedMessage,
  commitRefusal,
  committedMessage,
  identityProblem,
  identitySavedMessage,
  subjectOf,
  whyNoAmend,
} from '@/lib/commit'
import { layoutLanes, primaryBranchTip } from '@/lib/laneLayout'
import type {
  AddRepositoryResult,
  AmendPreview,
  BlockedChanges,
  Branches,
  CheckoutOptions,
  CheckoutResult,
  CheckoutTarget,
  CloneProgress,
  BranchStart,
  CloneRequest,
  CommitDetails,
  CommitIdentity,
  CommitLocation,
  CommitRequest,
  CompareSide,
  ConflictFile,
  CreateBranchRequest,
  DeleteBranchRequest,
  DeletePreview,
  FileChange,
  FetchAllResult,
  FetchAllStep,
  FileDiff,
  FolderSearchResult,
  FoundRepository,
  HistoryPage,
  Hunk,
  IdentityCheck,
  ListedBranch,
  LocalBranch,
  LocalCopy,
  MergeOutcome,
  MergePreview,
  MergeRequest,
  MergeResolution,
  OperationResult,
  PickedFile,
  PullOptions,
  RemoteBranch,
  Repository,
  Signature,
  RunRequest,
  StagingGroup,
  StashEntry,
  StashMode,
  StashPreview,
  StashRef,
  StashRequest,
  StashResolutions,
  TrackedBranch,
  UnfinishedOperation,
  WorkingTreeChange,
} from '@/types/git'
import { FetchAll, type FetchAllWork, type RemoteFetched } from '@/lib/fetchAll'
import { FetchProblems } from '@/lib/fetchProblems'
import { NetworkTurns } from '@/lib/networkTurns'
import type { GitDataSource } from './GitDataSource'
import { checkedOutCommit, filesNow, inTheWayOf, sampleReturn, settledChanges, stashedChanges } from './mockStash'
import { commitSample, discardSample, discardSampleRun, moveSampleRun, sampleDiffOf, stageSample, unstageSample } from './mockWorkingTree'

/** The sample repositories have this remote or none, and every branch that tracks anything tracks one of its branches. */
const SAMPLE_REMOTE = 'origin'

/** The samples' own folder: where the browser's pretend clones go, and what it searches for repositories to add. */
export const SAMPLE_FOLDER = 'C:\\dev'

/** A repository cloned or added in the browser is a copy of this sample, which has its default branch checked out. */
const TEMPLATE_ID = 'pricing'

/** How many repositories each step of a pretend search finds. */
const FOUND_PER_STEP = 3

/** Where the samples' remotes are: one host for most, and one that wants a sign-in. */
const SAMPLE_HOST = 'git.example.com'
const PRIVATE_SAMPLE_HOST = 'private.example.com'

/** How many steps a pretend fetch of each repository takes, in turn, so that they don't all end together. */
const FETCH_STEPS = [5, 9, 7, 12]

/** How long the pretend sign-in window "is open", in steps. */
const SIGN_IN_STEPS = 12

/** The progress a pretend clone reports, one step per tick. */
const CLONE_STEPS: CloneProgress[] = [
  { phase: 'Receiving objects', percent: 0 },
  { phase: 'Receiving objects', percent: 40 },
  { phase: 'Receiving objects', percent: 100 },
  { phase: 'Resolving deltas', percent: 50 },
  { phase: 'Resolving deltas', percent: 100 },
]

/** A row of the list: a sample repository, or one of its worktrees. */
interface SampleRow {
  /** The repository's own folder. */
  main: SampleRepository
  /** What the row's calls read and change: `main` itself, or a worktree as `servedWorktree` serves it. */
  served: SampleRepository
  missing: boolean
}

/**
 * In-memory stand-in for a git backend, serving the design's sample repos. Checkout, push, and
 * creating and deleting branches really change them; the sample remote has nothing new, so fetch and pull only report that.
 * Every result is a copy, so callers can't change the data through it.
 */
export class MockGitDataSource implements GitDataSource {
  /** Repositories taken off the list this session. */
  private readonly removed = new Set<string>()

  /**
   * Checkout changes `repositories`. By default they're this source's own copy of the samples;
   * repositories passed in stay the caller's, so a test can change them "outside the app".
   */
  constructor(
    private readonly repositories: SampleRepository[] = structuredClone(sampleRepositories),
    /** How long each step of a pretend clone or search takes: long enough to see, and to stop. Tests pass 0. */
    private readonly stepMs = 150,
    /**
     * Who commits, as git's global config would say. None at first, as on a new installation, so that the first
     * commit asks: the samples have no config of their own.
     */
    private identity: CommitIdentity | null = null,
  ) {}

  /** The folder chooseCloneFolder "picked"; null until it is called. */
  private cloneFolder: string | null = null

  /** Stops the pretend clone that is running, if one is. */
  private stopRunningClone: (() => void) | null = null

  /** Whether addRepository has "picked" the samples' folder to search. */
  private folderChosen = false

  /** What the latest search found, or is about to. */
  private found: FoundRepository[] = []

  /** Ends the pretend search that is running, if one is. */
  private stopSearch: (() => void) | null = null

  /** Who is talking to which sample's remote; by the repository's id, for its worktrees too. */
  private readonly turns = new NetworkTurns()

  private readonly all = new FetchAll(this.turns)

  private readonly fetchProblems = new FetchProblems()

  /** The user has "signed in" to the samples' private host. */
  private signedIn = false

  private finds = 0

  private clones = 0

  private merges = 0

  private commitsMade = 0

  private stashesMade = 0

  async listRepositories(): Promise<Repository[]> {
    return this.rows().map((row) => this.summaryOf(row))
  }

  /** A browser has no folder picker: the samples' folder stands in for the one the user would pick, to be searched. */
  async addRepository(): Promise<AddRepositoryResult> {
    this.stopSearch?.()
    this.folderChosen = true
    return { repository: null, listed: [], message: '', folderToSearch: SAMPLE_FOLDER }
  }

  /** Finds what the samples' folder holds a few at a time, as a disk would, nearest and by name first. */
  async findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    if (!this.folderChosen) throw new Error(NO_FOLDER_CHOSEN)
    this.stopSearch?.()
    this.found = this.repositoriesInFolder()
    const waiting = this.found.map((found) => ({ ...found }))
    return new Promise((resolve) => {
      const finish = () => {
        clearInterval(timer)
        this.stopSearch = null
        resolve({ unreadable: 0 })
      }
      const timer = setInterval(() => {
        if (waiting.length === 0) finish()
        else onFound(waiting.splice(0, FOUND_PER_STEP))
      }, this.stepMs)
      this.stopSearch = finish
    })
  }

  async stopFinding(): Promise<void> {
    this.stopSearch?.()
  }

  /**
   * Those taken off the list this session come back; the others are copies of a small sample under their own names. Each
   * repository is answered once, with its worktrees after it.
   */
  async addFoundRepositories(ids: string[]): Promise<Repository[]> {
    this.stopSearch?.()
    const chosen = ids.map((id) => {
      const found = this.found.find((candidate) => candidate.id === id)
      if (!found) throw new Error(NOT_FOUND_BY_SEARCH)
      return found
    })
    const repositories = new Set(chosen.map((found) => this.addFound(found)))
    return [...repositories].flatMap((repo) => this.rowsOf(repo)).map((row) => this.summaryOf(row))
  }

  /** Puts on the list the repository found, or the one the worktree found is of, with the worktrees found of it. */
  private addFound(found: FoundRepository): SampleRepository {
    const { name, path } = this.found.find((one) => one.name === (found.worktreeOf ?? found.name))!
    const repo = this.repositories.find((known) => known.path === path) ?? this.addCopy(name, path)
    this.removed.delete(repo.id)
    const there = new Set(foldersThere(repo).map((folder) => folder.path))
    for (const worktree of this.found.filter((one) => one.worktreeOf === name && !there.has(one.path))) addWorktree(repo, worktree)
    return repo
  }

  private addCopy(name: string, path: string): SampleRepository {
    const added = copyOfSample({ id: `added-${name}`, name, path, lastFetch: null })
    this.repositories.push(added)
    return added
  }

  private repositoriesInFolder(): FoundRepository[] {
    const known = this.repositories.flatMap((repo) =>
      foldersThere(repo).map(({ name, path }) => ({
        name,
        inside: insideSampleFolder(path),
        worktreeOf: path === repo.path ? null : repo.name,
        listed: !this.removed.has(repo.id),
      })),
    )
    const others = sampleFolder.filter(({ name }) => !known.some((repo) => repo.name === name)).map((repo) => ({ ...repo, listed: false }))
    const nearestFirst = (a: SampleFolderRepository, b: SampleFolderRepository) =>
      depthOf(a.inside) - depthOf(b.inside) || compareNames(a.inside, b.inside) || compareNames(a.name, b.name)
    return [...known, ...others].sort(nearestFirst).map(({ name, inside, worktreeOf, listed }) => {
      const path = [SAMPLE_FOLDER, inside, name].filter(Boolean).join('\\')
      return { id: `found-${++this.finds}`, name, path, inside, listed, worktreeOf }
    })
  }

  /** A browser has no folder picker; the samples' folder stands in for the one the user would pick. */
  async chooseCloneFolder(): Promise<string | null> {
    this.cloneFolder = SAMPLE_FOLDER
    return this.cloneFolder
  }

  /** Checks the request as real git's source does, then adds a copy of a sample under the new name. */
  async cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult> {
    const problem = cloneUrlProblem(request.url) ?? folderNameProblem(request.name)
    if (problem) throw new Error(problem)
    if (this.cloneFolder === null) throw new Error('Choose a folder to clone into first')
    if (this.stopRunningClone) throw new Error('A clone is already running')
    const path = `${this.cloneFolder}\\${request.name}`
    // Removed repositories count: taking one off the list leaves its folder where it was.
    if (this.repositories.flatMap(foldersThere).some((folder) => folder.path.toLowerCase() === path.toLowerCase())) {
      throw new Error(`${path} already exists and isn’t empty`)
    }
    await this.pretendToClone(onProgress ?? (() => {}))
    // Git records no fetch when it clones.
    const clone = copyOfSample({ id: `clone-${++this.clones}`, name: request.name, path, lastFetch: null })
    this.repositories.push(clone)
    const repository = this.summaryOf(rowOf(clone))
    return { repository, listed: [repository], message: repositoryMessage('Cloned', clone) }
  }

  async cancelClone(): Promise<void> {
    this.stopRunningClone?.()
  }

  private pretendToClone(onProgress: (progress: CloneProgress) => void): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let step = 0
      const timer = setInterval(() => {
        if (step < CLONE_STEPS.length) onProgress({ ...CLONE_STEPS[step++]! })
        else finish(resolve)
      }, this.stepMs)
      const finish = (settle: () => void) => {
        clearInterval(timer)
        this.stopRunningClone = null
        settle()
      }
      this.stopRunningClone = () => finish(() => reject(new Error(CLONE_CANCELLED)))
    })
  }

  async removeRepository(repoId: string): Promise<OperationResult> {
    const { main: repo } = this.row(repoId)
    if (repo.id !== repoId) throw new Error(WORKTREE_STAYS_LISTED)
    this.removed.add(repoId)
    // It comes back under the same id if it is added again, which real repositories don't.
    this.fetchProblems.note(repo, null)
    return { message: `Removed ${repo.name} from the list` }
  }

  async getBranches(repoId: string): Promise<Branches> {
    const branches = branchesOf(this.repository(repoId))
    const local = branches.local.map((branch) => {
      const checkedOutIn = this.otherFolderOn(repoId, branch.name)
      return checkedOutIn === undefined ? branch : { ...branch, checkedOutIn }
    })
    return { ...branches, local }
  }

  /** The other folder of the repository, its own or a worktree's, that has a branch checked out; one that has gone too. */
  private otherFolderOn(repoId: string, branch: string): string | undefined {
    const { main } = this.row(repoId)
    return [main, ...(main.worktrees ?? [])].find((folder) => folder.id !== repoId && folder.currentBranch === branch)?.path
  }

  async getHistory(repoId: string, limit: number): Promise<HistoryPage> {
    return sampleHistoryPage(this.repository(repoId), limit)
  }

  /** The samples' history is their `commits`, newest first: the order getHistory serves. */
  async locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation> {
    const commits = this.repository(repoId).commits
    const lookedThrough = within === null ? commits : commits.slice(0, within)
    const index = lookedThrough.findIndex((commit) => commit.hash === hash)
    if (index >= 0) return { kind: 'found', index }
    return lookedThrough.length < commits.length ? { kind: 'further' } : { kind: 'absent' }
  }

  async getCommitDetails(repoId: string, hash: string): Promise<CommitDetails> {
    const { message, author, date, email, body, committer, parents } = this.sampleCommit(repoId, hash)
    const written: Signature = { name: author, email: email ?? sampleEmail(author), date }
    return structuredClone({ hash, subject: message, body: body ?? '', author: written, committer: committer ?? written, parents })
  }

  async getCommitFiles(repoId: string, hash: string): Promise<FileChange[]> {
    return this.sampleCommit(repoId, hash).files.map(({ path, status }) => ({ path, status }))
  }

  async getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]> {
    const file = this.sampleCommit(repoId, hash).files.find((candidate) => candidate.path === path)
    if (!file) throw new Error(`${path} is not changed in ${hash}`)
    return structuredClone(file.hunks)
  }

  async getWorkingTreeFiles(repoId: string): Promise<WorkingTreeChange[]> {
    return this.repository(repoId).workingTree.map(
      ({ diff: _diff, stagedDiff: _staged, unstagedDiff: _unstaged, folderFiles: _files, texts: _texts, ...change }) => structuredClone(change),
    )
  }

  async getWorkingTreeDiff(repoId: string, path: string, group: StagingGroup): Promise<FileDiff> {
    const change = this.repository(repoId).workingTree.find((candidate) => candidate.path === path)
    if (!change) throw new Error(noUncommittedChanges(path))
    return sampleDiffOf(change, group)
  }

  async stage(repoId: string, paths: string[]): Promise<OperationResult> {
    const repo = this.repository(repoId)
    repo.workingTree = stageSample(repo.workingTree, paths)
    return { message: stagedMessage(paths) }
  }

  async unstage(repoId: string, paths: string[]): Promise<OperationResult> {
    const repo = this.repository(repoId)
    repo.workingTree = unstageSample(repo.workingTree, paths)
    return { message: unstagedMessage(paths) }
  }

  async stageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    repo.workingTree = moveSampleRun(repo.workingTree, request, 'unstaged')
    return { message: runStagedMessage(request.path) }
  }

  async unstageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    repo.workingTree = moveSampleRun(repo.workingTree, request, 'staged')
    return { message: runUnstagedMessage(request.path) }
  }

  async discard(repoId: string, paths: string[]): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const unfinished = await this.getUnfinishedOperation(repoId)
    if (isBlockingUnfinished(unfinished)) throw new Error(unfinishedReason(unfinished))
    repo.workingTree = discardSample(repo.workingTree, paths)
    return { message: discardedMessage([...new Set(paths)]) }
  }

  async discardRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const unfinished = await this.getUnfinishedOperation(repoId)
    if (isBlockingUnfinished(unfinished)) throw new Error(unfinishedReason(unfinished))
    repo.workingTree = discardSampleRun(repo.workingTree, request)
    return { message: runDiscardedMessage(request.path) }
  }

  async getStashes(repoId: string): Promise<StashEntry[]> {
    const repo = this.repository(repoId)
    return (repo.stashes ?? []).map(listedStash)
  }

  async getStashFiles(repoId: string, stash: StashRef): Promise<FileChange[]> {
    const entry = this.verifiedStash(this.repository(repoId), stash)
    return entry.files.map(({ path, status, oldPath }) => (oldPath === undefined ? { path, status } : { path, status, oldPath }))
  }

  async getStashFileDiff(repoId: string, stash: StashRef, path: string): Promise<Hunk[]> {
    const entry = this.verifiedStash(this.repository(repoId), stash)
    const file = entry.files.find((candidate) => candidate.path === path)
    if (!file) throw new Error(`${path} is not in ${stashRefName(stash.index)}`)
    return structuredClone(file.hunks)
  }

  async createStash(repoId: string, { message, includeUntracked }: StashRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const unfinished = await this.getUnfinishedOperation(repoId)
    if (unfinished !== null) throw new Error(unfinishedStashReason(unfinished))
    if (repo.commits.length === 0) throw new Error(NO_COMMIT_TO_STASH)
    const stashable = repo.workingTree.filter((change) => change.kind !== 'submodule')
    if (stashable.length === 0) throw new Error(NOTHING_TO_STASH)
    const toStash = includeUntracked ? stashable : stashable.filter((change) => !change.untracked)
    if (toStash.length === 0) throw new Error(ONLY_UNTRACKED_TO_STASH)

    const trimmed = message.trim()
    const hash = `57a50${String(++this.stashesMade).padStart(35, '0')}`
    const head = checkedOutCommit(repo)!
    const defaultMessage = `${head.hash.slice(0, 7)} ${head.message}`
    const files: SampleFileChange[] = toStash.flatMap((change) => stashFilesFromChange(change))
    const created: SampleStash = {
      hash,
      message: trimmed || defaultMessage,
      branch: repo.currentBranch,
      date: new Date().toISOString(),
      files,
      workingTree: structuredClone(toStash),
    }
    repo.stashes = [created, ...(repo.stashes ?? [])]
    repo.workingTree = repo.workingTree.filter((change) => !toStash.includes(change))
    return { message: stashCreatedMessage(trimmed, repo.currentBranch) }
  }

  async previewStash(repoId: string, stash: StashRef): Promise<StashPreview> {
    return (await this.plannedReturn(repoId, stash)).preview
  }

  async getStashConflicts(repoId: string, stash: StashRef, onto: string): Promise<ConflictFile[]> {
    const { entry, preview } = await this.plannedReturn(repoId, stash)
    if (preview.onto !== onto) throw new Error(STASH_MOVED_SINCE)
    const refusal = stashRefusal(stash, preview)
    if (refusal !== null) throw new Error(refusal)
    return structuredClone(entry.onReturn?.conflicts ?? [])
  }

  async applyStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.bringBackStash(repoId, stash, false, resolved)
  }

  async popStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.bringBackStash(repoId, stash, true, resolved)
  }

  async dropStash(repoId: string, stash: StashRef): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const entry = this.verifiedStash(repo, stash)
    repo.stashes = repo.stashes!.filter((_, index) => index !== stash.index)
    return { message: stashDroppedMessage({ index: stash.index, message: entry.message }) }
  }

  private async bringBackStash(repoId: string, stash: StashRef, dropAfter: boolean, resolved?: StashResolutions): Promise<OperationResult> {
    const { entry, preview } = await this.plannedReturn(repoId, stash)
    if (resolved && resolved.onto !== preview.onto) throw new Error(STASH_MOVED_SINCE)
    const info = { index: stash.index, message: entry.message }
    const refusal = stashRefusal(info, preview)
    if (refusal) throw new Error(refusal)
    if (preview.conflicts.length > 0 && !resolved) throw new Error(stashWouldConflict(info, preview.conflicts))
    const resolutions = resolved?.files ?? []
    const problem = resolutionsProblem(preview.conflicts, resolutions)
    if (problem) throw new Error(problem)
    const repo = this.repository(repoId)
    repo.workingTree.push(...settledChanges(entry, resolutions))
    if (dropAfter) {
      repo.stashes = repo.stashes!.filter((_, index) => index !== stash.index)
      return { message: stashPoppedMessage(info) }
    }
    return { message: stashAppliedMessage(info) }
  }

  /** What a preview of a stash and bringing it back both need, worked out the same way for each. */
  private async plannedReturn(repoId: string, stash: StashRef): Promise<{ entry: SampleStash; preview: StashPreview }> {
    const repo = this.repository(repoId)
    const unfinished = await this.getUnfinishedOperation(repoId)
    if (unfinished !== null) throw new Error(unfinishedStashReason(unfinished))
    const entry = this.verifiedStash(repo, stash)
    const blockedBy = inTheWayOf(repo, stashedChanges(entry))
    return { entry, preview: { ...sampleReturn(entry.onReturn), onto: filesNow(repo), blockedBy } }
  }

  /**
   * Makes a switch or a pull (`move`) with the uncommitted changes stashed first, and answers what became of them, as
   * real git's source does; null when there was nothing to stash. `blocker` is what was in the way, if anything.
   */
  private async withChangesStashed(
    repoId: string,
    message: string,
    mode: StashMode,
    blocker: SampleBlockedChanges | undefined,
    move: () => void,
  ): Promise<StashedChanges | null> {
    const repo = this.repository(repoId)
    if (!repo.workingTree.some((change) => change.kind !== 'submodule')) {
      move()
      return null
    }
    await this.createStash(repoId, { message, includeUntracked: true })
    const stash = repo.stashes![0]!
    if (blocker?.onReturn) stash.onReturn = structuredClone(blocker.onReturn)
    move()
    if (mode === 'keep') return { kind: 'left' }
    if (blocker?.untracked) return { kind: 'stuck', reason: bringingBackWouldOverwrite(blocker.untracked) }
    const ref = { index: 0, hash: stash.hash }
    const comesTo = sampleReturn(stash.onReturn)
    if (comesTo.unresolvable.length > 0) return { kind: 'stuck', reason: bringingBackWouldConflict(comesTo) }
    if (comesTo.conflicts.length > 0) {
      const { entry, preview } = await this.plannedReturn(repoId, ref)
      return { kind: 'stuck', reason: bringingBackWouldConflict(comesTo), toResolve: { stash: listedStash(entry, ref.index), preview } }
    }
    await this.popStash(repoId, ref)
    return { kind: 'back' }
  }

  private verifiedStash(repo: SampleRepository, stash: StashRef): SampleStash {
    const entry = (repo.stashes ?? [])[stash.index]
    if (!entry || entry.hash !== stash.hash) throw new Error(STASH_LIST_CHANGED)
    return entry
  }

  async getCommitIdentity(repoId: string): Promise<IdentityCheck> {
    this.repository(repoId)
    return { ready: this.identity !== null, name: this.identity?.name ?? '', email: this.identity?.email ?? '' }
  }

  async setCommitIdentity(repoId: string, identity: CommitIdentity): Promise<OperationResult> {
    this.repository(repoId)
    const problem = identityProblem(identity)
    if (problem) throw new Error(problem)
    this.identity = { name: identity.name.trim(), email: identity.email.trim() }
    return { message: identitySavedMessage(identity) }
  }

  /** A new commit at the top of the sample history, on the checked-out branch, of what is staged. */
  async commit(repoId: string, request: CommitRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const subject = subjectOf(request.message)
    const refusal = commitRefusal({
      branch: repo.currentBranch,
      expected: request.branch,
      unfinished: await this.getUnfinishedOperation(repoId),
      stagedCount: repo.workingTree.filter((change) => change.stagedHalf).length,
      summary: subject,
      amending: request.amend,
      lastCommit: request.amend === undefined ? undefined : this.lastCommitOf(repo),
    })
    if (refusal !== null) throw new Error(refusal)
    if (!this.identity) throw new Error(IDENTITY_MISSING)
    if (request.amend !== undefined) return this.amend(repo, request, request.amend, this.identity)
    const { files, left } = commitSample(repo.workingTree)
    const local = this.localBranch(repo, request.branch)
    const hash = `cc${String(++this.commitsMade).padStart(5, '0')}`
    repo.commits.unshift({
      hash,
      message: subject,
      body: request.message.trim().slice(subject.length).trim(),
      author: this.identity.name,
      email: this.identity.email,
      date: new Date().toISOString(),
      refs: [],
      parents: [local.tipHash],
      files,
    })
    repo.workingTree = left
    local.tipHash = hash
    countAhead(local, 1)
    moveLabel(repo, local.name, hash)
    return { message: committedMessage(hash, local.name, request.message) }
  }

  /**
   * The branch's last commit made again at the top of the history, with the new message and what is staged added.
   * The commit it replaces leaves the history unless another branch still has it (a remote one, once pushed).
   */
  private amend(repo: SampleRepository, request: CommitRequest, amending: string, identity: CommitIdentity): OperationResult {
    const local = this.localBranch(repo, request.branch)
    const { files, left } = commitSample(repo.workingTree)
    const before = this.sampleCommit(repo.id, amending)
    const upstreamHadIt = this.upstreamHas(repo, local, amending)
    const hash = `cc${String(++this.commitsMade).padStart(5, '0')}`
    const subject = subjectOf(request.message)
    const added = new Set(files.map((file) => file.path))
    repo.commits.unshift({
      ...structuredClone(before),
      hash,
      message: subject,
      body: request.message.trim().slice(subject.length).trim(),
      refs: [],
      committer: { name: identity.name, email: identity.email, date: new Date().toISOString() },
      files: [...structuredClone(before.files).filter((file) => !added.has(file.path)), ...files],
    })
    repo.workingTree = left
    local.tipHash = hash
    if (upstreamHadIt) Object.assign(local, { ahead: local.ahead + 1, behind: local.behind + 1 })
    moveLabel(repo, local.name, hash)
    if (!reachedByAnyBranch(repo).has(amending)) repo.commits = repo.commits.filter((commit) => commit.hash !== amending)
    return { message: amendedMessage(amending, hash, local.name, request.message) }
  }

  /** The checked-out branch's last commit: null on a branch with none yet (one the sample's list doesn't have). */
  private lastCommitOf(repo: SampleRepository): string | null {
    return repo.localBranches.find((local) => local.name === repo.currentBranch)?.tipHash ?? null
  }

  /** Whether the branch's upstream (a remote branch it can still see) has the commit. */
  private upstreamHas(repo: SampleRepository, local: LocalBranch, hash: string): boolean {
    const upstream = repo.remoteBranches.find((remote) => remote.name === local.upstream?.name && !local.upstream.gone)
    return upstream !== undefined && reachableFrom(repo, upstream.tipHash).has(hash)
  }

  /** The checked-out branch's tip, with its message whole and the remote branches it is on. */
  async previewAmend(repoId: string): Promise<AmendPreview> {
    const repo = this.repository(repoId)
    const tip = this.lastCommitOf(repo)
    const refusal = whyNoAmend(repo.currentBranch, tip, await this.getUnfinishedOperation(repoId))
    if (refusal) throw new Error(refusal)
    const { message, body } = this.sampleCommit(repoId, tip!)
    const onRemote = repo.remoteBranches.filter((remote) => reachableFrom(repo, remote.tipHash).has(tip!)).map((remote) => remote.name)
    return { hash: tip!, message: body ? `${message}\n\n${body}` : message, onRemote }
  }

  /**
   * The samples have no file contents, so any two different files differ by the sample diff. One order
   * gives it and the other its inverse (the sample pair's own order, SAMPLE_COMPARE_PATHS, is the forward
   * one), so swapping inverts it as in git. A file compared with itself has no differences.
   */
  async compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]> {
    const [leftKey, rightKey] = await Promise.all([this.compareKey(left), this.compareKey(right)])
    if (leftKey === rightKey) return []
    return leftKey > rightKey ? structuredClone(sampleCompareDiff) : invertHunks(sampleCompareDiff)
  }

  /** A browser has no file picker; the browser build doesn't offer one. */
  async chooseCompareFile(): Promise<PickedFile | null> {
    return null
  }

  /** The samples don't store trees: every branch has every file the repository's commits touched. */
  async listBranchFiles(repoId: string, branch: string): Promise<string[]> {
    const repo = this.repository(repoId)
    if (![...repo.localBranches, ...repo.remoteBranches].some((candidate) => candidate.name === branch)) {
      throw new Error(`No branch named ${branch}`)
    }
    return [...new Set(repo.commits.flatMap((commit) => commit.files.map((file) => file.path)))].sort()
  }

  private async compareKey(side: CompareSide): Promise<string> {
    if (side.kind === 'file') throw new Error('That file is no longer chosen; choose it again')
    this.repository(side.repoId)
    if (side.branch === null) return `${side.repoId}|working|${side.path}`
    if (!(await this.listBranchFiles(side.repoId, side.branch)).includes(side.path)) {
      throw new Error(`${side.path} isn’t on ${side.branch}`)
    }
    // A repository's worktrees share its branches.
    return `${this.row(side.repoId).main.id}|${side.branch}|${side.path}`
  }

  /** Switches to a local or remote branch, supporting blocked-changes offers (`options.stash`) like real git. */
  async checkout(repoId: string, target: CheckoutTarget, options: CheckoutOptions = {}): Promise<CheckoutResult> {
    const repo = this.repository(repoId)
    let branch: string
    let remoteToTrack: RemoteBranch | null = null
    if ('local' in target) {
      if (!repo.localBranches.some((candidate) => candidate.name === target.local)) throw new Error(`Unknown branch: ${target.local}`)
      branch = target.local
      const heldIn = this.otherFolderOn(repoId, branch)
      if (heldIn !== undefined) throw new Error(checkoutHeldRefusal(branch, heldIn))
    } else {
      const remote = repo.remoteBranches.find((candidate) => candidate.name === target.remote)
      if (!remote) throw new Error(`Unknown branch: ${target.remote}`)
      const name = localNameOf(remote.name, remotesOf(repo))
      if (name === null) throw new Error(`${remote.name} belongs to no remote`)
      if (repo.localBranches.some((candidate) => candidate.name === name)) throw new Error(`A local branch ${name} already exists`)
      branch = name
      remoteToTrack = remote
    }
    const candidate = repo.checkoutBlockedBy?.[branch]
    const blocker = candidate && isInTheWay(repo.workingTree, candidate) ? candidate : undefined
    if (blocker && !options.stash) {
      return { kind: 'blocked', ...blockedChangesOf(blocker) }
    }
    // The samples have no fetch refspecs: Fetch updates every remote branch, so none is ever added to it.
    const tracking = remoteToTrack ? { remoteBranch: remoteToTrack.name, addedToFetch: false } : undefined
    const applySwitch = () => {
      if (remoteToTrack) {
        repo.localBranches.push({ name: branch, ahead: 0, behind: 0, tipHash: remoteToTrack.tipHash, upstream: { name: remoteToTrack.name, kind: 'remote', gone: false } })
      }
      repo.currentBranch = branch
    }
    const stashed =
      options.stash && (await this.withChangesStashed(repoId, autoStashMessage('switching', branch), options.stash, blocker, applySwitch))
    if (!stashed) {
      if (!options.stash) applySwitch()
      return { kind: 'switched', branch, message: switchedMessage(branch, repo.workingTree.length, tracking) }
    }
    const message = withStashedChanges(switchedMessage(branch, 0, tracking), stashed)
    return { kind: 'switched', branch, message, ...keptStashResult(stashed) }
  }

  /**
   * Adds the branch, labelled on its start commit. Like real git's source it tracks nothing, wherever it starts.
   * The samples have no detached HEAD, so a switch never leaves commits.
   */
  async createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const problem = branchNameProblem(request.name, { local: repo.localBranches, remote: repo.remoteBranches }, remotesOf(repo))
    if (problem) throw new Error(problem)
    const tipHash = this.startCommit(repo, request.start)
    repo.localBranches.push({ name: request.name, ahead: 0, behind: 0, tipHash, upstream: null })
    labelAsLocal(repo, request.name, tipHash)
    if (request.checkout) repo.currentBranch = request.name
    const carried = request.checkout ? repo.workingTree.length : 0
    return { message: createdBranchMessage(request.name, request.start, request.checkout, carried) }
  }

  /** The commit a new branch starts at: a listed branch's tip, or a commit the sample history has. */
  private startCommit(repo: SampleRepository, start: BranchStart): string {
    if (start.kind === 'commit') {
      if (!repo.commits.some((commit) => commit.hash === start.hash)) throw new Error(`Unknown commit: ${start.hash}`)
      return start.hash
    }
    const listed = start.kind === 'local' ? repo.localBranches : repo.remoteBranches
    const branch = listed.find((candidate) => candidate.name === start.name)
    if (!branch) throw new Error(`Unknown branch: ${start.name}`)
    return branch.tipHash
  }

  async previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview> {
    const repo = this.repository(repoId)
    const tipHash = this.deletableTip(repo, branch)
    return {
      branch: { kind: branch.kind, name: branch.name },
      tipHash,
      commitsLost: commitsOnlyOn(repo, branch).size,
      localCopy: branch.kind === 'remote' ? this.localCopyOf(repo, branch) : null,
    }
  }

  /** Takes the branch, its label, and the commits nothing else reaches out of the history, as real git's log would. */
  async deleteBranch(repoId: string, { branch, tipHash }: DeleteBranchRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    if (branch.kind === 'remote') this.refuseWhileFetched(repoId)
    if (this.deletableTip(repo, branch) !== tipHash) throw new Error(movedSincePreview(branch.name))
    if (isRemoteDefault(repo, branch)) throw new Error(defaultBranchRefusal(branch.name))
    const lost = commitsOnlyOn(repo, branch)
    repo.commits = repo.commits.filter((commit) => !lost.has(commit.hash))
    for (const commit of repo.commits) commit.refs = commit.refs.filter((ref) => ref !== branch.name)
    if (branch.kind === 'local') repo.localBranches = repo.localBranches.filter((candidate) => candidate.name !== branch.name)
    else dropRemoteBranch(repo, branch.name)
    return { message: deletedMessage(branch.name, tipHash) }
  }

  /** The tip of a branch that may be deleted; refuses one checked out, here or in another of the repository's folders. */
  private deletableTip(repo: SampleRepository, { kind, name }: ListedBranch): string {
    const found = listedBranches(repo, kind).find((candidate) => candidate.name === name)
    if (!found) throw new Error(`Unknown branch: ${name}`)
    if (kind === 'remote') return found.tipHash
    if (name === repo.currentBranch) throw new Error(checkedOutRefusal(name))
    const heldIn = this.otherFolderOn(repo.id, name)
    if (heldIn !== undefined) throw new Error(deleteHeldRefusal(name, heldIn))
    return found.tipHash
  }

  /**
   * The local branch that tracks `remote`. In the samples that is only ever the branch of its name: Checkout
   * and a first push are the only ways a branch comes to track one, and both give it that name.
   */
  private localCopyOf(repo: SampleRepository, remote: ListedBranch): LocalCopy | null {
    const name = localNameOf(remote.name, remotesOf(repo))
    const local = repo.localBranches.find((candidate) => candidate.name === name && candidate.upstream?.name === remote.name)
    if (!local) return null
    const checkedOut = local.name === repo.currentBranch || this.otherFolderOn(repo.id, local.name) !== undefined
    // A branch checked out here or in another worktree can't be deleted, so it keeps its commits.
    const commitsLost = checkedOut ? 0 : commitsOnlyOn(repo, remote, { kind: 'local', name: local.name }).size
    return { name: local.name, tipHash: local.tipHash, checkedOut, commitsLost }
  }

  /** The sample remote never has anything new. */
  async fetch(repoId: string): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const refusal = whyNoFetch(remotesOf(repo))
    if (refusal) throw new Error(refusal)
    this.refuseWhileFetched(repoId)
    repo.lastFetch = new Date().toISOString()
    return { message: fetchedMessage({ updated: 0, added: 0, removed: 0 }) }
  }

  async fetchAll(onStep: (step: FetchAllStep) => void): Promise<FetchAllResult> {
    return this.all.run(this.fetchAllWork, onStep)
  }

  async cancelFetchAll(): Promise<void> {
    await this.all.cancel()
  }

  /** How the samples are fetched; `FetchAll` says which when, as it does for real git. */
  private readonly fetchAllWork: FetchAllWork = {
    repositories: async () =>
      this.listed()
        .filter((repo) => !repo.withoutRemote)
        .map(({ id, fetchedWithOthers }) => {
          const signInAt = fetchedWithOthers === 'signs-in' ? PRIVATE_SAMPLE_HOST : SAMPLE_HOST
          return { id, turn: id, remotes: [{ name: SAMPLE_REMOTE, signInAt }] }
        }),
    fetch: async (repoId, _remote, { maySignIn, signal }) => {
      const steps = maySignIn ? SIGN_IN_STEPS : FETCH_STEPS[this.repositories.findIndex(({ id }) => id === repoId) % FETCH_STEPS.length]!
      await pause(steps * this.stepMs, signal)
      return signal.aborted ? { ok: false, needsSignIn: false, reason: 'stopped' } : this.fetchedWithOthers(repoId, maySignIn)
    },
    ended: async (repoId, problem) => {
      const repo = this.listed().find(({ id }) => id === repoId)
      if (repo) this.fetchProblems.note(repo, problem)
      return this.fetchAllWork.read(repoId)
    },
    read: async (repoId) => {
      const repo = this.listed().find(({ id }) => id === repoId)
      return repo ? this.rowsOf(repo).map((row) => this.summaryOf(row)) : null
    },
    listed: async () => new Set(this.listed().map(({ id }) => id)),
  }

  private fetchedWithOthers(repoId: string, maySignIn: boolean): RemoteFetched {
    const repo = this.listed().find(({ id }) => id === repoId)
    if (!repo) return { ok: false, needsSignIn: false, reason: 'no longer in the list' }
    const how = repo.fetchedWithOthers
    if (typeof how === 'object') return { ok: false, needsSignIn: false, reason: how.fails }
    if (how === 'signs-in') this.signedIn ||= maySignIn
    if (how === 'signs-in' && !this.signedIn) return { ok: false, needsSignIn: true, reason: 'sign in first' }
    repo.lastFetch = new Date().toISOString()
    return { ok: true }
  }

  /** The sample remote has no commits of its own, so a pull only clears the behind count (or offers stash when blocked). */
  async pull(repoId: string, branch: string, options: PullOptions = {}): Promise<OperationResult> {
    const repo = this.repository(repoId)
    this.refuseWhileFetched(repoId)
    if (repo.currentBranch === null) throw new Error(NO_BRANCH_CHECKED_OUT)
    if (repo.currentBranch !== branch) throw new Error(`${branch} isn’t checked out; ${repo.currentBranch} is`)
    const local = this.localBranch(repo, branch)
    const upstream = local.upstream
    if (upstream === null) {
      throw new Error(nothingToPull(branch, untrackedOn(branch, { remote: repo.remoteBranches, remotes: remotesOf(repo) })))
    }
    // A pull fetches the branch's remote first.
    if (upstream.kind === 'remote') repo.lastFetch = new Date().toISOString()
    if (upstream.gone) throw new Error(upstreamDeletedReason(upstream.name))
    if (local.ahead > 0 && local.behind > 0) {
      return { message: divergedMessage(branch, upstream.name), mergeable: upstream.name }
    }
    const candidate = local.behind > 0 ? repo.pullBlockedBy : undefined
    const blocker = candidate && isInTheWay(repo.workingTree, candidate) ? candidate : undefined
    if (blocker && !options.stash) {
      const blocked = blockedChangesOf(blocker)
      return {
        message: overwriteRefusal(blocked, `pulling ${upstream.name}`),
        blocked,
      }
    }
    const pulled = local.behind
    const fastForward = () => void (local.behind = 0)
    const message = pulledMessage(pulled, upstream.name)
    if (!options.stash || pulled === 0) {
      fastForward()
      return { message }
    }
    const stashed = await this.withChangesStashed(repoId, autoStashMessage('pulling', upstream.name), options.stash, blocker, fastForward)
    if (stashed === null) return { message }
    return { message: withStashedChanges(message, stashed), ...keptStashResult(stashed) }
  }

  /**
   * Moves the branch's upstream (and its label in the history) to the branch, creating it again if it was
   * deleted. A branch that tracks nothing goes to origin under its own name, and tracks that from then on. A branch
   * both ahead of its upstream and behind it (as amending a pushed commit leaves it) is refused with
   * `divergedPushRefusal`, moving nothing.
   */
  async push(repoId: string, branch: string): Promise<OperationResult> {
    const repo = this.repository(repoId)
    this.refuseWhileFetched(repoId)
    const local = this.localBranch(repo, branch)
    const before = local.upstream
    if (before === null && repo.withoutRemote) throw new Error(NO_REMOTE)
    // As the remote would: a plain push can't drop the commits the upstream has that the branch doesn't.
    if (before !== null && !before.gone && local.ahead > 0 && local.behind > 0) throw new Error(divergedPushRefusal(branch, before.name))
    const upstreamName = before?.name ?? `${SAMPLE_REMOTE}/${branch}`
    const pushed = local.ahead
    Object.assign(local, { ahead: 0, upstream: tracking(upstreamName) })
    const created = moveRemoteBranch(repo, upstreamName, local.tipHash)
    if (before === null) {
      return { message: created ? firstPushMessage(branch, SAMPLE_REMOTE) : nowTrackingMessage(branch, upstreamName) }
    }
    return { message: before.gone ? recreatedMessage(branch, upstreamName) : pushedMessage(pushed, upstreamName) }
  }

  /** Nothing happens to the samples outside the app. */
  async getUnfinishedOperation(repoId: string): Promise<UnfinishedOperation | null> {
    this.repository(repoId)
    return null
  }

  /** Works from the sample history's parents, as git would; conflicts come from the sample's list. */
  async previewMerge(repoId: string, branch: string): Promise<MergePreview> {
    const repo = this.repository(repoId)
    const into = repo.currentBranch
    if (into === null) throw new Error('no branch is checked out: check out the branch to merge into first')
    if (branch === into) throw new Error(`${branch} is the branch you’re on: pick another to merge into it`)
    const theirs = [...repo.localBranches, ...repo.remoteBranches].find((candidate) => candidate.name === branch)?.tipHash
    if (theirs === undefined) throw new Error(`Unknown branch: ${branch}`)
    const ours = this.localBranch(repo, into).tipHash
    const [oursHistory, theirsHistory] = [reachableFrom(repo, ours), reachableFrom(repo, theirs)]
    const commits = [...theirsHistory].filter((hash) => !oursHistory.has(hash)).length
    const oursOnly = [...oursHistory].filter((hash) => !theirsHistory.has(hash)).length
    const outcome: MergeOutcome = commits === 0 ? 'up-to-date' : oursOnly === 0 ? 'fast-forward' : 'merge-commit'
    const conflicts = outcome === 'merge-commit' ? (repo.mergeConflicts?.[branch] ?? []).map((file) => file.path) : []
    const unsurePlaces = outcome === 'merge-commit' ? structuredClone(repo.mergeUnsurePlaces?.[branch] ?? []) : []
    const blockedBy = (repo.mergeBlockedBy?.[branch] ?? []).filter((path) => repo.workingTree.some((change) => change.path === path))
    return { branch, into, ours, theirs, commits, outcome, conflicts, unresolvable: [], unsurePlaces, blockedBy }
  }

  async getMergeConflicts(repoId: string, request: MergeRequest): Promise<ConflictFile[]> {
    const preview = await this.currentPreview(repoId, request)
    const files = this.repository(repoId).mergeConflicts?.[request.branch] ?? []
    return structuredClone(files.filter((file) => preview.conflicts.includes(file.path)))
  }

  /** Really moves the branch: a fast-forward, or a new merge commit at the top of the history. */
  async merge(repoId: string, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const preview = await this.currentPreview(repoId, request)
    const refusal = mergeRefusal(preview)
    if (refusal) throw new Error(refusal)
    const local = this.localBranch(repo, preview.into)
    if (preview.outcome === 'fast-forward') {
      local.tipHash = preview.theirs
      moveLabel(repo, preview.into, preview.theirs)
      return { message: movedForwardMessage(preview.into, preview.branch, preview.commits) }
    }
    const problem = resolutionsProblem(preview.conflicts, resolutions)
    if (problem) throw new Error(problem)
    const hash = `aa${String(++this.merges).padStart(5, '0')}`
    const remote = !repo.localBranches.some((candidate) => candidate.name === preview.branch)
    repo.commits.unshift({
      hash,
      message: mergeCommitMessage(preview.branch, preview.into, remote),
      author: 'You',
      date: new Date().toISOString(),
      refs: [],
      parents: [preview.ours, preview.theirs],
      files: resolutions.map(({ path }) => ({ path, status: 'M', hunks: [] })),
    })
    local.tipHash = hash
    countAhead(local, preview.commits + 1)
    moveLabel(repo, preview.into, hash)
    return { message: mergedMessage(preview.branch, preview.into, preview.commits) }
  }

  /** The preview for a request, refused if either branch has moved since it was made. */
  private async currentPreview(repoId: string, request: MergeRequest): Promise<MergePreview> {
    const preview = await this.previewMerge(repoId, request.branch)
    if (preview.into !== request.into || preview.ours !== request.ours || preview.theirs !== request.theirs) throw new Error(MOVED_SINCE)
    return preview
  }

  private localBranch(repo: SampleRepository, branch: string): LocalBranch {
    const local = repo.localBranches.find((candidate) => candidate.name === branch)
    if (!local) throw new Error(`Unknown branch: ${branch}`)
    return local
  }

  /** A sample's own fetch, pull and push take no time, so only fetching them all ever has a turn to wait for. */
  private refuseWhileFetched(repoId: string): void {
    if (this.turns.isTaken(this.row(repoId).main.id)) throw new Error(BEING_FETCHED)
  }

  private summaryOf(row: SampleRow): Repository {
    const summary = summaryOf(row)
    return { ...summary, fetchProblem: this.fetchProblems.of(summary) }
  }

  /** The repositories on the list, without their worktrees. */
  private listed(): SampleRepository[] {
    return this.repositories.filter((repo) => !this.removed.has(repo.id))
  }

  /** The whole list: each repository, then its worktrees. */
  private rows(): SampleRow[] {
    return this.listed().flatMap((repo) => this.rowsOf(repo))
  }

  /** A repository's rows. Git goes on listing a worktree that has gone after another repository was cloned in its place, which has the row. */
  private rowsOf(main: SampleRepository): SampleRow[] {
    const taken = new Set(this.listed().map(({ path }) => path))
    const worktrees = (main.worktrees ?? []).filter(({ path }) => !taken.has(path))
    return [rowOf(main), ...worktrees.map((worktree) => ({ main, served: servedWorktree(main, worktree), missing: worktree.missing === true }))]
  }

  private row(repoId: string): SampleRow {
    const row = this.rows().find(({ served }) => served.id === repoId)
    if (!row) throw new Error(`Unknown repository: ${repoId}`)
    return row
  }

  private repository(repoId: string): SampleRepository {
    const { served, missing } = this.row(repoId)
    if (missing) throw new Error(`${FOLDER_NOT_FOUND}: ${served.path}`)
    return served
  }

  private sampleCommit(repoId: string, hash: string): SampleCommit {
    const commit = this.repository(repoId).commits.find((candidate) => candidate.hash === hash)
    if (!commit) throw new Error(`Unknown commit: ${hash}`)
    return commit
  }
}

/** Waits so long, or until `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end)
  })
}

/** The samples' made-up address for a name: 'M. Okafor' → 'm.okafor@example.com'. */
function sampleEmail(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`
}

/** A stash as the list shows it, at this place in the stack. */
function listedStash({ hash, message, branch, date }: SampleStash, index: number): StashEntry {
  return { index, hash, message, branch, date }
}

/** The names of a sample's remotes, as `git remote` would list them. */
function remotesOf(repo: SampleRepository): string[] {
  return repo.withoutRemote ? [] : [SAMPLE_REMOTE]
}

/** A sample's branches, as `getBranches` answers them. */
function branchesOf(repo: SampleRepository): Branches {
  return structuredClone({ local: repo.localBranches, remote: repo.remoteBranches, remotes: remotesOf(repo) })
}

function rowOf(repo: SampleRepository): SampleRow {
  return { main: repo, served: repo, missing: false }
}

/** What a worktree has of its own; the rest is its repository's. */
const OWN_TO_A_WORKTREE: ReadonlySet<PropertyKey> = new Set<keyof SampleWorktree & keyof SampleRepository>(['id', 'name', 'path', 'currentBranch', 'workingTree'])

/** A worktree as a repository: what is its own is read and changed there, and everything else in its repository. */
function servedWorktree(repo: SampleRepository, worktree: SampleWorktree): SampleRepository {
  const ownerOf = (key: PropertyKey) => (OWN_TO_A_WORKTREE.has(key) ? worktree : repo)
  return new Proxy(repo, {
    get: (_repo, key) => Reflect.get(ownerOf(key), key),
    set: (_repo, key, value) => Reflect.set(ownerOf(key), key, value),
  })
}

/** A repository's folders that are there: its own, then its worktrees'. */
function foldersThere(repo: SampleRepository): Pick<SampleWorktree, 'name' | 'path'>[] {
  return [repo, ...(repo.worktrees ?? []).filter(({ missing }) => !missing)]
}

/** Gives a repository a worktree on a new branch named after its folder, as `git worktree add` does when given only a folder. */
function addWorktree(repo: SampleRepository, { name, path }: Pick<SampleWorktree, 'name' | 'path'>): void {
  const { tipHash } = repo.localBranches[0]!
  repo.localBranches.push({ name, ahead: 0, behind: 0, tipHash, upstream: null })
  labelAsLocal(repo, name, tipHash)
  repo.worktrees = [...(repo.worktrees ?? []), { id: `added-${name}`, name, path, currentBranch: name, workingTree: [] }]
}

function summaryOf({ main, served, missing }: SampleRow): Omit<Repository, 'fetchProblem'> {
  const { id, name, path, currentBranch, workingTree, stashes, lastFetch } = served
  const row = { id, worktreeOf: id === main.id ? null : main.id, name, path }
  if (missing) {
    return { ...row, currentBranch: null, changedFileCount: 0, stashCount: 0, sync: null, lastFetch: null, latestCommit: null, problem: FOLDER_NOT_FOUND }
  }
  return {
    ...row,
    currentBranch,
    changedFileCount: workingTree.length,
    stashCount: stashes?.length ?? 0,
    sync: syncOf(currentBranch, branchesOf(served)),
    lastFetch,
    latestCommit: latestCommitOf(served),
    problem: null,
  }
}

/** When the newest of the local branches' tips was committed, as real git's `log --branches` finds it. */
function latestCommitOf({ localBranches, commits }: SampleRepository): string | null {
  const tips = new Set(localBranches.map((branch) => branch.tipHash))
  const times = commits.filter((commit) => tips.has(commit.hash)).map((commit) => Date.parse(commit.committer?.date ?? commit.date))
  return times.length ? new Date(Math.max(...times)).toISOString() : null
}

/** What a blocked switch or pull answers with, as real git's source does. */
function blockedChangesOf({ changed = [], untracked = [], onReturn }: SampleBlockedChanges): BlockedChanges {
  return { changed: [...changed], untracked: [...untracked], onReturn: sampleReturn(onReturn) }
}

/** Whether any of what `blocker` names is still uncommitted, and so in the way. */
function isInTheWay(tree: SampleWorkingTreeChange[], { changed = [], untracked = [] }: SampleBlockedChanges): boolean {
  return hasAnyPath(tree, [...changed, ...untracked])
}

function hasAnyPath(tree: SampleWorkingTreeChange[], paths: string[]): boolean {
  return paths.some((path) => tree.some((change) => change.path === path))
}

function stashFilesFromChange(change: SampleWorkingTreeChange): SampleFileChange[] {
  if (change.kind === 'folder' && change.folderFiles) {
    return Object.entries(change.folderFiles).map(([path, diff]) => ({
      path,
      status: 'A',
      hunks: diff.kind === 'hunks' ? structuredClone(diff.hunks) : [],
    }))
  }
  return [
    {
      path: change.path,
      status: change.status,
      ...(change.oldPath === undefined ? {} : { oldPath: change.oldPath }),
      hunks: change.diff.kind === 'hunks' ? structuredClone(change.diff.hunks) : [],
    },
  ]
}

/** A sample repository's newest `limit` commits, laid out with the same function the real git source uses. */
export function sampleHistoryPage(repo: SampleRepository, limit: number): HistoryPage {
  const page = repo.commits.slice(0, limit)
  const rows = layoutLanes(page, primaryBranchTip({ local: repo.localBranches, remote: repo.remoteBranches }))
  return {
    commits: page.map(({ files: _files, parents: _parents, ...commit }, index) => ({
      ...structuredClone(commit),
      graph: rows[index]!,
    })),
    hasMore: repo.commits.length > limit,
  }
}

/** Every commit `hash` can reach through the sample history's parents, itself included. */
function reachableFrom(repo: SampleRepository, hash: string): Set<string> {
  const parentsOf = new Map(repo.commits.map((commit) => [commit.hash, commit.parents]))
  const reached = new Set<string>()
  const waiting = [hash]
  while (waiting.length > 0) {
    const next = waiting.pop()!
    if (reached.has(next)) continue
    reached.add(next)
    waiting.push(...(parentsOf.get(next) ?? []))
  }
  return reached
}

/** The branches of a kind, as the sample stores them. */
function listedBranches(repo: SampleRepository, kind: ListedBranch['kind']): RemoteBranch[] {
  return kind === 'local' ? repo.localBranches : repo.remoteBranches
}

/**
 * The sample remote is its own server, so the branch a sample marks as the default is the default: real git
 * asks the server at this point, whatever the repository has recorded.
 */
function isRemoteDefault(repo: SampleRepository, { kind, name }: ListedBranch): boolean {
  return kind === 'remote' && repo.remoteBranches.some((candidate) => candidate.name === name && candidate.isDefault === true)
}

/** Every commit some branch, local or remote, has. */
function reachedByAnyBranch(repo: SampleRepository): Set<string> {
  const tips = [...repo.localBranches, ...repo.remoteBranches].map((branch) => branch.tipHash)
  return new Set(tips.flatMap((tip) => [...reachableFrom(repo, tip)]))
}

/** Commits that only `deleted` reach; the samples have no tags, and HEAD is always on a branch, which isn't one of them. */
function commitsOnlyOn(repo: SampleRepository, ...deleted: ListedBranch[]): Set<string> {
  const everyBranch = (['local', 'remote'] as const).flatMap((kind) =>
    listedBranches(repo, kind).map(({ name, tipHash }) => ({ kind, name, tipHash })),
  )
  const isDeleted = (candidate: ListedBranch) => deleted.some(({ kind, name }) => kind === candidate.kind && name === candidate.name)
  const reachedBy = (tips: { tipHash: string }[]) => new Set(tips.flatMap(({ tipHash }) => [...reachableFrom(repo, tipHash)]))
  const kept = reachedBy(everyBranch.filter((branch) => !isDeleted(branch)))
  return new Set([...reachedBy(everyBranch.filter(isDeleted))].filter((hash) => !kept.has(hash)))
}

/**
 * Takes a branch off the sample remote. A local branch that tracked it goes on tracking it, as in real git:
 * its upstream is gone, and it has nothing to be ahead of or behind.
 */
function dropRemoteBranch(repo: SampleRepository, name: string): void {
  repo.remoteBranches = repo.remoteBranches.filter((candidate) => candidate.name !== name)
  for (const local of repo.localBranches.filter((candidate) => candidate.upstream?.name === name)) {
    Object.assign(local, { ahead: 0, behind: 0, upstream: { ...tracking(name), gone: true } })
  }
}

/**
 * Moves the sample remote's branch, and its label in the history, to a commit, making the branch when
 * the remote has none of that name. Answers whether it made one.
 */
function moveRemoteBranch(repo: SampleRepository, name: string, tipHash: string): boolean {
  moveLabel(repo, name, tipHash)
  const onRemote = repo.remoteBranches.find((remote) => remote.name === name)
  if (onRemote) onRemote.tipHash = tipHash
  else repo.remoteBranches.push({ name, tipHash })
  return onRemote === undefined
}

/** Counts commits the branch has just been given, when it has an upstream to be ahead of. */
function countAhead(local: LocalBranch, commits: number): void {
  if (local.upstream && !local.upstream.gone) local.ahead += commits
}

/** A sample branch's upstream: a branch of the sample remote, by the name the branch list gives it. */
function tracking(remoteBranch: string): TrackedBranch {
  return { name: remoteBranch, kind: 'remote', gone: false }
}

/** Puts a branch label on the commit `hash` and takes it off every other. */
function moveLabel(repo: SampleRepository, label: string, hash: string): void {
  for (const commit of repo.commits) {
    commit.refs = commit.refs.filter((ref) => ref !== label)
    if (commit.hash === hash) commit.refs.push(label)
  }
}

/** Adds a local branch's label to the commit `hash`, after its other local labels, as real git's source orders them. */
function labelAsLocal(repo: SampleRepository, label: string, hash: string): void {
  const localNames = new Set(repo.localBranches.map((branch) => branch.name))
  for (const commit of repo.commits.filter((candidate) => candidate.hash === hash)) {
    const firstRemote = commit.refs.findIndex((ref) => !localNames.has(ref))
    commit.refs.splice(firstRemote < 0 ? commit.refs.length : firstRemote, 0, label)
  }
}

/** A small sample under another name: from the bundled samples, not a source's own list, which may be empty (the first-run screen). */
function copyOfSample(as: Pick<SampleRepository, 'id' | 'name' | 'path' | 'lastFetch'>): SampleRepository {
  const template = sampleRepositories.find((repo) => repo.id === TEMPLATE_ID)!
  return { ...structuredClone(template), workingTree: [], ...as }
}

function insideSampleFolder(path: string): string {
  return path.slice(SAMPLE_FOLDER.length + 1).split('\\').slice(0, -1).join('\\')
}

const depthOf = (inside: string) => (inside === '' ? 0 : inside.split('\\').length)
