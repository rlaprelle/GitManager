import { join } from 'node:path'
import { IpcEvent } from '../shared/channels'
import { gitParts } from './git/gitParts'
import { thisComputer } from './git/host/thisComputer'
import { GitCliDataSource } from './git/GitCliDataSource'
import { RepositoryLibrary } from './library/RepositoryLibrary'
import { checkGit } from './git/gitVersion'
import { type IpcRegistrar, registerIpcHandlers } from './ipc'
import { type MainWindowFiles, type WindowClass, type WindowLike, bringToFront, openMainWindow } from './mainWindow'
import { type OpenDialog, nativePickers } from './pickers'
import { RepositoryStore } from './repositoryStore'
import { runModeOf } from './runMode'
import { type UpdaterLike, startUpdateChecks } from './updates'

// Must match appId in electron-builder.yml so taskbar pinning and the
// installer's shortcuts refer to the same app.
export const APP_USER_MODEL_ID = 'com.echel.gitmanager'

/** The file in the data folder that keeps the user's list of repositories. */
const REPOSITORIES_FILE = 'repositories.json'

/** The parts of Electron's `app` that starting up uses. */
export interface AppLike {
  readonly isPackaged: boolean
  getPath(name: 'appData' | 'userData'): string
  setPath(name: 'userData', path: string): void
  setAppUserModelId(id: string): void
  getVersion(): string
  whenReady(): Promise<unknown>
  /** True for the first copy running on this data folder; every later one gets false, and the first hears 'second-instance'. */
  requestSingleInstanceLock(): boolean
  on(event: 'window-all-closed' | 'second-instance', listener: () => void): unknown
  on(event: 'will-quit', listener: (event: { preventDefault(): void }) => void): unknown
  quit(): void
}

/** The parts of Electron the app is built on, so starting up can be tested without Electron. */
export interface ElectronLike<Window extends WindowLike> {
  app: AppLike
  BrowserWindow: WindowClass<Window>
  Menu: { setApplicationMenu(menu: null): void }
  dialog: OpenDialog<Window>
  ipcMain: IpcRegistrar
  shell: { trashItem(path: string): Promise<void> }
}

export interface StartOptions {
  /** The process's environment: see RunMode for what it can change, and only in an unpackaged run. */
  env: NodeJS.ProcessEnv
  files: MainWindowFiles
  /** electron-updater's autoUpdater. Asked for only by the installed app: it reads app-update.yml when made. */
  autoUpdater: () => UpdaterLike
}

/**
 * Starts the desktop app: settles what kind of run this is, and once Electron is ready, connects
 * the window's IPC calls to git and opens the window. A copy started while another runs on the same
 * data folder quits instead, and the running one comes to the front: two would overwrite each
 * other's list and drafts.
 */
export function startApp<Window extends WindowLike>(electron: ElectronLike<Window>, options: StartOptions): void {
  const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = electron
  const mode = runModeOf(app.isPackaged, options.env, app.getPath('appData'))

  // First, as the lock belongs to the data folder: an unpackaged run and the installed app run side by side.
  if (mode.userDataFolder !== null) app.setPath('userData', mode.userDataFolder)
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on('second-instance', () => {
    const [window] = BrowserWindow.getAllWindows()
    if (window && mode.windowShown) bringToFront(window)
  })

  app.setAppUserModelId(APP_USER_MODEL_ID)
  // Before 'ready', or Electron builds the default menu first.
  if (!mode.developerTools) Menu.setApplicationMenu(null)

  void app.whenReady().then(() => {
    const repositories = new RepositoryStore(join(app.getPath('userData'), REPOSITORIES_FILE))
    const pickers = nativePickers(dialog, () => BrowserWindow.getAllWindows()[0])
    const trashItem = (path: string) => shell.trashItem(path)
    const thisMachine = thisComputer({ trashItem })
    const source = new GitCliDataSource(new RepositoryLibrary(repositories, pickers, () => thisMachine), gitParts())
    app.on('will-quit', (event) => {
      // What git has started (ssh, a sign-in window) would outlive the app: it ends once nothing runs any more.
      if (!source.isFetchingAll) return
      event.preventDefault()
      void source.cancelFetchAll().then(() => app.quit())
    })
    const tellWindowsUpdateIsReady = (version: string) => {
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IpcEvent.UpdateReady, version)
    }
    const updates = mode.updatesItself ? startUpdateChecks(options.autoUpdater(), tellWindowsUpdateIsReady) : null
    registerIpcHandlers(ipcMain, { source, appVersion: app.getVersion(), checkGit: () => checkGit(thisMachine), updates })
    openMainWindow(BrowserWindow, {
      ...options.files,
      developerTools: mode.developerTools,
      rendererUrl: mode.rendererUrl,
      shown: mode.windowShown,
    })
  })

  // Windows only: closing the last window ends the app.
  app.on('window-all-closed', () => app.quit())
}
