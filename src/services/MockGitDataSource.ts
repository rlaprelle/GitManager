import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import { sampleCompareDiff } from '@/data/sampleDiffs'
import type { SampleCommit, SampleRepository } from '@/data/sampleTypes'
import { localNameOf, switchedMessage } from '@/lib/checkout'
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
} from '@/lib/merge'
import { NO_BRANCH_CHECKED_OUT, divergedPushRefusal, nothingToPull, upstreamDeletedReason } from '@/lib/remoteButtons'
import {
  fetchedMessage,
  firstPushMessage,
  nowTrackingMessage,
  pulledMessage,
  pushedMessage,
  recreatedMessage,
} from '@/lib/remoteOperations'
import { untrackedOn } from '@/lib/tracking'
import { noUncommittedChanges } from '@/lib/workingTree'
import { stagedMessage, unstagedMessage } from '@/lib/staging'
import { runStagedMessage, runUnstagedMessage } from '@/lib/partialStaging'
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
  FileDiff,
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
  RemoteBranch,
  Repository,
  Signature,
  RunRequest,
  StagingGroup,
  TrackedBranch,
  UnfinishedOperation,
  WorkingTreeChange,
} from '@/types/git'
import type { GitDataSource } from './GitDataSource'
import { commitSample, moveSampleRun, sampleDiffOf, stageSample, unstageSample } from './mockWorkingTree'

/** The sample repositories have one remote, and every branch that tracks anything tracks one of its branches. */
const SAMPLE_REMOTE = 'origin'
const SAMPLE_REMOTES = [SAMPLE_REMOTE]

/** Where the browser's pretend clones go: the samples' own folder. */
export const SAMPLE_CLONE_FOLDER = 'C:\\dev'

/** A pretend clone is a copy of this sample, which has its default branch checked out. */
const CLONE_TEMPLATE_ID = 'pricing'

