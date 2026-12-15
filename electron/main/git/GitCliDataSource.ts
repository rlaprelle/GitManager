import { stat } from 'node:fs/promises'
import { basename, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import {
  autoStashMessage,
  localNameOf,
  switchedMessage,
  withHookFailure,
} from '../../../src/lib/checkout'
import { pluralize } from '../../../src/lib/format'
import { DIFF_TOO_LARGE, MAX_GIT_OUTPUT_BYTES } from '../../../src/lib/largeDiff'
import { branchNameProblem, createdBranchMessage } from '../../../src/lib/newBranch'
import { errorMessage } from '../../../src/lib/errorMessage'
import { layoutLanes, primaryBranchTip } from '../../../src/lib/laneLayout'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import { divergedMessage } from '../../../src/lib/merge'
import {
  NO_BRANCH_CHECKED_OUT,
  NO_REMOTE,
  NO_USUAL_REMOTE,
  nothingToPull,
  upstreamDeletedReason,
  whyNoFetch,
} from '../../../src/lib/remoteButtons'
import {
  fetchedMessage,
  firstPushMessage,
  nowTrackingMessage,
  pulledMessage,
  pushedMessage,
  recreatedMessage,
  remoteChanges,
} from '../../../src/lib/remoteOperations'
import type { OverwrittenFiles } from '../../../src/lib/overwrite'
import { keptStashResult, withStashedChanges } from '../../../src/lib/stash'
import { repositoryMessage } from '../../../src/lib/repositoryList'
import { untrackedOn, usualRemoteOf } from '../../../src/lib/tracking'
import type { GitDataSource } from '../../../src/services/GitDataSource'
import type {
  AddRepositoryResult,
  BlockedChanges,
  BranchStart,
  BranchLists,
  Branches,
  CheckoutOptions,
  AmendPreview,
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
  HistoryPage,
  Hunk,
  IdentityCheck,
  ListedBranch,
  LocalBranch,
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
  FileDiff,
  FolderSearchResult,
  FoundRepository,
  WorkingTreeChange,
} from '../../../src/types/git'
import { mapAtMost } from '../atMost'
import { cloneInto, planClone } from './cloneInto'
import { commitIdentity, commitStaged, previewAmend, saveCommitIdentity } from './commit'
import { type DeleteContext, deleteBranch, previewDelete } from './deleteBranch'
import { type TrashItem, discardFileRun, discardPaths } from './discard'
import { merge, mergeConflicts, previewMerge, unfinishedOperation } from './merge'
import { type CompareLookup, PickedFiles, compareSides, requireBranch } from './compareSides'
import { lastFetchTime, preservingFetchHead } from './fetchHead'
import { FolderSearch } from './folderSearch'
import { networkAccessFor } from './network'
import { applyRun } from './partialStaging'
import { carryingTo } from './settledStash'
import { stagePaths, unstagePaths } from './staging'
import {
  applyStashEntry,
  createStash,
  dropStashEntry,
  previewStash,
  readStashCount,
  readStashFileDiff,
  readStashFiles,
  readStashes,
  stashConflicts,
  withChangesStashed,
} from './stash'
import { readWorkingTree, workingTreeDiff } from './workingTree'
import {
  BRANCH_FORMAT,
  BRANCH_REFS,
  DETAILS_FORMAT,
  LOG_FORMAT,
  PUSH_FLAG,
  type PushedOnto,
  type PushedRef,
  REMOTE_BRANCH_PREFIX,
  UPSTREAM_FORMAT,
  type Upstream,
  branchNamedBy,
  checkoutRefusal,
  localBranchRef,
  overwrittenFiles,
  parseBranches,
  parseCommitDetails,
  parseCommitLog,
  parseNameStatus,
  parsePushPorcelain,
  parseUpstream,
  pullRefusal,
  pushRefusal,
} from './parse'
import { GitError, GitOutputTooLarge, gitMessage, runGit } from './runGit'

/** A repository the user added: where it is, and the id the UI knows it by. */
export interface StoredRepository {
  id: string
  path: string
}

/** The user's list of repositories (RepositoryStore keeps it in repositories.json). */
/** What adding a folder found: its entry, and whether the folder was new to the list. */
export interface AddedRepository {
  repository: StoredRepository
  added: boolean
}

export interface RepositoryCatalog {
  list(): Promise<StoredRepository[]>
  /** Adds a folder, or finds the existing entry for it. */
  add(path: string): Promise<AddedRepository>
  /** The same for many, all or none of them, answered in the same order. */
  addAll(paths: string[]): Promise<AddedRepository[]>
  remove(id: string): Promise<void>
}

/** Asks the user for a folder (`title` heads the picker); null when they cancel. */
export type ChooseFolder = (title: string) => Promise<string | null>

/** Asks the user for a file; null when they cancel. */
export type ChooseFile = () => Promise<string | null>

const FOLDER_NOT_FOUND = 'Folder not found'

/**
 * How many repositories the list reads at a time, each with several git processes. Windows starts a process on the main
 * process's own thread: reading 210 repositories all at once froze the app for 8 s, and 8 at a time, which takes half
 * as long in all, for less than a tenth of one.
 */
const READ_AT_ONCE = 8

/** What git gives as the remote of an upstream branch in the same repository. */
const THIS_REPOSITORY = '.'

/**
 * Commit labels name branches only, as the branch list does. Explicit patterns override the
 * user's log.excludeDecoration (which could hide remote branches) and log.initialDecorationSet=all,
 * and git before 2.39, which labels every ref (refs/prefetch, refs/notes, ...). Not
 * --clear-decorations: it needs 2.39, and the app supports older git.
 */
const BRANCH_LABELS_ONLY = BRANCH_REFS.map((prefix) => `--decorate-refs=${prefix}`)

/**
 * The commits the history shows, in its order: HEAD as well as every branch, so a detached HEAD's commits
 * show too. getHistory and locateCommit share it, so a commit's place is the same in both.
 */
const HISTORY_REVISIONS = ['HEAD', '--branches', '--remotes', '--date-order']

/** Full or abbreviated commit hash. Checked so a "hash" can never be read as a git option. */
export const COMMIT_HASH = /^[0-9a-f]{4,64}$/i

/**
 * Reads repositories with the user's installed git; switches, creates and deletes branches, fetches,
 * pulls and pushes. Commands that talk to a remote may show git's own sign-in windows (`network.ts`).
 *
 * Every argument that comes from the renderer is checked before it reaches git: repositories
 * are looked up by id (the renderer never supplies a folder), hashes must look like hashes,
 * and paths always follow `--`.
 */
export class GitCliDataSource implements GitDataSource {
  constructor(
    private readonly repositories: RepositoryCatalog,
    private readonly chooseFolder: ChooseFolder,
    /** Where a discard puts the files git has no copy of. */
    private readonly trashItem: TrashItem,
    private readonly chooseFile: ChooseFile = async () => null,
    /** The most a diff may be before it is too large to show; tests give a small one rather than make git write 64 MB. */
    private readonly maxDiffBytes: number = MAX_GIT_OUTPUT_BYTES,
  ) {
    // Built here, not as a field: fields are set before the constructor's parameters (maxDiffBytes) are.
    this.search = new FolderSearch(async () => (await this.repositories.list()).map((repo) => repo.path))
    this.compareLookup = {
      folderOf: (repoId) => this.folderOf(repoId),
      branchNamesOf: async (folder) => {
        const { local, remote } = await this.branchesAt(folder)
        return [...local, ...remote].map((branch) => branch.name)
      },
      insideFolder: (folder, path) => insideFolder(folder, path),
      pickedFiles: this.pickedFiles,
      maxOutputBytes: this.maxDiffBytes,
    }
  }

  /** Files picked for comparing, by the ids the renderer was given. */
  private readonly pickedFiles = new PickedFiles()

  private readonly compareLookup: CompareLookup

  /** The folder the user last picked to clone into. Main-process state: the renderer never names a folder. */
  private cloneFolder: string | null = null

  /** Stops the clone that is running, if one is. */
  private stopRunningClone: AbortController | null = null

  /** The folder being searched for repositories to add, and what was found in it. */
  private readonly search: FolderSearch

  async listRepositories(): Promise<Repository[]> {
    return this.summarizeAll(await this.repositories.list())
  }

  /**
   * Adds the repository the chosen folder belongs to, by its top folder, so a subfolder works too. A folder in none is
   * one to search for repositories.
   */
  async addRepository(): Promise<AddRepositoryResult> {
    const chosen = await this.chooseFolder('Choose a repository, or a folder of repositories')
    if (chosen === null) return { repository: null, message: '' }
    const topFolder = await topFolderOf(chosen)
    if (topFolder === null) return { repository: null, message: '', folderToSearch: await this.search.choose(chosen) }
    const { repository: stored, added } = await this.repositories.add(topFolder)
    const repository = await this.summarize(stored)
    return { repository, message: added ? repositoryMessage('Added', repository) : `${repository.name} is already in the list` }
  }

  findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    return this.search.find(onFound)
  }

  async stopFinding(): Promise<void> {
    this.search.stop()
  }

  async addFoundRepositories(ids: string[]): Promise<Repository[]> {
    this.search.stop()
    const added = await this.repositories.addAll(this.search.foldersOf(ids))
    return this.summarizeAll(added.map(({ repository }) => repository))
  }

  async chooseCloneFolder(): Promise<string | null> {
    const chosen = await this.chooseFolder('Choose the folder to clone into')
    if (chosen !== null) this.cloneFolder = normalize(chosen)
    return chosen === null ? null : this.cloneFolder
  }

  /** Clones into the folder chooseCloneFolder remembered (see `cloneInto.ts`), then lists and summarizes the clone. */
  async cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult> {
    const parent = this.cloneFolder
    if (parent === null) throw new GitError('Choose a folder to clone into first')
    if (this.stopRunningClone) throw new GitError('A clone is already running')
    const stop = new AbortController()
    this.stopRunningClone = stop
    try {
      const plan = await planClone(parent, request)
      await cloneInto(parent, plan, stop.signal, onProgress)
      const { repository: stored } = await this.repositories.add(normalize(plan.destination))
      const repository = await this.summarize(stored)
      return { repository, message: repositoryMessage('Cloned', repository) }
    } finally {
      this.stopRunningClone = null
    }
  }

  async cancelClone(): Promise<void> {
    this.stopRunningClone?.abort()
  }

  async removeRepository(repoId: string): Promise<OperationResult> {
    const repo = await this.stored(repoId)
    await this.repositories.remove(repoId)
    return { message: `Removed ${basename(repo.path)} from the list` }
  }

  async getBranches(repoId: string): Promise<Branches> {
    const folder = await this.folderOf(repoId)
    const [lists, remotes] = await Promise.all([this.branchesAt(folder), remotesOf(folder)])
    return { ...lists, remotes }
  }

  async getHistory(repoId: string, limit: number): Promise<HistoryPage> {
    const folder = await this.folderOf(repoId)
    if (!(await hasCommits(folder))) return { commits: [], hasMore: false }

    const count = Math.max(1, Math.floor(limit))
    const [log, branches] = await Promise.all([
      git(folder, [
        'log',
        ...HISTORY_REVISIONS,
        ...BRANCH_LABELS_ONLY,
        '-z',
        `--format=${LOG_FORMAT}`,
        `--max-count=${count + 1}`,
      ]),
      this.branchesAt(folder),
    ])
    const logged = parseCommitLog(log)
    const page = logged.slice(0, count)
    const rows = layoutLanes(page, primaryBranchTip(branches))
    const localNames = new Set(branches.local.map((branch) => branch.name))
    return {
      commits: page.map(({ hash, message, author, date, refs }, index) => ({
        hash,
        message,
        author,
        date,
        refs: localFirst(refs, localNames),
        graph: rows[index]!,
      })),
      hasMore: logged.length > count,
    }
  }

  /** Lists hashes only (rev-list), which is cheap even for thousands of commits. */
  async locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation> {
    const folder = await this.folderOf(repoId)
    const wanted = checkedHash(hash).toLowerCase()
    if (!(await hasCommits(folder))) return { kind: 'absent' }
    const count = within === null ? Infinity : Math.max(1, Math.floor(within))
    // One more than it looks through, which says whether the history goes on beyond them.
    const limit = within === null ? [] : [`--max-count=${count + 1}`]
    const listed = (await git(folder, ['rev-list', ...HISTORY_REVISIONS, ...limit])).split('\n').filter(Boolean)
    const index = listed.slice(0, count).indexOf(wanted)
    if (index >= 0) return { kind: 'found', index }
    return listed.length > count ? { kind: 'further' } : { kind: 'absent' }
  }

  async getCommitDetails(repoId: string, hash: string): Promise<CommitDetails> {
    const folder = await this.folderOf(repoId)
    const revision = `${checkedHash(hash)}^{commit}`
    // In UTF-8 whatever i18n.logOutputEncoding says, since that is how runGit reads git's output.
    const output = await git(folder, ['log', '-1', '--no-walk', '--encoding=UTF-8', `--format=${DETAILS_FORMAT}`, revision, '--']).catch(
      () => {
        throw new GitError(`Unknown commit: ${hash}`)
      },
    )
    return parseCommitDetails(output)
  }

  async getCommitFiles(repoId: string, hash: string): Promise<FileChange[]> {
    const folder = await this.folderOf(repoId)
    const range = await comparedRange(folder, hash)
    return this.changedFiles(folder, range)
  }

  /**
   * Renames are detected (-M, git's default 50% similarity) so a moved file is one change, not
   * a deletion plus an addition. --no-commit-id: with one commit (a root), diff-tree otherwise
   * prints its hash first.
   */
  private async changedFiles(folder: string, range: string[]): Promise<FileChange[]> {
    return parseNameStatus(await git(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '-M', ...range]))
  }

  async getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]> {
    const folder = await this.folderOf(repoId)
    const range = await comparedRange(folder, hash)
    const changed = (await this.changedFiles(folder, range)).find((file) => file.path === checkedPath(path))
    if (!changed) throw new GitError(`${path} is not changed in ${hash.slice(0, 7)}`)
    // A renamed file needs both paths in the pathspec, or git sees a deletion and an addition.
    const paths = changed.oldPath ? [changed.oldPath, changed.path] : [changed.path]
    // Literal, so a name like '[id].txt' or ':!a.txt' is a file name, not a wildcard or pathspec magic.
    const diffArgs = ['--literal-pathspecs', 'diff-tree', '-p', '--no-ext-diff', '-M', ...range, '--', ...paths]
    const diff = await runGit(folder, diffArgs, { maxOutputBytes: this.maxDiffBytes }).catch(sayingDiffTooLarge)
    return parseUnifiedDiff(diff)
  }

  async getWorkingTreeFiles(repoId: string): Promise<WorkingTreeChange[]> {
    return readWorkingTree(await this.folderOf(repoId))
  }

  /** See `workingTree.ts`: the path must be one git lists with that half, so nothing else reaches git. */
  async getWorkingTreeDiff(repoId: string, path: string, group: StagingGroup): Promise<FileDiff> {
    return workingTreeDiff(await this.folderOf(repoId), path, group, this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  /** See `staging.ts`: every path must be one git lists with changes not staged. */
  async stage(repoId: string, paths: string[]): Promise<OperationResult> {
    return stagePaths(await this.folderOf(repoId), paths)
  }

  async unstage(repoId: string, paths: string[]): Promise<OperationResult> {
    return unstagePaths(await this.folderOf(repoId), paths)
  }

  /** See `partialStaging.ts`: the hunk must be in the diff git gives now, read afresh. */
  async stageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return applyRun(await this.folderOf(repoId), request, 'unstaged', this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  async unstageRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return applyRun(await this.folderOf(repoId), request, 'staged', this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  /** See `discard.ts`: tracked files return to HEAD; files git has no copy of go to the Recycle Bin. */
  async discard(repoId: string, paths: string[]): Promise<OperationResult> {
    return discardPaths(await this.folderOf(repoId), paths, this.trashItem)
  }

  /** See `discard.ts`: reverses one block of a tracked file's unstaged changes in the working tree. */
  async discardRun(repoId: string, request: RunRequest): Promise<OperationResult> {
    return discardFileRun(await this.folderOf(repoId), request, this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  /** See `stash.ts`: reads git's stash stack, newest first. */
  async getStashes(repoId: string): Promise<StashEntry[]> {
    return readStashes(await this.folderOf(repoId))
  }

  async getStashFiles(repoId: string, stash: StashRef): Promise<FileChange[]> {
    return readStashFiles(await this.folderOf(repoId), stash)
  }

  async getStashFileDiff(repoId: string, stash: StashRef, path: string): Promise<Hunk[]> {
    return readStashFileDiff(await this.folderOf(repoId), stash, checkedPath(path), this.maxDiffBytes).catch(sayingDiffTooLarge)
  }

  async createStash(repoId: string, request: StashRequest): Promise<OperationResult> {
    return createStash(await this.folderOf(repoId), request)
  }

  /** See `settledStash.ts`: worked out in memory, nothing changes. */
  async previewStash(repoId: string, stash: StashRef): Promise<StashPreview> {
    return previewStash(await this.folderOf(repoId), stash)
  }

  async getStashConflicts(repoId: string, stash: StashRef, onto: string): Promise<ConflictFile[]> {
    return stashConflicts(await this.folderOf(repoId), stash, onto)
  }

  async applyStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return applyStashEntry(await this.folderOf(repoId), stash, false, resolved)
  }

  async popStash(repoId: string, stash: StashRef, resolved?: StashResolutions): Promise<OperationResult> {
    return applyStashEntry(await this.folderOf(repoId), stash, true, resolved)
  }

  async dropStash(repoId: string, stash: StashRef): Promise<OperationResult> {
    return dropStashEntry(await this.folderOf(repoId), stash)
  }

  async getCommitIdentity(repoId: string): Promise<IdentityCheck> {
    return commitIdentity(await this.folderOf(repoId))
  }

  async setCommitIdentity(repoId: string, identity: CommitIdentity): Promise<OperationResult> {
    return saveCommitIdentity(await this.folderOf(repoId), identity)
  }

  /** See `commit.ts`: git's own commit, hooks and signing as the user's config says. */
  async commit(repoId: string, request: CommitRequest): Promise<OperationResult> {
    return commitStaged(await this.folderOf(repoId), request)
  }

  /** See `commit.ts`: HEAD's commit, its message, and the remote branches that have it. */
  async previewAmend(repoId: string): Promise<AmendPreview> {
    return previewAmend(await this.folderOf(repoId))
  }

  /** See `compareSides.ts`: each side is put on disk (a branch's version as a temporary copy), then diffed. */
  async compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]> {
    return parseUnifiedDiff(await compareSides(this.compareLookup, left, right).catch(sayingDiffTooLarge))
  }

  async chooseCompareFile(): Promise<PickedFile | null> {
    const chosen = await this.chooseFile()
    return chosen === null ? null : this.pickedFiles.add(normalize(chosen))
  }

  async listBranchFiles(repoId: string, branch: string): Promise<string[]> {
    const folder = await this.folderOf(repoId)
    await requireBranch(this.compareLookup, folder, branch)
    const listing = await git(folder, ['ls-tree', '-r', '-z', '--name-only', branch])
    return listing.split('\0').filter(Boolean)
  }

  /**
   * `git switch`, after checking the target is one of the repository's branches: the name never
   * reaches git unless git listed it, so it can't be read as an option. Uncommitted changes come
   * along as git allows; when git refuses because they would be overwritten, returns `blocked`
   * unless `options.stash` says to stash them first (`carry` pops them back; `keep` leaves them stashed).
   */
  async checkout(repoId: string, target: CheckoutTarget, options: CheckoutOptions = {}): Promise<CheckoutResult> {
    const folder = await this.folderOf(repoId)
    const plan = await switchPlan(folder, await this.branchesAt(folder), target)
    if (!options.leaveCommits) {
      const commitsLeft = await commitsOnlyOnDetachedHead(folder)
      if (commitsLeft > 0) return { kind: 'confirm', commitsLeft }
    }
    const switched = (done: string, hookComplaint: string | null) => ({
      kind: 'switched' as const,
      branch: plan.branch,
      message: withHookFailure(done, hookComplaint),
    })
    const withChangesAlong = async () => switchedMessage(plan.branch, (await readWorkingTree(folder)).length, plan.tracking)
    if (!options.stash) {
      const outcome = await switchTo(folder, plan.args, plan.branch, true)
      if (outcome.kind === 'blocked') return { ...outcome, onReturn: await carryingTo(folder, plan.ref) }
      return switched(await withChangesAlong(), outcome.hookComplaint)
    }
    const { moved, stashed } = await withChangesStashed(folder, autoStashMessage('switching', plan.branch), options.stash, () =>
      switchTo(folder, plan.args, plan.branch),
    )
    if (stashed === null) return switched(await withChangesAlong(), moved.hookComplaint)
    const done = withStashedChanges(switchedMessage(plan.branch, 0, plan.tracking), stashed)
    return { ...switched(done, moved.hookComplaint), ...keptStashResult(stashed) }
  }

  /**
   * `git branch --no-track`, or `git switch --no-track -c` to check it out. The name is checked by
   * branchNameProblem and the start is a branch git listed or a commit git knows, so nothing from the
   * renderer reaches git as an option. A switch from a detached HEAD is refused when it would leave
   * commits on no branch, unless the new branch starts where it keeps them.
   */
  async createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    const branches = await this.branchesAt(folder)
    const problem = branchNameProblem(request.name, branches, await remotesOf(folder))
    if (problem) throw new GitError(problem)
    const start = await startRefOf(folder, branches, request.start)
    if (!request.checkout) {
      await git(folder, ['branch', '--no-track', '--', request.name, start])
      return { message: createdBranchMessage(request.name, request.start, false) }
    }
    const commitsLeft = await commitsOnlyOnDetachedHead(folder, start)
    if (commitsLeft > 0) throw new GitError(leavesCommitsRefusal(request.name, commitsLeft))
    const { hookComplaint } = await switchTo(folder, ['--no-track', '-c', request.name, start], request.name)
    const changes = (await readWorkingTree(folder)).length
    return { message: withHookFailure(createdBranchMessage(request.name, request.start, true, changes), hookComplaint) }
  }

  /** See `deleteBranch.ts`: read from this repository alone, nothing changes. */
  async previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview> {
    return previewDelete(await this.deleteContext(repoId), branch)
  }

  /** See `deleteBranch.ts`: a remote branch is deleted on its remote, so git may sign in. */
  async deleteBranch(repoId: string, request: DeleteBranchRequest): Promise<OperationResult> {
    return deleteBranch(await this.deleteContext(repoId), request)
  }

  private async deleteContext(repoId: string): Promise<DeleteContext> {
    const folder = await this.folderOf(repoId)
    const [branches, currentBranch, headHasCommits] = await Promise.all([
      this.branchesAt(folder),
      checkedOutBranch(folder),
      hasCommits(folder),
    ])
    return { folder, branches, currentBranch, headHasCommits }
  }

  /**
   * `git fetch --all --prune`: every remote, dropping branches deleted there. The message comes
   * from comparing the remote branches before and after, not from git's (translated) output.
   */
  async fetch(repoId: string): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    const refusal = whyNoFetch(await remotesOf(folder))
    if (refusal !== null) throw new GitError(refusal)
    const before = (await this.branchesAt(folder)).remote
    await fetchKeepingLastFetch(folder, ['--all', '--prune', '--quiet'])
    const after = (await this.branchesAt(folder)).remote
    return { message: fetchedMessage(remoteChanges(before, after)) }
  }

  /**
   * Fast-forwards the checked-out branch to its upstream, after fetching the upstream's remote.
   * Never merges or rebases: when both sides have new commits it refuses, changing nothing but
   * the fetched remote branches. Done as fetch + `merge --ff-only` rather than `git pull`, so
   * the user's pull.rebase setting can't change what happens. When uncommitted changes are in
   * the way, returns `blocked` unless `options.stash` says to stash them first.
   */
  async pull(repoId: string, branch: string, options: PullOptions = {}): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    await assertCheckedOut(folder, branch)
    const upstream = await this.fetchedUpstreamOf(folder, branch)
    const { behind, ahead } = await divergenceFrom(folder, upstream.ref)
    if (behind === 0) return { message: pulledMessage(0, upstream.name) }
    if (ahead > 0) {
      await this.refuseShadowedUpstream(folder, branch, upstream)
      // Not a failure: the app offers to merge the upstream instead.
      return { message: divergedMessage(branch, upstream.name), mergeable: upstream.name }
    }
    if (!options.stash) {
      const blocked = await fastForward(folder, upstream, true)
      if (blocked) return { message: blocked.message, blocked: blocked.blocked }
      return { message: pulledMessage(behind, upstream.name) }
    }
    const { stashed } = await withChangesStashed(folder, autoStashMessage('pulling', upstream.name), options.stash, () =>
      fastForward(folder, upstream),
    )
    const pulled = pulledMessage(behind, upstream.name)
    if (stashed === null) return { message: pulled }
    return { message: withStashedChanges(pulled, stashed), ...keptStashResult(stashed) }
  }

  /**
   * Pushes a branch to its upstream, by explicit refspec so push.default can't send it anywhere
   * else; never forced. An upstream that was deleted is made again. A branch without an upstream
   * goes to origin (or the only remote) under its own name, and tracks that from then on.
   */
  async push(repoId: string, branch: string): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    const listed = (await this.branchesAt(folder)).local.find((local) => local.name === branch)
    if (!listed) throw new GitError(`Unknown branch: ${branch}`)
    const upstream = await upstreamOf(folder, branch)
    if (!upstream) return pushForTheFirstTime(folder, branch)

    const pushing = await commitsToPush(folder, branch, upstream)
    const refspec = `${localBranchRef(branch)}:${upstream.remoteRef}`
    const onto = pushedOnto(upstream, listed)
    const pushed = await pushRef(folder, { remote: upstream.remote, refspec, branch, upstreamName: upstream.name, onto })
    // The remote says whether the branch was made: one that had gone here may be back there since the last fetch.
    if (upstream.gone && pushed.flag === PUSH_FLAG.created) return { message: recreatedMessage(branch, upstream.name) }
    return { message: pushedMessage(pushed.flag === PUSH_FLAG.upToDate ? 0 : pushing, upstream.name) }
  }

  async getUnfinishedOperation(repoId: string): Promise<UnfinishedOperation | null> {
    return unfinishedOperation(await this.folderOf(repoId))
  }

  /** See `merge.ts`: worked out in memory, nothing changes. */
  async previewMerge(repoId: string, branch: string): Promise<MergePreview> {
    const folder = await this.folderOf(repoId)
    return previewMerge(folder, await this.branchesAt(folder), branch)
  }

  async getMergeConflicts(repoId: string, request: MergeRequest): Promise<ConflictFile[]> {
    const folder = await this.folderOf(repoId)
    return mergeConflicts(folder, await this.branchesAt(folder), request)
  }

  /** See `merge.ts`: only the last step, moving the branch, touches the working tree. */
  async merge(repoId: string, request: MergeRequest, resolutions: MergeResolution[]): Promise<OperationResult> {
    const folder = await this.folderOf(repoId)
    return merge(folder, await this.branchesAt(folder), request, resolutions)
  }

  /**
   * A merge names its branch as the branch list does, and there a local branch someone named
   * 'origin/main' has the same name as the remote one: offering to merge the upstream by that name
   * would merge the local branch instead. (Git itself then calls the upstream 'remotes/origin/main',
   * a name the list doesn't have.) Rare enough to leave to a terminal, too wrong to let happen.
   */
  private async refuseShadowedUpstream(folder: string, branch: string, upstream: Upstream): Promise<void> {
    if (!upstream.ref.startsWith(REMOTE_BRANCH_PREFIX)) return
    const listedAs = upstream.ref.slice(REMOTE_BRANCH_PREFIX.length)
    if (!hasBranchNamed((await this.branchesAt(folder)).local, listedAs)) return
    throw new GitError(
      `can’t fast-forward: ${branch} and ${listedAs} both have new commits, and a local branch is also named ${listedAs}, so it can’t be merged here. Rename or delete that local branch and pull again, or merge or rebase them in a terminal.`,
    )
  }

  private summarizeAll(stored: readonly StoredRepository[]): Promise<Repository[]> {
    return mapAtMost(READ_AT_ONCE, stored, (repo) => this.summarize(repo))
  }

  /** One repository's list entry. A repository git can't read is still listed, with the problem. */
  private async summarize(stored: StoredRepository): Promise<Repository> {
    try {
      return await readSummary(stored)
    } catch (error) {
      return unreadableRepository(stored, errorMessage(error))
    }
  }

  /**
   * The branch's upstream after fetching its remote (an upstream in this repository needs no fetch).
   * Refuses, in the words the Pull button has for it, a branch with nothing to pull from.
   */
  private async fetchedUpstreamOf(folder: string, branch: string): Promise<Upstream> {
    const upstream = await upstreamOf(folder, branch)
    if (!upstream) throw new GitError(await this.whyNothingToPull(folder, branch))
    if (upstream.remote !== THIS_REPOSITORY) await fetchKeepingLastFetch(folder, ['--prune', '--quiet', '--', upstream.remote])
    const fetched = await upstreamOf(folder, branch)
    if (!fetched || fetched.gone) throw new GitError(upstreamDeletedReason(upstream.name))
    return fetched
  }

  /** Why a branch git names no upstream for can't be pulled: it is local only, or isn't tracking the branch of its name. */
  private async whyNothingToPull(folder: string, branch: string): Promise<string> {
    const [{ local, remote }, remotes] = await Promise.all([this.branchesAt(folder), remotesOf(folder)])
    // Git says nothing of what a branch with no commits tracks, so nothing is claimed of it.
    if (!hasBranchNamed(local, branch)) return `${branch} has no commits yet: Pull can only move a branch forward, not start one`
    return nothingToPull(branch, untrackedOn(branch, { remote, remotes }))
  }

  private async branchesAt(folder: string): Promise<BranchLists> {
    return parseBranches(await git(folder, ['for-each-ref', `--format=${BRANCH_FORMAT}`, ...BRANCH_REFS]))
  }

  private async stored(repoId: string): Promise<StoredRepository> {
    const repo = (await this.repositories.list()).find((candidate) => candidate.id === repoId)
    if (!repo) throw new GitError(`Unknown repository: ${repoId}`)
    return repo
  }

  /**
   * The repository's folder, checked to exist: on Windows a missing working folder makes
   * starting git fail exactly as if git weren't installed.
   */
  private async folderOf(repoId: string): Promise<string> {
    const repo = await this.stored(repoId)
    if (!(await isFolder(repo.path))) throw new GitError(`${FOLDER_NOT_FOUND}: ${repo.path}`)
    return repo.path
  }
}

