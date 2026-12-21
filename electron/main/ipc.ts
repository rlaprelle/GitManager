import { errorMessage } from '../../src/lib/errorMessage'
import type { GitDataSource } from '../../src/services/GitDataSource'
import type { FolderSearchAnswer, GitStatus, IpcResult } from '../../src/types/bridge'
import type {
  BranchStart,
  CheckoutOptions,
  CheckoutTarget,
  CloneRequest,
  CommitIdentity,
  CommitRequest,
  CompareSide,
  CreateBranchRequest,
  FoundRepository,
  DeleteBranchRequest,
  ListedBranch,
  MergeRequest,
  MergeResolution,
  PullOptions,
  RunRequest,
  StagingGroup,
  StashMode,
  StashRef,
  StashRequest,
  StashResolutions,
} from '../../src/types/git'
import { IpcChannel, IpcEvent } from '../shared/channels'
import { COMMIT_HASH } from './git/checks'
import type { UpdateChecks } from './updates'

/** The part of ipcMain the handlers need, so they can be tested without Electron. */
export interface IpcRegistrar {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => Promise<unknown>): void
}

export interface IpcServices {
  source: GitDataSource
  appVersion: string
  checkGit(): Promise<GitStatus>
  /** Null when this run doesn't update itself (unpackaged: dev and tests). */
  updates?: UpdateChecks | null
}

/**
 * The most commits a history page or a search for a commit may cover: far more than the history list can
 * usefully show, which is the user's choice once they have said to look past PARENT_SEARCH_LIMIT.
 */
const MAX_COUNT = 1_000_000

/**
 * Registers a handler per channel. Arguments come from the renderer, so each is checked for
 * type before the data source sees it. Answers are IpcResults: Electron would otherwise wrap a
 * thrown error's message in "Error invoking remote method '...': Error: ...".
 */