/** The progress a pretend clone reports, one step per tick. */
const CLONE_STEPS: CloneProgress[] = [
  { phase: 'Receiving objects', percent: 0 },
  { phase: 'Receiving objects', percent: 40 },
  { phase: 'Receiving objects', percent: 100 },
  { phase: 'Resolving deltas', percent: 50 },
  { phase: 'Resolving deltas', percent: 100 },
]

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
    /** How long each step of a pretend clone takes: long enough to see, and to cancel. Tests pass 0. */
    private readonly cloneStepMs = 150,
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

  private clones = 0

  private merges = 0

  private commitsMade = 0

  async listRepositories(): Promise<Repository[]> {
    return this.listed().map(summaryOf)
  }

  /** A browser can't open a folder picker, so this explains what the desktop app would ask for. */
  async addRepository(): Promise<AddRepositoryResult> {
    return { repository: null, message: 'Add repository: choose a folder that contains a .git directory' }
  }

  /** A browser has no folder picker; the samples' folder stands in for the one the user would pick. */
  async chooseCloneFolder(): Promise<string | null> {
    this.cloneFolder = SAMPLE_CLONE_FOLDER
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
    if (this.repositories.some((repo) => repo.path.toLowerCase() === path.toLowerCase())) {
      throw new Error(`${path} already exists and isn’t empty`)
    }
    await this.pretendToClone(onProgress ?? (() => {}))
    // From the bundled samples, not this source's list, which may be empty (the first-run screen).
    const template = sampleRepositories.find((repo) => repo.id === CLONE_TEMPLATE_ID)!
    const clone: SampleRepository = {
      ...structuredClone(template),
      id: `clone-${++this.clones}`,
      name: request.name,
      path,
      workingTree: [],
      lastFetch: new Date().toISOString(),
    }
    this.repositories.push(clone)
    return { repository: summaryOf(clone), message: `Cloned ${request.name}` }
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
      }, this.cloneStepMs)
      const finish = (settle: () => void) => {
        clearInterval(timer)
        this.stopRunningClone = null
        settle()
      }
      this.stopRunningClone = () => finish(() => reject(new Error(CLONE_CANCELLED)))
    })
  }

  async removeRepository(repoId: string): Promise<OperationResult> {
    const repo = this.repository(repoId)
    this.removed.add(repoId)
    return { message: `Removed ${repo.name} from the list` }
  }

  async getBranches(repoId: string): Promise<Branches> {
    const repo = this.repository(repoId)
    return structuredClone({ local: repo.localBranches, remote: repo.remoteBranches, remotes: SAMPLE_REMOTES })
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
    if (local.upstream && !local.upstream.gone) local.ahead += 1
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
    return `${side.repoId}|${side.branch}|${side.path}`
  }

  /** The samples have no detached HEAD, so there are never commits to leave and `options` changes nothing. */
  async checkout(repoId: string, target: CheckoutTarget, _options?: CheckoutOptions): Promise<CheckoutResult> {
    const repo = this.repository(repoId)
    if ('local' in target) {
      if (!repo.localBranches.some((branch) => branch.name === target.local)) throw new Error(`Unknown branch: ${target.local}`)
      repo.currentBranch = target.local
      return { kind: 'switched', branch: target.local, message: switchedMessage(target.local, repo.workingTree.length) }
    }
    const remote = repo.remoteBranches.find((branch) => branch.name === target.remote)
    if (!remote) throw new Error(`Unknown branch: ${target.remote}`)
    const name = localNameOf(remote.name, SAMPLE_REMOTES)
    if (name === null) throw new Error(`${remote.name} belongs to no remote`)
    if (repo.localBranches.some((branch) => branch.name === name)) throw new Error(`A local branch ${name} already exists`)
    repo.localBranches.push({ name, ahead: 0, behind: 0, tipHash: remote.tipHash, upstream: tracking(remote.name) })
    repo.currentBranch = name
    return { kind: 'switched', branch: name, message: switchedMessage(name, repo.workingTree.length, remote.name) }
  }

  /**
   * Adds the branch, labelled on its start commit. Like real git's source it tracks nothing, wherever it starts.
   * The samples have no detached HEAD, so a switch never leaves commits.
   */
  async createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const problem = branchNameProblem(request.name, { local: repo.localBranches, remote: repo.remoteBranches }, SAMPLE_REMOTES)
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
    const tipHash = deletableTip(repo, branch)
    return {
      branch: { kind: branch.kind, name: branch.name },
      tipHash,
      commitsLost: commitsOnlyOn(repo, branch).size,
      localCopy: branch.kind === 'remote' ? localCopyOf(repo, branch) : null,
    }
  }

  /** Takes the branch, its label, and the commits nothing else reaches out of the history, as real git's log would. */
  async deleteBranch(repoId: string, { branch, tipHash }: DeleteBranchRequest): Promise<OperationResult> {
    const repo = this.repository(repoId)
    if (deletableTip(repo, branch) !== tipHash) throw new Error(movedSincePreview(branch.name))
    if (isRemoteDefault(repo, branch)) throw new Error(defaultBranchRefusal(branch.name))
    const lost = commitsOnlyOn(repo, branch)
    repo.commits = repo.commits.filter((commit) => !lost.has(commit.hash))
    for (const commit of repo.commits) commit.refs = commit.refs.filter((ref) => ref !== branch.name)
    if (branch.kind === 'local') repo.localBranches = repo.localBranches.filter((candidate) => candidate.name !== branch.name)
    else dropRemoteBranch(repo, branch.name)
    return { message: deletedMessage(branch.name, tipHash) }
  }

  /** The sample remote never has anything new. */
  async fetch(repoId: string): Promise<OperationResult> {
    this.repository(repoId).lastFetch = new Date().toISOString()
    return { message: fetchedMessage({ updated: 0, added: 0, removed: 0 }) }
  }

  /** The sample remote has no commits of its own, so a pull only clears the behind count. */
  async pull(repoId: string, branch: string): Promise<OperationResult> {
    const repo = this.repository(repoId)
    if (repo.currentBranch === null) throw new Error(NO_BRANCH_CHECKED_OUT)
    if (repo.currentBranch !== branch) throw new Error(`${branch} isn’t checked out; ${repo.currentBranch} is`)
    const local = this.localBranch(repo, branch)
    const upstream = local.upstream
    if (upstream === null) {
      throw new Error(nothingToPull(branch, untrackedOn(branch, { remote: repo.remoteBranches, remotes: SAMPLE_REMOTES })))
    }
    if (upstream.gone) throw new Error(upstreamDeletedReason(upstream.name))
    if (local.ahead > 0 && local.behind > 0) {
      return { message: divergedMessage(branch, upstream.name), mergeable: upstream.name }
    }
    const pulled = local.behind
    local.behind = 0
    return { message: pulledMessage(pulled, upstream.name) }
  }

  /**
   * Moves the branch's upstream (and its label in the history) to the branch, creating it again if it was
   * deleted. A branch that tracks nothing goes to origin under its own name, and tracks that from then on. A branch
   * both ahead of its upstream and behind it (as amending a pushed commit leaves it) is refused with
   * `divergedPushRefusal`, moving nothing.
   */
  async push(repoId: string, branch: string): Promise<OperationResult> {
    const repo = this.repository(repoId)
    const local = this.localBranch(repo, branch)
    const before = local.upstream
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
    return { branch, into, ours, theirs, commits, outcome, conflicts, unresolvable: [], blockedBy: [] }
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
    checkResolutions(preview.conflicts, resolutions)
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
    local.ahead += preview.commits + 1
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

  private listed(): SampleRepository[] {
    return this.repositories.filter((repo) => !this.removed.has(repo.id))
  }

  private repository(repoId: string): SampleRepository {
    const repo = this.listed().find((candidate) => candidate.id === repoId)
    if (!repo) throw new Error(`Unknown repository: ${repoId}`)
    return repo
  }

  private sampleCommit(repoId: string, hash: string): SampleCommit {
    const commit = this.repository(repoId).commits.find((candidate) => candidate.hash === hash)
    if (!commit) throw new Error(`Unknown commit: ${hash}`)
    return commit
  }
}