/**
 * The top folder of the repository a folder is in; null when it is in none. Any other answer git gives is a repository it
 * won't open (another Windows user's, a bare one, a damaged one), which is said rather than searched.
 */
async function topFolderOf(folder: string): Promise<string | null> {
  // In English, whatever git's language is: the refusal is recognised by its words.
  const asked = runGit(folder, ['rev-parse', '--show-toplevel'], { env: { LC_ALL: 'C' } })
  return asked.then(
    (topFolder) => normalize(topFolder.trim()),
    whenGitFails(async (error) => {
      if (!error.stderr.includes('not a git repository')) throw new GitError(`Git can’t open ${folder}: ${error.message}`)
      if (await hasDotGit(folder)) throw new GitError(`${folder} has a .git folder, but git can’t read it as a repository`)
      return null
    }),
  )
}

async function hasDotGit(folder: string): Promise<boolean> {
  return stat(join(folder, '.git')).then(
    () => true,
    () => false,
  )
}

async function readSummary({ id, path }: StoredRepository): Promise<Repository> {
  if (!(await isFolder(path))) throw new GitError(FOLDER_NOT_FOUND)
  const [currentBranch, changes, stashCount, lastFetch, latestCommit] = await Promise.all([
    checkedOutBranch(path),
    readWorkingTree(path),
    readStashCount(path),
    lastFetchTime(path),
    latestCommitTime(path),
  ])
  const changedFileCount = changes.length
  return { id, name: basename(path), path, currentBranch, changedFileCount, stashCount, lastFetch, latestCommit, problem: null }
}

