import { readFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { fixtureGit } from '../electron/main/git/__tests__/fixtures'
import {
  contentSecurityPolicy,
  foreignResourceUrls,
  injectionAttempts,
  policyViolationsOnReload,
  primaryFontsLoaded,
} from '../e2e/support/pageChecks'
import type { GitManagerBridge } from '../src/types/bridge'
import {
  app,
  branchRow,
  diffViewer,
  fixtures,
  folderPickerChooses,
  launch,
  newDataFolder,
  open,
  packageVersion,
  relaunch,
  savedRepositoryPaths,
  sidebar,
  startAnotherCopy,
  status,
  useDesktopApp,
  userData,
  window,
} from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: the app itself: its window, the bridge, the content security policy, the menu, updates and missing
// git. The others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

test.describe('with git installed', () => {
  test.beforeEach(async () => {
    await launch()
    await expect(status()).toHaveText('Ready')
  })

  test('opens the window on the user’s repository and its uncommitted changes, above the newest commit', async () => {
    await expect(window).toHaveTitle('Git Manager')
    await expect(sidebar().getByRole('button', { name: /^sample/ })).toBeVisible()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    // The sample has README.md edited but not committed.
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
    await expect(diffViewer()).toContainText('+Uncommitted.')
    await expect(window.getByRole('option', { name: /Describe the sample/ })).toBeVisible()
  })

  test('started again while it runs, the new copy ends by itself and the running one hears of it', async () => {
    // Whether the window then comes to the front is startApp.spec's: this suite never shows one.
    await app!.evaluate(({ app: running }) => {
      const heard = globalThis as { copiesStarted?: number }
      heard.copiesStarted = 0
      running.on('second-instance', () => heard.copiesStarted!++)
    })
    expect(await startAnotherCopy()).toBe(0)
    expect(await app!.evaluate(() => (globalThis as { copiesStarted?: number }).copiesStarted)).toBe(1)
    expect(app!.windows()).toHaveLength(1)
    await expect(window.getByTestId('header-repo')).toHaveText('sample')
  })

  test('opens where and at the size it was closed', async () => {
    const bounds = () => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getBounds())
    // Sizes that fit on CI's small screen too, where a bigger window would be made to fit.
    await app!.evaluate(({ BrowserWindow, screen }) => {
      const { x, y } = screen.getPrimaryDisplay().workArea
      const [opened] = BrowserWindow.getAllWindows()
      opened!.setBounds({ x: x + 7, y: y + 5, width: 1050, height: 690 })
    })
    const left = await bounds()
    // Electron saves a move some 200 ms after the last one, and has nothing to say when it has.
    await window.waitForTimeout(1000)
    await relaunch()
    await expect(window.getByTestId('header-repo')).toHaveText('sample')
    expect(await bounds()).toEqual(left)
  })

  test('offers Checkout on another branch, and Fetch, Pull and Push', async () => {
    await branchRow('feature/search').click()
    await expect(diffViewer()).toContainText('Add search')
    await expect(sidebar().getByRole('button', { name: 'Checkout', exact: true })).toBeVisible()
    for (const label of ['Fetch', 'Pull', 'Push']) {
      await expect(window.getByRole('banner').getByRole('button', { name: label, exact: true })).toBeEnabled()
    }
  })

  test('offers to stash changes when checking out a branch that would overwrite uncommitted changes, and Cancel leaves everything as it was', async () => {
    // The sample has README.md edited but not committed, and feature/search has another README.
    await branchRow('feature/search').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: 'Stash changes before switching to feature/search?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('README.md')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Checkout cancelled; nothing changed')
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect((await fixtureGit(fixtures.sample, 'symbolic-ref', '--short', 'HEAD')).trim()).toBe('main')
  })

  test('adds a repository chosen in the folder picker, opens it and remembers it', async () => {
    await folderPickerChooses(fixtures.detached)
    await sidebar().getByRole('button', { name: 'Add repository' }).click()
    await expect(status()).toHaveText(`Added detached, in ${fixtures.detached}`)
    await expect(window.getByTestId('header-repo')).toHaveText('detached')
    await expect(window.getByTestId('header-branch')).toHaveText('detached HEAD')
    expect(await savedRepositoryPaths()).toEqual([fixtures.sample, fixtures.detached])
  })

  test('removes a repository from the list, and from the saved list', async () => {
    await folderPickerChooses(fixtures.detached)
    await sidebar().getByRole('button', { name: 'Add repository' }).click()
    await expect(status()).toHaveText(`Added detached, in ${fixtures.detached}`)

    await sidebar().getByRole('button', { name: 'Remove detached from the list' }).click()
    await expect(status()).toHaveText('Removed detached from the list')
    await expect(sidebar().getByRole('button', { name: /^detached/ })).toHaveCount(0)
    await expect(window.getByTestId('header-repo')).toHaveText('sample')
    expect(await savedRepositoryPaths()).toEqual([fixtures.sample])
  })

  test('browses a real repository: a merge, a binary file, a file’s diff and a branch', async () => {
    await window.getByRole('option', { name: /Merge branch 'feature\/search'/ }).click()
    await expect(diffViewer()).toContainText('1 file changed')
    await expect(window.getByTestId('unified-diff')).toContainText('export const search = () => []')

    await window.getByRole('option', { name: /Remove notes, add logo/ }).click()
    await expect(diffViewer()).toContainText('3 files changed')
    await diffViewer().getByRole('option', { name: /no-newline\.txt/ }).click()
    await expect(window.getByTestId('unified-diff')).toContainText('last line')
    // git's "\ No newline at end of file" is a note, not a numbered line of the file.
    await expect(window.locator('[data-kind="note"]')).toHaveText(/^\s*No newline at end of file\s*$/)
    await expect(window.locator('[data-kind="hunk"]')).toHaveText('@@ -0,0 +1,1 @@')
    await diffViewer().getByRole('option', { name: /logo\.png/ }).click()
    await expect(diffViewer()).toContainText('No text changes to show: a binary file')

    await branchRow('feature/search').click()
    await expect(diffViewer()).toContainText('Add search')
  })

  test('the arrow keys move through a commit’s changed files, showing each one’s diff', async () => {
    await window.getByRole('option', { name: /Remove notes, add logo/ }).click()
    const files = window.getByRole('listbox', { name: 'Changed files' }).getByRole('option')
    await expect(files).toHaveCount(3)
    await files.first().focus()

    const shown: string[] = []
    for (let index = 0; index < 3; index++) {
      if (index > 0) await window.keyboard.press('ArrowDown')
      await expect(files.nth(index)).toBeFocused()
      await expect(files.nth(index)).toHaveAttribute('aria-selected', 'true')
      shown.push(await files.nth(index).innerText())
    }

    // Whichever file the keys stop on is the one whose diff is on screen: go to the binary one and see.
    const logo = shown.findIndex((file) => file.includes('logo.png'))
    expect(logo).toBeGreaterThanOrEqual(0)
    await window.keyboard.press('Home')
    for (let step = 0; step < logo; step++) await window.keyboard.press('ArrowDown')
    await expect(files.nth(logo)).toBeFocused()
    await expect(diffViewer()).toContainText('No text changes to show: a binary file')
  })

  test('preload bridge returns the app version from the main process', async () => {
    const version = await window.evaluate(() =>
      (window as unknown as { gitManager: GitManagerBridge }).gitManager.getAppVersion(),
    )
    expect(version).toBe(packageVersion)
  })

  test('renderer has no Node.js globals', async () => {
    const globals = await window.evaluate(() => ({
      require: typeof (globalThis as { require?: unknown }).require,
      process: typeof (globalThis as { process?: unknown }).process,
    }))
    expect(globals).toEqual({ require: 'undefined', process: 'undefined' })
  })

  test('shrinking the window stops at a size where the whole UI fits', async () => {
    const contentSize = await app!.evaluate(({ BrowserWindow }) => {
      const mainWindow = BrowserWindow.getAllWindows()[0]!
      mainWindow.setSize(400, 300)
      return mainWindow.getContentSize()
    })
    expect(contentSize).toEqual([1024, 640])

    await expect
      .poll(() =>
        window.evaluate(() => ({
          x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
        })),
      )
      .toEqual({ x: 0, y: 0 })
    await expect(status()).toBeInViewport()
    await expect(diffViewer()).toBeInViewport({ ratio: 1 })
  })

  test('works offline: loads only from disk and renders in the bundled fonts', async () => {
    await expect
      .poll(async () => {
        const fonts = await primaryFontsLoaded(window)
        return fonts.loaded.includes(fonts.sans) && fonts.loaded.includes(fonts.mono)
      })
      .toBe(true)
    const fonts = await primaryFontsLoaded(window)
    expect(fonts.sans).toMatch(/^Inter/)
    expect(fonts.mono).toMatch(/^JetBrains Mono/)
    expect(window.url()).toMatch(/^file:/)
    expect(await foreignResourceUrls(window)).toEqual([])
  })

  test('the built app enforces the strict content security policy', async () => {
    const policy = await contentSecurityPolicy(window)
    expect(policy).toContain("default-src 'none'")
    expect(policy).toMatch(/(^|; )script-src 'self'(;|$)/)
    expect(policy).not.toContain('unsafe')
    expect(await injectionAttempts(window)).toEqual({ inlineScript: false, inlineStyle: false })
    const violations = await policyViolationsOnReload(window, () => expect(status()).toHaveText('Ready'))
    expect(violations).toEqual([])
  })
})

