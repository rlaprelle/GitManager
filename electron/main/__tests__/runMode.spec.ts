// @vitest-environment node
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runModeOf } from '../runMode'

const APP_DATA = join('users', 'me', 'appdata')

describe('runModeOf', () => {
  it('the installed app has no developer tools, loads its built page, keeps Electron’s data folder and updates itself', () => {
    expect(runModeOf(true, {}, APP_DATA)).toEqual({
      developerTools: false,
      rendererUrl: null,
      userDataFolder: null,
      updatesItself: true,
      windowShown: true,
    })
  })

  it('the installed app takes nothing from the environment: no other page, no other data folder, no tools', () => {
    const environment = {
      ELECTRON_RENDERER_URL: 'http://localhost:5173',
      GIT_MANAGER_USER_DATA: join('somewhere', 'else'),
      GIT_MANAGER_NO_DEV_TOOLS: '0',
      GIT_MANAGER_HIDDEN_WINDOW: '1',
    }
    expect(runModeOf(true, environment, APP_DATA)).toEqual(runModeOf(true, {}, APP_DATA))
  })

  it('an unpackaged run keeps developer tools and its own data folder beside the installed app’s, and never updates itself', () => {
    expect(runModeOf(false, {}, APP_DATA)).toEqual({
      developerTools: true,
      rendererUrl: null,
      userDataFolder: join(APP_DATA, 'git-manager-dev'),
      updatesItself: false,
      windowShown: true,
    })
  })

  it('GIT_MANAGER_NO_DEV_TOOLS=1 takes the developer tools away from an unpackaged run; nothing else does', () => {
    expect(runModeOf(false, { GIT_MANAGER_NO_DEV_TOOLS: '1' }, APP_DATA).developerTools).toBe(false)
    for (const other of ['0', '', 'true', 'yes']) {
      expect(runModeOf(false, { GIT_MANAGER_NO_DEV_TOOLS: other }, APP_DATA).developerTools, other).toBe(true)
    }
  })

  it('GIT_MANAGER_HIDDEN_WINDOW=1 keeps an unpackaged run’s window off screen; nothing else does', () => {
    expect(runModeOf(false, { GIT_MANAGER_HIDDEN_WINDOW: '1' }, APP_DATA).windowShown).toBe(false)
    for (const other of ['0', '', 'true', 'yes']) {
      expect(runModeOf(false, { GIT_MANAGER_HIDDEN_WINDOW: other }, APP_DATA).windowShown, other).toBe(true)
    }
  })

  it('a dev run loads desktop.html from electron-vite’s dev server', () => {
    expect(runModeOf(false, { ELECTRON_RENDERER_URL: 'http://localhost:5173' }, APP_DATA).rendererUrl).toBe(
      'http://localhost:5173/desktop.html',
    )
    expect(runModeOf(false, { ELECTRON_RENDERER_URL: 'http://localhost:5173/' }, APP_DATA).rendererUrl).toBe(
      'http://localhost:5173/desktop.html',
    )
    expect(runModeOf(false, { ELECTRON_RENDERER_URL: '' }, APP_DATA).rendererUrl).toBeNull()
  })

  it('a test run keeps its data in the folder GIT_MANAGER_USER_DATA names', () => {
    const folder = join('temp', 'one-test')
    expect(runModeOf(false, { GIT_MANAGER_USER_DATA: folder }, APP_DATA).userDataFolder).toBe(folder)
  })
})