function unreadableRepository({ id, path }: StoredRepository, problem: string): Repository {
  return { id, name: basename(path), path, currentBranch: null, changedFileCount: 0, stashCount: 0, lastFetch: null, latestCommit: null, problem }
}

/**
 * When the newest commit on a local branch or a detached HEAD was committed; null in a repository with none. Git starts
 * from every tip and shows the newest first. `--ignore-missing` lets a HEAD with no commit yet (a new branch) be passed over,
 * and `--` a file called HEAD.
 */
async function latestCommitTime(folder: string): Promise<string | null> {
  const time = await git(folder, ['log', '-1', '--format=%cI', '--branches', '--ignore-missing', 'HEAD', '--'])
  return time.trim() || null
}

async function isFolder(path: string): Promise<boolean> {
  const found = await stat(path).catch(() => null)
  return found?.isDirectory() ?? false
}

/** Local branches before remote ones, as the design shows them; git's own order otherwise. */
function localFirst(refs: string[], localNames: Set<string>): string[] {
  return [...refs.filter((ref) => localNames.has(ref)), ...refs.filter((ref) => !localNames.has(ref))]
}

function git(folder: string, args: string[], okExitCodes?: number[]): Promise<string> {
  return runGit(folder, args, { okExitCodes })
}

/** The checked-out branch, or null when HEAD is detached (a commit is checked out directly). */
async function checkedOutBranch(folder: string): Promise<string | null> {
  return branchNamedBy(await git(folder, ['symbolic-ref', '--quiet', 'HEAD'], [1]))
}

