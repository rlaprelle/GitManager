// @vitest-environment node
import { execFile } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IpcChannel, IpcEvent } from '../../shared/channels'
import { GitCliDataSource } from '../git/GitCliDataSource'
import { type AppLike, startApp } from '../startApp'
import { fakeUpdater, fakeWindowClass } from './fakeElectron'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const FILES = {
  preloadPath: join('out', 'preload', 'index.cjs'),
  rendererHtmlPath: join('out', 'renderer', 'desktop.html'),
  icon: join('build', 'icon.ico'),
}

const PICKER_CANCELLED = { canceled: true, filePaths: [] as string[] }

let root: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'git-manager-start-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** Stands in for Electron. The test decides when it is ready, and then plays the page and the user. */
function fakeElectron({ isPackaged = false, isFirstCopy = true } = {}) {
  const paths = { appData: join(root, 'appData'), userData: join(root, 'installed-app-data') }
  const appEvents = new EventEmitter()
  let finishStarting!: () => void
  const ready = new Promise<void>((resolve) => {
    finishStarting = resolve
  })
  const app = {
    isPackaged,
    getPath: (name: 'appData' | 'userData') => paths[name],
    setPath: vi.fn((name: 'userData', path: string) => {
      paths[name] = path
    }),
    setAppUserModelId: vi.fn<(id: string) => void>(),
    getVersion: () => '9.8.7',
    whenReady: () => ready,
    on: (event: string, listener: (event: { preventDefault(): void }) => void) => appEvents.on(event, listener),
    requestSingleInstanceLock: vi.fn(() => isFirstCopy),
    quit: vi.fn<() => void>(),
  } satisfies AppLike
  const handlers = new Map<string, Handler>()
  const BrowserWindow = fakeWindowClass()
  const electron = {
    app,
    BrowserWindow,
    Menu: { setApplicationMenu: vi.fn<(menu: null) => void>() },
    dialog: { showOpenDialog: vi.fn(async (..._args: unknown[]) => PICKER_CANCELLED) },
    ipcMain: { handle: (channel: string, listener: Handler) => void handlers.set(channel, listener) },
    shell: { trashItem: vi.fn(async (_path: string) => {}) },
  }
  return {
    electron,
    handlers,
    /** Where the app's data is now: Electron's own folder, unless the app moved it. */
    dataFolder: () => paths.userData,
    /** Electron finishes starting; the app has done what it does then by the time this resolves. */
    async becomeReady(): Promise<void> {
      finishStarting()
      await ready
    },
    /** The page calls main, as the preload script would. */
    invoke: (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args),
    closeLastWindow: () => appEvents.emit('window-all-closed'),
    /** Electron is about to end the app; answers whether the app held it back. */
    aboutToQuit: () => {
      const event = { preventDefault: vi.fn() }
      appEvents.emit('will-quit', event)
      return event.preventDefault.mock.calls.length > 0
    },
    /** Another copy of the app was started, and found this one running. */
    startAnotherCopy: () => appEvents.emit('second-instance'),
  }
}

type FakeElectron = ReturnType<typeof fakeElectron>

/** Starts the app on a fake Electron; `autoUpdater` records whether the app asked for the updater. */
function start(fake: FakeElectron, env: NodeJS.ProcessEnv = {}) {
  const updater = fakeUpdater()
  const autoUpdater = vi.fn(() => updater)
  startApp(fake.electron, { env, files: FILES, autoUpdater })
  return { updater, autoUpdater }
}

async function startAndBecomeReady(fake: FakeElectron, env: NodeJS.ProcessEnv = {}) {
  const started = start(fake, env)
  await fake.becomeReady()
  return started
}

/** Saves a repository list the way an earlier run would have left it. */
async function saveRepositoryList(folder: string, repositories: { id: string; path: string }[]): Promise<void> {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'repositories.json'), JSON.stringify({ version: 1, repositories }))
}

