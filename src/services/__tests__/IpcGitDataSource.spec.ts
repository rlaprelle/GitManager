import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import type { GitBridge } from '@/types/bridge'
import type { CloneProgress, FetchAllStep, FoundRepository, StagingGroup, StashRef } from '@/types/git'
import type { GitDataSource } from '../GitDataSource'
import { IpcGitDataSource } from '../IpcGitDataSource'
import { MockGitDataSource } from '../MockGitDataSource'

/** A search as main answers it: with everything it found, besides telling of it on the way. */
async function allFound(source: GitDataSource, tell: (found: FoundRepository[]) => void) {
  const all: FoundRepository[] = []
  const result = await source.findRepositories((found) => {
    all.push(...found)
    tell(found)
  })
  return { ...result, found: all }
}

/** A bridge that records each call and answers from the mock, as main would from real git. */
function recordingBridge() {
  const calls: unknown[][] = []
  const mock = new MockGitDataSource(undefined, 0)
  const progressListeners = new Set<(progress: CloneProgress) => void>()
  const foundListeners = new Set<(found: FoundRepository[]) => void>()
  const stepListeners = new Set<(step: FetchAllStep) => void>()
  const bridge: GitBridge = {
    listRepositories: (...args) => (calls.push(['listRepositories', ...args]), mock.listRepositories()),
    getBranches: (...args) => (calls.push(['getBranches', ...args]), mock.getBranches(...args)),
    getHistory: (...args) => (calls.push(['getHistory', ...args]), mock.getHistory(...args)),
    locateCommit: (...args) => (calls.push(['locateCommit', ...args]), mock.locateCommit(...args)),
    getCommitDetails: (...args) => (calls.push(['getCommitDetails', ...args]), mock.getCommitDetails(...args)),
    getCommitFiles: (...args) => (calls.push(['getCommitFiles', ...args]), mock.getCommitFiles(...args)),
    getFileDiff: (...args) => (calls.push(['getFileDiff', ...args]), mock.getFileDiff(...args)),
    getWorkingTreeFiles: (...args) => (calls.push(['getWorkingTreeFiles', ...args]), mock.getWorkingTreeFiles(...args)),
    getWorkingTreeDiff: (...args) => (calls.push(['getWorkingTreeDiff', ...args]), mock.getWorkingTreeDiff(...args)),
    stage: (...args) => (calls.push(['stage', ...args]), mock.stage(...args)),
    unstage: (...args) => (calls.push(['unstage', ...args]), mock.unstage(...args)),
    stageRun: (...args) => (calls.push(['stageRun', ...args]), mock.stageRun(...args)),
    unstageRun: (...args) => (calls.push(['unstageRun', ...args]), mock.unstageRun(...args)),
    discard: (...args) => (calls.push(['discard', ...args]), mock.discard(...args)),
    discardRun: (...args) => (calls.push(['discardRun', ...args]), mock.discardRun(...args)),
    getStashes: (...args) => (calls.push(['getStashes', ...args]), mock.getStashes(...args)),
    getStashFiles: (...args) => (calls.push(['getStashFiles', ...args]), mock.getStashFiles(...args)),
    getStashFileDiff: (...args) => (calls.push(['getStashFileDiff', ...args]), mock.getStashFileDiff(...args)),
    createStash: (...args) => (calls.push(['createStash', ...args]), mock.createStash(...args)),
    previewStash: (...args) => (calls.push(['previewStash', ...args]), mock.previewStash(...args)),
    getStashConflicts: (...args) => (calls.push(['getStashConflicts', ...args]), mock.getStashConflicts(...args)),
    applyStash: (...args) => (calls.push(['applyStash', ...args]), mock.applyStash(...args)),
    popStash: (...args) => (calls.push(['popStash', ...args]), mock.popStash(...args)),
    dropStash: (...args) => (calls.push(['dropStash', ...args]), mock.dropStash(...args)),
    getCommitIdentity: (...args) => (calls.push(['getCommitIdentity', ...args]), mock.getCommitIdentity(...args)),
    setCommitIdentity: (...args) => (calls.push(['setCommitIdentity', ...args]), mock.setCommitIdentity(...args)),
    commit: (...args) => (calls.push(['commit', ...args]), mock.commit(...args)),
    previewAmend: (...args) => (calls.push(['previewAmend', ...args]), mock.previewAmend(...args)),
    compareFiles: (...args) => (calls.push(['compareFiles', ...args]), mock.compareFiles(...args)),
    chooseCompareFile: (...args) => (calls.push(['chooseCompareFile', ...args]), mock.chooseCompareFile()),
    listBranchFiles: (...args) => (calls.push(['listBranchFiles', ...args]), mock.listBranchFiles(...args)),
    addRepository: (...args) => (calls.push(['addRepository', ...args]), mock.addRepository()),
    // As main does: what is found travels separately, to whoever is listening.
    findRepositories: (...args) => (
      calls.push(['findRepositories', ...args]),
      allFound(mock, (found) => foundListeners.forEach((listener) => listener(found)))
    ),
    onRepositoriesFound: (listener) => {
      foundListeners.add(listener)
      return () => foundListeners.delete(listener)
    },
    stopFinding: (...args) => (calls.push(['stopFinding', ...args]), mock.stopFinding()),
    addFoundRepositories: (...args) => (calls.push(['addFoundRepositories', ...args]), mock.addFoundRepositories(...args)),
    removeRepository: (...args) => (calls.push(['removeRepository', ...args]), mock.removeRepository(...args)),
    chooseCloneFolder: (...args) => (calls.push(['chooseCloneFolder', ...args]), mock.chooseCloneFolder()),
    // As main does: progress travels separately, to whoever is listening.
    cloneRepository: (...args) => (
      calls.push(['cloneRepository', ...args]),
      mock.cloneRepository(args[0], (progress) => progressListeners.forEach((listener) => listener(progress)))
    ),
    cancelClone: (...args) => (calls.push(['cancelClone', ...args]), mock.cancelClone()),
    onCloneProgress: (listener) => {
      progressListeners.add(listener)
      return () => progressListeners.delete(listener)
    },
    checkout: (...args) => (calls.push(['checkout', ...args]), mock.checkout(...args)),
    createBranch: (...args) => (calls.push(['createBranch', ...args]), mock.createBranch(...args)),
    previewDelete: (...args) => (calls.push(['previewDelete', ...args]), mock.previewDelete(...args)),
    deleteBranch: (...args) => (calls.push(['deleteBranch', ...args]), mock.deleteBranch(...args)),
    fetch: (...args) => (calls.push(['fetch', ...args]), mock.fetch(...args)),
    fetchAll: (...args) => (calls.push(['fetchAll', ...args]), mock.fetchAll((step) => stepListeners.forEach((listener) => listener(step)))),
    onFetchAllStep: (listener) => {
      stepListeners.add(listener)
      return () => stepListeners.delete(listener)
    },
    cancelFetchAll: (...args) => (calls.push(['cancelFetchAll', ...args]), mock.cancelFetchAll()),
    pull: (...args) => (calls.push(['pull', ...args]), mock.pull(...args)),
    push: (...args) => (calls.push(['push', ...args]), mock.push(...args)),
    getUnfinishedOperation: (...args) => (calls.push(['getUnfinishedOperation', ...args]), mock.getUnfinishedOperation(...args)),
    previewMerge: (...args) => (calls.push(['previewMerge', ...args]), mock.previewMerge(...args)),
    getMergeConflicts: (...args) => (calls.push(['getMergeConflicts', ...args]), mock.getMergeConflicts(...args)),
    merge: (...args) => (calls.push(['merge', ...args]), mock.merge(...args)),
  }
  return { bridge, calls, progressListeners, foundListeners, stepListeners }
}