async function hasCommits(folder: string): Promise<boolean> {
  const head = await git(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], [1])
  return head.trim() !== ''
}

/**
 * What diff-tree compares for a commit: its first parent and the commit, or the commit alone
 * (`--root`) for a root commit. A merge therefore shows what it brought into its first parent.
 */
async function comparedRange(folder: string, hash: string): Promise<string[]> {
  const line = await git(folder, ['rev-list', '--parents', '--max-count=1', `${checkedHash(hash)}^{commit}`]).catch(() => {
    throw new GitError(`Unknown commit: ${hash}`)
  })
  const [commit = '', firstParent] = line.trim().split(' ')
  return firstParent ? [firstParent, commit] : ['--root', commit]
}

/** What `git switch` is given for a target, and the branch it ends on. */
interface SwitchPlan {
  args: string[]
  branch: string
  /** What the switch goes to, as a full ref. */
  ref: string
  /** The remote branch a new local branch tracks. */
  tracking?: string
}

async function switchPlan(folder: string, branches: BranchLists, target: CheckoutTarget): Promise<SwitchPlan> {
  return 'local' in target ? localSwitchPlan(branches, target.local) : remoteSwitchPlan(folder, branches, target.remote)
}

function localSwitchPlan(branches: BranchLists, name: string): SwitchPlan {
  if (!hasBranchNamed(branches.local, name)) throw new GitError(`Unknown branch: ${name}`)
  // --no-guess: never create a branch from a remote one of the same name; only a remote target does that.
  return { args: ['--no-guess', name], branch: name, ref: localBranchRef(name) }
}