describe('startApp, before Electron is ready', () => {
  it('moves an unpackaged run’s data out of the installed app’s folder', () => {
    const fake = fakeElectron()
    start(fake)
    expect(fake.electron.app.setPath).toHaveBeenCalledWith('userData', join(root, 'appData', 'git-manager-dev'))
  })

  it('leaves the installed app’s data where Electron keeps it', () => {
    const fake = fakeElectron({ isPackaged: true })
    start(fake, { GIT_MANAGER_USER_DATA: join(root, 'elsewhere') })
    expect(fake.electron.app.setPath).not.toHaveBeenCalled()
  })

  it('takes the installer’s app id, so the taskbar and the installer’s shortcuts mean the same app', async () => {
    const builderConfig = await readFile(fileURLToPath(new URL('../../../electron-builder.yml', import.meta.url)), 'utf8')
    const installerAppId = /^appId: (\S+)$/m.exec(builderConfig)?.[1]
    const fake = fakeElectron()
    start(fake)
    expect(installerAppId).toBeTruthy()
    expect(fake.electron.app.setAppUserModelId).toHaveBeenCalledWith(installerAppId)
  })

  it('removes Electron’s menu, whose shortcuts reload the window and open DevTools, unless the run has developer tools', () => {
    const installed = fakeElectron({ isPackaged: true })
    start(installed)
    expect(installed.electron.Menu.setApplicationMenu).toHaveBeenCalledWith(null)

    const development = fakeElectron()
    start(development)
    expect(development.electron.Menu.setApplicationMenu).not.toHaveBeenCalled()

    const withoutTools = fakeElectron()
    start(withoutTools, { GIT_MANAGER_NO_DEV_TOOLS: '1' })
    expect(withoutTools.electron.Menu.setApplicationMenu).toHaveBeenCalledWith(null)
  })

  it('opens no window and answers no call yet', () => {
    const fake = fakeElectron()
    start(fake)
    expect(fake.electron.BrowserWindow.getAllWindows()).toEqual([])
    expect(fake.handlers.size).toBe(0)
  })
})

