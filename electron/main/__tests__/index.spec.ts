// @vitest-environment node
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The entry itself: Electron and the updater are replaced, and startApp only records what it is handed.
const mocks = vi.hoisted(() => {
  const electron = { app: {}, BrowserWindow: class {}, Menu: {}, dialog: {}, ipcMain: {}, shell: {} }
  const updater = { made: 0 }
  return {
    electron,
    updater,
    startApp: vi.fn(),
    // Like electron-updater: the real autoUpdater is made when first read, and reads app-update.yml then.
    electronUpdater: {
      get autoUpdater() {
        updater.made++
        return updater
      },
    },
  }
})

vi.mock('electron', () => mocks.electron)
vi.mock('electron-updater', () => ({ default: mocks.electronUpdater }))
vi.mock('../startApp', () => ({ startApp: mocks.startApp }))

const MAIN_FOLDER = fileURLToPath(new URL('..', import.meta.url))

afterEach(() => {
  vi.resetModules()
  mocks.startApp.mockClear()
  mocks.updater.made = 0
})

async function startedWith() {
  await import('../index')
  expect(mocks.startApp).toHaveBeenCalledTimes(1)
  const [electron, options] = mocks.startApp.mock.calls[0] as [typeof mocks.electron, import('../startApp').StartOptions]
  return { electron, options }
}

describe('the main process’s entry', () => {
  it('starts the app on the real Electron and the process’s own environment', async () => {
    const { electron, options } = await startedWith()
    expect(electron).toEqual(mocks.electron)
    expect(electron.app).toBe(mocks.electron.app)
    expect(options.env).toBe(process.env)
  })

  it('finds the preload script and the page where the build puts them: out/preload/index.cjs and out/renderer/desktop.html', async () => {
    const { options } = await startedWith()
    // Once built this file is out/main/index.js, so "beside the main folder" is out/.
    expect(relative(MAIN_FOLDER, options.files.preloadPath)).toBe(join('..', 'preload', 'index.cjs'))
    expect(relative(MAIN_FOLDER, options.files.rendererHtmlPath)).toBe(join('..', 'renderer', 'desktop.html'))
  })

  it('gives the window the same icon the installer embeds', async () => {
    const { options } = await startedWith()
    expect(options.files.icon).toContain('build/icon.ico')
  })

  it('makes the updater only when startApp asks, which only the installed app does', async () => {
    const { options } = await startedWith()
    expect(mocks.updater.made).toBe(0)
    expect(options.autoUpdater()).toBe(mocks.updater)
    expect(mocks.updater.made).toBe(1)
  })
})
