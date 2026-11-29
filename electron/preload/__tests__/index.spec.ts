// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import type { GitManagerBridge } from '../../../src/types/bridge'
import { IpcChannel } from '../../shared/channels'

// The preload entry itself: Electron is replaced, so what it exposes to the page can be inspected.
const mocks = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn<(name: string, api: unknown) => void>(),
  invoke: vi.fn<(channel: string, ...args: unknown[]) => Promise<unknown>>(),
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: mocks.exposeInMainWorld },
  ipcRenderer: { invoke: mocks.invoke, on: vi.fn(), removeListener: vi.fn() },
}))

describe('the preload script', () => {
  it('gives the page window.gitManager, and nothing else, joined to Electron’s IPC', async () => {
    await import('../index')
    expect(mocks.exposeInMainWorld).toHaveBeenCalledTimes(1)
    const [name, exposed] = mocks.exposeInMainWorld.mock.calls[0]!
    expect(name).toBe('gitManager')

    const bridge = exposed as GitManagerBridge
    expect(Object.keys(bridge).sort()).toEqual(['getAppVersion', 'getGitStatus', 'git', 'updates'])
    mocks.invoke.mockResolvedValue({ ok: true, value: '0.3.0' })
    expect(await bridge.getAppVersion()).toBe('0.3.0')
    expect(mocks.invoke).toHaveBeenCalledWith(IpcChannel.GetAppVersion)
  })
})