export function registerIpcHandlers(ipc: IpcRegistrar, { source, appVersion, checkGit, updates = null }: IpcServices): void {
  const handle = <T>(channel: string, answer: (...args: unknown[]) => Promise<T> | T) =>
    ipc.handle(channel, (_event, ...args) => answered(() => answer(...args)))

  handle(IpcChannel.GetAppVersion, () => appVersion)
  handle(IpcChannel.GetGitStatus, () => checkGit())
  handle(IpcChannel.ListRepositories, () => source.listRepositories())
  handle(IpcChannel.GetBranches, (repoId) => source.getBranches(text(repoId)))
  handle(IpcChannel.GetHistory, (repoId, limit) => source.getHistory(text(repoId), count(limit)))
  handle(IpcChannel.LocateCommit, (repoId, hash, within) =>
    source.locateCommit(text(repoId), text(hash), within === null ? null : count(within)),
  )
  handle(IpcChannel.GetCommitDetails, (repoId, hash) => source.getCommitDetails(text(repoId), text(hash)))
  handle(IpcChannel.GetCommitFiles, (repoId, hash) => source.getCommitFiles(text(repoId), text(hash)))
  handle(IpcChannel.GetFileDiff, (repoId, hash, path) => source.getFileDiff(text(repoId), text(hash), text(path)))
  handle(IpcChannel.GetWorkingTreeFiles, (repoId) => source.getWorkingTreeFiles(text(repoId)))
  handle(IpcChannel.GetWorkingTreeDiff, (repoId, path, group) =>
    source.getWorkingTreeDiff(text(repoId), text(path), stagingGroup(group)),
  )
  handle(IpcChannel.Stage, (repoId, paths) => source.stage(text(repoId), texts(paths)))
  handle(IpcChannel.Unstage, (repoId, paths) => source.unstage(text(repoId), texts(paths)))
  handle(IpcChannel.StageRun, (repoId, request) => source.stageRun(text(repoId), runRequest(request)))
  handle(IpcChannel.UnstageRun, (repoId, request) => source.unstageRun(text(repoId), runRequest(request)))
  handle(IpcChannel.Discard, (repoId, paths) => source.discard(text(repoId), texts(paths)))
  handle(IpcChannel.DiscardRun, (repoId, request) => source.discardRun(text(repoId), runRequest(request)))
  handle(IpcChannel.GetStashes, (repoId) => source.getStashes(text(repoId)))
  handle(IpcChannel.GetStashFiles, (repoId, stash) => source.getStashFiles(text(repoId), stashRef(stash)))
  handle(IpcChannel.GetStashFileDiff, (repoId, stash, path) => source.getStashFileDiff(text(repoId), stashRef(stash), text(path)))
  handle(IpcChannel.CreateStash, (repoId, request) => source.createStash(text(repoId), stashRequest(request)))
  handle(IpcChannel.PreviewStash, (repoId, stash) => source.previewStash(text(repoId), stashRef(stash)))
  handle(IpcChannel.GetStashConflicts, (repoId, stash, onto) =>
    source.getStashConflicts(text(repoId), stashRef(stash), commitHash(onto)),
  )
  handle(IpcChannel.ApplyStash, (repoId, stash, resolved) =>
    source.applyStash(text(repoId), stashRef(stash), stashResolutions(resolved)),
  )
  handle(IpcChannel.PopStash, (repoId, stash, resolved) =>
    source.popStash(text(repoId), stashRef(stash), stashResolutions(resolved)),
  )
  handle(IpcChannel.DropStash, (repoId, stash) => source.dropStash(text(repoId), stashRef(stash)))
  handle(IpcChannel.GetCommitIdentity, (repoId) => source.getCommitIdentity(text(repoId)))
  handle(IpcChannel.SetCommitIdentity, (repoId, identity) => source.setCommitIdentity(text(repoId), commitIdentity(identity)))
  handle(IpcChannel.Commit, (repoId, request) => source.commit(text(repoId), commitRequest(request)))
  handle(IpcChannel.PreviewAmend, (repoId) => source.previewAmend(text(repoId)))
  handle(IpcChannel.CompareFiles, (left, right) => source.compareFiles(compareSide(left), compareSide(right)))
  handle(IpcChannel.ChooseCompareFile, () => source.chooseCompareFile())
  handle(IpcChannel.ListBranchFiles, (repoId, branch) => source.listBranchFiles(text(repoId), text(branch)))
  handle(IpcChannel.AddRepository, () => source.addRepository())
  handle(IpcChannel.StopFinding, () => source.stopFinding())
  handle(IpcChannel.AddFoundRepositories, (ids) => source.addFoundRepositories(texts(ids)))
  handle(IpcChannel.RemoveRepository, (repoId) => source.removeRepository(text(repoId)))
  handle(IpcChannel.ChooseCloneFolder, () => source.chooseCloneFolder())
  // The three handlers that talk back while they run: what they have to say goes to the window that asked.
  ipc.handle(IpcChannel.FindRepositories, (event) =>
    answered(async (): Promise<FolderSearchAnswer> => {
      const found: FoundRepository[] = []
      const result = await source.findRepositories((some) => {
        found.push(...some)
        senderOf(event)?.send(IpcEvent.RepositoriesFound, some)
      })
      return { ...result, found }
    }),
  )
  ipc.handle(IpcChannel.CloneRepository, (event, request) =>
    answered(() =>
      source.cloneRepository(cloneRequest(request), (progress) => senderOf(event)?.send(IpcEvent.CloneProgress, progress)),
    ),
  )
  handle(IpcChannel.CancelClone, () => source.cancelClone())
  // Its answer has every repository that ended, so a step that comes after it is no loss.
  ipc.handle(IpcChannel.FetchAll, (event) => answered(() => source.fetchAll((step) => senderOf(event)?.send(IpcEvent.FetchAllStep, step))))
  handle(IpcChannel.CancelFetchAll, () => source.cancelFetchAll())
  handle(IpcChannel.GetReadyUpdate, () => updates?.readyVersion() ?? null)
  handle(IpcChannel.InstallUpdate, () => {
    if (!updates) throw new Error('Only the installed app updates itself')
    updates.install()
  })
  handle(IpcChannel.Checkout, (repoId, target, options) =>
    source.checkout(text(repoId), checkoutTarget(target), checkoutOptions(options)),
  )
  handle(IpcChannel.CreateBranch, (repoId, request) => source.createBranch(text(repoId), createBranchRequest(request)))
  handle(IpcChannel.PreviewDelete, (repoId, branch) => source.previewDelete(text(repoId), listedBranch(branch)))
  handle(IpcChannel.DeleteBranch, (repoId, request) => source.deleteBranch(text(repoId), deleteBranchRequest(request)))
  handle(IpcChannel.Fetch, (repoId) => source.fetch(text(repoId)))
  handle(IpcChannel.Pull, (repoId, branch, options) =>
    options === undefined ? source.pull(text(repoId), text(branch)) : source.pull(text(repoId), text(branch), pullOptions(options)),
  )
  handle(IpcChannel.Push, (repoId, branch) => source.push(text(repoId), text(branch)))
  handle(IpcChannel.GetUnfinishedOperation, (repoId) => source.getUnfinishedOperation(text(repoId)))
  handle(IpcChannel.PreviewMerge, (repoId, branch) => source.previewMerge(text(repoId), text(branch)))
  handle(IpcChannel.GetMergeConflicts, (repoId, request) => source.getMergeConflicts(text(repoId), mergeRequest(request)))
  handle(IpcChannel.Merge, (repoId, request, resolutions) =>
    source.merge(text(repoId), mergeRequest(request), mergeResolutions(resolutions)),
  )
}

