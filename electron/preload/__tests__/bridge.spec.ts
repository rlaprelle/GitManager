// @vitest-environment node
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { GitDataSource } from '../../../src/services/GitDataSource'
import type { GitBridge } from '../../../src/types/bridge'
import type { CloneProgress, CloneRequest, CompareSide, FetchAllStep, FoundRepository, MergeRequest } from '../../../src/types/git'
import { registerIpcHandlers } from '../../main/ipc'
import type { UpdateChecks } from '../../main/updates'
import { IpcEvent } from '../../shared/channels'
import { type IpcRendererLike, createBridge } from '../bridge'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const HASH = '9f3a1c2d4e5f60718293a4b5c6d7e8f901234567'
const WORKING_FILE: CompareSide = { kind: 'repository', repoId: 'repo', branch: null, path: 'config/left.yml' }
const PICKED_FILE: CompareSide = { kind: 'file', fileId: 'picked-1' }
const MERGE: MergeRequest = { branch: 'feature', into: 'main', ours: HASH, theirs: HASH.replace('9', '8') }

/**
 * Every call the bridge passes straight to the data source, with arguments of the kinds the app
 * sends. cloneRepository, findRepositories and fetchAll are not here: their callbacks can't cross IPC, so they have tests of their own.
 */
type CallsWithEvents = 'cloneRepository' | 'onCloneProgress' | 'findRepositories' | 'onRepositoriesFound' | 'fetchAll' | 'onFetchAllStep'
const GIT_CALLS: { [Method in Exclude<keyof GitBridge, CallsWithEvents>]: Parameters<GitBridge[Method]> } = {
  listRepositories: [],
  getBranches: ['repo'],
  getHistory: ['repo', 50],
  locateCommit: ['repo', HASH, 5000],
  getCommitDetails: ['repo', HASH],
  getCommitFiles: ['repo', HASH],
  getFileDiff: ['repo', HASH, 'src/app.ts'],
  getWorkingTreeFiles: ['repo'],
  getWorkingTreeDiff: ['repo', 'build/', 'unstaged'],
  stage: ['repo', ['src/app.ts', 'build/']],
  unstage: ['repo', ['src/app.ts']],
  stageRun: ['repo', { path: 'src/app.ts', hunk: { oldStart: 3, newStart: 3, context: '', lines: [' a', '-b', '+c'] }, run: { start: 1, end: 3 } }],
  unstageRun: ['repo', { path: 'src/app.ts', hunk: { oldStart: 1, newStart: 1, context: 'main()', lines: ['+c'] }, run: { start: 0, end: 1 } }],
  discard: ['repo', ['src/app.ts', 'build/']],
  discardRun: ['repo', { path: 'src/app.ts', hunk: { oldStart: 3, newStart: 3, context: '', lines: [' a', '-b', '+c'] }, run: { start: 1, end: 3 } }],
  getStashes: ['repo'],
  getStashFiles: ['repo', { index: 0, hash: HASH }],
  getStashFileDiff: ['repo', { index: 0, hash: HASH }, 'src/app.ts'],
  createStash: ['repo', { message: 'WIP', includeUntracked: true }],
  previewStash: ['repo', { index: 0, hash: HASH }],
  getStashConflicts: ['repo', { index: 0, hash: HASH }, HASH],
  applyStash: ['repo', { index: 0, hash: HASH }, { onto: HASH, files: [{ path: 'src/app.ts', text: 'both\n' }] }],
  popStash: ['repo', { index: 0, hash: HASH }, { onto: HASH, files: [{ path: 'src/app.ts', text: 'both\n' }] }],
  dropStash: ['repo', { index: 0, hash: HASH }],
  getCommitIdentity: ['repo'],
  setCommitIdentity: ['repo', { name: 'Ada Lovelace', email: 'ada@example.com' }],
  previewAmend: ['repo'],
  commit: ['repo', { message: 'Fix the cart\n\nIt dropped items.', branch: 'main' }],
  compareFiles: [WORKING_FILE, PICKED_FILE],
  chooseCompareFile: [],
  listBranchFiles: ['repo', 'origin/main'],
  addRepository: [],
  stopFinding: [],
  addFoundRepositories: [['found-1', 'found-2']],
  removeRepository: ['repo'],
  chooseCloneFolder: [],
  cancelClone: [],
  checkout: ['repo', { remote: 'origin/feature' }, { leaveCommits: true }],
  createBranch: ['repo', { name: 'topic', start: { kind: 'commit', hash: HASH }, checkout: true }],
  previewDelete: ['repo', { kind: 'remote', name: 'origin/feature' }],
  deleteBranch: ['repo', { branch: { kind: 'local', name: 'feature' }, tipHash: HASH }],
  fetch: ['repo'],
  cancelFetchAll: [],
  pull: ['repo', 'main'],
  push: ['repo', 'main'],
  getUnfinishedOperation: ['repo'],
  previewMerge: ['repo', 'feature'],
  getMergeConflicts: ['repo', MERGE],
  merge: ['repo', MERGE, [{ path: 'notes.txt', text: 'both\n' }]],
}

