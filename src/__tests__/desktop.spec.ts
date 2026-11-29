import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppOptions } from '@/mountApp'
import { ALL_OPERATIONS } from '@/services/GitDataSource'
import { IpcGitDataSource } from '@/services/IpcGitDataSource'
import type { GitManagerBridge, GitStatus } from '@/types/bridge'

// The desktop entry (desktop.html). Mounting itself is mountApp's, tested in mountApp.spec.
const mounts = vi.hoisted(() => ({ mountApp: vi.fn(), mountGitRequired: vi.fn() }))
vi.mock('@/mountApp', () => mounts)

// An installed app must never fall back to the sample data: importing any of it from the desktop
// entry fails here, long before e2e-electron looks for it in the built bundle.
const NOT_FOR_THE_DESKTOP = 'the desktop entry must not import the sample data'
vi.mock('@/data/sampleRepositories', () => {
  throw new Error(NOT_FOR_THE_DESKTOP)
})
vi.mock('@/data/sampleDiffs', () => {
  throw new Error(NOT_FOR_THE_DESKTOP)
})
vi.mock('@/services/MockGitDataSource', () => {
  throw new Error(NOT_FOR_THE_DESKTOP)
})

type WindowWithBridge = typeof window & { gitManager?: GitManagerBridge }

/** What the preload script would have put on the window: here, only what the entry itself touches. */
function bridgeWithGit(status: GitStatus) {
  const listRepositories = vi.fn(async () => [])
  const bridge = {
    getAppVersion: async () => '0.3.0',
    getGitStatus: vi.fn(async () => status),
    git: { listRepositories },
    updates: { readyVersion: async () => null, onReady: () => () => {}, install: async () => {} },
  } as unknown as GitManagerBridge
  return { bridge, listRepositories }
}

/** Loads the desktop entry in a page whose preload script found `status`. */
async function startDesktopWith(status: GitStatus) {
  const preloaded = bridgeWithGit(status)
  ;(window as WindowWithBridge).gitManager = preloaded.bridge
  await import('../desktop')
  await flushPromises()
  return preloaded
}

afterEach(() => {
  vi.resetModules()
  mounts.mountApp.mockClear()
  mounts.mountGitRequired.mockClear()
  delete (window as WindowWithBridge).gitManager
})

describe('the desktop entry', () => {
  it('shows the app on the installed git, with every operation, the app’s updates and a file picker', async () => {
    const { bridge, listRepositories } = await startDesktopWith({ state: 'ready', version: '2.46.1' })
    expect(mounts.mountGitRequired).not.toHaveBeenCalled()
    expect(mounts.mountApp).toHaveBeenCalledTimes(1)

    const [options] = mounts.mountApp.mock.calls[0] as [AppOptions]
    expect(options.source).toBeInstanceOf(IpcGitDataSource)
    await options.source.listRepositories()
    expect(listRepositories).toHaveBeenCalledTimes(1)
    expect(options.operations).toEqual(ALL_OPERATIONS)
    expect(options.updates).toBe(bridge.updates)
    expect(options.canChooseFiles).toBe(true)
  })

  it('starts Compare with no paths filled in: the sample paths mean nothing in the user’s repositories', async () => {
    await startDesktopWith({ state: 'ready', version: '2.46.1' })
    const [options] = mounts.mountApp.mock.calls[0] as [AppOptions]
    expect(options.comparePaths).toEqual({ left: '', right: '' })
  })

  it.each<GitStatus>([
    { state: 'missing', minimum: '2.38' },
    { state: 'too-old', version: '2.30.0', minimum: '2.38' },
  ])('shows what is wrong with git, and no app, when git is $state', async (status) => {
    await startDesktopWith(status)
    expect(mounts.mountGitRequired).toHaveBeenCalledTimes(1)
    expect(mounts.mountGitRequired).toHaveBeenCalledWith(status)
    expect(mounts.mountApp).not.toHaveBeenCalled()
  })

  it('shows nothing until it knows whether git can be used', async () => {
    const { bridge } = bridgeWithGit({ state: 'ready', version: '2.46.1' })
    let answer!: (status: GitStatus) => void
    bridge.getGitStatus = () => new Promise<GitStatus>((resolve) => (answer = resolve))
    ;(window as WindowWithBridge).gitManager = bridge
    await import('../desktop')
    await flushPromises()
    expect(mounts.mountApp).not.toHaveBeenCalled()
    expect(mounts.mountGitRequired).not.toHaveBeenCalled()

    answer({ state: 'ready', version: '2.46.1' })
    await flushPromises()
    expect(mounts.mountApp).toHaveBeenCalledTimes(1)
  })
})
