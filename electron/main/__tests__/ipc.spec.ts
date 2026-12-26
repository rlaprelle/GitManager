// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { GitDataSource } from '../../../src/services/GitDataSource'
import { sampleRepositories } from '../../../src/data/sampleRepositories'
import { CART_DRAWER_ON_REDESIGN } from '../../../src/data/sampleWorkingTree'
import { MockGitDataSource } from '../../../src/services/MockGitDataSource'
import type { ConflictFile, FetchAllResult, FetchAllStep, FoundRepository, MergePreview, OperationResult } from '../../../src/types/git'
import { IpcChannel, IpcEvent } from '../../shared/channels'
import { type IpcRegistrar, registerIpcHandlers } from '../ipc'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>

/** Records handlers the way ipcMain.handle would, so tests can invoke them like the preload does. */
function registeredHandlers(source: GitDataSource = new MockGitDataSource()) {
  const handlers = new Map<string, Handler>()
  const ipc: IpcRegistrar = { handle: (channel, listener) => handlers.set(channel, listener as Handler) }
  registerIpcHandlers(ipc, {
    source,
    appVersion: '1.2.3',
    checkGit: async () => ({ state: 'ready', version: '2.46.1' }),
  })
  return (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args)
}

describe('registerIpcHandlers', () => {
  it('answers every channel the preload uses', () => {
    const handlers = new Set<string>()
    registerIpcHandlers({ handle: (channel) => handlers.add(channel) }, {
      source: new MockGitDataSource(),
      appVersion: '1.2.3',
      checkGit: async () => ({ state: 'missing', minimum: '2.38' }),
    })
    expect([...handlers].sort()).toEqual(Object.values(IpcChannel).sort())
  })

  it('wraps each answer as ok with its value', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.GetAppVersion)).toEqual({ ok: true, value: '1.2.3' })
    expect(await invoke(IpcChannel.GetGitStatus)).toEqual({ ok: true, value: { state: 'ready', version: '2.46.1' } })
    const history = (await invoke(IpcChannel.GetHistory, 'inventory', 2)) as { ok: true; value: { commits: unknown[] } }
    expect(history.ok).toBe(true)
    expect(history.value.commits).toHaveLength(2)
  })

  it('passes a failure on as its plain message, not Electron’s "Error invoking remote method" wrapper', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.GetBranches, 'no-such-repo')).toEqual({ ok: false, message: 'Unknown repository: no-such-repo' })
  })

  it('reads as long a history as a search for a commit may have asked for', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.GetHistory, 'inventory', 1_000_000)).toMatchObject({ ok: true })
  })

  it('refuses arguments of the wrong type before they reach the data source', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.GetBranches, { id: 'inventory' })).toEqual({ ok: false, message: 'Expected text, got object' })
    expect(await invoke(IpcChannel.GetHistory, 'inventory', 'all')).toEqual({ ok: false, message: 'Expected a count from 1 to 1000000' })
    expect(await invoke(IpcChannel.GetHistory, 'inventory', 1e9)).toEqual({ ok: false, message: 'Expected a count from 1 to 1000000' })
    expect(await invoke(IpcChannel.GetFileDiff, 'inventory', '9f3a1c2')).toEqual({ ok: false, message: 'Expected text, got undefined' })
    expect(await invoke(IpcChannel.GetWorkingTreeFiles, ['inventory'])).toEqual({ ok: false, message: 'Expected text, got object' })
    expect(await invoke(IpcChannel.GetWorkingTreeDiff, 'inventory', 7, 'staged')).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.RemoveRepository, 7)).toEqual({ ok: false, message: 'Expected text, got number' })
  })

  it('locates a commit within a count, or in the whole history (null), and refuses anything else', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.LocateCommit, 'inventory', '4e7b0d9', 5000)).toEqual({ ok: true, value: { kind: 'found', index: 1 } })
    expect(await invoke(IpcChannel.LocateCommit, 'inventory', '4e7b0d9', 1)).toEqual({ ok: true, value: { kind: 'further' } })
    expect(await invoke(IpcChannel.LocateCommit, 'inventory', '0d4c2aa', null)).toEqual({ ok: true, value: { kind: 'absent' } })
    expect(await invoke(IpcChannel.LocateCommit, 'inventory', '4e7b0d9', 1_000_000)).toMatchObject({ ok: true })
    for (const within of [undefined, 0, 2.5, '5000', Infinity, 1_000_001]) {
      expect(await invoke(IpcChannel.LocateCommit, 'inventory', '4e7b0d9', within)).toEqual({
        ok: false,
        message: 'Expected a count from 1 to 1000000',
      })
    }
    expect(await invoke(IpcChannel.LocateCommit, 'inventory', 7, null)).toEqual({ ok: false, message: 'Expected text, got number' })
  })

  it('gives a commit’s details, and refuses a hash that isn’t text', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.GetCommitDetails, 'inventory', '18c4b6f')).toMatchObject({
      ok: true,
      value: { hash: '18c4b6f', subject: 'Paginate GET /items', committer: { name: 'J. Lindqvist' }, parents: ['f3a0d28'] },
    })
    expect(await invoke(IpcChannel.GetCommitDetails, 'inventory', ['18c4b6f'])).toEqual({ ok: false, message: 'Expected text, got object' })
  })

  it('adds and removes repositories', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.AddRepository)).toEqual({
      ok: true,
      value: { repository: null, listed: [], message: '', folderToSearch: 'C:\\dev' },
    })
    expect(await invoke(IpcChannel.RemoveRepository, 'pricing')).toEqual({ ok: true, value: { message: 'Removed pricing-api from the list' } })
  })

  it('searches the chosen folder, sending what it finds to the window that asked, and adds by id', async () => {
    const handlers = new Map<string, Handler>()
    registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener as Handler) }, {
      source: new MockGitDataSource(undefined, 0),
      appVersion: '1.2.3',
      checkGit: async () => ({ state: 'missing', minimum: '2.38' }),
    })
    const sent: [string, FoundRepository[]][] = []
    const window = { sender: { send: (...args: [string, FoundRepository[]]) => sent.push(args) } }
    const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)!(window, ...args)

    expect(await invoke(IpcChannel.FindRepositories)).toEqual({ ok: false, message: 'Choose a folder to search first' })
    await invoke(IpcChannel.AddRepository)
    const answer = (await invoke(IpcChannel.FindRepositories)) as { ok: true; value: { unreadable: number; found: FoundRepository[] } }
    expect(answer).toMatchObject({ ok: true, value: { unreadable: 0 } })
    expect(answer.value.found).toEqual(sent.flatMap(([, found]) => found))
    expect(new Set(sent.map(([channel]) => channel))).toEqual(new Set([IpcEvent.RepositoriesFound]))
    const billing = sent.flatMap(([, found]) => found).find((repo) => repo.name === 'billing-service')!
    expect(await invoke(IpcChannel.AddFoundRepositories, [billing.id])).toMatchObject({ ok: true, value: [{ name: 'billing-service' }] })
    expect(await invoke(IpcChannel.AddFoundRepositories, 'found-1')).toEqual({ ok: false, message: 'Expected a list of text' })
    expect(await invoke(IpcChannel.AddFoundRepositories, [{ path: 'C:\\' }])).toEqual({ ok: false, message: 'Expected text, got object' })
    expect(await invoke(IpcChannel.StopFinding)).toEqual({ ok: true, value: undefined })
    // A caller with no window to hear it still has its folder searched.
    expect(await handlers.get(IpcChannel.FindRepositories)!(null)).toMatchObject({ ok: true, value: { unreadable: 0 } })
  })

  it('clones into the chosen folder, sending progress to the window that asked', async () => {
    const handlers = new Map<string, Handler>()
    registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener as Handler) }, {
      source: new MockGitDataSource(undefined, 0),
      appVersion: '1.2.3',
      checkGit: async () => ({ state: 'missing', minimum: '2.38' }),
    })
    const sent: unknown[][] = []
    const window = { sender: { send: (...args: unknown[]) => sent.push(args) } }
    expect(await handlers.get(IpcChannel.ChooseCloneFolder)!(window)).toEqual({ ok: true, value: 'C:\\dev' })
    const result = (await handlers.get(IpcChannel.CloneRepository)!(window, { url: 'https://host/tools.git', name: 'tools' })) as {
      ok: true
      value: { message: string }
    }
    expect(result.value.message).toBe('Cloned tools, in C:\\dev\\tools')
    expect(sent[0]).toEqual([IpcEvent.CloneProgress, { phase: 'Receiving objects', percent: 0 }])
    expect(await handlers.get(IpcChannel.CancelClone)!(window)).toEqual({ ok: true, value: undefined })
  })

  it('fetches every repository, sending the steps to the window that asked', async () => {
    const handlers = new Map<string, Handler>()
    registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener as Handler) }, {
      source: new MockGitDataSource(undefined, 0),
      appVersion: '1.2.3',
      checkGit: async () => ({ state: 'missing', minimum: '2.38' }),
    })
    const sent: unknown[][] = []
    const window = { sender: { send: (...args: unknown[]) => sent.push(args) } }
    const answer = (await handlers.get(IpcChannel.FetchAll)!(window)) as { ok: true; value: FetchAllResult }
    expect(answer).toMatchObject({ ok: true, value: { cancelled: false } })
    expect(answer.value.ended).toHaveLength(answer.value.total)
    expect(new Set(sent.map(([channel]) => channel))).toEqual(new Set([IpcEvent.FetchAllStep]))
    expect(sent.filter(([, step]) => (step as FetchAllStep).kind === 'ended')).toHaveLength(answer.value.total)
    expect(await handlers.get(IpcChannel.CancelFetchAll)!(window)).toEqual({ ok: true, value: undefined })
    // A window that closes meanwhile hears nothing more, which stops nothing.
    const send = () => {
      throw new Error('Object has been destroyed')
    }
    const closed = { sender: { send, isDestroyed: () => true } }
    expect(await handlers.get(IpcChannel.FetchAll)!(closed)).toMatchObject({ ok: true, value: { total: answer.value.total } })
    // A caller with no window to hear it is answered all the same.
    expect(await handlers.get(IpcChannel.FetchAll)!(null)).toMatchObject({ ok: true, value: { total: answer.value.total } })
  })

  it('still clones for a caller that has no window to hear the progress', async () => {
    const handlers = new Map<string, Handler>()
    registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener as Handler) }, {
      source: new MockGitDataSource(undefined, 0),
      appVersion: '1.2.3',
      checkGit: async () => ({ state: 'missing', minimum: '2.38' }),
    })
    const callers: [name: string, event: unknown][] = [
      ['no-event', null],
      ['no-sender', {}],
      ['sender-that-cannot-send', { sender: {} }],
    ]
    for (const [name, event] of callers) {
      await handlers.get(IpcChannel.ChooseCloneFolder)!(event)
      expect(await handlers.get(IpcChannel.CloneRepository)!(event, { url: 'https://host/tools.git', name })).toMatchObject({
        ok: true,
        value: { message: `Cloned ${name}, in C:\\dev\\${name}` },
      })
    }
  })

  it('reports no update and refuses to install one when this run doesn’t update itself', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.GetReadyUpdate)).toEqual({ ok: true, value: null })
    expect(await invoke(IpcChannel.InstallUpdate)).toEqual({ ok: false, message: 'Only the installed app updates itself' })
  })

  it('reports a downloaded update and restarts into it', async () => {
    const handlers = new Map<string, Handler>()
    let installed = 0
    registerIpcHandlers({ handle: (channel, listener) => handlers.set(channel, listener as Handler) }, {
      source: new MockGitDataSource(),
      appVersion: '1.2.3',
      checkGit: async () => ({ state: 'missing', minimum: '2.38' }),
      updates: { readyVersion: () => '0.2.1', install: () => void installed++ },
    })
    expect(await handlers.get(IpcChannel.GetReadyUpdate)!({})).toEqual({ ok: true, value: '0.2.1' })
    expect(await handlers.get(IpcChannel.InstallUpdate)!({})).toEqual({ ok: true, value: undefined })
    expect(installed).toBe(1)
  })

  it('passes the source only well-formed sides to compare', async () => {
    const invoke = registeredHandlers()
    const side = { kind: 'repository', repoId: 'inventory', branch: 'main', path: 'pom.xml' }
    const ok = (await invoke(IpcChannel.CompareFiles, side, { ...side, branch: 'origin/release/2.4' })) as { ok: boolean }
    expect(ok.ok).toBe(true)
    const refused = 'Expected a file to compare: { kind: "repository", repoId, branch, path } or { kind: "file", fileId }'
    expect(await invoke(IpcChannel.CompareFiles, 'pom.xml', side)).toEqual({ ok: false, message: refused })
    expect(await invoke(IpcChannel.CompareFiles, { kind: 'disk', path: 'C:/x' }, side)).toEqual({ ok: false, message: refused })
    expect(await invoke(IpcChannel.CompareFiles, { ...side, branch: 3 }, side)).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.CompareFiles, { kind: 'file', fileId: 7 }, side)).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.ListBranchFiles, 'inventory', ['main'])).toEqual({ ok: false, message: 'Expected text, got object' })
  })

  it('passes the source only a clone request of two pieces of text', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.CloneRepository, 'https://host/tools.git')).toEqual({
      ok: false,
      message: 'Expected a clone request: { url, name }',
    })
    expect(await invoke(IpcChannel.CloneRepository, { url: ['x'], name: 'tools' })).toEqual({
      ok: false,
      message: 'Expected text, got object',
    })
  })

  it('checks out a local or a remote branch', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.Checkout, 'inventory', { local: 'main' })).toEqual({
      ok: true,
      value: { kind: 'switched', branch: 'main', message: 'Switched to main' },
    })
    expect(await invoke(IpcChannel.Checkout, 'inventory', { remote: 'origin/release/2.4' })).toMatchObject({
      ok: true,
      value: { kind: 'switched', branch: 'release/2.4' },
    })
  })

  it('passes the source only a well-formed checkout target and options', async () => {
    const received: unknown[][] = []
    const source = new MockGitDataSource()
    source.checkout = async (...args) => {
      received.push(args)
      return { kind: 'confirm', commitsLeft: 1 }
    }
    const invoke = registeredHandlers(source)
    await invoke(IpcChannel.Checkout, 'inventory', { local: 'main' })
    await invoke(IpcChannel.Checkout, 'inventory', { remote: 'origin/x' }, { leaveCommits: true })
    await invoke(IpcChannel.Checkout, 'inventory', { local: 'main' }, {})
    expect(received).toEqual([
      ['inventory', { local: 'main' }, {}],
      ['inventory', { remote: 'origin/x' }, { leaveCommits: true }],
      ['inventory', { local: 'main' }, {}],
    ])

    const target = 'Expected a branch to check out: { local } or { remote }'
    const options = 'Expected checkout options: { leaveCommits?: boolean, stash?: "carry" | "keep" }'
    for (const [badTarget, badOptions, message] of [
      ['main', undefined, target],
      [{}, undefined, target],
      [{ local: 'main', remote: 'origin/main' }, undefined, target],
      [{ local: 7 }, undefined, target],
      [{ branch: 'main' }, undefined, target],
      [['main'], undefined, target],
      [null, undefined, target],
      [{ local: 'main' }, { leaveCommits: 'yes' }, options],
      [{ local: 'main' }, { stash: 'drop' }, options],
      [{ local: 'main' }, { leaveCommits: true, force: true }, options],
      [{ local: 'main' }, true, options],
    ] as const) {
      expect(await invoke(IpcChannel.Checkout, 'inventory', badTarget, badOptions), JSON.stringify([badTarget, badOptions])).toEqual({
        ok: false,
        message,
      })
    }
    expect(await invoke(IpcChannel.Checkout, 3, { local: 'main' })).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(received).toHaveLength(3)

    expect(await invoke(IpcChannel.Checkout, 'inventory', { local: 'main' }, { stash: 'carry' })).toMatchObject({ ok: true })
    expect(await invoke(IpcChannel.Pull, 'inventory', 'feature/stock-reservations', { stash: 'bad' })).toEqual({
      ok: false,
      message: 'Expected pull options: { stash?: "carry" | "keep" }',
    })
    expect(await invoke(IpcChannel.Pull, 'inventory', 'feature/stock-reservations', true)).toEqual({
      ok: false,
      message: 'Expected pull options: { stash?: "carry" | "keep" }',
    })
    expect(await invoke(IpcChannel.Pull, 'inventory', 'feature/stock-reservations', {})).toMatchObject({ ok: true })
    expect(await invoke(IpcChannel.Pull, 'inventory', 'feature/stock-reservations', { stash: 'keep' })).toMatchObject({ ok: true })
  })

  it('creates a branch', async () => {
    const invoke = registeredHandlers()
    expect(
      await invoke(IpcChannel.CreateBranch, 'inventory', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: false }),
    ).toEqual({ ok: true, value: { message: 'Created topic from main' } })
  })

  it('passes the source only a well-formed branch to create', async () => {
    const received: unknown[][] = []
    const source = new MockGitDataSource()
    source.createBranch = async (...args) => {
      received.push(args)
      return { message: 'created' }
    }
    const invoke = registeredHandlers(source)
    const hash = '9f3a1c2d4e5f60718293a4b5c6d7e8f901234567'
    await invoke(IpcChannel.CreateBranch, 'inventory', { name: 'a', start: { kind: 'local', name: 'main', extra: 1 }, checkout: true, more: 2 })
    await invoke(IpcChannel.CreateBranch, 'inventory', { name: 'b', start: { kind: 'remote', name: 'origin/main' }, checkout: false })
    await invoke(IpcChannel.CreateBranch, 'inventory', { name: 'c', start: { kind: 'commit', hash, name: 'x' }, checkout: false })
    expect(received).toEqual([
      ['inventory', { name: 'a', start: { kind: 'local', name: 'main' }, checkout: true }],
      ['inventory', { name: 'b', start: { kind: 'remote', name: 'origin/main' }, checkout: false }],
      ['inventory', { name: 'c', start: { kind: 'commit', hash }, checkout: false }],
    ])

    const request = 'Expected a branch to create: { name, start, checkout: boolean }'
    const start = 'Expected where the branch starts: { kind: "local" | "remote", name } or { kind: "commit", hash }'
    for (const [bad, message] of [
      ['topic', request],
      [null, request],
      [{ name: 'a', start: { kind: 'local', name: 'main' } }, request],
      [{ name: 'a', start: { kind: 'local', name: 'main' }, checkout: 'yes' }, request],
      [{ name: 7, start: { kind: 'local', name: 'main' }, checkout: true }, 'Expected text, got number'],
      [{ name: 'a', start: 'main', checkout: true }, start],
      [{ name: 'a', start: null, checkout: true }, start],
      [{ name: 'a', start: { kind: 'tag', name: 'v1' }, checkout: true }, start],
      [{ name: 'a', start: { name: 'main' }, checkout: true }, start],
      [{ name: 'a', start: { kind: 'local', hash }, checkout: true }, 'Expected text, got undefined'],
      [{ name: 'a', start: { kind: 'commit', name: 'main' }, checkout: true }, 'Expected text, got undefined'],
    ] as const) {
      expect(await invoke(IpcChannel.CreateBranch, 'inventory', bad), JSON.stringify(bad)).toEqual({ ok: false, message })
    }
    expect(received).toHaveLength(3)
  })

  it('previews and deletes a branch', async () => {
    const invoke = registeredHandlers()
    const branch = { kind: 'remote', name: 'origin/release/2.4' }
    expect(await invoke(IpcChannel.PreviewDelete, 'inventory', branch)).toEqual({
      ok: true,
      value: { branch, tipHash: 'e5d9a72', commitsLost: 0, localCopy: null },
    })
    expect(await invoke(IpcChannel.DeleteBranch, 'inventory', { branch, tipHash: 'e5d9a72' })).toEqual({
      ok: true,
      value: { message: 'Deleted origin/release/2.4 (was e5d9a72)' },
    })
  })

  it('passes the source only a well-formed branch to preview or delete', async () => {
    const received: unknown[][] = []
    const source = new MockGitDataSource()
    source.previewDelete = async (...args) => {
      received.push(args)
      return { branch: args[1], tipHash: '', commitsLost: 0, localCopy: null }
    }
    source.deleteBranch = async (...args) => {
      received.push(args)
      return { message: 'deleted' }
    }
    const invoke = registeredHandlers(source)
    await invoke(IpcChannel.PreviewDelete, 'inventory', { kind: 'local', name: 'main', extra: 1 })
    await invoke(IpcChannel.DeleteBranch, 'inventory', { branch: { kind: 'remote', name: 'origin/x', extra: 1 }, tipHash: 'abc', more: 2 })
    const passedOn = [
      ['inventory', { kind: 'local', name: 'main' }],
      ['inventory', { branch: { kind: 'remote', name: 'origin/x' }, tipHash: 'abc' }],
    ]
    expect(received).toEqual(passedOn)

    const branch = 'Expected a branch: { kind: "local" | "remote", name }'
    const request = 'Expected a branch to delete: { branch, tipHash }'
    for (const [channel, bad, message] of [
      [IpcChannel.PreviewDelete, 'main', branch],
      [IpcChannel.PreviewDelete, null, branch],
      [IpcChannel.PreviewDelete, { kind: 'commit', name: 'main' }, branch],
      [IpcChannel.PreviewDelete, { kind: 'local', name: 7 }, 'Expected text, got number'],
      [IpcChannel.DeleteBranch, 'main', request],
      [IpcChannel.DeleteBranch, null, request],
      [IpcChannel.DeleteBranch, { tipHash: 'abc' }, branch],
      [IpcChannel.DeleteBranch, { branch: { kind: 'local', name: 'main' } }, 'Expected text, got undefined'],
    ] as const) {
      expect(await invoke(channel, 'inventory', bad), JSON.stringify(bad)).toEqual({ ok: false, message })
    }
    expect(received).toEqual(passedOn)
  })

  it('fetches, pulls and pushes', async () => {
    const invoke = registeredHandlers()
    expect(await invoke(IpcChannel.Fetch, 'inventory')).toEqual({ ok: true, value: { message: 'Fetched: everything was up to date' } })
    expect(await invoke(IpcChannel.Pull, 'inventory', 'feature/stock-reservations')).toEqual({
      ok: true,
      value: { message: 'Already up to date with origin/feature/stock-reservations' },
    })
    expect(await invoke(IpcChannel.Push, 'inventory', 'feature/stock-reservations')).toEqual({
      ok: true,
      value: { message: 'Pushed 2 commits to origin/feature/stock-reservations' },
    })
  })

  it('answers a pull that left changes to resolve with their stash and its preview, which reach the window whole', async () => {
    const repositories = structuredClone(sampleRepositories)
    const storefront = repositories.find((repo) => repo.id === 'storefront')!
    Object.assign(storefront.localBranches.find((branch) => branch.name === 'develop')!, { ahead: 0, behind: 2 })
    storefront.pullBlockedBy = { changed: ['src/cart/CartDrawer.tsx'], onReturn: { conflicts: [CART_DRAWER_ON_REDESIGN] } }
    const invoke = registeredHandlers(new MockGitDataSource(repositories, 0))
    const answer = (await invoke(IpcChannel.Pull, 'storefront', 'develop', { stash: 'carry' })) as { ok: true; value: OperationResult }
    expect(answer.value.toResolve).toMatchObject({ stash: { index: 0 }, preview: { conflicts: ['src/cart/CartDrawer.tsx'] } })
    // Electron copies an answer this way on its way to the window: anything but plain data would be lost or refused.
    expect(structuredClone(answer)).toEqual(answer)
  })

  it('previews a merge, gives its conflicts, and completes it', async () => {
    const invoke = registeredHandlers()
    const preview = (await invoke(IpcChannel.PreviewMerge, 'inventory', 'main')) as { ok: true; value: MergePreview }
    expect(preview.value).toMatchObject({ into: 'feature/stock-reservations', outcome: 'merge-commit' })
    const { branch, into, ours, theirs, conflicts } = preview.value
    const request = { branch, into, ours, theirs }
    const files = (await invoke(IpcChannel.GetMergeConflicts, 'inventory', request)) as { ok: true; value: ConflictFile[] }
    expect(files.value.map((file) => file.path)).toEqual(conflicts)
    const resolutions = conflicts.map((path) => ({ path, text: 'resolved\n' }))
    expect(await invoke(IpcChannel.Merge, 'inventory', request, resolutions)).toEqual({
      ok: true,
      value: { message: 'Merged main into feature/stock-reservations (2 commits)' },
    })
  })

  it('passes the source only well-formed merges, rebuilt from their checked fields', async () => {
    const received: unknown[][] = []
    const source = new MockGitDataSource()
    source.getMergeConflicts = async (...args: unknown[]) => (received.push(args), [])
    source.merge = async (...args: unknown[]) => (received.push(args), { message: 'done' })
    const invoke = registeredHandlers(source)
    const request = { branch: 'main', into: 'feature', ours: 'a', theirs: 'b' }
    const notAMerge = { ok: false, message: 'Expected a merge: { branch, into, ours, theirs }' }
    expect(await invoke(IpcChannel.PreviewMerge, 'inventory', 7)).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.GetMergeConflicts, 'inventory', 'main')).toEqual(notAMerge)
    expect(await invoke(IpcChannel.Merge, 'inventory', null, [])).toEqual(notAMerge)
    expect(await invoke(IpcChannel.Merge, 'inventory', { ...request, ours: 1 }, [])).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.Merge, 'inventory', request, 'all')).toEqual({ ok: false, message: 'Expected a list of resolved files: [{ path, text }]' })
    expect(await invoke(IpcChannel.Merge, 'inventory', request, ['a.txt'])).toEqual({ ok: false, message: 'Expected a resolved file: { path, text }' })
    expect(await invoke(IpcChannel.Merge, 'inventory', request, [{ path: 'a.txt' }])).toEqual({ ok: false, message: 'Expected text, got undefined' })
    expect(received).toEqual([])

    await invoke(IpcChannel.Merge, 'inventory', { ...request, extra: true }, [{ path: 'a.txt', text: 'x', extra: true }])
    expect(received).toEqual([['inventory', request, [{ path: 'a.txt', text: 'x' }]]])
  })

  it('passes fetch, pull and push only text', async () => {
    const received: unknown[][] = []
    const source = new MockGitDataSource()
    const record = async (...args: unknown[]) => (received.push(args), { message: 'done' })
    source.fetch = record
    source.pull = record
    source.push = record
    const invoke = registeredHandlers(source)
    expect(await invoke(IpcChannel.Fetch, { id: 'inventory' })).toEqual({ ok: false, message: 'Expected text, got object' })
    expect(await invoke(IpcChannel.Pull, 'inventory')).toEqual({ ok: false, message: 'Expected text, got undefined' })
    expect(await invoke(IpcChannel.Pull, 'inventory', ['main'])).toEqual({ ok: false, message: 'Expected text, got object' })
    expect(await invoke(IpcChannel.Push, 7, 'main')).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.Push, 'inventory', true)).toEqual({ ok: false, message: 'Expected text, got boolean' })
    expect(received).toEqual([])
  })

  it('gives each half of an uncommitted change its diff, stages and unstages, and commits', async () => {
    const invoke = registeredHandlers()
    const diff = { ok: true, value: { kind: 'hunks', hunks: expect.any(Array) } }
    expect(await invoke(IpcChannel.GetWorkingTreeDiff, 'storefront', 'src/cart/CartDrawer.tsx', 'staged')).toEqual(diff)
    expect(await invoke(IpcChannel.GetWorkingTreeDiff, 'storefront', 'src/cart/CartDrawer.tsx', 'unstaged')).toEqual(diff)
    expect(await invoke(IpcChannel.Stage, 'storefront', ['src/styles/theme.css'])).toEqual({ ok: true, value: { message: 'Staged src/styles/theme.css' } })
    expect(await invoke(IpcChannel.Unstage, 'storefront', ['src/styles/theme.css'])).toEqual({
      ok: true,
      value: { message: 'Unstaged src/styles/theme.css' },
    })
    const hunk = ((await invoke(IpcChannel.GetWorkingTreeDiff, 'storefront', 'src/cart/CartDrawer.tsx', 'unstaged')) as { value: { hunks: unknown[] } }).value.hunks[0]
    const run = { path: 'src/cart/CartDrawer.tsx', hunk, run: { start: 3, end: 5 } }
    expect(await invoke(IpcChannel.StageRun, 'storefront', run)).toEqual({ ok: true, value: { message: 'Staged a block of src/cart/CartDrawer.tsx' } })
    expect(await invoke(IpcChannel.UnstageRun, 'storefront', run)).toEqual({
      ok: false,
      message: 'src/cart/CartDrawer.tsx has changed since its diff was shown: look at it again',
    })
    expect(await invoke(IpcChannel.GetCommitIdentity, 'storefront')).toEqual({ ok: true, value: { ready: false, name: '', email: '' } })
    expect(await invoke(IpcChannel.SetCommitIdentity, 'storefront', { name: 'Ada', email: 'ada@example.com' })).toMatchObject({ ok: true })
    expect(await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix the cart', branch: 'develop' })).toMatchObject({
      ok: true,
      value: { message: expect.stringContaining('to develop: Fix the cart') },
    })
    const preview = (await invoke(IpcChannel.PreviewAmend, 'storefront')) as { ok: true; value: { hash: string } }
    expect(preview).toMatchObject({ ok: true, value: { message: 'Fix the cart', onRemote: [] } })
    expect(await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix the cart again', branch: 'develop', amend: preview.value.hash })).toMatchObject({
      ok: true,
      value: { message: expect.stringContaining('on develop, now') },
    })
    expect(await invoke(IpcChannel.PreviewAmend, 7)).toEqual({ ok: false, message: 'Expected text, got number' })
  })

  it('passes the source only well-formed paths, halves, runs, identities and commits, rebuilt from their checked fields', async () => {
    const received: unknown[][] = []
    const source = new MockGitDataSource()
    const record = async (...args: unknown[]) => (received.push(args), { message: 'done' })
    source.getWorkingTreeDiff = async (...args: unknown[]) => (received.push(args), { kind: 'hunks', hunks: [] })
    source.stage = record
    source.unstage = record
    source.stageRun = record
    source.unstageRun = record
    source.setCommitIdentity = record
    source.commit = record
    const invoke = registeredHandlers(source)
    const notAList = { ok: false, message: 'Expected a list of text' }
    expect(await invoke(IpcChannel.GetWorkingTreeDiff, 'storefront', 'a.txt')).toEqual({ ok: false, message: 'Expected "staged" or "unstaged"' })
    expect(await invoke(IpcChannel.GetWorkingTreeDiff, 'storefront', 'a.txt', 'both')).toEqual({ ok: false, message: 'Expected "staged" or "unstaged"' })
    expect(await invoke(IpcChannel.Stage, 'storefront', 'a.txt')).toEqual(notAList)
    expect(await invoke(IpcChannel.Unstage, 'storefront', { 0: 'a.txt' })).toEqual(notAList)
    expect(await invoke(IpcChannel.Stage, 'storefront', ['a.txt', 7])).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.Unstage, 7, ['a.txt'])).toEqual({ ok: false, message: 'Expected text, got number' })
    const hunk = { oldStart: 3, newStart: 4, context: 'main()', lines: [' a', '-b', '+c'] }
    const notARun = { ok: false, message: 'Expected a run of lines: { path, hunk, run }' }
    const notANumber = { ok: false, message: 'Expected a whole number, 0 or more' }
    expect(await invoke(IpcChannel.StageRun, 'storefront', null)).toEqual(notARun)
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk, run: 'all' })).toEqual(notARun)
    expect(await invoke(IpcChannel.UnstageRun, 'storefront', { path: 'a.txt', run: { start: 1, end: 3 } })).toEqual(notARun)
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 7, hunk, run: { start: 1, end: 3 } })).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk: { ...hunk, lines: ' a' }, run: { start: 1, end: 3 } })).toEqual({
      ok: false,
      message: 'Expected a hunk’s lines',
    })
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk: { ...hunk, lines: [' a', 2] }, run: { start: 1, end: 3 } })).toEqual({
      ok: false,
      message: 'Expected text, got number',
    })
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk: { ...hunk, oldStart: -1 }, run: { start: 1, end: 3 } })).toEqual(notANumber)
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk: { ...hunk, newStart: '4' }, run: { start: 1, end: 3 } })).toEqual(notANumber)
    expect(await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk, run: { start: 1.5, end: 3 } })).toEqual(notANumber)
    expect(await invoke(IpcChannel.UnstageRun, 'storefront', { path: 'a.txt', hunk: { ...hunk, context: null }, run: { start: 1, end: 3 } })).toEqual({
      ok: false,
      message: 'Expected text, got object',
    })
    expect(await invoke(IpcChannel.GetCommitIdentity, null)).toEqual({ ok: false, message: 'Expected text, got object' })
    expect(await invoke(IpcChannel.SetCommitIdentity, 'storefront', 'Ada')).toEqual({ ok: false, message: 'Expected a name and an email: { name, email }' })
    expect(await invoke(IpcChannel.SetCommitIdentity, 'storefront', { name: 'Ada' })).toEqual({ ok: false, message: 'Expected text, got undefined' })
    expect(await invoke(IpcChannel.Commit, 'storefront', null)).toEqual({ ok: false, message: 'Expected a commit: { message, branch, amend? }' })
    expect(await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix', branch: 1 })).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix', branch: 'develop', amend: ['a1b2'] })).toEqual({
      ok: false,
      message: 'Expected text, got object',
    })
    // Its presence alone makes the commit an amend, so it must be a hash, never empty or anything git could read otherwise.
    for (const amend of ['', 'HEAD', '--no-verify', 'a1b2c3d~1']) {
      expect(await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix', branch: 'develop', amend })).toEqual({
        ok: false,
        message: `Not a commit hash: ${amend}`,
      })
    }
    expect(received).toEqual([])

    await invoke(IpcChannel.GetWorkingTreeDiff, 'storefront', 'a.txt', 'staged')
    await invoke(IpcChannel.Stage, 'storefront', ['a.txt', 'b/'])
    await invoke(IpcChannel.Unstage, 'storefront', [])
    await invoke(IpcChannel.StageRun, 'storefront', { path: 'a.txt', hunk: { ...hunk, extra: 1 }, run: { start: 1, end: 3, all: true }, more: 2 })
    await invoke(IpcChannel.UnstageRun, 'storefront', { path: 'a.txt', hunk, run: { start: 0, end: 1 } })
    await invoke(IpcChannel.SetCommitIdentity, 'storefront', { name: 'Ada', email: 'ada@example.com', extra: true })
    await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix', branch: 'develop', noVerify: true })
    await invoke(IpcChannel.Commit, 'storefront', { message: 'Fix', branch: 'develop', amend: 'a1b2c3d', noVerify: true })
    expect(received).toEqual([
      ['storefront', 'a.txt', 'staged'],
      ['storefront', ['a.txt', 'b/']],
      ['storefront', []],
      ['storefront', { path: 'a.txt', hunk, run: { start: 1, end: 3 } }],
      ['storefront', { path: 'a.txt', hunk, run: { start: 0, end: 1 } }],
      ['storefront', { name: 'Ada', email: 'ada@example.com' }],
      ['storefront', { message: 'Fix', branch: 'develop' }],
      ['storefront', { message: 'Fix', branch: 'develop', amend: 'a1b2c3d' }],
    ])
  })

  it('validates stash requests and stash refs before they reach the data source', async () => {
    const received: unknown[][] = []
    const record = (...args: unknown[]) => (received.push(args), Promise.resolve({ message: 'ok' }))
    const source = {
      ...new MockGitDataSource(),
      getStashes: (...args: unknown[]) => (received.push(['getStashes', ...args]), Promise.resolve([])),
      getStashFiles: (...args: unknown[]) => (received.push(['getStashFiles', ...args]), Promise.resolve([])),
      getStashFileDiff: (...args: unknown[]) => (received.push(['getStashFileDiff', ...args]), Promise.resolve([])),
      createStash: (...args: unknown[]) => record('createStash', ...args),
      previewStash: (...args: unknown[]) => record('previewStash', ...args),
      getStashConflicts: (...args: unknown[]) => record('getStashConflicts', ...args),
      applyStash: (...args: unknown[]) => record('applyStash', ...args),
      popStash: (...args: unknown[]) => record('popStash', ...args),
      dropStash: (...args: unknown[]) => record('dropStash', ...args),
    } as unknown as GitDataSource
    const invoke = registeredHandlers(source)

    expect(await invoke(IpcChannel.GetStashes, 7)).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.GetStashFiles, 'storefront', null)).toEqual({ ok: false, message: 'Expected a stash: { index, hash }' })
    expect(await invoke(IpcChannel.GetStashFiles, 'storefront', { index: -1, hash: 'a1b2c3d' })).toEqual({ ok: false, message: 'Expected a whole number, 0 or more' })
    expect(await invoke(IpcChannel.GetStashFiles, 'storefront', { index: 0, hash: 'not-a-hash' })).toEqual({ ok: false, message: 'Not a commit hash: not-a-hash' })
    expect(await invoke(IpcChannel.GetStashFileDiff, 'storefront', { index: 0, hash: 'a1b2c3d' }, 5)).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.CreateStash, 'storefront', null)).toEqual({ ok: false, message: 'Expected a stash request: { message, includeUntracked: boolean }' })
    expect(await invoke(IpcChannel.CreateStash, 'storefront', { message: 1, includeUntracked: true })).toEqual({ ok: false, message: 'Expected text, got number' })
    expect(await invoke(IpcChannel.CreateStash, 'storefront', { message: 'WIP', includeUntracked: 'yes' })).toEqual({ ok: false, message: 'Expected a stash request: { message, includeUntracked: boolean }' })
    expect(await invoke(IpcChannel.ApplyStash, 'storefront', 'stash@{0}')).toEqual({ ok: false, message: 'Expected a stash: { index, hash }' })
    expect(await invoke(IpcChannel.PopStash, 'storefront', { index: 0, hash: '' })).toEqual({ ok: false, message: 'Not a commit hash: ' })
    expect(await invoke(IpcChannel.DropStash, 'storefront', { index: 1.5, hash: 'a1b2c3d' })).toEqual({ ok: false, message: 'Expected a whole number, 0 or more' })
    expect(await invoke(IpcChannel.PreviewStash, 'storefront', undefined)).toEqual({ ok: false, message: 'Expected a stash: { index, hash }' })
    const stash = { index: 0, hash: 'a1b2c3d' }
    expect(await invoke(IpcChannel.GetStashConflicts, 'storefront', stash, '--all')).toEqual({ ok: false, message: 'Not a commit hash: --all' })
    for (const channel of [IpcChannel.ApplyStash, IpcChannel.PopStash]) {
      const refusalOf = async (resolved: unknown) => ((await invoke(channel, 'storefront', stash, resolved)) as { message: string }).message
      expect(await refusalOf(null)).toBe('Expected a stash’s resolved files: { onto, files }')
      expect(await refusalOf({ onto: 'HEAD', files: [] })).toBe('Not a commit hash: HEAD')
      expect(await refusalOf({ onto: 'f00d123' })).toBe('Expected a list of resolved files: [{ path, text }]')
      expect(await refusalOf({ onto: 'f00d123', files: [{ path: 'a.ts', text: 1 }] })).toBe('Expected text, got number')
    }
    expect(received).toEqual([])

    const ref = { index: 0, hash: 'a1b2c3d', extra: true }
    const resolved = { onto: 'f00d123', files: [{ path: 'a.ts', text: 'both', extra: 1 }], extra: 1 }
    await invoke(IpcChannel.GetStashes, 'storefront')
    await invoke(IpcChannel.GetStashFiles, 'storefront', ref)
    await invoke(IpcChannel.GetStashFileDiff, 'storefront', ref, 'src/a.ts')
    await invoke(IpcChannel.CreateStash, 'storefront', { message: 'WIP', includeUntracked: false, extra: 1 })
    await invoke(IpcChannel.ApplyStash, 'storefront', ref)
    await invoke(IpcChannel.PopStash, 'storefront', ref)
    await invoke(IpcChannel.PreviewStash, 'storefront', ref)
    await invoke(IpcChannel.GetStashConflicts, 'storefront', ref, 'f00d123')
    await invoke(IpcChannel.ApplyStash, 'storefront', ref, resolved)
    await invoke(IpcChannel.PopStash, 'storefront', ref, resolved)
    await invoke(IpcChannel.DropStash, 'storefront', ref)
    expect(received).toEqual([
      ['getStashes', 'storefront'],
      ['getStashFiles', 'storefront', { index: 0, hash: 'a1b2c3d' }],
      ['getStashFileDiff', 'storefront', { index: 0, hash: 'a1b2c3d' }, 'src/a.ts'],
      ['createStash', 'storefront', { message: 'WIP', includeUntracked: false }],
      ['applyStash', 'storefront', { index: 0, hash: 'a1b2c3d' }, undefined],
      ['popStash', 'storefront', { index: 0, hash: 'a1b2c3d' }, undefined],
      ['previewStash', 'storefront', { index: 0, hash: 'a1b2c3d' }],
      ['getStashConflicts', 'storefront', { index: 0, hash: 'a1b2c3d' }, 'f00d123'],
      ['applyStash', 'storefront', { index: 0, hash: 'a1b2c3d' }, { onto: 'f00d123', files: [{ path: 'a.ts', text: 'both' }] }],
      ['popStash', 'storefront', { index: 0, hash: 'a1b2c3d' }, { onto: 'f00d123', files: [{ path: 'a.ts', text: 'both' }] }],
      ['dropStash', 'storefront', { index: 0, hash: 'a1b2c3d' }],
    ])
  })
})