type GitCall = keyof typeof GIT_CALLS
const GIT_CALL_NAMES = Object.keys(GIT_CALLS) as GitCall[]

/** A data source that only records what it is asked, and answers each call with something recognisable. */
function recordingSource() {
  const calls = Object.fromEntries(GIT_CALL_NAMES.map((name) => [name, vi.fn(async () => ({ answered: name }))])) as Record<
    GitCall,
    ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>
  >
  return { calls, source: calls as unknown as GitDataSource }
}

/**
 * A bridge joined to the main process's real handlers the way Electron joins them: arguments,
 * answers and events are copied on the way across, never shared.
 */
function connectedBridge(source: GitDataSource, updates: UpdateChecks | null = null) {
  const handlers = new Map<string, Handler>()
  registerIpcHandlers({ handle: (channel, listener) => void handlers.set(channel, listener) }, {
    source,
    appVersion: '1.2.3',
    checkGit: async () => ({ state: 'too-old', version: '2.30.0', minimum: '2.38' }),
    updates,
  })
  const events = new EventEmitter()
  /** Main sends the window an event. */
  const sendToWindow = (channel: string, ...args: unknown[]) => void events.emit(channel, { sender: 'main' }, ...structuredClone(args))
  const window = { sender: { send: sendToWindow } }
  const ipc: IpcRendererLike = {
    invoke: async (channel, ...args) => structuredClone(await handlers.get(channel)!(window, ...structuredClone(args))),
    on: (channel, listener) => events.on(channel, listener),
    removeListener: (channel, listener) => events.removeListener(channel, listener),
  }
  return { bridge: createBridge(ipc), sendToWindow }
}

describe('the bridge, joined to the main process’s handlers', () => {
  it('has a test for every git call it offers', () => {
    const { bridge } = connectedBridge(recordingSource().source)
    expect(Object.keys(bridge.git).sort()).toEqual([...GIT_CALL_NAMES, 'cloneRepository', 'onCloneProgress', 'findRepositories', 'onRepositoriesFound', 'fetchAll', 'onFetchAllStep'].sort())
  })

  it.each(GIT_CALL_NAMES)('%s reaches the data source with the same arguments, and brings its answer back', async (name) => {
    const { calls, source } = recordingSource()
    const { bridge } = connectedBridge(source)
    const call = bridge.git[name] as (...args: unknown[]) => Promise<unknown>

    expect(await call(...GIT_CALLS[name])).toEqual({ answered: name })
    expect(calls[name]).toHaveBeenCalledTimes(1)
    expect(calls[name]).toHaveBeenCalledWith(...GIT_CALLS[name])
    for (const other of GIT_CALL_NAMES.filter((candidate) => candidate !== name)) expect(calls[other], other).not.toHaveBeenCalled()
  })

  it('answers the app’s version and whether the installed git can be used', async () => {
    const { bridge } = connectedBridge(recordingSource().source)
    expect(await bridge.getAppVersion()).toBe('1.2.3')
    expect(await bridge.getGitStatus()).toEqual({ state: 'too-old', version: '2.30.0', minimum: '2.38' })
  })

  it('rejects with git’s own message when a call fails, without Electron’s wrapper around it', async () => {
    const { calls, source } = recordingSource()
    calls.getBranches.mockRejectedValue(new Error('Unknown repository: repo'))
    const { bridge } = connectedBridge(source)
    const failure = await bridge.git.getBranches('repo').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).message).toBe('Unknown repository: repo')
  })

  it('rejects a call whose arguments main refuses, and the data source never hears of it', async () => {
    const { calls, source } = recordingSource()
    const { bridge } = connectedBridge(source)
    await expect(bridge.git.getHistory('repo', 0)).rejects.toThrow('Expected a count from 1 to 1000000')
    expect(calls.getHistory).not.toHaveBeenCalled()
  })
})