describe('IpcGitDataSource merging', () => {
  it('sends plain copies of what the composable keeps in reactive state, which IPC couldn’t clone', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const preview = reactive(await source.previewMerge('inventory', 'main'))
    await source.getMergeConflicts('inventory', preview)
    await source.merge('inventory', preview, reactive(preview.conflicts.map((path) => ({ path, text: 'x\n' }))))

    const request = { branch: 'main', into: preview.into, ours: preview.ours, theirs: preview.theirs }
    const [conflicts, merge] = [calls[1]!, calls[2]!]
    expect(conflicts).toEqual(['getMergeConflicts', 'inventory', request])
    expect(merge.slice(0, 3)).toEqual(['merge', 'inventory', request])
    // structuredClone is what IPC does to arguments: it throws on a Vue proxy.
    expect(() => structuredClone(conflicts)).not.toThrow()
    expect(() => structuredClone(merge)).not.toThrow()
  })
})

describe('IpcGitDataSource creating a branch', () => {
  it('sends a plain copy of each kind of start, which IPC could clone', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const { commits } = await source.getHistory('inventory', 1)
    const hash = commits[0]!.hash
    await source.createBranch('inventory', reactive({ name: 'a', start: { kind: 'local' as const, name: 'main' }, checkout: false }))
    await source.createBranch(
      'inventory',
      reactive({ name: 'b', start: { kind: 'remote' as const, name: 'origin/release/2.4' }, checkout: false }),
    )
    await source.createBranch('inventory', reactive({ name: 'c', start: { kind: 'commit' as const, hash }, checkout: true }))
    expect(calls.slice(1)).toEqual([
      ['createBranch', 'inventory', { name: 'a', start: { kind: 'local', name: 'main' }, checkout: false }],
      ['createBranch', 'inventory', { name: 'b', start: { kind: 'remote', name: 'origin/release/2.4' }, checkout: false }],
      ['createBranch', 'inventory', { name: 'c', start: { kind: 'commit', hash }, checkout: true }],
    ])
    // structuredClone is what IPC does to arguments: it throws on a Vue proxy.
    expect(() => structuredClone(calls)).not.toThrow()
  })
})

