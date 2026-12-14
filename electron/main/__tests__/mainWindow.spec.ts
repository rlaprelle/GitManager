// @vitest-environment node
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type MainWindowSettings, openMainWindow } from '../mainWindow'
import { fakeWindowClass } from './fakeElectron'

const SETTINGS: MainWindowSettings = {
  preloadPath: join('out', 'preload', 'index.cjs'),
  rendererHtmlPath: join('out', 'renderer', 'desktop.html'),
  icon: join('build', 'icon.ico'),
  developerTools: false,
  rendererUrl: null,
  shown: true,
}

function opened(settings: Partial<MainWindowSettings> = {}) {
  return openMainWindow(fakeWindowClass(), { ...SETTINGS, ...settings })
}

describe('openMainWindow', () => {
  it('opens at 1440×900 of page, and never smaller than 1024×640, the smallest the layout fits without scrolling', () => {
    expect(opened().options).toMatchObject({
      useContentSize: true,
      width: 1440,
      height: 900,
      minWidth: 1024,
      minHeight: 640,
    })
  })

  it('is remembered by Electron under a name of its own: its size, its place, and whether it is maximised', () => {
    // Electron keeps a window's state only for one that has a name. That it comes back is the desktop suite's to check.
    expect(opened().options).toMatchObject({ name: 'main', windowStatePersistence: true })
  })

  it('keeps the page away from Node and Electron: sandboxed, isolated, reaching main only through the preload script', () => {
    expect(opened().options.webPreferences).toMatchObject({
      preload: SETTINGS.preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    })
  })

  it('stays hidden, in the app’s own background colour, until it has something to paint', () => {
    const window = opened()
    expect(window.options).toMatchObject({ show: false, backgroundColor: '#0e1015' })
    expect(window.show).not.toHaveBeenCalled()
    window.becomeReadyToShow()
    expect(window.show).toHaveBeenCalledTimes(1)
  })

  it('never comes on screen when it isn’t to be shown, though it is made just the same', () => {
    const window = opened({ shown: false })
    window.becomeReadyToShow()
    expect(window.show).not.toHaveBeenCalled()
    expect(window.options).toEqual(opened().options)
    expect(window.loadFile).toHaveBeenCalledWith(SETTINGS.rendererHtmlPath)
  })

  it('is titled and badged as Git Manager, with the menu bar out of the way', () => {
    expect(opened().options).toMatchObject({ title: 'Git Manager', icon: SETTINGS.icon, autoHideMenuBar: true })
  })

  it('only ever shows the app’s own page: pop-ups are denied and navigation is stopped', () => {
    const { webContents } = opened()
    expect(webContents.answerToWindowOpen?.()).toEqual({ action: 'deny' })
    expect(webContents.tryToNavigate()).toBe(true)
  })

  it('loads the built page', () => {
    const window = opened()
    expect(window.loadFile).toHaveBeenCalledWith(SETTINGS.rendererHtmlPath)
    expect(window.loadURL).not.toHaveBeenCalled()
  })

  it('loads the dev server’s page instead when the run has one', () => {
    const window = opened({ rendererUrl: 'http://localhost:5173/desktop.html' })
    expect(window.loadURL).toHaveBeenCalledWith('http://localhost:5173/desktop.html')
    expect(window.loadFile).not.toHaveBeenCalled()
  })

  it('has DevTools only in a run that allows developer tools', () => {
    expect(opened({ developerTools: false }).options.webPreferences?.devTools).toBe(false)
    expect(opened({ developerTools: true }).options.webPreferences?.devTools).toBe(true)
  })
})