/** The samples' made-up address for a name: 'M. Okafor' → 'm.okafor@example.com'. */
function sampleEmail(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '')}@example.com`
}

function summaryOf({ id, name, path, currentBranch, workingTree, lastFetch }: SampleRepository): Repository {
  return { id, name, path, currentBranch, changedFileCount: workingTree.length, lastFetch, problem: null }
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

/** The tip of a branch that may be deleted; refuses the checked-out branch. */
function deletableTip(repo: SampleRepository, { kind, name }: ListedBranch): string {
  const found = listedBranches(repo, kind).find((candidate) => candidate.name === name)
  if (!found) throw new Error(`Unknown branch: ${name}`)
  if (kind === 'local' && name === repo.currentBranch) throw new Error(checkedOutRefusal(name))
  return found.tipHash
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
 * The local branch that tracks `remote`. In the samples that is only ever the branch of its name: Checkout
 * and a first push are the only ways a branch comes to track one, and both give it that name.
 */
function localCopyOf(repo: SampleRepository, remote: ListedBranch): LocalCopy | null {
  const name = localNameOf(remote.name, SAMPLE_REMOTES)
  const local = repo.localBranches.find((candidate) => candidate.name === name && candidate.upstream?.name === remote.name)
  if (!local) return null
  const checkedOut = local.name === repo.currentBranch
  // HEAD keeps a checked-out branch's commits, and it can't be deleted anyway.
  const commitsLost = checkedOut ? 0 : commitsOnlyOn(repo, remote, { kind: 'local', name: local.name }).size
  return { name: local.name, tipHash: local.tipHash, checkedOut, commitsLost }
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

/** A sample branch's upstream: a branch of the sample remote, by the name the branch list gives it. */
function tracking(remoteBranch: string): TrackedBranch {
  return { name: remoteBranch, kind: 'remote', gone: false }
}

/** Exactly one resolution per conflicted file, as real git's source insists. */
function checkResolutions(conflicts: string[], resolutions: MergeResolution[]): void {
  const resolved = resolutions.map((resolution) => resolution.path)
  const missing = conflicts.filter((path) => !resolved.includes(path))
  if (missing.length > 0) throw new Error(`${missing.join(', ')} still ${missing.length === 1 ? 'has' : 'have'} conflicts to resolve`)
  const extra = resolved.filter((path) => !conflicts.includes(path))
  if (extra.length > 0) throw new Error(`Not a conflicted file of this merge: ${extra.join(', ')}`)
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