async function answered<T>(work: () => Promise<T> | T): Promise<IpcResult<T>> {
  try {
    return { ok: true, value: await work() }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}

/** The window an IPC call came from, to send it events; null once it has closed, though the call may still run. */
function senderOf(event: unknown): { send(channel: string, ...args: unknown[]): void } | null {
  const sender = (event as { sender?: { send?: unknown; isDestroyed?: () => boolean } } | null)?.sender
  return typeof sender?.send === 'function' && !sender.isDestroyed?.() ? (sender as { send(channel: string, ...args: unknown[]): void }) : null
}

const NOT_A_COMPARE_SIDE = 'Expected a file to compare: { kind: "repository", repoId, branch, path } or { kind: "file", fileId }'

/** One side of a comparison, rebuilt from its checked fields so nothing else reaches the source. */
function compareSide(value: unknown): CompareSide {
  const side = value as Record<string, unknown> | null
  if (typeof side !== 'object' || side === null) throw new Error(NOT_A_COMPARE_SIDE)
  if (side['kind'] === 'file') return { kind: 'file', fileId: text(side['fileId']) }
  if (side['kind'] !== 'repository') throw new Error(NOT_A_COMPARE_SIDE)
  const branch = side['branch'] === null ? null : text(side['branch'])
  return { kind: 'repository', repoId: text(side['repoId']), branch, path: text(side['path']) }
}

/** Exactly a URL and a folder name, as text; the source checks what they say. */
function cloneRequest(value: unknown): CloneRequest {
  const request = value as Partial<Record<keyof CloneRequest, unknown>> | null
  if (typeof request !== 'object' || request === null) throw new Error('Expected a clone request: { url, name }')
  return { url: text(request.url), name: text(request.name) }
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new Error(`Expected text, got ${typeof value}`)
  return value
}

/** A list of text: the paths to stage or unstage, which the source checks against what git lists. */
function texts(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Expected a list of text')
  return value.map(text)
}

function stagingGroup(value: unknown): StagingGroup {
  if (value !== 'staged' && value !== 'unstaged') throw new Error('Expected "staged" or "unstaged"')
  return value
}

/**
 * Exactly a path, a hunk and where the run is in it, rebuilt from their checked fields so nothing else reaches the
 * source; it checks that the hunk is in the diff now, and the run one of its runs.
 */
function runRequest(value: unknown): RunRequest {
  const request = plainObject(value)
  const hunk = plainObject(request?.['hunk'])
  const run = plainObject(request?.['run'])
  if (request === null || hunk === null || run === null) throw new Error('Expected a run of lines: { path, hunk, run }')
  return {
    path: text(request['path']),
    hunk: { oldStart: lineNumber(hunk['oldStart']), newStart: lineNumber(hunk['newStart']), context: text(hunk['context']), lines: hunkLines(hunk['lines']) },
    run: { start: lineNumber(run['start']), end: lineNumber(run['end']) },
  }
}

function hunkLines(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error('Expected a hunk’s lines')
  return value.map(text)
}

/** A line number, or a place in a list of lines: a whole number, 0 or more. */
function lineNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new Error('Expected a whole number, 0 or more')
  return value
}

/** Exactly a name and an email, as text; the source checks what they say. */
function commitIdentity(value: unknown): CommitIdentity {
  const identity = plainObject(value)
  if (identity === null) throw new Error('Expected a name and an email: { name, email }')
  return { name: text(identity['name']), email: text(identity['email']) }
}

/** Exactly a message and the branch it is for, as text, and the commit an amend is of when there is one. */
function commitRequest(value: unknown): CommitRequest {
  const request = plainObject(value)
  if (request === null) throw new Error('Expected a commit: { message, branch, amend? }')
  const made = { message: text(request['message']), branch: text(request['branch']) }
  return request['amend'] === undefined ? made : { ...made, amend: commitHash(request['amend']) }
}

/** A commit's hash, as text: its presence alone makes a commit an amend, so it can't be empty, or anything but hex. */
function commitHash(value: unknown): string {
  const hash = text(value)
  if (!COMMIT_HASH.test(hash)) throw new Error(`Not a commit hash: ${hash}`)
  return hash
}

const NOT_A_CHECKOUT_TARGET = 'Expected a branch to check out: { local } or { remote }'

/** Exactly one of `local` or `remote`, as text: never both, so the source can't guess which was meant. */
function checkoutTarget(value: unknown): CheckoutTarget {
  const fields = Object.entries(plainObject(value) ?? {})
  const [key, name] = fields[0] ?? []
  if (fields.length !== 1 || typeof name !== 'string') throw new Error(NOT_A_CHECKOUT_TARGET)
  if (key === 'local') return { local: name }
  if (key === 'remote') return { remote: name }
  throw new Error(NOT_A_CHECKOUT_TARGET)
}

