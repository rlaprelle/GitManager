import { EventEmitter } from 'node:events'
import type { BrowserWindowConstructorOptions } from 'electron'
import { vi } from 'vitest'
import type { WebContentsLike, WindowLike } from '../mainWindow'
import type { UpdaterLike } from '../updates'

// Stand-ins for the parts of Electron the main process uses, shared by its specs.

/** A window's page: remembers what main set up for it, and lets a test act as the page. */
export class FakeWebContents implements WebContentsLike {
  private readonly listeners = new EventEmitter()

  /** What the window answers when its page asks to open another window; null until main sets it. */
  answerToWindowOpen: (() => { action: 'deny' }) | null = null

  readonly send = vi.fn<(channel: string, ...args: unknown[]) => void>()

  setWindowOpenHandler(handler: () => { action: 'deny' }): void {
    this.answerToWindowOpen = handler
  }

  on(event: 'will-navigate', listener: (event: { preventDefault(): void }) => void): this {
    this.listeners.on(event, listener)
    return this
  }

  /** The page tries to go somewhere else; answers whether the window stopped it. */
  tryToNavigate(): boolean {
    const event = { preventDefault: vi.fn() }
    this.listeners.emit('will-navigate', event)
    return event.preventDefault.mock.calls.length > 0
  }
}

export interface FakeWindow extends WindowLike {
  readonly options: BrowserWindowConstructorOptions
  readonly webContents: FakeWebContents
  readonly show: ReturnType<typeof vi.fn<() => void>>
  readonly restore: ReturnType<typeof vi.fn<() => void>>
  readonly focus: ReturnType<typeof vi.fn<() => void>>
  /** What the window answers when asked whether the user has minimised it; a test sets it. */
  minimized: boolean
  readonly loadURL: ReturnType<typeof vi.fn<(url: string) => Promise<void>>>
  readonly loadFile: ReturnType<typeof vi.fn<(path: string) => Promise<void>>>
  /** Electron says the window has something to paint. */
  becomeReadyToShow(): void
}

/** A BrowserWindow class of its own for each test, so one test's windows are never another's. */
export function fakeWindowClass() {
  const opened: FakeWindow[] = []

  return class implements FakeWindow {
    static getAllWindows(): FakeWindow[] {
      return opened
    }

    private readonly listeners = new EventEmitter()
    readonly webContents = new FakeWebContents()
    readonly show = vi.fn<() => void>()
    readonly restore = vi.fn<() => void>()
    readonly focus = vi.fn<() => void>()
    minimized = false
    readonly isMinimized = () => this.minimized
    readonly loadURL = vi.fn<(url: string) => Promise<void>>(async () => {})
    readonly loadFile = vi.fn<(path: string) => Promise<void>>(async () => {})

    constructor(readonly options: BrowserWindowConstructorOptions) {
      opened.push(this)
    }

    once(event: 'ready-to-show', listener: () => void): this {
      this.listeners.once(event, listener)
      return this
    }

    becomeReadyToShow(): void {
      this.listeners.emit('ready-to-show')
    }
  }
}

/** Stands in for electron-updater's autoUpdater: checks are counted, events are emitted by the test. */
export function fakeUpdater(check: () => Promise<unknown> = async () => null) {
  const emitter = new EventEmitter()
  const updater = Object.assign(emitter, {
    autoDownload: false,
    autoInstallOnAppQuit: false,
    checkForUpdates: vi.fn(check),
    quitAndInstall: vi.fn(),
  })
  return updater as typeof updater & UpdaterLike
}
