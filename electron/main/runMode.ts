import { join } from 'node:path'

/** Where an unpackaged run keeps its data, under the user's appData, unless the environment names a folder. */
const UNPACKAGED_DATA_FOLDER = 'git-manager-dev'

/**
 * How this run of the app differs from the installed one. Decided once, at start-up, from whether the
 * app is packaged and from its environment; unpackaged runs are `dev:app` and the e2e suite.
 */
export interface RunMode {
  /**
   * Whether the window keeps Electron's default menu and DevTools. Only unpackaged runs do: the
   * menu's shortcuts reload the window (Ctrl+R, losing the app's state mid-operation) and open
   * DevTools (Ctrl+Shift+I, a console inside the app). GIT_MANAGER_NO_DEV_TOOLS=1 gives an unpackaged
   * run the packaged behaviour, so the e2e suite can check it; it can only take the tools away, never add them.
   */
  developerTools: boolean
  /** The app's page on electron-vite's dev server, or null for the built page. A packaged build never trusts the environment for this. */
  rendererUrl: string | null
  /**
   * A data folder of this run's own, so dev and test runs never touch the installed app's repository
   * list; tests point it at a temporary folder with GIT_MANAGER_USER_DATA. Null keeps Electron's own.
   */
  userDataFolder: string | null
  /** Only the installed app updates itself: dev and test runs have no app-update.yml, and must never restart. */
  updatesItself: boolean
  /**
   * Whether the window comes on screen once it can paint. GIT_MANAGER_HIDDEN_WINDOW=1 keeps an unpackaged
   * run's window off screen for its whole life, for the desktop acceptance tests: no window comes and goes
   * on the developer's screen, takes the focus, or catches what they type. A packaged app always shows it.
   */
  windowShown: boolean
}

/** The page the renderer loads, in the dev server (ELECTRON_RENDERER_URL, set by `electron-vite dev`) and in the build. */
const RENDERER_PAGE = 'desktop.html'

export function runModeOf(isPackaged: boolean, env: NodeJS.ProcessEnv, appDataFolder: string): RunMode {
  if (isPackaged) return { developerTools: false, rendererUrl: null, userDataFolder: null, updatesItself: true, windowShown: true }
  const devServerUrl = env['ELECTRON_RENDERER_URL']
  return {
    developerTools: env['GIT_MANAGER_NO_DEV_TOOLS'] !== '1',
    rendererUrl: devServerUrl ? new URL(RENDERER_PAGE, devServerUrl).href : null,
    userDataFolder: env['GIT_MANAGER_USER_DATA'] ?? join(appDataFolder, UNPACKAGED_DATA_FOLDER),
    updatesItself: false,
    windowShown: env['GIT_MANAGER_HIDDEN_WINDOW'] !== '1',
  }
}
