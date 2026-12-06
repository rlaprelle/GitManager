// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { type StartProgram, stopProcessTree } from '../processTree'

/** A process as stopProcessTree sees it; `kill` only records that it was asked. */
function fakeProcess(state: { pid?: number; exitCode?: number | null; signalCode?: NodeJS.Signals | null } = {}) {
  return {
    pid: 'pid' in state ? state.pid : 4242,
    exitCode: state.exitCode ?? null,
    signalCode: state.signalCode ?? null,
    kill: vi.fn(() => true),
  }
}

const OTHER_PLATFORMS: NodeJS.Platform[] = ['linux', 'darwin']

describe('stopProcessTree', () => {
  it('on Windows ends the process and everything it started, by force, with taskkill', () => {
    const child = fakeProcess()
    const start = vi.fn<StartProgram>()
    stopProcessTree(child, 'win32', start)
    expect(start).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledWith('taskkill', ['/pid', '4242', '/T', '/F'])
    expect(child.kill).not.toHaveBeenCalled()
  })

  it.each(OTHER_PLATFORMS)('on %s kills the process itself, and starts no other program', (platform) => {
    const child = fakeProcess()
    const start = vi.fn<StartProgram>()
    stopProcessTree(child, platform, start)
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(start).not.toHaveBeenCalled()
  })

  // Once a process has ended, Windows may give its ID to another program, which taskkill would then end.
  it.each<NodeJS.Platform>(['win32', ...OTHER_PLATFORMS])('on %s leaves alone a process that never started, or has ended', (platform) => {
    const neverStarted = fakeProcess({ pid: undefined })
    const ended = fakeProcess({ exitCode: 0 })
    const failed = fakeProcess({ exitCode: 128 })
    const killed = fakeProcess({ signalCode: 'SIGTERM' })
    const start = vi.fn<StartProgram>()
    for (const child of [neverStarted, ended, failed, killed]) {
      stopProcessTree(child, platform, start)
      expect(child.kill).not.toHaveBeenCalled()
    }
    expect(start).not.toHaveBeenCalled()
  })
})