describe('startApp, once Electron is ready', () => {
  it('answers every call the page can make, and opens one window', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    expect([...fake.handlers.keys()].sort()).toEqual(Object.values(IpcChannel).sort())
    expect(fake.electron.BrowserWindow.getAllWindows()).toHaveLength(1)
    expect(await fake.invoke(IpcChannel.GetAppVersion)).toEqual({ ok: true, value: '9.8.7' })
    // Asked of this computer's git, the only host there is.
    expect(await fake.invoke(IpcChannel.GetGitStatus)).toMatchObject({ ok: true, value: { state: 'ready' } })
  })

  it('opens the window on the built page, with the preload script and the icon', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    const [window] = fake.electron.BrowserWindow.getAllWindows()
    expect(window!.options).toMatchObject({ icon: FILES.icon, webPreferences: { preload: FILES.preloadPath, devTools: true } })
    expect(window!.loadFile).toHaveBeenCalledWith(FILES.rendererHtmlPath)
  })

  it('shows the window once it can paint, unless the run is told to keep it off screen', async () => {
    const shown = fakeElectron()
    await startAndBecomeReady(shown)
    const [window] = shown.electron.BrowserWindow.getAllWindows()
    window!.becomeReadyToShow()
    expect(window!.show).toHaveBeenCalledTimes(1)

    const hidden = fakeElectron()
    await startAndBecomeReady(hidden, { GIT_MANAGER_HIDDEN_WINDOW: '1' })
    const [offScreen] = hidden.electron.BrowserWindow.getAllWindows()
    offScreen!.becomeReadyToShow()
    expect(offScreen!.show).not.toHaveBeenCalled()
  })

  it('opens the dev server’s page in a dev run, and has no DevTools in a run told to go without', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake, { ELECTRON_RENDERER_URL: 'http://localhost:5173', GIT_MANAGER_NO_DEV_TOOLS: '1' })
    const [window] = fake.electron.BrowserWindow.getAllWindows()
    expect(window!.loadURL).toHaveBeenCalledWith('http://localhost:5173/desktop.html')
    expect(window!.options.webPreferences?.devTools).toBe(false)
  })

  it('keeps the list of repositories in repositories.json in the run’s data folder', async () => {
    const fake = fakeElectron()
    const testData = join(root, 'one-test')
    const gone = join(root, 'deleted-repository')
    await saveRepositoryList(testData, [{ id: 'gone', path: gone }])
    await startAndBecomeReady(fake, { GIT_MANAGER_USER_DATA: testData })

    expect(fake.dataFolder()).toBe(testData)
    expect(await fake.invoke(IpcChannel.ListRepositories)).toMatchObject({
      ok: true,
      value: [{ id: 'gone', name: 'deleted-repository', path: gone, problem: 'Folder not found' }],
    })
    await fake.invoke(IpcChannel.RemoveRepository, 'gone')
    expect(JSON.parse(await readFile(join(testData, 'repositories.json'), 'utf8'))).toEqual({ version: 1, repositories: [] })
  })

  it('asks the user for a folder over the app window when the page adds a repository', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    const [window] = fake.electron.BrowserWindow.getAllWindows()

    expect(await fake.invoke(IpcChannel.AddRepository)).toEqual({ ok: true, value: { repository: null, listed: [], message: '' } })
    expect(fake.electron.dialog.showOpenDialog).toHaveBeenCalledWith(window, {
      title: 'Choose a repository, or a folder of repositories',
      properties: ['openDirectory', 'createDirectory'],
    })
  })

  it('puts an untracked file the page discards in Electron’s Recycle Bin, and nowhere else', async () => {
    const fake = fakeElectron()
    const repo = join(root, 'repository')
    const draft = join(repo, 'draft.txt')
    await mkdir(repo)
    await promisify(execFile)('git', ['init', '--quiet', repo])
    await writeFile(draft, 'mine')
    await saveRepositoryList(join(root, 'data'), [{ id: 'repo', path: repo }])
    await startAndBecomeReady(fake, { GIT_MANAGER_USER_DATA: join(root, 'data') })

    expect(await fake.invoke(IpcChannel.Discard, 'repo', ['draft.txt'])).toEqual({ ok: true, value: { message: 'Discarded draft.txt' } })
    expect(fake.electron.shell.trashItem.mock.calls).toEqual([[draft]])
    // This Recycle Bin does nothing, so the file would be gone only if the app had removed it itself.
    expect(await readFile(draft, 'utf8')).toBe('mine')
  })

  it('asks the user for a file over the app window when the page compares one from disk', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    const [window] = fake.electron.BrowserWindow.getAllWindows()

    expect(await fake.invoke(IpcChannel.ChooseCompareFile)).toEqual({ ok: true, value: null })
    expect(fake.electron.dialog.showOpenDialog).toHaveBeenCalledWith(window, {
      title: 'Choose a file to compare',
      properties: ['openFile'],
    })
  })

  it('never checks for updates in an unpackaged run, which has nothing to update and must not restart', async () => {
    const fake = fakeElectron()
    const { autoUpdater } = await startAndBecomeReady(fake)
    expect(autoUpdater).not.toHaveBeenCalled()
    expect(await fake.invoke(IpcChannel.GetReadyUpdate)).toEqual({ ok: true, value: null })
    expect(await fake.invoke(IpcChannel.InstallUpdate)).toEqual({ ok: false, message: 'Only the installed app updates itself' })
  })

  it('checks for updates in the installed app, and tells the window when one has downloaded', async () => {
    const fake = fakeElectron({ isPackaged: true })
    const { updater } = await startAndBecomeReady(fake)
    const [window] = fake.electron.BrowserWindow.getAllWindows()
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)

    updater.emit('update-downloaded', { version: '9.9.0' })
    expect(window!.webContents.send).toHaveBeenCalledWith(IpcEvent.UpdateReady, '9.9.0')
    expect(await fake.invoke(IpcChannel.GetReadyUpdate)).toEqual({ ok: true, value: '9.9.0' })
  })
})