function isStashMode(value: unknown): value is StashMode {
  return value === 'carry' || value === 'keep'
}

/** Only the options the source knows, so nothing else rides along to it. */
function checkoutOptions(value: unknown): CheckoutOptions {
  if (value === undefined) return {}
  const { leaveCommits, stash, ...rest } = plainObject(value) ?? { unexpected: value }
  const valid =
    Object.keys(rest).length === 0 &&
    (leaveCommits === undefined || typeof leaveCommits === 'boolean') &&
    (stash === undefined || isStashMode(stash))
  if (!valid) throw new Error('Expected checkout options: { leaveCommits?: boolean, stash?: "carry" | "keep" }')
  return {
    ...(leaveCommits === undefined ? {} : { leaveCommits }),
    ...(stash === undefined ? {} : { stash }),
  }
}

function pullOptions(value: unknown): PullOptions {
  const { stash, ...rest } = plainObject(value) ?? { unexpected: value }
  const valid = Object.keys(rest).length === 0 && (stash === undefined || isStashMode(stash))
  if (!valid) throw new Error('Expected pull options: { stash?: "carry" | "keep" }')
  return stash === undefined ? {} : { stash }
}

/** Exactly a name, a start and whether to check it out; the source checks what the name and start say. */
function createBranchRequest(value: unknown): CreateBranchRequest {
  const request = plainObject(value)
  if (request === null || typeof request['checkout'] !== 'boolean') {
    throw new Error('Expected a branch to create: { name, start, checkout: boolean }')
  }
  return { name: text(request['name']), start: branchStart(request['start']), checkout: request['checkout'] }
}

const NOT_A_BRANCH_START = 'Expected where the branch starts: { kind: "local" | "remote", name } or { kind: "commit", hash }'

/** One kind of start, rebuilt from its checked fields so nothing else reaches the source. */
function branchStart(value: unknown): BranchStart {
  const start = plainObject(value)
  const kind = start?.['kind']
  if (kind === 'local' || kind === 'remote') return { kind, name: text(start?.['name']) }
  if (kind === 'commit') return { kind, hash: text(start?.['hash']) }
  throw new Error(NOT_A_BRANCH_START)
}

/** Exactly a kind and a name; the source checks that the repository lists that branch. */
function listedBranch(value: unknown): ListedBranch {
  const branch = plainObject(value)
  const kind = branch?.['kind']
  if (kind !== 'local' && kind !== 'remote') throw new Error('Expected a branch: { kind: "local" | "remote", name }')
  return { kind, name: text(branch?.['name']) }
}

/** Exactly a branch and the tip its preview saw, which the source compares with the branch's own. */
function deleteBranchRequest(value: unknown): DeleteBranchRequest {
  const request = plainObject(value)
  if (request === null) throw new Error('Expected a branch to delete: { branch, tipHash }')
  return { branch: listedBranch(request['branch']), tipHash: text(request['tipHash']) }
}

/** Exactly a branch and two commits, as text; the source checks what they say. */
function mergeRequest(value: unknown): MergeRequest {
  const request = plainObject(value)
  if (request === null) throw new Error('Expected a merge: { branch, into, ours, theirs }')
  return { branch: text(request['branch']), into: text(request['into']), ours: text(request['ours']), theirs: text(request['theirs']) }
}

function mergeResolutions(value: unknown): MergeResolution[] {
  if (!Array.isArray(value)) throw new Error('Expected a list of resolved files: [{ path, text }]')
  return value.map((item) => {
    const resolution = plainObject(item)
    if (resolution === null) throw new Error('Expected a resolved file: { path, text }')
    return { path: text(resolution['path']), text: text(resolution['text']) }
  })
}

function stashRef(value: unknown): StashRef {
  const ref = plainObject(value)
  if (ref === null) throw new Error('Expected a stash: { index, hash }')
  return { index: lineNumber(ref['index']), hash: commitHash(ref['hash']) }
}

/** What the user resolved a stash's conflicts to; undefined when there was nothing to resolve. */
function stashResolutions(value: unknown): StashResolutions | undefined {
  if (value === undefined) return undefined
  const resolved = plainObject(value)
  if (resolved === null) throw new Error('Expected a stash’s resolved files: { onto, files }')
  return { onto: commitHash(resolved['onto']), files: mergeResolutions(resolved['files']) }
}

function stashRequest(value: unknown): StashRequest {
  const request = plainObject(value)
  if (request === null || typeof request['includeUntracked'] !== 'boolean') {
    throw new Error('Expected a stash request: { message, includeUntracked: boolean }')
  }
  return { message: text(request['message']), includeUntracked: request['includeUntracked'] }
}

function plainObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_COUNT) {
    throw new Error(`Expected a count from 1 to ${MAX_COUNT}`)
  }
  return value
}
