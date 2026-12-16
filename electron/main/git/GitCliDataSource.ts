import { basename } from 'node:path'
import { repositoryMessage } from '../../../src/lib/repositoryList'
import type { GitDataSource } from '../../../src/services/GitDataSource'
import type {
  AddRepositoryResult,
  AmendPreview,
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
} from '../../../src/types/git'
import { mapAtMost } from '../atMost'
import type { RepositoryLibrary, StoredRepository } from '../library/RepositoryLibrary'
import type { GitCli } from './GitCli'

/**
 * How many repositories the list reads at a time, each with several git processes. Windows starts a process on the main
 * process's own thread: reading 210 repositories all at once froze the app for 8 s, and 8 at a time, which takes half
 * as long in all, for less than a tenth of one.
 */
const READ_AT_ONCE = 8

/**
 * The `GitDataSource` of real git. It does neither job itself: `RepositoryLibrary` turns the id the renderer sent into a
 * repository's folder (and keeps the list, the pickers and what was picked), and `GitCli` does the work in that folder.
 * Adding and cloning a repository need both, so they are put together here.
 */
export class GitCliDataSource implements GitDataSource {
  constructor(
    private readonly library: RepositoryLibrary,
    private readonly git: GitCli,
  ) {}

  async listRepositories(): Promise<Repository[]> {
    return this.summarizeAll(await this.library.list())
  }

  /**
   * Adds the repository the chosen folder belongs to, by its top folder, so a subfolder works too. A folder in none is
   * one to search for repositories.
   */
  async addRepository(): Promise<AddRepositoryResult> {
    const chosen = await this.library.chooseFolderToAdd()
    if (chosen === null) return { repository: null, message: '' }
    const topFolder = await this.git.topFolderOf(chosen)
    if (topFolder === null) return { repository: null, message: '', folderToSearch: await this.library.searchIn(chosen) }
    const { repository: stored, added } = await this.library.add(topFolder)
    const repository = await this.summarize(stored)
    return { repository, message: added ? repositoryMessage('Added', repository) : `${repository.name} is already in the list` }
  }

  findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    return this.library.findRepositories(onFound)
  }

  async stopFinding(): Promise<void> {
    this.library.stopFinding()
  }

  async addFoundRepositories(ids: string[]): Promise<Repository[]> {
    const added = await this.library.addFound(ids)
    return this.summarizeAll(added.map(({ repository }) => repository))
  }

  chooseCloneFolder(): Promise<string | null> {
    return this.library.chooseCloneFolder()
  }

  /** Clones into the folder chooseCloneFolder remembered (see `cloneInto.ts`), then lists and summarizes the clone. */
  async cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult> {
    const stored = await this.library.clone((parent, signal) => this.git.clone(parent, request, signal, onProgress))
    const repository = await this.summarize(stored)
    return { repository, message: repositoryMessage('Cloned', repository) }
  }

  async cancelClone(): Promise<void> {
    this.library.cancelClone()
  }

  async removeRepository(repoId: string): Promise<OperationResult> {
    const repo = await this.library.remove(repoId)
    return { message: `Removed ${basename(repo.path)} from the list` }
  }

  async getBranches(repoId: string): Promise<Branches> {
    return this.git.getBranches(await this.folderOf(repoId))
  }

  async getHistory(repoId: string, limit: number): Promise<HistoryPage> {
    return this.git.getHistory(await this.folderOf(repoId), limit)
  }

  async locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation> {
    return this.git.locateCommit(await this.folderOf(repoId), hash, within)
  }

  async getCommitDetails(repoId: string, hash: string): Promise<CommitDetails> {
    return this.git.getCommitDetails(await this.folderOf(repoId), hash)
  }

  async getCommitFiles(repoId: string, hash: string): Promise<FileChange[]> {
    return this.git.getCommitFiles(await this.folderOf(repoId), hash)
  }

  async getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]> {
    return this.git.getFileDiff(await this.folderOf(repoId), hash, path)
  }

  async getWorkingTreeFiles(repoId: string): Promise<WorkingTreeChange[]> {
    return this.git.getWorkingTreeFiles(await this.folderOf(repoId))
  }

  async getWorkingTreeDiff(repoId: string, path: string, group: StagingGroup): Promise<FileDiff> {
    return this.git.getWorkingTreeDiff(await this.folderOf(repoId), path, group)
  }

  async stage(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.git.stage(await this.folderOf(repoId), paths)
  }

  async unstage(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.git.unstage(await this.folderOf(repoId), paths)
  }

  async stageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.git.stageRun(await this.folderOf(repoId), request)
  }

  async unstageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.git.unstageRun(await this.folderOf(repoId), request)
  }

  async discard(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.git.discard(await this.folderOf(repoId), paths)
  }

  async discardRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.git.discardRun(await this.folderOf(repoId), request)
  }

  async getStashes(repoId: string): Promise<StashEntry[]> {
    return this.git.getStashes(await this.folderOf(repoId))
  }

  async getStashFiles(repoId: string, stash: StashRef): Promise<FileChange[]> {
    return this.git.getStashFiles(await this.folderOf(repoId), stash)
  }

  async getStashFileDiff(repoId: string, stash: StashRef, path: string): Promise<Hunk[]> {
    return this.git.getStashFileDiff(await this.folderOf(repoId), stash, path)
  }

  async createStash(repoId: string, request: StashRequest): Promise<OperationResult> {
    return this.git.createStash(await this.folderOf(repoId), request)
  }

  async previewStash(repoId: string, stash: StashRef): Promise<StashPreview> {
    return this.git.previewStash(await this.folderOf(repoId), stash)
  }

  async getStashConflicts(repoId: string, stash: StashRef, onto: string): Promise<ConflictFile[]> {
    return this.git.getStashConflicts(await this.folderOf(repoId), stash, onto)
  }

  async applyStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.git.applyStash(await this.folderOf(repoId), stash, resolved)
  }

  async popStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.git.popStash(await this.folderOf(repoId), stash, resolved)
  }

  async dropStash(repoId: string, stash: StashRef): Promise<OperationResult> {
    return this.git.dropStash(await this.folderOf(repoId), stash)
  }

  async getCommitIdentity(repoId: string): Promise<IdentityCheck> {
    return this.git.getCommitIdentity(await this.folderOf(repoId))
  }

  async setCommitIdentity(repoId: string, identity: CommitIdentity): Promise<OperationResult> {
    return this.git.setCommitIdentity(await this.folderOf(repoId), identity)
  }

  async commit(repoId: string, request: CommitRequest): Promise<OperationResult> {
    return this.git.commit(await this.folderOf(repoId), request)
  }

  async previewAmend(repoId: string): Promise<AmendPreview> {
    return this.git.previewAmend(await this.folderOf(repoId))
  }

  /** Each side names its repository by id, or a picked file by id: the library answers both. */
  compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]> {
    return this.git.compareFiles(left, right, {
      folderOf: (repoId) => this.folderOf(repoId),
      pickedPathOf: (fileId) => this.library.pickedPathOf(fileId),
    })
  }

  chooseCompareFile(): Promise<PickedFile | null> {
    return this.library.chooseCompareFile()
  }

  async listBranchFiles(repoId: string, branch: string): Promise<string[]> {
    return this.git.listBranchFiles(await this.folderOf(repoId), branch)
  }

  async checkout(repoId: string, target: CheckoutTarget, options?: CheckoutOptions): Promise<CheckoutResult> {
    return this.git.checkout(await this.folderOf(repoId), target, options)
  }

  async createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult> {
    return this.git.createBranch(await this.folderOf(repoId), request)
  }

  async previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview> {
    return this.git.previewDelete(await this.folderOf(repoId), branch)
  }

  async deleteBranch(repoId: string, request: DeleteBranchRequest): Promise<OperationResult> {
    return this.git.deleteBranch(await this.folderOf(repoId), request)
  }

  async fetch(repoId: string): Promise<OperationResult> {
    return this.git.fetch(await this.folderOf(repoId))
  }

  async pull(repoId: string, branch: string, options?: PullOptions): Promise<OperationResult> {
    return this.git.pull(await this.folderOf(repoId), branch, options)
  }

  async push(repoId: string, branch: string): Promise<OperationResult> {
    return this.git.push(await this.folderOf(repoId), branch)
  }

  async getUnfinishedOperation(repoId: string): Promise<UnfinishedOperation | null> {
    return this.git.getUnfinishedOperation(await this.folderOf(repoId))
  }

  async previewMerge(repoId: string, branch: string): Promise<MergePreview> {
    return this.git.previewMerge(await this.folderOf(repoId), branch)
  }

  async getMergeConflicts(repoId: string, request: MergeRequest): Promise<ConflictFile[]> {
    return this.git.getMergeConflicts(await this.folderOf(repoId), request)
  }

  async merge(repoId: string, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult> {
    return this.git.merge(await this.folderOf(repoId), request, resolutions)
  }

  private folderOf(repoId: string): Promise<string> {
    return this.library.folderOf(repoId)
  }

  private summarizeAll(stored: readonly StoredRepository[]): Promise<Repository[]> {
    return mapAtMost(READ_AT_ONCE, stored, (repo) => this.summarize(repo))
  }

  private async summarize({ id, path }: StoredRepository): Promise<Repository> {
    return { id, ...(await this.git.summarize(path)) }
  }
}