describe('IpcGitDataSource staging and committing', () => {
  it('forwards each call, sending plain copies of what the composable keeps in reactive state, which IPC couldn’t clone', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const identity = { name: 'Ada Lovelace', email: 'ada@example.com' }
    expect(await source.stage('storefront', reactive(['src/styles/theme.css', '.env.example']))).toEqual({ message: 'Staged 2 files' })
    expect(await source.unstage('storefront', reactive(['.env.example']))).toEqual({ message: 'Unstaged .env.example' })
    expect(await source.getCommitIdentity('storefront')).toEqual({ ready: false, name: '', email: '' })
    await source.setCommitIdentity('storefront', reactive({ ...identity }))
    const { message } = await source.commit('storefront', reactive({ message: 'Theme the cart', branch: 'develop' }))
    expect(message).toContain('to develop: Theme the cart')
    const { hash } = await source.previewAmend('storefront')
    const amended = await source.commit('storefront', reactive({ message: 'Theme the whole cart', branch: 'develop', amend: hash }))
    expect(amended.message).toContain('on develop, now')
    expect(calls).toEqual([
      ['stage', 'storefront', ['src/styles/theme.css', '.env.example']],
      ['unstage', 'storefront', ['.env.example']],
      ['getCommitIdentity', 'storefront'],
      ['setCommitIdentity', 'storefront', identity],
      ['commit', 'storefront', { message: 'Theme the cart', branch: 'develop' }],
      ['previewAmend', 'storefront'],
      ['commit', 'storefront', { message: 'Theme the whole cart', branch: 'develop', amend: hash }],
    ])
    // structuredClone is what IPC does to arguments: it throws on a Vue proxy.
    expect(() => structuredClone(calls)).not.toThrow()
  })

  it('sends a run as a plain copy of the hunk on screen, which the composable keeps in a ref', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const path = 'src/cart/CartDrawer.tsx'
    const hunkOf = async (group: StagingGroup) => {
      const diff = await source.getWorkingTreeDiff('storefront', path, group)
      return diff.kind === 'hunks' ? diff.hunks[0]! : expect.unreachable(`${path} has no lines`)
    }
    // The first run not staged: the line that takes `remove` from useCart. The first staged: EmptyCart's import.
    const notStaged = await hunkOf('unstaged')
    expect(await source.stageRun('storefront', reactive({ path, hunk: notStaged, run: { start: 3, end: 5 } }))).toEqual({
      message: `Staged a block of ${path}`,
    })
    const staged = await hunkOf('staged')
    expect(await source.unstageRun('storefront', { path, hunk: reactive(staged), run: reactive({ start: 1, end: 2 }) })).toEqual({
      message: `Unstaged a block of ${path}`,
    })
    expect(calls.slice(-4)).toEqual([
      ['getWorkingTreeDiff', 'storefront', path, 'unstaged'],
      ['stageRun', 'storefront', { path, hunk: notStaged, run: { start: 3, end: 5 } }],
      ['getWorkingTreeDiff', 'storefront', path, 'staged'],
      ['unstageRun', 'storefront', { path, hunk: staged, run: { start: 1, end: 2 } }],
    ])
    expect(() => structuredClone(calls)).not.toThrow()
  })

  it('sends discard paths and discard runs as plain copies', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const path = 'src/cart/CartDrawer.tsx'
    const diff = await source.getWorkingTreeDiff('storefront', path, 'unstaged')
    const hunk = diff.kind === 'hunks' ? diff.hunks[0]! : expect.unreachable(`${path} has no lines`)
    expect(await source.discardRun('storefront', reactive({ path, hunk, run: { start: 3, end: 5 } }))).toEqual({
      message: `Discarded a block of ${path}`,
    })
    expect(await source.discard('storefront', reactive(['.env.example']))).toEqual({ message: 'Discarded .env.example' })
    expect(calls.slice(-2)).toEqual([
      ['discardRun', 'storefront', { path, hunk, run: { start: 3, end: 5 } }],
      ['discard', 'storefront', ['.env.example']],
    ])
    expect(() => structuredClone(calls)).not.toThrow()
  })

  it('sends stash requests and refs as plain copies', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const before = await source.getStashes('storefront')
    expect(before.length).toBeGreaterThan(0)
    const first = reactive({ index: before[0]!.index, hash: before[0]!.hash })
    const files = await source.getStashFiles('storefront', first)
    await source.getStashFileDiff('storefront', first, files[0]!.path)
    await source.createStash('storefront', reactive({ message: 'Pause checkout work', includeUntracked: true }))
    const after = await source.getStashes('storefront')
    const newest = reactive({ index: after[0]!.index, hash: after[0]!.hash })
    await source.applyStash('storefront', newest)
    await source.dropStash('storefront', newest)
    await source.popStash('storefront', reactive({ index: 0, hash: before[0]!.hash }))
    expect(() => structuredClone(calls)).not.toThrow()
  })

  it('previews a stash that conflicts, reads its files, and sends what they were resolved to as plain copies', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    // Its changes to the cart drawer clash with what this branch did to it.
    await source.checkout('storefront', { local: 'feature/cart-redesign' }, { stash: 'keep' })
    const { index, hash } = (await source.getStashes('storefront'))[0]!
    const stash = reactive({ index, hash })
    const { onto, conflicts } = await source.previewStash('storefront', stash)
    const files = await source.getStashConflicts('storefront', stash, onto)
    expect(files.map((file) => file.path)).toEqual(conflicts)
    const resolved = { onto, files: [{ path: conflicts[0]!, text: 'settled\n' }] }
    await source.applyStash('storefront', stash, reactive(structuredClone(resolved)))
    await source.discard('storefront', (await source.getWorkingTreeFiles('storefront')).filter((change) => change.kind !== 'submodule').map((change) => change.path))
    await source.popStash('storefront', stash, reactive(structuredClone(resolved)))
    expect(calls.filter(([name]) => /Stash(Conflicts)?$/.test(name as string))).toEqual([
      ['previewStash', 'storefront', { index, hash }],
      ['getStashConflicts', 'storefront', { index, hash }, onto],
      ['applyStash', 'storefront', { index, hash }, resolved],
      ['popStash', 'storefront', { index, hash }, resolved],
    ])
    expect(() => structuredClone(calls)).not.toThrow()
  })
})