/** A new local branch, named as the remote one without its remote, tracking it. */
async function remoteSwitchPlan(folder: string, branches: BranchLists, remoteBranch: string): Promise<SwitchPlan> {
  if (!hasBranchNamed(branches.remote, remoteBranch)) throw new GitError(`Unknown branch: ${remoteBranch}`)
  const name = localNameOf(remoteBranch, await remotesOf(folder))
  if (name === null) throw new GitError(`${remoteBranch} belongs to no remote`)
  if (hasBranchNamed(branches.local, name)) throw new GitError(`A local branch ${name} already exists`)
  return { args: ['--track', remoteBranch], branch: name, ref: `${REMOTE_BRANCH_PREFIX}${remoteBranch}`, tracking: remoteBranch }
}

function hasBranchNamed(branches: { name: string }[], name: string): boolean {
  return branches.some((branch) => branch.name === name)
}

/**
 * Commits that switching away from a detached HEAD would leave on no branch, remote branch or tag;
 * `keptBy` (the start of a branch being created) keeps those it reaches.
 */
async function commitsOnlyOnDetachedHead(folder: string, ...keptBy: string[]): Promise<number> {
  if ((await checkedOutBranch(folder)) !== null || !(await hasCommits(folder))) return 0
  const count = await git(folder, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes', '--tags', ...keptBy])
  return Number(count.trim())
}

/** Why a new branch wasn't switched to from a detached HEAD; follows "Failed: ". */
function leavesCommitsRefusal(branch: string, commitsLeft: number): string {
  const commits = pluralize(commitsLeft, 'commit', 'commits')
  return `switching to ${branch} would leave ${commits} on no branch: start it at HEAD’s commit to keep them, or create it without checking it out`
}

/**
 * What git is given as a new branch's start: a listed branch by its full ref (a local branch may be
 * named like a remote one), or a commit's full hash.
 */
async function startRefOf(folder: string, branches: BranchLists, start: BranchStart): Promise<string> {
  if (start.kind === 'commit') return commitNamed(folder, start.hash)
  const listed = start.kind === 'local' ? branches.local : branches.remote
  if (!hasBranchNamed(listed, start.name)) throw new GitError(`Unknown branch: ${start.name}`)
  return start.kind === 'local' ? localBranchRef(start.name) : `${REMOTE_BRANCH_PREFIX}${start.name}`
}

/** The full hash of a commit the repository has; anything else is refused before git could read it as an option. */
async function commitNamed(folder: string, hash: string): Promise<string> {
  const found = await git(folder, ['rev-parse', '--quiet', '--verify', `${checkedHash(hash)}^{commit}`], [1])
  if (found.trim() === '') throw new GitError(`Unknown commit: ${hash}`)
  return found.trim()
}

/** A hash as the renderer sent it, once it can't be read as anything but a hash (an option, a range, a ref). */
function checkedHash(hash: string): string {
  if (!COMMIT_HASH.test(hash)) throw new GitError(`Not a commit hash: ${hash}`)
  return hash
}

function checkedPath(path: string): string {
  if (!path || path.includes('\0')) throw new GitError('Not a file path')
  return path
}

/** Resolves a path typed by the user against the repository, refusing anything outside its folder. */
function insideFolder(folder: string, path: string): string {
  const absolute = resolve(folder, checkedPath(path.trim()))
  if (!isInside(relative(folder, absolute))) throw new GitError(`${path} is outside the repository`)
  return absolute
}

/** A path relative to the repository names something in it: not the folder itself, and not above it ('..foo' is a file). */
function isInside(fromFolder: string): boolean {
  const goesUp = fromFolder === '..' || fromFolder.startsWith(`..${sep}`)
  return fromFolder !== '' && !goesUp && !isAbsolute(fromFolder)
}

/** Runs a command that talks to a remote: git may show its sign-in windows, and stalls fail. */
async function networkGit(folder: string, args: string[]): Promise<string> {
  return runGit(folder, args, { network: await networkAccessFor(folder) })
}

/** `git fetch` with `args`; a failed fetch leaves the last fetch's time and record as they were. */
async function fetchKeepingLastFetch(folder: string, args: string[]): Promise<void> {
  await preservingFetchHead(folder, () => networkGit(folder, ['fetch', ...args]))
}

async function remotesOf(folder: string): Promise<string[]> {
  return (await git(folder, ['remote'])).split('\n').map((line) => line.trim()).filter(Boolean)
}

/** The upstream of a branch git listed (so its name is safe in a ref pattern). */
async function upstreamOf(folder: string, branch: string): Promise<Upstream | null> {
  return parseUpstream(await git(folder, ['for-each-ref', `--format=${UPSTREAM_FORMAT}`, localBranchRef(branch)]), branch)
}

/** How many commits `rev-list --count` finds in `range`, leaving out those `exclude` reaches. */
async function commitCount(folder: string, range: string, ...exclude: string[]): Promise<number> {
  const args = exclude.length > 0 ? [range, '--not', ...exclude] : [range]
  return Number((await git(folder, ['rev-list', '--count', ...args])).trim())
}

/**
 * Pushes a branch that tracks nothing to origin, or to the only remote, under its own name, and makes it
 * track that. Refused, in the words the Push button has for it, when there is no such remote.
 */
async function pushForTheFirstTime(folder: string, branch: string): Promise<OperationResult> {
  const remotes = await remotesOf(folder)
  if (remotes.length === 0) throw new GitError(NO_REMOTE)
  const remote = usualRemoteOf(remotes)
  if (remote === null) throw new GitError(NO_USUAL_REMOTE)
  const refspec = `${localBranchRef(branch)}:${localBranchRef(branch)}`
  const upstreamName = `${remote}/${branch}`
  const pushed = await pushRef(folder, { remote, refspec, branch, upstreamName, onto: 'untracked' })
  // The remote says whether it made the branch: it may have had one of this name all along.
  const created = pushed.flag === PUSH_FLAG.created
  return { message: created ? firstPushMessage(branch, remote) : nowTrackingMessage(branch, upstreamName) }
}

/**
 * How the branch stood with its upstream before the push, as the branch list read it. A branch ahead and behind had
 * diverged as of the last fetch, as amending a pushed commit leaves it: the remote will refuse a plain push.
 */
function pushedOnto(upstream: Upstream, listed: LocalBranch): PushedOnto {
  if (upstream.gone) return 'thought-deleted'
  return listed.ahead > 0 && listed.behind > 0 ? 'diverged' : 'tracked'
}

/** Commits the push will send. A deleted upstream is pushed again, so count what the remote has on no branch. */
async function commitsToPush(folder: string, branch: string, upstream: Upstream): Promise<number> {
  return upstream.gone
    ? commitCount(folder, localBranchRef(branch), `--remotes=${upstream.remote}`)
    : commitCount(folder, `${upstream.ref}..${localBranchRef(branch)}`)
}

/** One refspec to push, and what a refusal of it names. */
interface PushRequest {
  remote: string
  refspec: string
  branch: string
  /** The remote branch as the status bar names it: origin/main. */
  upstreamName: string
  /** How the branch stood with it before the push. One that tracked nothing is made to track it. */
  onto: PushedOnto
}

/**
 * `git push --porcelain` of one refspec, answering git's report for it. A refusal (the remote
 * has commits the branch lacks, or a hook declined) becomes one line naming the branch.
 */
async function pushRef(folder: string, { remote, refspec, branch, upstreamName, onto }: PushRequest): Promise<PushedRef> {
  const options = onto === 'untracked' ? ['--set-upstream'] : []
  const stdout = await networkGit(folder, ['push', '--porcelain', ...options, '--', remote, refspec]).catch(
    explainRefusal((error) => {
      const [report] = parsePushPorcelain(error.stdout)
      return report?.flag === PUSH_FLAG.rejected ? pushRefusal(report.summary, { branch, upstream: upstreamName, onto }) : null
    }),
  )
  const [report] = parsePushPorcelain(stdout)
  if (!report) throw new GitError(`git didn’t say whether ${branch} was pushed`)
  return report
}

/** Fails unless `branch` is the one checked out: a pull merges into the working folder. */
async function assertCheckedOut(folder: string, branch: string): Promise<void> {
  const current = await checkedOutBranch(folder)
  if (current === null) throw new GitError(NO_BRANCH_CHECKED_OUT)
  if (current !== branch) throw new GitError(`${branch} isn’t checked out; ${current} is`)
}

/** Commits `ref` has that HEAD lacks (behind), and the other way round (ahead). */
async function divergenceFrom(folder: string, ref: string): Promise<{ behind: number; ahead: number }> {
  const [behind, ahead] = await Promise.all([commitCount(folder, `HEAD..${ref}`), commitCount(folder, `${ref}..HEAD`)])
  return { behind, ahead }
}

async function fastForward(
  folder: string,
  upstream: Upstream,
  offerStash = false,
): Promise<{ message: string; blocked: BlockedChanges } | null> {
  // Set to stash by itself (merge.autoStash), git would leave conflict markers in the files and call the pull done.
  return git(folder, ['merge', '--ff-only', '--no-autostash', '--quiet', upstream.ref]).then(
    () => null,
    whenGitFails(async (error) => {
      const refusal = pullRefusal(error.stderr, upstream.name)
      if (offerStash && refusal) {
        const blocked = overwrittenFiles(error.stderr, 'merge')
        if (blocked) return { message: refusal, blocked: { ...blocked, onReturn: await carryingTo(folder, upstream.ref) } }
      }
      throw refusal === null ? error : new GitError(refusal, error.stderr, error.stdout)
    }),
  )
}

/**
 * A `.catch` handler that turns a refusal git explains in its output into one readable line.
 * `explain` returns null for failures it doesn't recognise, which are rethrown unchanged.
 */
function explainRefusal(explain: (error: GitError) => string | null): (error: unknown) => never {
  return whenGitFails((error) => {
    const refusal = explain(error)
    throw refusal === null ? error : new GitError(refusal, error.stderr, error.stdout)
  })
}

/** A `.catch` handler for a failure git itself reported; anything else is rethrown unchanged. */
function whenGitFails<Outcome>(handle: (error: GitError) => Outcome): (error: unknown) => Outcome {
  return (error) => {
    if (!(error instanceof GitError)) throw error
    return handle(error)
  }
}

type SwitchAttempt = { kind: 'switched'; hookComplaint: string | null } | ({ kind: 'blocked' } & OverwrittenFiles)

/**
 * `git switch`, answering what the repository's post-checkout hook complained of, or null when nothing
 * failed. Git exits with that hook's status, so a switch that "fails" with HEAD on `branch` was made and
 * only the hook failed: rejecting then would report a switch that happened as one that didn't. When
 * `offerStash` is true, uncommitted changes that would be overwritten return `{ kind: 'blocked' }` so
 * the UI can offer to stash them first. Any other failure is a refusal, worded as git explains it.
 */
async function switchTo(folder: string, args: string[], branch: string, offerStash: true): Promise<SwitchAttempt>
async function switchTo(
  folder: string,
  args: string[],
  branch: string,
  offerStash?: false,
): Promise<Extract<SwitchAttempt, { kind: 'switched' }>>
async function switchTo(folder: string, args: string[], branch: string, offerStash = false): Promise<SwitchAttempt> {
  return git(folder, ['switch', '--quiet', ...args]).then(
    () => ({ kind: 'switched', hookComplaint: null }),
    whenGitFails(async (error) => {
      if ((await checkedOutBranch(folder)) === branch) return { kind: 'switched', hookComplaint: gitMessage(error.stderr) }
      if (offerStash) {
        const blocked = overwrittenFiles(error.stderr, 'checkout')
        if (blocked) return { kind: 'blocked', ...blocked }
      }
      return explainRefusal((refused) => checkoutRefusal(refused.stderr, branch))(error)
    }),
  )
}

/** A diff, or a file read to be diffed, too large for git's output to be read: said as a diff too large to show. */
function sayingDiffTooLarge(error: unknown): never {
  throw error instanceof GitOutputTooLarge ? new GitError(DIFF_TOO_LARGE) : error
}
