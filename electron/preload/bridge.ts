import type { GitManagerBridge, IpcResult } from '../../src/types/bridge'
import { IpcChannel, IpcEvent } from '../shared/channels'

/** How a main-process event arrives: Electron's own event, then the value that was sent. */
type EventListener = (event: unknown, value: unknown) => void

/** The part of Electron's ipcRenderer the bridge uses, so the bridge can be tested without Electron. */
export interface IpcRendererLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  on(channel: string, listener: EventListener): unknown
  removeListener(channel: string, listener: EventListener): unknown
}

/** Builds `window.gitManager`: every method is one IPC call to the main process, or a subscription to its events. */
export function createBridge(ipc: IpcRendererLike): GitManagerBridge {
  /** Invokes a main-process handler, resolving with its value or rejecting with its plain message. */
  async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
    const result = (await ipc.invoke(channel, ...args)) as IpcResult<T>
    if (result.ok) return result.value
    throw new Error(result.message)
  }

  /** Listens for one kind of main-process event; returns the way to stop listening. */
  function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
    const relay: EventListener = (_event, value) => listener(value as T)
    ipc.on(channel, relay)
    return () => {
      ipc.removeListener(channel, relay)
    }
  }

  return {
    getAppVersion: () => call(IpcChannel.GetAppVersion),
    getGitStatus: () => call(IpcChannel.GetGitStatus),
    git: {
      listRepositories: () => call(IpcChannel.ListRepositories),
      getBranches: (repoId) => call(IpcChannel.GetBranches, repoId),
      getHistory: (repoId, limit) => call(IpcChannel.GetHistory, repoId, limit),
      locateCommit: (repoId, hash, within) => call(IpcChannel.LocateCommit, repoId, hash, within),
      getCommitDetails: (repoId, hash) => call(IpcChannel.GetCommitDetails, repoId, hash),
      getCommitFiles: (repoId, hash) => call(IpcChannel.GetCommitFiles, repoId, hash),
      getFileDiff: (repoId, hash, path) => call(IpcChannel.GetFileDiff, repoId, hash, path),
      getWorkingTreeFiles: (repoId) => call(IpcChannel.GetWorkingTreeFiles, repoId),
      getWorkingTreeDiff: (repoId, path, group) => call(IpcChannel.GetWorkingTreeDiff, repoId, path, group),
      stage: (repoId, paths) => call(IpcChannel.Stage, repoId, paths),
      unstage: (repoId, paths) => call(IpcChannel.Unstage, repoId, paths),
      stageRun: (repoId, request) => call(IpcChannel.StageRun, repoId, request),
      unstageRun: (repoId, request) => call(IpcChannel.UnstageRun, repoId, request),
      discard: (repoId, paths) => call(IpcChannel.Discard, repoId, paths),
      discardRun: (repoId, request) => call(IpcChannel.DiscardRun, repoId, request),
      getStashes: (repoId) => call(IpcChannel.GetStashes, repoId),
      getStashFiles: (repoId, stash) => call(IpcChannel.GetStashFiles, repoId, stash),
      getStashFileDiff: (repoId, stash, path) => call(IpcChannel.GetStashFileDiff, repoId, stash, path),
      createStash: (repoId, request) => call(IpcChannel.CreateStash, repoId, request),
      previewStash: (repoId, stash) => call(IpcChannel.PreviewStash, repoId, stash),
      getStashConflicts: (repoId, stash, onto) => call(IpcChannel.GetStashConflicts, repoId, stash, onto),
      applyStash: (repoId, stash, resolved) => call(IpcChannel.ApplyStash, repoId, stash, resolved),
      popStash: (repoId, stash, resolved) => call(IpcChannel.PopStash, repoId, stash, resolved),
      dropStash: (repoId, stash) => call(IpcChannel.DropStash, repoId, stash),
      getCommitIdentity: (repoId) => call(IpcChannel.GetCommitIdentity, repoId),
      setCommitIdentity: (repoId, identity) => call(IpcChannel.SetCommitIdentity, repoId, identity),
      commit: (repoId, request) => call(IpcChannel.Commit, repoId, request),
      previewAmend: (repoId) => call(IpcChannel.PreviewAmend, repoId),
      compareFiles: (left, right) => call(IpcChannel.CompareFiles, left, right),
      chooseCompareFile: () => call(IpcChannel.ChooseCompareFile),
      listBranchFiles: (repoId, branch) => call(IpcChannel.ListBranchFiles, repoId, branch),
      addRepository: () => call(IpcChannel.AddRepository),
      findRepositories: () => call(IpcChannel.FindRepositories),
      onRepositoriesFound: (listener) => subscribe(IpcEvent.RepositoriesFound, listener),
      stopFinding: () => call(IpcChannel.StopFinding),
      addFoundRepositories: (ids) => call(IpcChannel.AddFoundRepositories, ids),
      removeRepository: (repoId) => call(IpcChannel.RemoveRepository, repoId),
      chooseCloneFolder: () => call(IpcChannel.ChooseCloneFolder),
      cloneRepository: (request) => call(IpcChannel.CloneRepository, request),
      cancelClone: () => call(IpcChannel.CancelClone),
      onCloneProgress: (listener) => subscribe(IpcEvent.CloneProgress, listener),
      checkout: (repoId, target, options) => call(IpcChannel.Checkout, repoId, target, options),
      createBranch: (repoId, request) => call(IpcChannel.CreateBranch, repoId, request),
      previewDelete: (repoId, branch) => call(IpcChannel.PreviewDelete, repoId, branch),
      deleteBranch: (repoId, request) => call(IpcChannel.DeleteBranch, repoId, request),
      fetch: (repoId) => call(IpcChannel.Fetch, repoId),
      fetchAll: () => call(IpcChannel.FetchAll),
      onFetchAllStep: (listener) => subscribe(IpcEvent.FetchAllStep, listener),
      cancelFetchAll: () => call(IpcChannel.CancelFetchAll),
      pull: (repoId, branch, options) => (options === undefined ? call(IpcChannel.Pull, repoId, branch) : call(IpcChannel.Pull, repoId, branch, options)),
      push: (repoId, branch) => call(IpcChannel.Push, repoId, branch),
      getUnfinishedOperation: (repoId) => call(IpcChannel.GetUnfinishedOperation, repoId),
      previewMerge: (repoId, branch) => call(IpcChannel.PreviewMerge, repoId, branch),
      getMergeConflicts: (repoId, request) => call(IpcChannel.GetMergeConflicts, repoId, request),
      merge: (repoId, request, resolutions) => call(IpcChannel.Merge, repoId, request, resolutions),
    },
    updates: {
      readyVersion: () => call(IpcChannel.GetReadyUpdate),
      onReady: (listener) => subscribe(IpcEvent.UpdateReady, listener),
      install: () => call(IpcChannel.InstallUpdate),
    },
  }
}