describe('the bridge cloning', () => {
  const REQUEST: CloneRequest = { url: 'https://host/tools.git', name: 'tools' }
  const HALFWAY: CloneProgress = { phase: 'Receiving objects', percent: 50 }

  /** A source whose clone reports one step of progress and then finishes. */
  function cloningSource() {
    const { source } = recordingSource()
    const cloneRepository = vi.fn(async (_request: CloneRequest, onProgress?: (progress: CloneProgress) => void) => {
      onProgress?.(HALFWAY)
      return { repository: null, listed: [], message: 'Cloned tools' }
    })
    source.cloneRepository = cloneRepository
    return { source, cloneRepository }
  }

  it('sends the request to the data source and brings its answer back', async () => {
    const { source, cloneRepository } = cloningSource()
    const { bridge } = connectedBridge(source)
    expect(await bridge.git.cloneRepository(REQUEST)).toEqual({ repository: null, listed: [], message: 'Cloned tools' })
    expect(cloneRepository.mock.calls[0]![0]).toEqual(REQUEST)
  })

  it('hears the clone’s progress while it listens, and nothing once it has stopped listening', async () => {
    const { bridge } = connectedBridge(cloningSource().source)
    const heard: CloneProgress[] = []
    const stopListening = bridge.git.onCloneProgress((progress) => heard.push(progress))

    await bridge.git.cloneRepository(REQUEST)
    expect(heard).toEqual([HALFWAY])

    stopListening()
    await bridge.git.cloneRepository(REQUEST)
    expect(heard).toEqual([HALFWAY])
  })

  it('forwards optional pull options when provided', async () => {
    const { calls, source } = recordingSource()
    const { bridge } = connectedBridge(source)
    await bridge.git.pull('repo', 'main', { stash: 'carry' })
    expect(calls.pull).toHaveBeenCalledWith('repo', 'main', { stash: 'carry' })
  })
})

describe('the bridge searching a folder', () => {
  const FOUND: FoundRepository[] = [{ id: 'found-1', name: 'api', path: 'C:\\dev\\api', inside: '', listed: false, worktreeOf: null }]

  it('hears what the search finds while it listens, and nothing once it has stopped listening', async () => {
    const { source } = recordingSource()
    source.findRepositories = async (onFound) => {
      onFound(FOUND)
      return { unreadable: 2 }
    }
    const { bridge } = connectedBridge(source)
    const heard: FoundRepository[][] = []
    const stopListening = bridge.git.onRepositoriesFound((found) => heard.push(found))

    expect(await bridge.git.findRepositories()).toEqual({ unreadable: 2, found: FOUND })
    expect(heard).toEqual([FOUND])

    stopListening()
    await bridge.git.findRepositories()
    expect(heard).toEqual([FOUND])
  })

  it('rejects with the search’s own message when the folder can’t be read', async () => {
    const { source } = recordingSource()
    source.findRepositories = async () => Promise.reject(new Error('C:\\locked can’t be read'))
    await expect(connectedBridge(source).bridge.git.findRepositories()).rejects.toThrow('C:\\locked can’t be read')
  })
})

describe('fetching every repository over the bridge', () => {
  it('hears each step while it listens, and nothing once it has stopped listening', async () => {
    const { source } = recordingSource()
    const steps: FetchAllStep[] = [
      { kind: 'waiting', repoId: 'a' },
      { kind: 'fetching', repoId: 'a' },
    ]
    source.fetchAll = async (onStep) => {
      steps.forEach(onStep)
      return { cancelled: false, total: 1, ended: [], worktrees: [], partlyFetched: [] }
    }
    const { bridge } = connectedBridge(source)
    const heard: FetchAllStep[] = []
    const stopListening = bridge.git.onFetchAllStep((step) => heard.push(step))

    expect(await bridge.git.fetchAll()).toEqual({ cancelled: false, total: 1, ended: [], worktrees: [], partlyFetched: [] })
    expect(heard).toEqual(steps)

    stopListening()
    await bridge.git.fetchAll()
    expect(heard).toEqual(steps)
  })
})

describe('the bridge’s updates', () => {
  it('says nothing is ready, and refuses to install, in a run that doesn’t update itself', async () => {
    const { bridge } = connectedBridge(recordingSource().source)
    expect(await bridge.updates.readyVersion()).toBeNull()
    await expect(bridge.updates.install()).rejects.toThrow('Only the installed app updates itself')
  })

  it('answers the version that has downloaded, and restarts into it', async () => {
    const install = vi.fn()
    const { bridge } = connectedBridge(recordingSource().source, { readyVersion: () => '0.3.1', install })
    expect(await bridge.updates.readyVersion()).toBe('0.3.1')
    await bridge.updates.install()
    expect(install).toHaveBeenCalledTimes(1)
  })

  it('hears of an update that downloads later, until it stops listening', () => {
    const { bridge, sendToWindow } = connectedBridge(recordingSource().source)
    const heard: string[] = []
    const stopListening = bridge.updates.onReady((version) => heard.push(version))

    sendToWindow(IpcEvent.UpdateReady, '0.3.1')
    expect(heard).toEqual(['0.3.1'])

    stopListening()
    sendToWindow(IpcEvent.UpdateReady, '0.3.2')
    expect(heard).toEqual(['0.3.1'])
  })

  it('keeps clone progress and update news apart', () => {
    const { bridge, sendToWindow } = connectedBridge(recordingSource().source)
    const updates: string[] = []
    const progress: CloneProgress[] = []
    bridge.updates.onReady((version) => updates.push(version))
    bridge.git.onCloneProgress((step) => progress.push(step))

    sendToWindow(IpcEvent.UpdateReady, '0.3.1')
    expect(updates).toEqual(['0.3.1'])
    expect(progress).toEqual([])
  })
})