describe('startApp, when a copy of the app is already running', () => {
  it('asks which copy it is once its data folder is set: the folder is what two copies would share', () => {
    const fake = fakeElectron()
    let folderWhenAsked = ''
    fake.electron.app.requestSingleInstanceLock.mockImplementation(() => {
      folderWhenAsked = fake.dataFolder()
      return true
    })
    start(fake)
    expect(folderWhenAsked).toBe(join(root, 'appData', 'git-manager-dev'))
  })

  it('quits, opening no window, answering no call and looking for no update', async () => {
    const fake = fakeElectron({ isPackaged: true, isFirstCopy: false })
    const { autoUpdater } = await startAndBecomeReady(fake)
    expect(fake.electron.app.quit).toHaveBeenCalledTimes(1)
    expect(fake.electron.BrowserWindow.getAllWindows()).toEqual([])
    expect(fake.handlers.size).toBe(0)
    expect(autoUpdater).not.toHaveBeenCalled()
  })

  it('brings the running copy’s window to the front, opening no other', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    const [window] = fake.electron.BrowserWindow.getAllWindows()
    window!.becomeReadyToShow()
    fake.startAnotherCopy()
    expect(window!.focus).toHaveBeenCalledTimes(1)
    expect(window!.restore).not.toHaveBeenCalled()
    expect(fake.electron.BrowserWindow.getAllWindows()).toHaveLength(1)
  })

  it('restores the running copy’s window first when it was minimised', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    const [window] = fake.electron.BrowserWindow.getAllWindows()
    window!.minimized = true
    fake.startAnotherCopy()
    expect(window!.restore).toHaveBeenCalledTimes(1)
    expect(window!.focus).toHaveBeenCalledTimes(1)
    expect(window!.restore.mock.invocationCallOrder[0]).toBeLessThan(window!.focus.mock.invocationCallOrder[0]!)
  })

  it('leaves a window that is never shown off screen', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake, { GIT_MANAGER_HIDDEN_WINDOW: '1' })
    const [window] = fake.electron.BrowserWindow.getAllWindows()
    window!.minimized = true
    fake.startAnotherCopy()
    expect(window!.restore).not.toHaveBeenCalled()
    expect(window!.focus).not.toHaveBeenCalled()
  })

  it('has nothing to bring to the front before its own window is open', () => {
    const fake = fakeElectron()
    start(fake)
    expect(() => fake.startAnotherCopy()).not.toThrow()
  })
})

describe('startApp, when the app is about to end', () => {
  afterEach(() => vi.restoreAllMocks())

  it('lets it, when every repository isn’t being fetched', async () => {
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    expect(fake.aboutToQuit()).toBe(false)
  })

  it('first stops fetching every repository, so that git doesn’t go on without it', async () => {
    const fetchingAll = vi.spyOn(GitCliDataSource.prototype, 'isFetchingAll', 'get').mockReturnValue(true)
    let stopped = () => {}
    const cancel = vi.spyOn(GitCliDataSource.prototype, 'cancelFetchAll').mockReturnValue(new Promise((resolve) => (stopped = resolve)))
    const fake = fakeElectron()
    await startAndBecomeReady(fake)
    expect(fake.aboutToQuit()).toBe(true)
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(fake.electron.app.quit).not.toHaveBeenCalled()

    fetchingAll.mockReturnValue(false)
    stopped()
    await vi.waitFor(() => expect(fake.electron.app.quit).toHaveBeenCalledTimes(1))
    expect(fake.aboutToQuit()).toBe(false)
  })
})

describe('startApp, when the last window closes', () => {
  it('quits', () => {
    const fake = fakeElectron()
    start(fake)
    expect(fake.electron.app.quit).not.toHaveBeenCalled()
    fake.closeLastWindow()
    expect(fake.electron.app.quit).toHaveBeenCalledTimes(1)
  })
})
