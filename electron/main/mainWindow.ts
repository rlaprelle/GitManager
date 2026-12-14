import type { BrowserWindowConstructorOptions } from 'electron'

// Same as --color-gm-window, so no white flash before the renderer paints.
const WINDOW_BACKGROUND = '#0e1015'

// Window sizes are the web page's, not the outer frame's (useContentSize).
const START_WIDTH = 1440
const START_HEIGHT = 900
// The smallest size the layout fits without scrolling. Change together with min-h-[640px] on the
// root of App.vue and GitRequired.vue, and both e2e suites, which check there's no page scroll here.
const MIN_WIDTH = 1024
const MIN_HEIGHT = 640
/** What Electron keeps the window's size and place under, in the data folder: a window without a name has none kept. */
const WINDOW_NAME = 'main'

/** The parts of a BrowserWindow the app uses, so the window can be tested without Electron. */
export interface WindowLike {
  once(event: 'ready-to-show', listener: () => void): unknown
  show(): void
  isMinimized(): boolean
  restore(): void
  focus(): void
  loadURL(url: string): Promise<unknown>
  loadFile(path: string): Promise<unknown>
  webContents: WebContentsLike
}

export interface WebContentsLike {
  setWindowOpenHandler(handler: () => { action: 'deny' }): void
  on(event: 'will-navigate', listener: (event: { preventDefault(): void }) => void): unknown
  send(channel: string, ...args: unknown[]): void
}

/** The part of the BrowserWindow class the app uses: making its window, and finding it again. */
export interface WindowClass<Window extends WindowLike> {
  new (options: BrowserWindowConstructorOptions): Window
  getAllWindows(): Window[]
}

/** Files of the built app the window needs, as paths on disk. */
export interface MainWindowFiles {
  /** The preload script; it must be the CommonJS bundle (a sandboxed window can't load an ES module). */
  preloadPath: string
  /** The built page, loaded unless this run uses the dev server. */
  rendererHtmlPath: string
  /** The packaged exe embeds the same icon; this covers dev mode, where the exe is electron.exe. */
  icon: string
}

export interface MainWindowSettings extends MainWindowFiles {
  /** See RunMode.developerTools. */
  developerTools: boolean
  /** See RunMode.rendererUrl. */
  rendererUrl: string | null
  /** See RunMode.windowShown. */
  shown: boolean
}

/** How the app's one window is made. The security settings are the e2e suite's to check too: don't relax them. */
export function mainWindowOptions(settings: MainWindowSettings): BrowserWindowConstructorOptions {
  return {
    title: 'Git Manager',
    name: WINDOW_NAME,
    // Opens where it was closed, at the size it had, maximised if it was. One closed while minimised
    // comes back at its normal size, and one left on a screen that has gone, on one that is there.
    windowStatePersistence: true,
    useContentSize: true,
    width: START_WIDTH,
    height: START_HEIGHT,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    backgroundColor: WINDOW_BACKGROUND,
    autoHideMenuBar: true,
    icon: settings.icon,
    webPreferences: {
      preload: settings.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: settings.developerTools,
    },
  }
}

/** Opens the app's window: hidden until it can paint (or for good, when it isn't to be shown), showing only the app's own page. */
export function openMainWindow<Window extends WindowLike>(BrowserWindow: WindowClass<Window>, settings: MainWindowSettings): Window {
  const window = new BrowserWindow(mainWindowOptions(settings))
  if (settings.shown) window.once('ready-to-show', () => window.show())
  keepNavigationInside(window)
  loadRenderer(window, settings)
  return window
}

/** Puts the window in front of the user, wherever they left it. */
export function bringToFront(window: WindowLike): void {
  if (window.isMinimized()) window.restore()
  window.focus()
}

// The window only ever shows our own UI: no in-app navigation, no pop-ups.
function keepNavigationInside(window: WindowLike): void {
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
}

function loadRenderer(window: WindowLike, settings: MainWindowSettings): void {
  if (settings.rendererUrl !== null) {
    void window.loadURL(settings.rendererUrl)
    return
  }
  void window.loadFile(settings.rendererHtmlPath)
}
