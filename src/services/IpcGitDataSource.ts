import type { GitBridge } from '@/types/bridge'
import type {
  AddRepositoryResult,
  AmendPreview,
  BranchStart,
  Branches,
  CheckoutOptions,
  CheckoutResult,
  CheckoutTarget,
  CloneProgress,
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
  FolderSearchResult,
  FetchAllResult,
  FetchAllStep,
  FoundRepository,
  HistoryPage,
  Hunk,
  IdentityCheck,
  ListedBranch,
  MergePreview,
  MergeRequest,
  MergeResolution,
  OperationResult,
  PickedFile,
  PullOptions,
  Repository,
  RunRequest,
  StagingGroup,
  StashEntry,
  StashPreview,
  StashRef,
  StashRequest,
  StashResolutions,
  UnfinishedOperation,
  WorkingTreeChange,
} from '@/types/git'
import type { GitDataSource } from './GitDataSource'

/**
 * The desktop app's data source: each call goes over the preload bridge to the main process,
 * which runs the installed git.
 */
export class IpcGitDataSource implements GitDataSource {
  constructor(private readonly git: GitBridge) {}

  listRepositories(): Promise<Repository[]> {
    return this.git.listRepositories()
  }

  getBranches(repoId: string): Promise<Branches> {
    return this.git.getBranches(repoId)
  }

  getHistory(repoId: string, limit: number): Promise<HistoryPage> {
    return this.git.getHistory(repoId, limit)
  }

  locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation> {
    return this.git.locateCommit(repoId, hash, within)
  }

  getCommitDetails(repoId: string, hash: string): Promise<CommitDetails> {
    return this.git.getCommitDetails(repoId, hash)
  }

  getCommitFiles(repoId: string, hash: string): Promise<FileChange[]> {
    return this.git.getCommitFiles(repoId, hash)
  }

  getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]> {
    return this.git.getFileDiff(repoId, hash, path)
  }

  getWorkingTreeFiles(repoId: string): Promise<WorkingTreeChange[]> {
    return this.git.getWorkingTreeFiles(repoId)
  }

  getWorkingTreeDiff(repoId: string, path: string, group: StagingGroup): Promise<FileDiff> {
    return this.git.getWorkingTreeDiff(repoId, path, group)
  }

  /** A plain copy: the composable may hold the paths in a ref, whose proxy IPC can't clone. */
  stage(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.git.stage(repoId, [...paths])
  }

  unstage(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.git.unstage(repoId, [...paths])
  }

  /** A plain copy: the hunk comes from the diff on screen, which the composable holds in a ref. */
  stageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.git.stageRun(repoId, plainRun(request))
  }

  unstageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.git.unstageRun(repoId, plainRun(request))
  }

  discard(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.git.discard(repoId, [...paths])
  }

  discardRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.git.discardRun(repoId, plainRun(request))
  }

  getStashes(repoId: string): Promise<StashEntry[]> {
    return this.git.getStashes(repoId)
  }

  getStashFiles(repoId: string, { index, hash }: StashRef): Promise<FileChange[]> {
    return this.git.getStashFiles(repoId, { index, hash })
  }

  getStashFileDiff(repoId: string, { index, hash }: StashRef, path: string): Promise<Hunk[]> {
    return this.git.getStashFileDiff(repoId, { index, hash }, path)
  }

  createStash(repoId: string, { message, includeUntracked }: StashRequest): Promise<OperationResult> {
    return this.git.createStash(repoId, { message, includeUntracked })
  }

  previewStash(repoId: string, { index, hash }: StashRef): Promise<StashPreview> {
    return this.git.previewStash(repoId, { index, hash })
  }

  getStashConflicts(repoId: string, { index, hash }: StashRef, onto: string): Promise<ConflictFile[]> {
    return this.git.getStashConflicts(repoId, { index, hash }, onto)
  }

  applyStash(repoId: string, { index, hash }: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.git.applyStash(repoId, { index, hash }, plainResolved(resolved))
  }

  popStash(repoId: string, { index, hash }: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.git.popStash(repoId, { index, hash }, plainResolved(resolved))
  }

  dropStash(repoId: string, { index, hash }: StashRef): Promise<OperationResult> {
    return this.git.dropStash(repoId, { index, hash })
  }

  getCommitIdentity(repoId: string): Promise<IdentityCheck> {
    return this.git.getCommitIdentity(repoId)
  }

  /** Plain copies here too: the questions keep what is typed in refs. */
  setCommitIdentity(repoId: string, { name, email }: CommitIdentity): Promise<OperationResult> {
    return this.git.setCommitIdentity(repoId, { name, email })
  }

  commit(repoId: string, { message, branch, amend }: CommitRequest): Promise<OperationResult> {
    return this.git.commit(repoId, amend === undefined ? { message, branch } : { message, branch, amend })
  }

  previewAmend(repoId: string): Promise<AmendPreview> {
    return this.git.previewAmend(repoId)
  }

  /** Plain copies: the composable keeps the sides in refs, whose proxies IPC can't clone. */
  compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]> {
    return this.git.compareFiles(plainSide(left), plainSide(right))
  }

  /** Main shows the file picker, and keeps the path; the renderer gets an id for it. */
  chooseCompareFile(): Promise<PickedFile | null> {
    return this.git.chooseCompareFile()
  }

  listBranchFiles(repoId: string, branch: string): Promise<string[]> {
    return this.git.listBranchFiles(repoId, branch)
  }

  /** Main shows the folder picker. */
  addRepository(): Promise<AddRepositoryResult> {
    return this.git.addRepository()
  }

  /** Listens for what is found while the search runs; the answer has all of it, for events that come after it. */
  async findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    const heard = new Set<string>()
    const stopListening = this.git.onRepositoriesFound((found) => {
      for (const { id } of found) heard.add(id)
      onFound(found)
    })
    try {
      const { found, ...result } = await this.git.findRepositories()
      const unheard = found.filter(({ id }) => !heard.has(id))
      if (unheard.length > 0) onFound(unheard)
      return result
    } finally {
      stopListening()
    }
  }

  stopFinding(): Promise<void> {
    return this.git.stopFinding()
  }

  addFoundRepositories(ids: string[]): Promise<Repository[]> {
    return this.git.addFoundRepositories([...ids])
  }

  removeRepository(repoId: string): Promise<OperationResult> {
    return this.git.removeRepository(repoId)
  }

  /** Main shows the folder picker, and remembers the folder. */
  chooseCloneFolder(): Promise<string | null> {
    return this.git.chooseCloneFolder()
  }

  /** Listens for progress events while the clone runs; sends a plain copy of the request. */
  async cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult> {
    const stopListening = onProgress ? this.git.onCloneProgress(onProgress) : () => {}
    try {
      return await this.git.cloneRepository({ url: request.url, name: request.name })
    } finally {
      stopListening()
    }
  }

  cancelClone(): Promise<void> {
    return this.git.cancelClone()
  }

  /**
   * Sends plain copies: IPC clones its arguments, and a Vue reactive object (the composable
   * keeps a waiting checkout in a ref) is a proxy, which can't be cloned.
   */
  checkout(repoId: string, target: CheckoutTarget, options: CheckoutOptions = {}): Promise<CheckoutResult> {
    const plainTarget: CheckoutTarget = 'local' in target ? { local: target.local } : { remote: target.remote }
    const plainOptions: CheckoutOptions = {
      ...(options.leaveCommits === undefined ? {} : { leaveCommits: options.leaveCommits }),
      ...(options.stash === undefined ? {} : { stash: options.stash }),
    }
    return this.git.checkout(repoId, plainTarget, plainOptions)
  }

  /** A plain copy: the composable may hold the request in a ref. */
  createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult> {
    return this.git.createBranch(repoId, { name: request.name, start: plainStart(request.start), checkout: request.checkout })
  }

  /** Plain copies here too: what is being deleted waits in a ref for the user's answer. */
  previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview> {
    return this.git.previewDelete(repoId, plainBranch(branch))
  }

  deleteBranch(repoId: string, { branch, tipHash }: DeleteBranchRequest): Promise<OperationResult> {
    return this.git.deleteBranch(repoId, { branch: plainBranch(branch), tipHash })
  }

  fetch(repoId: string): Promise<OperationResult> {
    return this.git.fetch(repoId)
  }

  /** Listens for the steps while it runs; the answer has every repository that ended, for steps that come after it. */
  async fetchAll(onStep: (step: FetchAllStep) => void): Promise<FetchAllResult> {
    const heard = new Set<string>()
    const stopListening = this.git.onFetchAllStep((step) => {
      if (step.kind === 'ended') heard.add(step.repository.id)
      onStep(step)
    })
    try {
      const result = await this.git.fetchAll()
      for (const repository of result.ended.filter(({ id }) => !heard.has(id))) {
        onStep({ kind: 'ended', repository, worktrees: result.worktrees.filter(({ worktreeOf }) => worktreeOf === repository.id) })
      }
      return result
    } finally {
      stopListening()
    }
  }

  cancelFetchAll(): Promise<void> {
    return this.git.cancelFetchAll()
  }

  pull(repoId: string, branch: string, options?: PullOptions): Promise<OperationResult> {
    if (options?.stash === undefined) return this.git.pull(repoId, branch)
    return this.git.pull(repoId, branch, { stash: options.stash })
  }

  push(repoId: string, branch: string): Promise<OperationResult> {
    return this.git.push(repoId, branch)
  }

  getUnfinishedOperation(repoId: string): Promise<UnfinishedOperation | null> {
    return this.git.getUnfinishedOperation(repoId)
  }

  previewMerge(repoId: string, branch: string): Promise<MergePreview> {
    return this.git.previewMerge(repoId, branch)
  }

  getMergeConflicts(repoId: string, request: MergeRequest): Promise<ConflictFile[]> {
    return this.git.getMergeConflicts(repoId, plainMergeRequest(request))
  }

  /** Plain copies again: the composable keeps the merge in refs. */
  merge(repoId: string, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult> {
    return this.git.merge(repoId, plainMergeRequest(request), plainResolutions(resolutions))
  }
}

function plainStart(start: BranchStart): BranchStart {
  return start.kind === 'commit' ? { kind: 'commit', hash: start.hash } : plainBranch(start)
}

function plainBranch({ kind, name }: ListedBranch): ListedBranch {
  return { kind, name }
}

function plainMergeRequest({ branch, into, ours, theirs }: MergeRequest): MergeRequest {
  return { branch, into, ours, theirs }
}

function plainSide(side: CompareSide): CompareSide {
  return side.kind === 'file'
    ? { kind: 'file', fileId: side.fileId }
    : { kind: 'repository', repoId: side.repoId, branch: side.branch, path: side.path }
}

function plainRun({ path, hunk, run }: RunRequest): RunRequest {
  return {
    path,
    hunk: { oldStart: hunk.oldStart, newStart: hunk.newStart, context: hunk.context, lines: [...hunk.lines] },
    run: { start: run.start, end: run.end },
  }
}

function plainResolutions(resolutions: MergeResolution[]): MergeResolution[] {
  return resolutions.map(({ path, text }) => ({ path, text }))
}

function plainResolved(resolved: StashResolutions | undefined): StashResolutions | undefined {
  return resolved && { onto: resolved.onto, files: plainResolutions(resolved.files) }
}
