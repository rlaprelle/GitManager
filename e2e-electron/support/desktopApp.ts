import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type ElectronApplication, type Page, _electron as electron, test } from '@playwright/test'
import type { StoredRepository } from '../../electron/main/library/RepositoryLibrary'
import { type Fixtures, createFixtures, removeFixtures } from '../../electron/main/git/__tests__/fixtures'
import type { IpcResult } from '../../src/types/bridge'
import { createFailureEvidence } from './failureEvidence'
import { firstDrawing, watchMainProcess } from './mainProcess'

// Launching the built desktop app (out/) for a test, and what the specs find in it. The suite is split by
// area (e2e-electron/<area>.spec.ts), so that its files run on several workers; each file calls
// useDesktopApp() once, and gets fixture repositories of its own. Every test gets its own data folder.
//
// The app, its window and the fixtures are live bindings: a spec imports `window` and always sees the window
// of the app launched last.

export const packageVersion: string = JSON.parse(await readFile('package.json', 'utf8')).version

export let fixtures: Fixtures
export let app: ElectronApplication | undefined
export let window: Page
export let userData: string
// The trace and the window pictures a failed test keeps (Playwright's own settings don't reach Electron).
const evidence = createFailureEvidence()

/** Builds this file's fixture repositories, and closes the app after each test, keeping what a failed one needs. */
export function useDesktopApp(): void {
  test.beforeAll(async () => {
    fixtures = await createFixtures()
  })

  test.afterAll(async () => {
    if (fixtures) await removeFixtures(fixtures)
  })

  test.afterEach(async ({}, testInfo) => {
    try {
      await closeApp()
    } finally {
      // Even when the app wouldn't close: what this test put aside must not be left for the next one.
      await evidence.settle(testInfo)
      if (userData) await rm(userData, { recursive: true, force: true })
    }
  })
}

/**
 * Launches the built app ('.' = package.json "main", what the installer packages) with a fresh
 * data folder listing these repositories (the sample fixture unless told otherwise).
 */
export async function launch(repositories?: StoredRepository[], env: Record<string, string> = {}): Promise<void> {
  userData = await newDataFolder()
  const listed = repositories ?? [{ id: 'sample', path: fixtures.sample }]
  await writeFile(join(userData, 'repositories.json'), JSON.stringify({ version: 1, repositories: listed }))
  await start(env)
}

/** A data folder for a test that starts the app itself (with `open`); removed when the test ends. */
export async function newDataFolder(): Promise<string> {
  userData = await mkdtemp(join(tmpdir(), 'git-manager-userdata-'))
  return userData
}

/** Closes the app and opens it again on the same data folder, as a user restarting it would. */
export async function relaunch(): Promise<void> {
  await closeApp()
  await start()
}

async function start(env: Record<string, string> = {}): Promise<void> {
  await open(environment(env))
}

/** What the app is started with: this test's data folder, and git without the developer's settings. */
function environment(env: Record<string, string>): Record<string, string> {
  return {
    ...(process.env as Record<string, string>),
    GIT_MANAGER_USER_DATA: userData,
    // The app runs git with the user's config; an empty one keeps the developer's hooks and
    // settings out of what the tests see.
    GIT_CONFIG_GLOBAL: join(fixtures.root, 'empty.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...env,
  }
}

/**
 * Starts the app a second time on the same data folder, as its shortcut would while it runs. Playwright
 * doesn't drive this copy: it should end by itself, and this resolves with its exit code when it has.
 */
export async function startAnotherCopy(): Promise<number | null> {
  // Outside Electron, the package's export is the path of its program.
  const electronProgram = createRequire(import.meta.url)('electron') as unknown as string
  const env = { ...environment({}), GIT_MANAGER_HIDDEN_WINDOW: '1' }
  return new Promise((resolve) => {
    const copy = execFile(electronProgram, [`--user-data-dir=${userData}`, '.'], { env, timeout: 20_000 }, () => resolve(copy.exitCode))
  })
}

/**
 * Starts the built app with this environment, waits for it to draw, and records it in case the test fails. Its window stays off
 * screen (GIT_MANAGER_HIDDEN_WINDOW), so a run neither flashes windows nor takes what the developer types,
 * unless the environment says otherwise: GIT_MANAGER_HIDDEN_WINDOW=0 shows it, to watch a test.
 *
 * The test's data folder (GIT_MANAGER_USER_DATA, which the app's own code adopts) is also Chromium's from the
 * process's first moment (--user-data-dir): before the app's code runs, Electron's folder would otherwise be
 * %APPDATA%\Electron, which every launch on the machine shares, whichever worktree or suite it comes from.
 */
export async function open(env: Record<string, string>): Promise<void> {
  const settings: Record<string, string> = { GIT_MANAGER_HIDDEN_WINDOW: '1', ...env }
  const folder = settings.GIT_MANAGER_USER_DATA
  if (!folder) throw new Error('open() needs GIT_MANAGER_USER_DATA: every launch gets a data folder of its own')
  app = await electron.launch({ args: [`--user-data-dir=${folder}`, HAS_A_MOUSE, '.'], env: settings })
  await watchMainProcess(app)
  await evidence.record(app)
  await useRecycleBinIn(recycleBinIn(folder))
  window = await app.firstWindow()
  if (settings.GIT_MANAGER_HIDDEN_WINDOW === '1') await behaveAsFocused(window)
  const hasAMouse = await window.evaluate(() => matchMedia('(hover: hover) and (pointer: fine)').matches)
  if (!hasAMouse) throw new Error(`The page says it has no mouse, despite ${HAS_A_MOUSE}: hovering won't show what it should`)
  await firstDrawing(app, window)
}

/**
 * A window that is never shown never has the focus, so its page would behave as a background one: the
 * clipboard refuses to be written, and focus rings and focus events differ. Chromium's focus emulation (what
 * Playwright turns on for its own headless browsers) makes the page behave as the focused window the user
 * has in front of them, which is what the tests check.
 */
async function behaveAsFocused(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true })
}