describe('IpcGitDataSource deleting a branch', () => {
  it('sends plain copies of what the composable keeps in reactive state, which IPC couldn’t clone', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const branch = reactive({ kind: 'remote' as const, name: 'origin/release/2.4' })
    const { tipHash } = await source.previewDelete('inventory', branch)
    const result = await source.deleteBranch('inventory', reactive({ branch, tipHash }))
    expect(result).toEqual({ message: 'Deleted origin/release/2.4 (was e5d9a72)' })
    expect(calls).toEqual([
      ['previewDelete', 'inventory', { kind: 'remote', name: 'origin/release/2.4' }],
      ['deleteBranch', 'inventory', { branch: { kind: 'remote', name: 'origin/release/2.4' }, tipHash: 'e5d9a72' }],
    ])
    expect(() => structuredClone(calls)).not.toThrow()
  })
})

describe('IpcGitDataSource', () => {
  it('forwards every call, with its arguments, to the bridge', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    await source.listRepositories()
    await source.getBranches('inventory')
    await source.getHistory('inventory', 5)
    await source.locateCommit('inventory', '9f3a1c2', 100)
    await source.getCommitDetails('inventory', '9f3a1c2')
    await source.getCommitFiles('inventory', '9f3a1c2')
    await source.getFileDiff('inventory', '9f3a1c2', 'src/main/resources/application.yml')
    await source.getWorkingTreeFiles('inventory')
    await source.getWorkingTreeDiff('storefront', '.env.example', 'unstaged')
    await source.compareFiles(
      reactive({ kind: 'repository' as const, repoId: 'inventory', branch: null, path: 'a.yml' }),
      { kind: 'repository', repoId: 'inventory', branch: 'main', path: 'pom.xml' },
    )
    await source.chooseCompareFile()
    await source.listBranchFiles('inventory', 'main')
    await source.addRepository()
    await source.stopFinding()
    await source.removeRepository('pricing')
    await source.chooseCloneFolder()
    await source.cloneRepository({ url: 'https://host/tools.git', name: 'tools' })
    await source.cancelClone()
    await source.checkout('inventory', { remote: 'origin/release/2.4' }, { leaveCommits: true, stash: 'keep' })
    await source.fetch('inventory')
    await source.pull('inventory', 'release/2.4')
    await source.pull('inventory', 'release/2.4', reactive({ stash: 'carry' as const }))
    await source.push('inventory', 'release/2.4')
    await source.getUnfinishedOperation('inventory')
    expect(calls).toEqual([
      ['listRepositories'],
      ['getBranches', 'inventory'],
      ['getHistory', 'inventory', 5],
      ['locateCommit', 'inventory', '9f3a1c2', 100],
      ['getCommitDetails', 'inventory', '9f3a1c2'],
      ['getCommitFiles', 'inventory', '9f3a1c2'],
      ['getFileDiff', 'inventory', '9f3a1c2', 'src/main/resources/application.yml'],
      ['getWorkingTreeFiles', 'inventory'],
      ['getWorkingTreeDiff', 'storefront', '.env.example', 'unstaged'],
      [
        'compareFiles',
        { kind: 'repository', repoId: 'inventory', branch: null, path: 'a.yml' },
        { kind: 'repository', repoId: 'inventory', branch: 'main', path: 'pom.xml' },
      ],
      ['chooseCompareFile'],
      ['listBranchFiles', 'inventory', 'main'],
      ['addRepository'],
      ['stopFinding'],
      ['removeRepository', 'pricing'],
      ['chooseCloneFolder'],
      ['cloneRepository', { url: 'https://host/tools.git', name: 'tools' }],
      ['cancelClone'],
      ['checkout', 'inventory', { remote: 'origin/release/2.4' }, { leaveCommits: true, stash: 'keep' }],
      ['fetch', 'inventory'],
      ['pull', 'inventory', 'release/2.4'],
      ['pull', 'inventory', 'release/2.4', { stash: 'carry' }],
      ['push', 'inventory', 'release/2.4'],
      ['getUnfinishedOperation', 'inventory'],
    ])
  })

  it('answers with what the bridge answered', async () => {
    const { bridge } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    expect(await source.getUnfinishedOperation('inventory')).toBeNull()
    expect((await source.listRepositories()).map((repo) => repo.id)).toContain('inventory')
    await expect(source.getUnfinishedOperation('no-such-repo')).rejects.toThrow('Unknown repository: no-such-repo')
  })

  it('sends a picked file by its id alone, as a plain copy', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const picked = reactive({ kind: 'file' as const, fileId: 'picked-1' })
    const working = { kind: 'repository' as const, repoId: 'inventory', branch: null, path: 'a.yml' }
    // The mock behind this bridge has no picked files, so it refuses; what crossed the bridge is the point.
    await expect(source.compareFiles(picked, working)).rejects.toThrow('no longer chosen')
    expect(calls).toEqual([['compareFiles', { kind: 'file', fileId: 'picked-1' }, working]])
    expect(() => structuredClone(calls[0])).not.toThrow()
  })

  it('hands a clone’s progress events to its caller, and stops listening when the clone ends', async () => {
    const { bridge, calls, progressListeners } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    await source.chooseCloneFolder()
    const heard: CloneProgress[] = []
    const result = await source.cloneRepository(reactive({ url: 'https://host/tools.git', name: 'tools' }), (progress) =>
      heard.push(progress),
    )
    expect(result.repository?.name).toBe('tools')
    expect(heard.at(-1)).toEqual({ phase: 'Resolving deltas', percent: 100 })
    expect(progressListeners.size).toBe(0)
    expect(() => structuredClone(calls.at(-1))).not.toThrow()

    await expect(source.cloneRepository({ url: 'https://host/tools.git', name: 'tools' }, () => {})).rejects.toThrow(
      'already exists',
    )
    expect(progressListeners.size).toBe(0)
  })

  it('tells its caller each step of fetching every repository, and stops listening when it ends', async () => {
    const { bridge, calls, stepListeners } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    const steps: FetchAllStep[] = []
    const { ended } = await source.fetchAll((step) => steps.push(step))
    expect(steps.flatMap((step) => (step.kind === 'ended' ? [step.repository] : []))).toEqual(ended)
    expect(steps[0]!.kind).toBe('waiting')
    expect(stepListeners.size).toBe(0)

    await source.cancelFetchAll()
    expect(calls).toEqual([['fetchAll'], ['cancelFetchAll']])
  })

  it('tells of a repository whose last step didn’t arrive before the answer', async () => {
    const { bridge, stepListeners } = recordingBridge()
    const listed = await new MockGitDataSource(undefined, 0).listRepositories()
    const [first, second] = ['inventory', 'buildtools'].map((id) => listed.find((repo) => repo.id === id)!)
    const worktrees = listed.filter(({ worktreeOf }) => worktreeOf === 'buildtools')
    expect(worktrees).not.toHaveLength(0)
    bridge.fetchAll = async () => {
      stepListeners.forEach((listener) => listener({ kind: 'ended', repository: first!, worktrees: [] }))
      return { cancelled: false, total: 2, ended: [first!, second!], worktrees, partlyFetched: [] }
    }
    const steps: FetchAllStep[] = []
    await new IpcGitDataSource(bridge).fetchAll((step) => steps.push(step))
    expect(steps).toEqual([
      { kind: 'ended', repository: first, worktrees: [] },
      { kind: 'ended', repository: second, worktrees },
    ])
  })

  it('hands what a search finds to its caller, stops listening when the search ends, and adds by plain ids', async () => {
    const { bridge, calls, foundListeners } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    await expect(source.findRepositories(() => {})).rejects.toThrow('Choose a folder')
    expect(foundListeners.size).toBe(0)

    await source.addRepository()
    const found: FoundRepository[] = []
    expect(await source.findRepositories((some) => found.push(...some))).toEqual({ unreadable: 0 })
    expect(found.map((repo) => repo.name)).toContain('billing-service')
    expect(foundListeners.size).toBe(0)

    const ids = reactive(found.filter((repo) => !repo.listed).map((repo) => repo.id))
    expect(await source.addFoundRepositories(ids)).toHaveLength(ids.length)
    expect(calls.at(-1)).toEqual(['addFoundRepositories', [...ids]])
    expect(() => structuredClone(calls.at(-1))).not.toThrow()
  })

  it('hands over, once, what a search found in events that came after its answer, as Electron may deliver them', async () => {
    const { bridge, foundListeners } = recordingBridge()
    const found = ['api', 'tools', 'web'].map((name): FoundRepository => ({ id: name, name, path: name, inside: '', listed: false, worktreeOf: null }))
    bridge.findRepositories = async () => {
      foundListeners.forEach((listener) => listener([found[0]!]))
      return { unreadable: 0, found }
    }
    const heard: FoundRepository[] = []
    expect(await new IpcGitDataSource(bridge).findRepositories((some) => heard.push(...some))).toEqual({ unreadable: 0 })
    expect(heard).toEqual(found)
  })

  it('sends plain copies over IPC, even of Vue reactive objects, which IPC can’t clone', async () => {
    const { bridge, calls } = recordingBridge()
    const source = new IpcGitDataSource(bridge)
    await source.checkout('inventory', reactive({ local: 'main' }), reactive({ leaveCommits: true }))
    await source.checkout('inventory', reactive({ remote: 'origin/release/2.4' }))
    for (const [, , target, options] of calls) {
      // Electron's IPC clones its arguments the way structuredClone does, which throws on a proxy.
      expect(() => structuredClone([target, options])).not.toThrow()
    }
    expect(calls.map((call) => call.slice(2))).toEqual([
      [{ local: 'main' }, { leaveCommits: true }],
      [{ remote: 'origin/release/2.4' }, {}],
    ])
  })
})