test('offers a restart when an update has downloaded, and asks main to install it', async () => {
  await launch()
  await expect(status()).toHaveText('Ready')
  // Unpackaged runs never check for updates; stand in for the updater's two ends in main.
  await app!.evaluate(({ ipcMain }) => {
    ;(globalThis as { installs?: number }).installs = 0
    ipcMain.removeHandler('update:install')
    ipcMain.handle('update:install', () => {
      ;(globalThis as { installs?: number }).installs! += 1
      return { ok: true, value: undefined }
    })
  })
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send('update:ready', '9.9.9'))

  await window.locator('footer').getByRole('button', { name: 'Version 9.9.9 is ready · Restart now' }).click()
  await expect.poll(() => app!.evaluate(() => (globalThis as { installs?: number }).installs)).toBe(1)
})

// Playwright's key presses reach the page through DevTools, not the window, so Electron's
// menu shortcuts (Ctrl+R, Ctrl+Shift+I) can't be pressed here; the installer check tries them.
test.describe('Electron’s default menu and DevTools', () => {
  /** Whether there's a menu, and whether DevTools open when asked (they open asynchronously). */
  const menuAndDevTools = () =>
    app!.evaluate(async ({ BrowserWindow, Menu }) => {
      const contents = BrowserWindow.getAllWindows()[0]!.webContents
      const opened = new Promise<boolean>((resolve) => {
        contents.once('devtools-opened', () => resolve(true))
        setTimeout(() => resolve(false), 3000)
      })
      // Docked, so that in a window kept off screen they stay off screen too.
      contents.openDevTools({ mode: 'bottom' })
      return { menu: Menu.getApplicationMenu() !== null, devTools: await opened }
    })

  test('are gone in the packaged app', async () => {
    // GIT_MANAGER_NO_DEV_TOOLS gives this unpackaged run the packaged app's behaviour.
    await launch(undefined, { GIT_MANAGER_NO_DEV_TOOLS: '1' })
    await expect(status()).toHaveText('Ready')
    expect(await menuAndDevTools()).toEqual({ menu: false, devTools: false })
  })

  test('stay for development (unpackaged runs)', async () => {
    await launch()
    await expect(status()).toHaveText('Ready')
    expect(await menuAndDevTools()).toEqual({ menu: true, devTools: true })
  })
})