/**
 * The page says it has a mouse, whatever the machine has. Chromium answers `(hover: hover)` and `(pointer: fine)`
 * from the pointing devices Windows lists, and Tailwind's `hover:` variants only apply under `(hover: hover)`, so on
 * a machine with no mouse connected a test that hovers to show a button (a changed file's Stage) would never see
 * it. The tests drive the app as a mouse user does. This is Blink's own setting, read by the renderer: CDP's
 * `Emulation.setEmulatedMedia` takes these features without error and changes nothing. The numbers are Blink's
 * enums: hover 2 = `hover`, pointer 4 = `fine` (the available types are bit sets of the same values). The browser
 * suite needs nothing: Playwright's headless Chromium always says it has a mouse.
 */
const HAS_A_MOUSE = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'

/** Closes the app if it is open, first putting aside what a failed test would want to keep of it. */
export async function closeApp(): Promise<void> {
  if (!app) return
  await evidence.collect(app, test.info())
  await app.close()
  app = undefined
}

/** Where this test finds what the app put in the Recycle Bin, by name; a second of the same name is '2 draft.txt'. */
export const recycleBin = () => recycleBinIn(userData)
const recycleBinIn = (dataFolder: string) => join(dataFolder, 'recycle-bin')

/**
 * Stands in for the Recycle Bin, so that no test leaves anything in this machine's: what the app puts there is moved
 * to this folder. `open` does it for every launch, so that a test can't forget to.
 */
async function useRecycleBinIn(folder: string): Promise<void> {
  await app!.evaluate(({ shell }, bin) => {
    const { existsSync, mkdirSync, renameSync } = process.getBuiltinModule('node:fs')
    const { basename, join: joinPath } = process.getBuiltinModule('node:path')
    mkdirSync(bin, { recursive: true })
    shell.trashItem = async (path) => {
      const name = basename(path)
      let place = joinPath(bin, name)
      for (let copy = 2; existsSync(place); copy++) place = joinPath(bin, `${copy} ${name}`)
      renameSync(path, place)
    }
  }, folder)
}

/** The Recycle Bin refuses everything, as it does a file another program has open. */
export async function recycleBinRefuses(reason: string): Promise<void> {
  await app!.evaluate(({ shell }, message) => {
    shell.trashItem = async () => Promise.reject(new Error(message))
  }, reason)
}

/** Makes the native folder picker answer with this folder, as if the user had chosen it. */
export async function folderPickerChooses(folder: string): Promise<void> {
  await app!.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog
  }, folder)
}

/**
 * Makes one of the app's calls answer with this after a wait, in place of really asking git: a slow
 * connection or a waiting sign-in, for a test that needs the call to still be running.
 */
export async function answerSlowly(channel: string, answer: IpcResult<unknown>, waitMs: number): Promise<void> {
  await app!.evaluate(
    ({ ipcMain }, slow) => {
      ipcMain.removeHandler(slow.channel)
      ipcMain.handle(slow.channel, async () => {
        await new Promise((resolve) => setTimeout(resolve, slow.waitMs))
        return slow.answer
      })
    },
    { channel, answer, waitMs },
  )
}

/** Esc, again and again: the browser closes a modal dialog on the third press in a row, whatever the page says. */
export async function pressEscapeRepeatedly(): Promise<void> {
  for (let press = 0; press < 4; press++) {
    await window.keyboard.press('Escape')
    await window.waitForTimeout(100)
  }
}

export async function savedRepositoryPaths(): Promise<string[]> {
  const saved = JSON.parse(await readFile(join(userData, 'repositories.json'), 'utf8')) as { repositories: StoredRepository[] }
  return saved.repositories.map((repo) => repo.path)
}

export const status = () => window.locator('footer [role="status"]')
export const sidebar = () => window.getByRole('navigation', { name: 'Repositories and branches' })
/**
 * A branch's row in the sidebar. Its name starts with the branch and may go on (HEAD, how far it is from what
 * it tracks, a sentence saying it tracks nothing), so it is matched from the start: no other button's name
 * begins with a branch's.
 */
export const branchRow = (branch: string) => sidebar().getByRole('button', { name: new RegExp(`^${branch}(\\s|$)`) })
export const diffViewer = () => window.getByRole('region', { name: 'Diff viewer' })
/** The selected commit's subject, heading the diff area. */
export const commitHeading = () => diffViewer().getByTestId('commit-details').getByRole('heading', { level: 2 })
/**
 * What heads the diff area once a repository has loaded: the selected commit's subject, or "Uncommitted changes"
 * when it opened on them (a repository with changes does).
 */
export const diffHeading = () => diffViewer().getByRole('heading', { level: 2 })
/** The selected commit's hash in the diff area's header: short while its details load, then full. */
export const commitHash = () => diffViewer().getByTestId('commit-hash')
