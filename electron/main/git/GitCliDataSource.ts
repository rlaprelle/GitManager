import { basename } from 'node:path'
import { errorMessage } from '../../../src/lib/errorMessage'
import { FetchAll, type FetchAllWork, type RepositoryToFetch } from '../../../src/lib/fetchAll'
import { FetchProblems } from '../../../src/lib/fetchProblems'
import { NetworkTurns } from '../../../src/lib/networkTurns'
import { BEING_FETCHED } from '../../../src/lib/remoteButtons'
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
  FetchAllResult,
  FetchAllStep,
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
import { mapAtMost } from '../../../src/lib/atMost'
import { repositoryIdOf } from '../../../src/lib/worktrees'
import { folderKey } from '../folders'
import type { ListedFolder } from '../library/listedFolders'
import type { FolderToAdd, RepositoryLibrary, StoredRepository } from '../library/RepositoryLibrary'
import type { GitParts } from './gitParts'
import type { GitFolder } from './host/GitHost'
import { GitError } from './host/runGit'
import type { SharedReading } from './parts/GitRepositories'
import type { RepositoryFamily } from './worktrees'

/**
 * How many repositories the list reads at a time, each with several git processes. Windows starts a process on the main
 * process's own thread: reading 210 repositories all at once froze the app for 8 s, and 8 at a time, which takes half
 * as long in all, for less than a tenth of one.
 */
const READ_AT_ONCE = 8

/**
 * The `GitDataSource` of real git. It does neither job itself: `RepositoryLibrary` turns the id the renderer sent into a
 * repository's folder (and keeps the list, the pickers and what was picked), and one of `GitParts` does the work in that
 * folder: the part the call belongs to. Adding and cloning a repository need the library and git both, so they are put
 * together here.
 */
export class GitCliDataSource implements GitDataSource {
  /** Every call that talks to a remote takes its turn here, but a clone: nothing else can be under way in its repository. */
  private readonly turns = new NetworkTurns()

  private readonly all = new FetchAll(this.turns)

  private readonly fetchProblems = new FetchProblems()

  constructor(
    private readonly library: RepositoryLibrary,
    private readonly parts: GitParts,
  ) {}

  async listRepositories(): Promise<Repository[]> {
    const reading = await this.library.beginReading()
    return this.summarizeAll(await this.library.showing(reading, await this.familiesOf(reading.saved)))
  }

  /**
   * Adds the repository the chosen folder belongs to, by its top folder, so a subfolder works too; for a worktree's, the
   * repository it is of, answering the worktree. A folder in none is one to search for repositories.
   */
  async addRepository(): Promise<AddRepositoryResult> {
    const chosen = await this.library.chooseFolderToAdd()
    if (chosen === null) return { repository: null, listed: [], message: '' }
    const topFolder = await this.parts.repositories.topFolderOf(this.library.at(chosen))
    if (topFolder === null) return { repository: null, listed: [], message: '', folderToSearch: await this.library.searchIn(chosen) }
    const { listed, isNew } = await this.addWithWorktrees([await this.mainFolderOf(topFolder)])
    const [main] = listed
    // Git goes on listing a worktree moved by hand where it was: then there is no row for the folder chosen.
    const repository = listed.find(({ path }) => folderKey(path) === folderKey(topFolder)) ?? main!
    return { repository, listed, message: isNew ? repositoryMessage('Added', main!) : `${main!.name} is already in the list` }
  }

  findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    return this.library.findRepositories(onFound)
  }

  async stopFinding(): Promise<void> {
    this.library.stopFinding()
  }

  async addFoundRepositories(ids: string[]): Promise<Repository[]> {
    const folders = await mapAtMost(READ_AT_ONCE, this.library.foundFolders(ids), (folder) => this.mainFolderOf(folder))
    return (await this.addWithWorktrees(folders)).listed
  }

  chooseCloneFolder(): Promise<string | null> {
    return this.library.chooseCloneFolder()
  }

  /** Clones into the folder chooseCloneFolder remembered (see `cloneInto.ts`), then lists and summarizes the clone. */
  async cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult> {
    const stored = await this.library.clone((parent, signal) => this.parts.repositories.clone(parent, request, signal, onProgress))
    await this.readAgain([stored.id])
    const listed = await this.summarizeAll(await this.library.rowsOf(stored.id))
    const [clone] = listed
    return { repository: clone!, listed, message: repositoryMessage('Cloned', clone!) }
  }

  async cancelClone(): Promise<void> {
    this.library.cancelClone()
  }

  async removeRepository(repoId: string): Promise<OperationResult> {
    const repo = await this.library.remove(repoId)
    return { message: `Removed ${basename(repo.path)} from the list` }
  }

  async getBranches(repoId: string): Promise<Branches> {
    return this.parts.branches.getBranches(await this.folderOf(repoId))
  }

  async getHistory(repoId: string, limit: number): Promise<HistoryPage> {
    return this.parts.history.getHistory(await this.folderOf(repoId), limit)
  }

  async locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation> {
    return this.parts.history.locateCommit(await this.folderOf(repoId), hash, within)
  }

  async getCommitDetails(repoId: string, hash: string): Promise<CommitDetails> {
    return this.parts.history.getCommitDetails(await this.folderOf(repoId), hash)
  }

  async getCommitFiles(repoId: string, hash: string): Promise<FileChange[]> {
    return this.parts.history.getCommitFiles(await this.folderOf(repoId), hash)
  }

  async getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]> {
    return this.parts.history.getFileDiff(await this.folderOf(repoId), hash, path)
  }

  async getWorkingTreeFiles(repoId: string): Promise<WorkingTreeChange[]> {
    return this.parts.workingTree.getWorkingTreeFiles(await this.folderOf(repoId))
  }

  async getWorkingTreeDiff(repoId: string, path: string, group: StagingGroup): Promise<FileDiff> {
    return this.parts.workingTree.getWorkingTreeDiff(await this.folderOf(repoId), path, group)
  }

  async stage(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.parts.workingTree.stage(await this.folderOf(repoId), paths)
  }

  async unstage(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.parts.workingTree.unstage(await this.folderOf(repoId), paths)
  }

  async stageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.parts.workingTree.stageRun(await this.folderOf(repoId), request)
  }

  async unstageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.parts.workingTree.unstageRun(await this.folderOf(repoId), request)
  }

  async discard(repoId: string, paths: string[]): Promise<OperationResult> {
    return this.parts.workingTree.discard(await this.folderOf(repoId), paths)
  }

  async discardRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return this.parts.workingTree.discardRun(await this.folderOf(repoId), request)
  }

  async getStashes(repoId: string): Promise<StashEntry[]> {
    return this.parts.stashes.getStashes(await this.folderOf(repoId))
  }

  async getStashFiles(repoId: string, stash: StashRef): Promise<FileChange[]> {
    return this.parts.stashes.getStashFiles(await this.folderOf(repoId), stash)
  }

  async getStashFileDiff(repoId: string, stash: StashRef, path: string): Promise<Hunk[]> {
    return this.parts.stashes.getStashFileDiff(await this.folderOf(repoId), stash, path)
  }

  async createStash(repoId: string, request: StashRequest): Promise<OperationResult> {
    return this.parts.stashes.createStash(await this.folderOf(repoId), request)
  }

  async previewStash(repoId: string, stash: StashRef): Promise<StashPreview> {
    return this.parts.stashes.previewStash(await this.folderOf(repoId), stash)
  }

  async getStashConflicts(repoId: string, stash: StashRef, onto: string): Promise<ConflictFile[]> {
    return this.parts.stashes.getStashConflicts(await this.folderOf(repoId), stash, onto)
  }

  async applyStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.parts.stashes.applyStash(await this.folderOf(repoId), stash, resolved)
  }

  async popStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return this.parts.stashes.popStash(await this.folderOf(repoId), stash, resolved)
  }

  async dropStash(repoId: string, stash: StashRef): Promise<OperationResult> {
    return this.parts.stashes.dropStash(await this.folderOf(repoId), stash)
  }

  async getCommitIdentity(repoId: string): Promise<IdentityCheck> {
    return this.parts.workingTree.getCommitIdentity(await this.folderOf(repoId))
  }

  async setCommitIdentity(repoId: string, identity: CommitIdentity): Promise<OperationResult> {
    return this.parts.workingTree.setCommitIdentity(await this.folderOf(repoId), identity)
  }

  async commit(repoId: string, request: CommitRequest): Promise<OperationResult> {
    return this.parts.workingTree.commit(await this.folderOf(repoId), request)
  }

  async previewAmend(repoId: string): Promise<AmendPreview> {
    return this.parts.workingTree.previewAmend(await this.folderOf(repoId))
  }

  /** Each side names its repository by id, or a picked file by id: the library answers both. */
  compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]> {
    return this.parts.compare.compareFiles(left, right, {
      folderOf: (repoId) => this.folderOf(repoId),
      pickedFileOf: (fileId) => this.library.pickedFileOf(fileId),
    })
  }

  chooseCompareFile(): Promise<PickedFile | null> {
    return this.library.chooseCompareFile()
  }

  async listBranchFiles(repoId: string, branch: string): Promise<string[]> {
    return this.parts.compare.listBranchFiles(await this.folderOf(repoId), branch)
  }

  async checkout(repoId: string, target: CheckoutTarget, options?: CheckoutOptions): Promise<CheckoutResult> {
    return this.parts.branches.checkout(await this.folderOf(repoId), target, options)
  }

  async createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult> {
    return this.parts.branches.createBranch(await this.folderOf(repoId), request)
  }

  async previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview> {
    return this.parts.branches.previewDelete(await this.folderOf(repoId), branch)
  }

  async deleteBranch(repoId: string, request: DeleteBranchRequest): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    const work = () => this.parts.branches.deleteBranch(folder, request)
    return request.branch.kind === 'remote' ? this.inItsTurn(folder, work) : work()
  }

  async fetch(repoId: string): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    return this.inItsTurn(folder, () => this.parts.remotes.fetch(folder))
  }

  fetchAll(onStep: (step: FetchAllStep) => void): Promise<FetchAllResult> {
    return this.all.run(this.fetchAllWork, onStep)
  }

  get isFetchingAll(): boolean {
    return this.all.isRunning
  }

  cancelFetchAll(): Promise<void> {
    return this.all.cancel()
  }

  async pull(repoId: string, branch: string, options?: PullOptions): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    return this.inItsTurn(folder, () => this.parts.remotes.pull(folder, branch, options))
  }

  async push(repoId: string, branch: string): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    return this.inItsTurn(folder, () => this.parts.remotes.push(folder, branch))
  }

  async getUnfinishedOperation(repoId: string): Promise<UnfinishedOperation | null> {
    return this.parts.merging.getUnfinishedOperation(await this.folderOf(repoId))
  }

  async previewMerge(repoId: string, branch: string): Promise<MergePreview> {
    return this.parts.merging.previewMerge(await this.folderOf(repoId), branch)
  }

  async getMergeConflicts(repoId: string, request: MergeRequest): Promise<ConflictFile[]> {
    return this.parts.merging.getMergeConflicts(await this.folderOf(repoId), request)
  }

  async merge(repoId: string, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult> {
    return this.parts.merging.merge(await this.folderOf(repoId), request, resolutions)
  }

  /** How every repository is fetched; `FetchAll` says which when. */
  private readonly fetchAllWork: FetchAllWork = {
    repositories: async (signal) => {
      const toFetch = await mapAtMost(READ_AT_ONCE, await this.library.list(), async (stored) => (signal.aborted ? null : this.whatToFetchIn(stored)))
      return toFetch.filter((repo) => repo !== null)
    },
    fetch: async (repoId, remote, how) => {
      // Taken off the list, or its folder gone, since the run began: it can't be fetched, and that is the answer.
      const folder = await this.folderOf(repoId).catch((error: unknown) => errorMessage(error))
      if (typeof folder === 'string') return { ok: false, needsSignIn: false, reason: folder }
      return this.parts.remotes.fetchRemote(folder, remote.name, how)
    },
    ended: async (repoId, problem) => {
      const repository = await this.fetchAllWork.read(repoId)
      if (repository === null) return null
      this.fetchProblems.note(repository, problem)
      return { ...repository, fetchProblem: problem }
    },
    read: async (repoId) => {
      const row = await this.library.entry(repoId).catch(() => null)
      return row && (await this.summarizeAll([row]))[0]!
    },
    listed: () => this.library.listedIds(),
  }

  /** Null for a repository with no remote to fetch, and for one that can't be read: its row already says why. */
  private async whatToFetchIn({ id }: StoredRepository): Promise<RepositoryToFetch | null> {
    try {
      const folder = await this.folderOf(id)
      const [turn, remotes] = await Promise.all([this.parts.remotes.turnOf(folder), this.parts.remotes.remotesToFetch(folder)])
      return remotes.length > 0 ? { id, turn, remotes } : null
    } catch {
      return null
    }
  }

  /** Runs work that talks to a remote, unless the repository is being fetched with all the others just then. */
  private async inItsTurn<T>(folder: GitFolder, work: () => Promise<T>): Promise<T> {
    const endTurn = this.turns.take(await this.parts.remotes.turnOf(folder))
    if (endTurn === null) throw new GitError(BEING_FETCHED)
    try {
      return await work()
    } finally {
      endTurn()
    }
  }

  private folderOf(repoId: string): Promise<GitFolder> {
    return this.library.folderOf(repoId)
  }

  /** The main folder of the repository a folder is of; the folder itself where git names none, or can't read it. */
  private async mainFolderOf(path: string): Promise<FolderToAdd> {
    const family = await this.familyIn(path)
    return { path: family?.main ?? path, commonDir: family?.commonDir ?? null }
  }

  /** Null for a folder git can't read: its row says why. */
  private familyIn(path: string): Promise<RepositoryFamily | null> {
    return this.parts.repositories.familyOf(this.library.at(path)).catch(() => null)
  }

  private async familiesOf(saved: readonly StoredRepository[]): Promise<Map<string, RepositoryFamily | null>> {
    return new Map(await mapAtMost(READ_AT_ONCE, saved, async ({ id, path }) => [id, await this.familyIn(path)] as const))
  }

  /**
   * Adds these repositories, and answers each once, in this order, with its worktrees after it; `isNew` when one wasn't on
   * the list. Those on it are read again first: one shown only because of a saved worktree goes when that worktree can't
   * be read any more, and is then new.
   */
  private async addWithWorktrees(folders: readonly FolderToAdd[]): Promise<{ listed: Repository[]; isNew: boolean }> {
    await this.readAgain((await this.library.shownAt(folders.map(({ path }) => path))).map(({ id }) => id))
    const added = await this.library.addRepositories(folders)
    const fresh = added.filter((one) => one.added).map(({ repository }) => repository.id)
    await this.readAgain(fresh)
    const rows = await Promise.all(added.map(({ repository }) => this.library.rowsOf(repository.id)))
    const once = [...new Map(rows.flat().map((row) => [row.id, row])).values()]
    return { listed: await this.summarizeAll(once), isNew: fresh.length > 0 }
  }

  /** Asks git again which folders the repositories of these rows have, for the library to remember. */
  private async readAgain(repoIds: readonly string[]): Promise<void> {
    const rows = await Promise.all(repoIds.map((repoId) => this.library.rowsOf(repoId)))
    const ids = new Set(rows.flat().map(({ id }) => id))
    const reading = await this.library.beginReading()
    const families = await this.familiesOf(reading.saved.filter(({ id }) => ids.has(id)))
    // Git goes on listing a worktree whose folder another repository has since taken: what is saved there says whose it is.
    const worktrees = new Set([...families.values()].flatMap((family) => family?.worktrees ?? []).map(folderKey))
    const alsoSaved = reading.saved.filter(({ id, path }) => !families.has(id) && worktrees.has(folderKey(path)))
    this.library.alsoShowing(reading, new Map([...families, ...(await this.familiesOf(alsoSaved))]))
  }

  /** Reads each row, and what a repository's folders share only once: in its own folder, or in the row's when that isn't among them. */
  private summarizeAll(rows: readonly ListedFolder[]): Promise<Repository[]> {
    const readings = new Map<string, Promise<SharedReading>>()
    const sharedOf = (row: ListedFolder): Promise<SharedReading> => {
      const repoId = repositoryIdOf(row)
      const { path, commonDir } = rows.find(({ id }) => id === repoId) ?? row
      const reading = readings.get(repoId) ?? this.parts.repositories.readShared(this.library.at(path), commonDir)
      readings.set(repoId, reading)
      return reading
    }
    return mapAtMost(READ_AT_ONCE, rows, (row) => this.summarize(row, () => sharedOf(row)))
  }

  private async summarize({ id, path, worktreeOf }: ListedFolder, shared: () => Promise<SharedReading>): Promise<Repository> {
    const read = await this.parts.repositories.summarize(this.library.at(path), { shared, isWorktree: worktreeOf !== null })
    const summary = { id, worktreeOf, ...read }
    return { ...summary, fetchProblem: this.fetchProblems.of(summary) }
  }
}