test('a test run keeps every window off screen, DevTools included, and never takes the focus', async () => {
  // Said outright, so that this holds even in a run told to show the windows (to watch the other tests).
  await launch(undefined, { GIT_MANAGER_HIDDEN_WINDOW: '1' })
  await expect(status()).toHaveText('Ready')
  // Once a capture answers, the page has painted, so a window that was to be shown has been: "Ready" alone
  // can come before the first paint, and a shown window would still pass for hidden. Until there is a frame
  // to copy, Chromium refuses the capture (UnknownVizError), so ask until it answers.
  await expect(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.capturePage().then(() => undefined))).toPass({ timeout: 10_000 })
  const windows = () =>
    app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((each) => ({ visible: each.isVisible(), focused: each.isFocused() })))
  expect(await windows()).toEqual([{ visible: false, focused: false }])

  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.openDevTools({ mode: 'bottom' }))
  await expect.poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.isDevToolsOpened())).toBe(true)
  for (const each of await windows()) expect(each).toEqual({ visible: false, focused: false })
})

test('the built desktop app contains none of the browser version’s sample data', async () => {
  const assets = join('out', 'renderer', 'assets')
  const scripts = (await readdir(assets)).filter((name) => name.endsWith('.js'))
  expect(scripts.length).toBeGreaterThan(0)
  for (const name of scripts) {
    const code = await readFile(join(assets, name), 'utf8')
    expect(code, name).not.toContain('inventory-service')
    expect(code, name).not.toContain('Add reservation expiry job')
  }
})

test('without git on the PATH, the app explains it needs Git for Windows', async () => {
  // Keep everything but PATH; Windows spells it Path, and the two must not both survive.
  const withoutPath = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PATH'))
  await newDataFolder()
  await open({ ...withoutPath, PATH: join(tmpdir(), 'no-git-here'), GIT_MANAGER_USER_DATA: userData } as Record<string, string>)
  await expect(window.getByRole('heading', { name: 'Git Manager needs Git for Windows' })).toBeVisible()
  await expect(window.getByText('Git wasn’t found on this computer.')).toBeVisible()
})
