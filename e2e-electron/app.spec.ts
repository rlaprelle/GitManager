import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { type ElectronApplication, type Page, _electron as electron, expect, test } from '@playwright/test'
import type { StoredRepository } from '../electron/main/git/GitCliDataSource'
import {
  type Fixtures,
  MERGE_TEXT,
  commitInFixture,
  commitManyInFixture,
  createFixtures,
  createLongRepository,
  createMergeRepository,
  createRepositoryWithRemote,
  cloneOriginInFixture,
  createScratchRepository,
  createWorkingTreeRepository,
  fixtureGit,
  gitInFixture,
  originOf,
  removeFixtures,
  renameInFixture,
  switchToNewBranchInFixture,
} from '../electron/main/git/__tests__/fixtures'
import {
  contentSecurityPolicy,
  foreignResourceUrls,
  historyRowClearance,
  injectionAttempts,
  policyViolationsOnReload,
  primaryFontsLoaded,
} from '../e2e/support/pageChecks'
import { IpcChannel } from '../electron/shared/channels'
import { DIFF_TOO_LARGE } from '../src/lib/largeDiff'
import type { GitManagerBridge, IpcResult } from '../src/types/bridge'
import { createFailureEvidence } from './support/failureEvidence'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with
// the installed git. Each test gets its own data folder listing the fixture repository.

const packageVersion: string = JSON.parse(await readFile('package.json', 'utf8')).version

let fixtures: Fixtures
let app: ElectronApplication | undefined
let window: Page
let userData: string
// The trace and the window pictures a failed test keeps (Playwright's own settings don't reach Electron).
const evidence = createFailureEvidence()

test.beforeAll(async () => {
  fixtures = await createFixtures()
})

test.afterAll(async () => {
  if (fixtures) await removeFixtures(fixtures)
})

/**
 * Launches the built app ('.' = package.json "main", what the installer packages) with a fresh
 * data folder listing these repositories (the sample fixture unless told otherwise).
 */
async function launch(repositories?: StoredRepository[], env: Record<string, string> = {}): Promise<void> {
  userData = await mkdtemp(join(tmpdir(), 'git-manager-userdata-'))
  const listed = repositories ?? [{ id: 'sample', path: fixtures.sample }]
  await writeFile(join(userData, 'repositories.json'), JSON.stringify({ version: 1, repositories: listed }))
  await start(env)
}

/** Closes the app and opens it again on the same data folder, as a user restarting it would. */
async function relaunch(): Promise<void> {
  await closeApp()
  await start()
}

async function start(env: Record<string, string> = {}): Promise<void> {
  await open({
    ...process.env,
    GIT_MANAGER_USER_DATA: userData,
    // The app runs git with the user's config; an empty one keeps the developer's hooks and
    // settings out of what the tests see.
    GIT_CONFIG_GLOBAL: join(fixtures.root, 'empty.gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...env,
  })
}

/** Starts the built app with exactly this environment, and records it in case the test fails. */
async function open(env: Record<string, string>): Promise<void> {
  app = await electron.launch({ args: ['.'], env })
  await evidence.record(app)
  window = await app.firstWindow()
}

/** Closes the app if it is open, first putting aside what a failed test would want to keep of it. */
async function closeApp(): Promise<void> {
  if (!app) return
  await evidence.collect(app, test.info())
  await app.close()
  app = undefined
}

/** Makes the native folder picker answer with this folder, as if the user had chosen it. */
async function folderPickerChooses(folder: string): Promise<void> {
  await app!.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as typeof dialog.showOpenDialog
  }, folder)
}

/**
 * Makes one of the app's calls answer with this after a wait, in place of really asking git: a slow
 * connection or a waiting sign-in, for a test that needs the call to still be running.
 */
async function answerSlowly(channel: string, answer: IpcResult<unknown>, waitMs: number): Promise<void> {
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
async function pressEscapeRepeatedly(): Promise<void> {
  for (let press = 0; press < 4; press++) {
    await window.keyboard.press('Escape')
    await window.waitForTimeout(100)
  }
}

async function savedRepositoryPaths(): Promise<string[]> {
  const saved = JSON.parse(await readFile(join(userData, 'repositories.json'), 'utf8')) as { repositories: StoredRepository[] }
  return saved.repositories.map((repo) => repo.path)
}

test.afterEach(async ({}, testInfo) => {
  try {
    await closeApp()
  } finally {
    // Even when the app wouldn't close: what this test put aside must not be left for the next one.
    await evidence.settle(testInfo)
    if (userData) await rm(userData, { recursive: true, force: true })
  }
})

const status = () => window.locator('footer [role="status"]')
const sidebar = () => window.getByRole('navigation', { name: 'Repositories and branches' })
/**
 * A branch's row in the sidebar. Its name starts with the branch and may go on (HEAD, how far it is from what
 * it tracks, a sentence saying it tracks nothing), so it is matched from the start: no other button's name
 * begins with a branch's.
 */
const branchRow = (branch: string) => sidebar().getByRole('button', { name: new RegExp(`^${branch}(\\s|$)`) })
const diffViewer = () => window.getByRole('region', { name: 'Diff viewer' })
/** The selected commit's subject, heading the diff area. */
const commitHeading = () => diffViewer().getByTestId('commit-details').getByRole('heading', { level: 2 })
/**
 * What heads the diff area once a repository has loaded: the selected commit's subject, or "Uncommitted changes"
 * when it opened on them (a repository with changes does).
 */
const diffHeading = () => diffViewer().getByRole('heading', { level: 2 })
/** The selected commit's hash in the diff area's header: short while its details load, then full. */
const commitHash = () => diffViewer().getByTestId('commit-hash')

test.describe('merging a real repository', () => {
  let repo: string
  let repositories = 0
  const onDisk = (path: string) => readFile(join(repo, path), 'utf8')
  const git = (...args: string[]) => fixtureGit(repo, ...args).then((out) => out.trim())
  const mergeDialog = () => window.getByRole('dialog', { name: 'Merge into main' })
  const resolver = () => window.getByTestId('merge-resolver')

  test.beforeEach(async () => {
    repo = await createMergeRepository(fixtures, `e2e-merge-${++repositories}`)
    await launch([{ id: 'repo', path: repo }])
    // Not just "Ready", which shows before anything has loaded: F5 is ignored until the repository is open.
    await expect(window.getByRole('option', { name: /Sessions last 30 minutes/ })).toBeVisible()
  })

  async function pickBranch(branch: string) {
    await window.getByRole('banner').getByRole('button', { name: 'Merge…' }).click()
    await mergeDialog().getByLabel('Branch to merge').selectOption(branch)
  }

  test('resolving a conflict leaves every file alone until Complete merge', async () => {
    const head = await git('rev-parse', 'HEAD')
    await writeFile(join(repo, 'notes.txt'), 'my own untracked notes\n')
    await pickBranch('feature/login')
    await expect(mergeDialog().getByTestId('merge-conflicts')).toContainText('Conflicts in 1 file: session.ts')
    await mergeDialog().getByRole('button', { name: 'Resolve conflicts…' }).click()
    await expect(status()).toHaveText('1 conflict to resolve in 1 file · Nothing on disk has changed yet')
    await expect(resolver().getByTestId('merge-base')).toContainText('const TTL = 15')

    await resolver().getByRole('button', { name: 'Bring in theirs for conflict 1', exact: true }).click()
    await expect(resolver().getByTestId('merge-left')).toHaveText('All conflicts resolved')

    // Decided, but not completed: the repository is exactly as it was.
    expect(await onDisk('session.ts')).toBe(MERGE_TEXT.main)
    expect(await git('rev-parse', 'HEAD')).toBe(head)
    expect(await git('status', '--porcelain=v1')).toBe('?? notes.txt')

    await window.getByRole('button', { name: 'Complete merge' }).click()
    await expect(status()).toHaveText('Merged feature/login into main (1 commit)')
    await expect(window.getByRole('option', { name: /Merge branch 'feature\/login'/ })).toBeVisible()
    expect(await onDisk('session.ts')).toBe(MERGE_TEXT.feature)
    expect(await onDisk('login.ts')).toBe('export const login = () => true\n')
    expect(await onDisk('notes.txt')).toBe('my own untracked notes\n')
    expect(await git('log', '-1', '--format=%P')).toBe(`${head} ${await git('rev-parse', 'feature/login')}`)
    expect(await git('status', '--porcelain=v1')).toBe('?? notes.txt')
  })

  test('a hand-edited resolution is what gets committed', async () => {
    await pickBranch('feature/login')
    await mergeDialog().getByRole('button', { name: 'Resolve conflicts…' }).click()
    await resolver().getByRole('button', { name: 'Edit conflict 1 by hand' }).click()
    await resolver().getByRole('textbox', { name: 'Lines for conflict 1' }).fill('const TTL = 60')
    await resolver().getByRole('button', { name: 'Done' }).click()
    await window.getByRole('button', { name: 'Complete merge' }).click()
    await expect(status()).toHaveText('Merged feature/login into main (1 commit)')
    expect(await onDisk('session.ts')).toContain('const TTL = 60\n')
    expect(await git('show', 'HEAD:session.ts')).toContain('const TTL = 60')
  })

  test('discarding leaves the repository exactly as it was', async () => {
    const head = await git('rev-parse', 'HEAD')
    await pickBranch('feature/login')
    await mergeDialog().getByRole('button', { name: 'Resolve conflicts…' }).click()
    await window.getByRole('button', { name: 'Discard merge' }).click()
    await expect(status()).toHaveText('Merge discarded; nothing changed')
    expect(await git('rev-parse', 'HEAD')).toBe(head)
    expect(await git('status', '--porcelain=v1')).toBe('')
    expect(await git('rev-parse', '--verify', '--quiet', 'MERGE_HEAD').catch(() => 'none')).toBe('none')
  })

  test('a branch simply ahead fast-forwards, with no merge commit', async () => {
    await pickBranch('feature/ahead')
    await expect(mergeDialog().getByTestId('merge-effect')).toContainText('main moves forward to feature/ahead; no merge commit.')
    await mergeDialog().getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Moved main forward to feature/ahead (1 commit)')
    expect(await git('rev-parse', 'main')).toBe(await git('rev-parse', 'feature/ahead'))
    expect(await onDisk('ahead.txt')).toBe('ahead\n')
  })

  test('uncommitted changes in a file the merge touches stop it before it starts', async () => {
    await writeFile(join(repo, 'session.ts'), 'my unfinished work\n')
    await pickBranch('feature/login')
    await expect(mergeDialog().getByRole('alert')).toContainText('session.ts')
    await expect(mergeDialog().getByRole('button', { name: 'Resolve conflicts…' })).toBeDisabled()
    expect(await onDisk('session.ts')).toBe('my unfinished work\n')
  })

  test('a conflict the app can’t resolve points to the terminal', async () => {
    await pickBranch('feature/kept')
    await expect(mergeDialog().getByRole('alert')).toContainText('gone.txt can’t be resolved here')
  })

  test('a merge left unfinished in a terminal is reported, not touched, and the notice goes when it ends', async () => {
    const notice = window.getByTestId('unfinished-operation')
    await expect(notice).toHaveCount(0)
    await gitInFixture(fixtures, repo, 'merge', '--quiet', 'feature/login').catch(() => {})
    await window.keyboard.press('F5')
    await expect(notice).toHaveText('A merge is in progress here, started outside Git Manager. Finish or abort it in a terminal.')

    await pickBranch('feature/apart')
    await expect(mergeDialog().getByRole('alert')).toContainText('already in progress')
    await mergeDialog().getByRole('button', { name: 'Cancel' }).click()

    await gitInFixture(fixtures, repo, 'merge', '--abort')
    await window.keyboard.press('F5')
    await expect(notice).toHaveCount(0)
  })

  test('Esc can’t push the dialog aside while a merge runs, so a failure is still seen there', async () => {
    await answerSlowly(IpcChannel.Merge, { ok: false, message: 'made to fail for the test' }, 2500)
    await pickBranch('feature/apart')
    await expect(mergeDialog().getByTestId('merge-conflicts')).toHaveText('No conflicts.')
    await mergeDialog().getByRole('button', { name: 'Merge', exact: true }).click()
    await pressEscapeRepeatedly()

    await expect(mergeDialog()).toBeVisible()
    await expect(mergeDialog().getByRole('alert')).toHaveText('made to fail for the test', { timeout: 10_000 })
    await mergeDialog().getByRole('button', { name: 'Cancel' }).click()
    await expect(mergeDialog()).toBeHidden()
    await window.getByRole('banner').getByRole('button', { name: 'Merge…' }).click()
    await expect(mergeDialog()).toBeVisible()
  })

  test('a Pull that finishes after another repository was opened says so in a notification, not a dialog', async () => {
    const second = await createMergeRepository(fixtures, `e2e-merge-second-${repositories}`)
    // Pull is only offered where there is a branch to pull from. The answer itself is stood in for below.
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--set-upstream-to=feature/ahead', 'main')
    await launch([
      { id: 'repo', path: repo },
      { id: 'second', path: second },
    ])
    await expect(window.getByRole('option', { name: /Sessions last 30 minutes/ })).toBeVisible()
    const first = await window.getByTestId('header-repo').innerText()
    const diverged = 'main and origin/main both have new commits, so Pull can’t just move main forward'
    await answerSlowly(IpcChannel.Pull, { ok: true, value: { message: diverged, mergeable: 'origin/main' } }, 1500)

    await window.getByRole('banner').getByRole('button', { name: 'Pull', exact: true }).click()
    await sidebar().getByRole('button', { name: /^e2e-merge-second/ }).click()
    await expect(window.getByTestId('header-repo')).toHaveText(/^e2e-merge-second/)

    const toast = window.getByTestId('toasts').getByRole('status')
    await expect(toast.getByRole('paragraph')).toHaveText(`${diverged}. Open ${first} and press Pull again to merge them.`)
    await expect(toast.getByTestId('toast-context')).toHaveText(first)
    await expect(window.getByRole('dialog')).toHaveCount(0)
    await toast.getByRole('button', { name: 'Dismiss' }).click()
    await expect(toast).toHaveCount(0)
  })

  test('a merge being resolved survives closing the app, choices included, and can then complete', async () => {
    await pickBranch('feature/login')
    await mergeDialog().getByRole('button', { name: 'Resolve conflicts…' }).click()
    await resolver().getByRole('button', { name: 'Bring in ours for conflict 1', exact: true }).click()
    await expect(resolver().getByTestId('merge-left')).toHaveText('All conflicts resolved')

    await relaunch()
    await expect(status()).toHaveText('Continuing your merge of feature/login into main · Nothing on disk has changed yet')
    await expect(resolver().getByRole('button', { name: 'Take back ours for conflict 1', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(await onDisk('session.ts')).toBe(MERGE_TEXT.main)

    await window.getByRole('button', { name: 'Complete merge' }).click()
    await expect(status()).toHaveText('Merged feature/login into main (1 commit)')
    expect(await onDisk('login.ts')).toBe('export const login = () => true\n')
  })

  test('a commit made in a terminal mid-merge reworks the merge at Complete, keeping the choice', async () => {
    await pickBranch('feature/login')
    await mergeDialog().getByRole('button', { name: 'Resolve conflicts…' }).click()
    await resolver().getByRole('button', { name: 'Bring in theirs for conflict 1', exact: true }).click()
    await commitInFixture(fixtures, repo, 'later.txt', 'later\n', 'Made in a terminal meanwhile')

    await window.getByRole('button', { name: 'Complete merge' }).click()
    await expect(status()).toContainText('the merge was worked out again: 0 files need another look')
    await window.getByRole('button', { name: 'Complete merge' }).click()
    await expect(status()).toHaveText('Merged feature/login into main (1 commit)')
    expect(await onDisk('session.ts')).toBe(MERGE_TEXT.feature)
    expect(await onDisk('later.txt')).toBe('later\n')
  })
})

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

  test('offers Checkout on another branch, and Fetch, Pull and Push', async () => {
    await branchRow('feature/search').click()
    await expect(diffViewer()).toContainText('Add search')
    await expect(sidebar().getByRole('button', { name: 'Checkout', exact: true })).toBeVisible()
    for (const label of ['Fetch', 'Pull', 'Push']) {
      await expect(window.getByRole('banner').getByRole('button', { name: label, exact: true })).toBeEnabled()
    }
  })

  test('refuses to check out a branch that would overwrite uncommitted changes, naming the file', async () => {
    // The sample has README.md edited but not committed, and feature/search has another README.
    await branchRow('feature/search').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const refusal = 'Failed: your changes to README.md would be overwritten by switching to feature/search. Commit or stash them first.'
    await expect(status()).toHaveText(refusal)
    // A failure is too easy to miss in the status bar alone: it is a notification too, until dismissed.
    const failure = window.getByTestId('toasts').getByRole('alert')
    await expect(failure.getByRole('paragraph')).toHaveText(refusal)
    await expect(failure.getByTestId('toast-context')).toHaveText('sample')
    await failure.getByRole('button', { name: 'Dismiss' }).click()
    await expect(failure).toHaveCount(0)
    await expect(status()).toHaveText(refusal)
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect((await fixtureGit(fixtures.sample, 'symbolic-ref', '--short', 'HEAD')).trim()).toBe('main')
  })

  test('adds a repository chosen in the folder picker, opens it and remembers it', async () => {
    await folderPickerChooses(fixtures.detached)
    await sidebar().getByRole('button', { name: 'Add repository' }).click()
    await expect(status()).toHaveText('Added detached')
    await expect(window.getByTestId('header-repo')).toHaveText('detached')
    await expect(window.getByTestId('header-branch')).toHaveText('detached HEAD')
    expect(await savedRepositoryPaths()).toEqual([fixtures.sample, fixtures.detached])
  })

  test('removes a repository from the list, and from the saved list', async () => {
    await folderPickerChooses(fixtures.detached)
    await sidebar().getByRole('button', { name: 'Add repository' }).click()
    await expect(status()).toHaveText('Added detached')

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

test('remembers a dragged pane size after the app is closed and opened again', async () => {
  await launch()
  await expect(status()).toHaveText('Ready')
  // Test at the smallest window, whatever the screen: GitHub's runner can't fit the 1440-wide default,
  // and there the sidebar can't widen past 304 (1024 - the main area's 720). Narrowing fits any size.
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1024, 640))
  const divider = window.getByRole('separator', { name: 'Resize the sidebar' })
  // The divider has seen the new size (a drag straight after a resize can be lost).
  await expect(divider).toHaveAttribute('aria-valuemax', '304')
  const widthBefore = Math.round((await sidebar().boundingBox())!.width)
  const box = (await divider.boundingBox())!
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await window.mouse.down()
  await window.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2, { steps: 4 })
  await window.mouse.up()
  expect(Math.round((await sidebar().boundingBox())!.width)).toBe(widthBefore - 60)

  // The relaunched window is whatever size the screen allows; the remembered width fits any of them.
  await relaunch()
  await expect(status()).toHaveText('Ready')
  expect(Math.round((await sidebar().boundingBox())!.width)).toBe(widthBefore - 60)
})

test('on first run, invites the user to add a repository and opens the one they choose', async () => {
  await launch([])
  await expect(window.getByRole('heading', { name: 'Add a repository to get started' })).toBeVisible()
  await folderPickerChooses(join(fixtures.sample, 'config'))
  await window.getByRole('button', { name: 'Add repository…' }).click()
  await expect(window.getByTestId('header-repo')).toHaveText('sample')
  await expect(status()).toHaveText('Added sample')
})

test('on first run, clones a repository from its URL into the folder the user picks, and remembers it', async () => {
  await createRepositoryWithRemote(fixtures, 'clone-e2e')
  const url = pathToFileURL(originOf(fixtures, 'clone-e2e')).href
  const parent = await mkdtemp(join(tmpdir(), 'git-manager-clone-'))
  try {
    await launch([])
    await folderPickerChooses(parent)
    await window.getByRole('button', { name: 'Clone repository…' }).click()
    const dialog = window.getByRole('dialog', { name: 'Clone a repository' })
    await dialog.getByRole('button', { name: 'Browse…' }).click()
    await expect(dialog.getByTestId('clone-folder')).toHaveText(parent)
    await dialog.getByLabel('Repository URL').fill(url)
    await expect(dialog.getByLabel('Folder name')).toHaveValue('clone-e2e-origin')
    await dialog.getByLabel('Folder name').fill('cloned')
    await dialog.getByRole('button', { name: 'Clone', exact: true }).click()

    await expect(status()).toHaveText('Cloned cloned')
    await expect(window.getByTestId('header-repo')).toHaveText('cloned')
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    await expect(window.getByRole('option', { name: /Work locally/ })).toBeVisible()
    expect(await savedRepositoryPaths()).toEqual([join(parent, 'cloned')])
    expect(await readdir(join(parent, 'cloned'))).toContain('.git')
  } finally {
    await closeApp()
    await rm(parent, { recursive: true, force: true })
  }
})

test('Esc can’t push the Clone dialog aside while a clone runs, so a failure is still seen there', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'git-manager-clone-'))
  try {
    await launch([])
    await answerSlowly(IpcChannel.CloneRepository, { ok: false, message: 'made to fail for the test' }, 2500)
    await folderPickerChooses(parent)
    await window.getByRole('button', { name: 'Clone repository…' }).click()
    const dialog = window.getByRole('dialog', { name: 'Clone a repository' })
    await dialog.getByRole('button', { name: 'Browse…' }).click()
    await dialog.getByLabel('Repository URL').fill('https://example.com/tools.git')
    await dialog.getByRole('button', { name: 'Clone', exact: true }).click()
    await pressEscapeRepeatedly()

    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('alert')).toHaveText('made to fail for the test', { timeout: 10_000 })
    await expect(dialog.getByLabel('Repository URL')).toHaveValue('https://example.com/tools.git')
  } finally {
    await closeApp()
    await rm(parent, { recursive: true, force: true })
  }
})

test('compares a file picked anywhere on disk with a file as it is on a branch', async () => {
  const outside = join(fixtures.root, 'compare-picked-README.md')
  await writeFile(outside, '# Sample\n\nPicked from disk.\n')
  await launch()
  await expect(status()).toHaveText('Ready')
  await diffViewer().getByRole('button', { name: 'Compare two files…' }).click()

  await folderPickerChooses(outside) // the same dialog.showOpenDialog serves the file picker
  await window.getByRole('button', { name: 'Browse for the left file' }).click()
  await expect(window.getByLabel('Left file', { exact: true })).toHaveValue(outside)
  await expect(window.getByLabel('Left file: version')).toHaveValue(':on-disk')

  await window.getByLabel('Right file: version').selectOption('origin/main')
  await window.getByRole('button', { name: 'Browse for the right file' }).click()
  const files = window.getByRole('dialog', { name: /^Files on origin\/main/ })
  await files.getByRole('button', { name: 'README.md', exact: true }).click()

  await expect(window.getByTestId('left-label')).toHaveText('compare-picked-README.md')
  await expect(window.getByTestId('right-label')).toHaveText('origin/main · README.md')
  await expect(window.locator('[data-side="left"][data-cell="del"]').filter({ hasText: 'Picked from disk.' })).toHaveCount(1)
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

test('lists a repository whose folder is gone, says so, and lets the user remove it', async () => {
  const gone = join(fixtures.root, 'moved-away')
  await launch([
    { id: 'sample', path: fixtures.sample },
    { id: 'gone', path: gone },
  ])
  await expect(status()).toHaveText('Ready')
  await expect(sidebar().getByRole('button', { name: /^moved-away/ })).toContainText('Folder not found')
  await sidebar().getByRole('button', { name: 'Remove moved-away from the list' }).click()
  await expect(sidebar().getByRole('button', { name: /^moved-away/ })).toHaveCount(0)
})

test('the arrow keys pass over a repository whose folder is gone without opening it, and still reach its Remove', async () => {
  const after = await createScratchRepository(fixtures, 'after-gone')
  await launch([
    { id: 'sample', path: fixtures.sample },
    { id: 'gone', path: join(fixtures.root, 'moved-away') },
    { id: 'after', path: after },
  ])
  const repositories = sidebar().getByRole('grid', { name: 'Repositories' })
  const repository = (name: string) => repositories.getByRole('button', { name: new RegExp(`^${name}`) })
  const remove = repositories.getByRole('button', { name: 'Remove moved-away from the list' })
  const openRepository = window.getByTestId('header-repo')
  await expect(diffHeading()).toBeVisible()

  await repository('sample').focus()
  await window.keyboard.press('ArrowDown')
  await expect(repository('moved-away')).toBeFocused()
  // Well past the third of a second the keys rest before a repository is opened.
  await window.waitForTimeout(800)
  await expect(openRepository).toHaveText('sample')
  await expect(repository('moved-away')).toHaveAttribute('aria-pressed', 'false')
  await expect(status()).toHaveText('Ready')

  // Removing it is the fix, so Tab goes to its Remove, though another repository is the open one.
  await window.keyboard.press('Tab')
  await expect(remove).toBeFocused()
  await window.keyboard.press('ArrowLeft')
  await expect(repository('moved-away')).toBeFocused()

  // The keys go on past it, and the repository they stop on opens.
  await window.keyboard.press('ArrowDown')
  await expect(repository('after-gone')).toBeFocused()
  await expect(openRepository).toHaveText('after-gone')
  await expect(diffViewer()).toContainText('Start')

  // Enter still tries to open it, as a click does.
  await window.keyboard.press('ArrowUp')
  await expect(openRepository).toHaveText('after-gone')
  await window.keyboard.press('Enter')
  await expect(openRepository).toHaveText('moved-away')

  await window.keyboard.press('ArrowRight')
  await expect(remove).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(repositories.getByRole('row')).toHaveCount(2)
  await expect(openRepository).toHaveText('sample')
  // Tab comes back into the list at the open repository.
  await expect(repositories.locator('button[aria-pressed][tabindex="0"]')).toHaveText(/^sample/)
  await expect.poll(savedRepositoryPaths).toEqual([fixtures.sample, after])
})

test('shows commits and branch switches made outside the app, on F5 and when the window regains focus', async () => {
  const repo = await createScratchRepository(fixtures, 'refreshed')
  await launch([{ id: 'refreshed', path: repo }])
  await expect(status()).toHaveText('Ready')
  await window.getByRole('option', { name: /Start/ }).click()

  await commitInFixture(fixtures, repo, 'notes.md', 'outside\n', 'Committed in a terminal')
  await window.keyboard.press('F5')
  await expect(status()).toHaveText('Refreshed refreshed')
  await expect(window.getByRole('option', { name: /Committed in a terminal/ })).toBeVisible()
  // The commit the user was looking at stays selected.
  await expect(diffViewer()).toContainText('Start')

  await switchToNewBranchInFixture(fixtures, repo, 'feature/elsewhere')
  await window.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
  await expect(window.getByTestId('header-branch')).toHaveText('feature/elsewhere')
})

test.describe('uncommitted changes', () => {
  const uncommittedRow = () => window.getByRole('listbox', { name: 'Commits' }).getByTestId('uncommitted-row')
  const changedFiles = () => window.getByRole('listbox', { name: 'Changed files' })
  /**
   * A file's row, by its whole name ('moved.txt' isn't 'removed.txt'): the row's accessible name is its status
   * letter, its name, then its folder and marks.
   */
  const fileRow = (name: string) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return changedFiles().getByRole('option', { name: new RegExp(`^\\S ${escaped}(\\s|$)`) })
  }
  const marks = (name: string) => fileRow(name).getByTestId('change-mark')

  test('opens a repository on its changes: each path once, marked, with a folder’s files and a submodule’s commits', async () => {
    const repo = await createWorkingTreeRepository(fixtures, 'e2e-working-tree')
    await launch([{ id: 'tree', path: repo }])
    await expect(uncommittedRow()).toHaveAttribute('aria-selected', 'true')
    await expect(uncommittedRow()).toHaveAccessibleName('Uncommitted changes, 8 files, not committed yet')
    await expect(sidebar().getByRole('button', { name: /^e2e-working-tree/ })).toContainText('8 changed')
    await expect(diffViewer().getByTestId('uncommitted-details')).toContainText('8 files changed on main since its last commit')

    await expect(changedFiles().getByRole('option')).toHaveCount(8)
    await expect(marks('staged.txt')).toHaveText(['staged'])
    await expect(marks('partly.txt')).toHaveText(['partly staged'])
    await expect(fileRow('moved.txt')).toContainText('renamed from to-move.txt')
    await expect(marks('changed.txt')).toHaveCount(0)
    await expect(marks('new.txt')).toHaveText(['untracked'])
    await expect(marks('core')).toHaveText(['submodule'])

    await fileRow('partly.txt').click()
    await expect(window.getByTestId('unified-diff')).toContainText('not staged')
    await diffViewer().getByRole('button', { name: 'Simple diff' }).click()
    await expect(window.getByTestId('right-label')).toHaveText('partly.txt (working tree)')

    await fileRow('build/').click()
    await expect(diffViewer().getByRole('list', { name: 'Files in the folder' }).getByRole('listitem')).toHaveText(['build/one.txt', 'build/two.txt'])

    await fileRow('core').click()
    // The last commit has the submodule at one commit; it is checked out at another.
    const committed = (await fixtureGit(repo, 'rev-parse', 'HEAD:libs/core')).trim()
    const checkedOut = (await fixtureGit(join(repo, 'libs', 'core'), 'rev-parse', 'HEAD')).trim()
    await expect(diffViewer().getByTestId('submodule-from')).toHaveText(committed.slice(0, 7))
    await expect(diffViewer().getByTestId('submodule-to')).toHaveText(checkedOut.slice(0, 7))
    await expect(diffViewer().getByTestId('submodule-change')).toContainText('Have uncommitted changes')
  })

  test('keeps up with changes made outside the app while selected, on F5 and when the window regains focus', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-outside-changes')
    await writeFile(join(repo, 'README.md'), '# edited\n')
    await launch([{ id: 'outside', path: repo }])
    await expect(uncommittedRow()).toHaveAccessibleName('Uncommitted changes, 1 file, not committed yet')
    await expect(window.getByTestId('unified-diff')).toContainText('# edited')

    await writeFile(join(repo, 'README.md'), '# edited again\n')
    await writeFile(join(repo, 'notes.md'), 'notes\n')
    await window.keyboard.press('F5')
    await expect(uncommittedRow()).toHaveAccessibleName('Uncommitted changes, 2 files, not committed yet')
    await expect(sidebar().getByRole('button', { name: /^e2e-outside-changes/ })).toContainText('2 changed')
    await expect(changedFiles().getByRole('option')).toHaveCount(2)
    // README.md stays selected, and its diff is read again.
    await expect(fileRow('README.md')).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByTestId('unified-diff')).toContainText('# edited again')

    // Everything committed in a terminal: the edits, and one more file.
    await commitInFixture(fixtures, repo, 'more.md', 'more\n', 'Committed in a terminal')
    await window.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await expect(uncommittedRow()).toHaveCount(0)
    await expect(commitHeading()).toHaveText('Committed in a terminal')
    await expect(sidebar().getByRole('button', { name: /^e2e-outside-changes/ })).not.toContainText('changed')
  })

  test('marks the conflicted files of a merge left unfinished in a terminal', async () => {
    const repo = await createMergeRepository(fixtures, 'e2e-unfinished-merge')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByRole('option', { name: /Sessions last 30 minutes/ })).toBeVisible()
    await expect(uncommittedRow()).toHaveCount(0)

    await gitInFixture(fixtures, repo, 'merge', '--quiet', 'feature/login').catch(() => {})
    await window.keyboard.press('F5')
    await uncommittedRow().click()
    await expect(marks('session.ts')).toHaveText(['conflict'])
    await expect(marks('login.ts')).toHaveText(['staged'])
    await fileRow('session.ts').click()
    await expect(window.getByTestId('unified-diff')).toContainText('<<<<<<<')
  })
})

test('shows the newest 200 commits of a long history, and the rest on request', async () => {
  const repo = await createLongRepository(fixtures, 'long-history', 230)
  await launch([{ id: 'long', path: repo }])
  const history = window.getByRole('region', { name: 'Commit graph' })
  await expect(history).toContainText('Showing the latest 200 commits · all branches')
  await expect(history.getByRole('option')).toHaveCount(200)

  await history.getByRole('button', { name: 'Show more commits' }).click()
  await expect(history.getByRole('option')).toHaveCount(230)
  await expect(history).toContainText('230 commits · all branches')
  await expect(history.getByRole('button', { name: 'Show more commits' })).toHaveCount(0)
  await expect(diffViewer()).toContainText('Commit 230')
})

test('heads the diff with a real commit’s details, and copies its full hash to the clipboard', async () => {
  await launch()
  const [hash, name, email, subject] = (await fixtureGit(fixtures.sample, 'log', '-1', '--format=%H%x00%an%x00%ae%x00%s', 'HEAD'))
    .trim()
    .split('\0')
  // The sample opens on its uncommitted changes, above the commit.
  await window.getByRole('option', { name: new RegExp(subject!) }).click()
  await expect(commitHeading()).toHaveText(subject!)
  await expect(commitHash()).toHaveText(hash!)
  const details = diffViewer().getByTestId('commit-details')
  await expect(details).toContainText(`${name} <${email}>`)

  await app!.evaluate(({ clipboard }) => clipboard.clear())
  await details.getByRole('button', { name: 'Copy the full hash' }).click()
  await expect(status()).toHaveText(`Copied the full hash of ${hash!.slice(0, 7)}`)
  expect(await app!.evaluate(({ clipboard }) => clipboard.readText())).toBe(hash)
})

test('goes to a parent beyond the history shown, loading only the next page', async () => {
  const repo = await createLongRepository(fixtures, 'parent-next-page', 230)
  await launch([{ id: 'long', path: repo }])
  const rows = window.getByRole('region', { name: 'Commit graph' }).getByRole('option')
  await expect(rows).toHaveCount(200)
  await rows.nth(199).click()
  await expect(commitHeading()).toHaveText('Commit 31')
  const parent = (await fixtureGit(repo, 'rev-parse', '--short=7', 'HEAD~200')).trim()

  await diffViewer().getByRole('button', { name: `Go to parent ${parent}` }).click()
  await expect(commitHeading()).toHaveText('Commit 30')
  await expect(rows).toHaveCount(230)
  await expect(rows.nth(200)).toHaveAttribute('aria-selected', 'true')
  await expect(rows.nth(200)).toBeInViewport()
})

test('asks before going to a parent more than 5,000 commits back, then loads that far and selects it', async () => {
  test.setTimeout(120_000)
  const repo = await createLongRepository(fixtures, 'parent-far-back', 5010, { mergingTheFirst: true })
  await launch([{ id: 'far', path: repo }])
  await expect(commitHeading()).toHaveText('Merge the first commit')
  const first = (await fixtureGit(repo, 'rev-list', '--max-parents=0', '--abbrev-commit', '--abbrev=7', 'HEAD')).trim()
  const question = window.getByRole('dialog', { name: 'Load more than 5,000 commits?' })

  await diffViewer().getByRole('button', { name: `Go to parent ${first}` }).click()
  await expect(question).toBeVisible()
  await expect(question).toContainText(`${first} is more than 5,000 commits back`)
  await question.getByRole('button', { name: 'Load them' }).click()

  await expect(question).toBeHidden()
  await expect(commitHeading()).toHaveText('Commit 1', { timeout: 60_000 })
  const rows = window.getByRole('region', { name: 'Commit graph' }).getByRole('option')
  await expect(rows).toHaveCount(5011)
  await expect(rows.last()).toHaveAttribute('aria-selected', 'true')
})

test('the keyboard moves through a long history a row or a screenful at a time, and Show more commits comes after it', async () => {
  const repo = await createLongRepository(fixtures, 'long-keys', 230)
  await launch([{ id: 'long-keys', path: repo }])
  const history = window.getByRole('region', { name: 'Commit graph' })
  const rows = history.getByRole('option')
  const selectedRow = () => rows.evaluateAll((all) => all.findIndex((row) => row.getAttribute('aria-selected') === 'true'))
  await expect(rows).toHaveCount(200)
  await expect(commitHeading()).toHaveText('Commit 230')

  await rows.first().focus()
  await window.keyboard.press('ArrowDown')
  await expect(rows.nth(1)).toBeFocused()
  await expect(commitHeading()).toHaveText('Commit 229')
  await expect(window.getByTestId('unified-diff').locator('[data-kind="add"]')).toContainText('229')

  // A screenful: further than a row, no further than the rows the pane shows, and onto a row left in view.
  await window.keyboard.press('PageDown')
  await expect(rows.nth(1)).not.toBeFocused()
  const visibleRows = await history.locator('.overflow-auto').evaluate((pane) => Math.floor(pane.clientHeight / 32))
  const landedOn = await selectedRow()
  expect(landedOn - 1).toBeGreaterThan(1)
  expect(landedOn - 1).toBeLessThanOrEqual(visibleRows)
  await expect(rows.nth(landedOn)).toBeFocused()
  expect(await historyRowClearance(rows.nth(landedOn)), 'the row a page ends on is in sight').toBeGreaterThanOrEqual(-1)
  await expect(commitHeading()).toHaveText(`Commit ${230 - landedOn}`)
  await window.keyboard.press('PageUp')
  await expect(rows.nth(1)).toBeFocused()

  await window.keyboard.press('End')
  await expect(rows.nth(199)).toBeFocused()
  expect(await historyRowClearance(rows.nth(199)), 'the last row is in sight').toBeGreaterThanOrEqual(-1)
  await expect(commitHeading()).toHaveText('Commit 31')

  // The button is not a row: the arrow keys stop at the last commit, and Tab goes on to it.
  await window.keyboard.press('ArrowDown')
  await expect(rows.nth(199)).toBeFocused()
  await window.keyboard.press('Tab')
  await expect(history.getByRole('button', { name: 'Show more commits' })).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(rows).toHaveCount(230)
  // The commit the keys were on is still the selected one, and the list goes on from it.
  expect(await selectedRow()).toBe(199)
  await window.keyboard.press('Shift+Tab')
  await expect(rows.nth(199)).toBeFocused()
  await window.keyboard.press('ArrowDown')
  await expect(rows.nth(200)).toBeFocused()
  await expect(commitHeading()).toHaveText('Commit 30')
})

test('shows a renamed and edited file as one rename, diffed against its old self', async () => {
  const repo = await createScratchRepository(fixtures, 'with-rename')
  const notes = Array.from({ length: 8 }, (_, i) => `note ${i + 1}`)
  await commitInFixture(fixtures, repo, 'notes.txt', notes.join('\n') + '\n', 'Take notes')
  const edited = notes.map((line, i) => (i === 2 ? 'note three, edited' : line))
  await renameInFixture(fixtures, repo, 'notes.txt', 'docs/notes.md', 'Move the notes', edited.join('\n') + '\n')
  await launch([{ id: 'with-rename', path: repo }])

  await expect(diffViewer()).toContainText('Move the notes')
  await expect(diffViewer()).toContainText('1 file changed')
  await expect(diffViewer()).toContainText('renamed from notes.txt')
  const diff = window.getByTestId('unified-diff')
  await expect(diff.locator('[data-kind="del"]')).toHaveText([/note 3/])
  await expect(diff.locator('[data-kind="add"]')).toHaveText([/note three, edited/])
})

test('summarises a large diff, says when one is too large for git’s output, and lists thousands of files', async () => {
  const repo = await createScratchRepository(fixtures, 'large-diffs')
  // In git's order: big.txt, then 3,000 files under gen/, then huge.txt, which is last.
  const files = new Map([['big.txt', Array.from({ length: 2500 }, (_, i) => `line ${i}`).join('\n') + '\n']])
  for (let i = 0; i < 3000; i++) files.set(`gen/file${String(i).padStart(4, '0')}.txt`, `generated ${i}\n`)
  files.set('huge.txt', 'huge in name only\n')
  await commitManyInFixture(fixtures, repo, files, 'Add generated and huge files')
  await launch([{ id: 'large-diffs', path: repo }])

  await expect(diffViewer()).toContainText('3,002 files changed')
  const summary = window.getByTestId('large-diff')
  await expect(summary).toContainText('2,500 lines added and 0 removed')
  await summary.getByRole('button', { name: 'Show the diff anyway' }).click()
  await expect(window.getByTestId('unified-diff').locator('[data-kind="add"]')).toHaveCount(2500)

  // Main answers as it does for a diff over git's 64 MB (proved with real git, at a small limit, in
  // GitCliDataSource.spec), without this test writing 64 MB.
  await answerSlowly(IpcChannel.GetFileDiff, { ok: false, message: DIFF_TOO_LARGE }, 0)
  const rows = window.getByRole('listbox', { name: 'Changed files' }).getByRole('option')
  expect(await rows.count(), 'rows in the page').toBeLessThan(60)
  await rows.first().focus()
  await window.keyboard.press('End')
  const huge = window.getByRole('listbox', { name: 'Changed files' }).getByRole('option', { name: /huge\.txt/ })
  await expect(huge).toBeFocused()
  await expect(huge).toHaveAttribute('aria-posinset', '3002')
  await expect(diffViewer()).toContainText(DIFF_TOO_LARGE)
  await expect(status()).toHaveText(DIFF_TOO_LARGE)
  // The diff area says it: there is no toast to dismiss as well.
  await expect(window.getByTestId('toasts').locator('[data-kind]')).toHaveCount(0)
})

test.describe('checking out branches', () => {
  let repo: string
  let repositories = 0
  const checkoutButton = () => sidebar().getByRole('button', { name: 'Checkout', exact: true })
  const headInGit = async () => (await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).trim()

  test.beforeEach(async () => {
    repo = await createRepositoryWithRemote(fixtures, `checkout-e2e-${++repositories}`)
  })

  test('switches to a local branch', async () => {
    await launch([{ id: 'repo', path: repo }])
    await branchRow('feature/local').click()
    await checkoutButton().click()
    await expect(status()).toHaveText('Switched to feature/local')
    await expect(window.getByTestId('header-branch')).toHaveText('feature/local')
    await expect(sidebar().getByRole('button', { name: /^feature\/local\s*HEAD/ })).toBeVisible()
    expect(await headInGit()).toBe('feature/local')
  })

  test('the arrow keys select a real repository’s branches, local then remote, and Checkout is a key away', async () => {
    await launch([{ id: 'repo', path: repo }])
    await expect(commitHeading()).toBeVisible()
    await sidebar().getByRole('button', { name: /^main\s*HEAD/ }).focus()

    await window.keyboard.press('Home')
    await expect(branchRow('feature/local')).toBeFocused()
    await expect(branchRow('feature/local')).toHaveAttribute('aria-pressed', 'true')
    const tip = (await fixtureGit(repo, 'rev-parse', '--short=7', 'feature/local')).trim()
    await expect(status()).toHaveText(`Selected feature/local (tip ${tip})`)
    await expect(commitHash()).toHaveText(new RegExp(`^${tip}`))

    // The end of the list is a remote branch: the keys run from Local into Remote.
    await window.keyboard.press('End')
    await expect(sidebar().getByRole('grid', { name: 'Remote branches' }).locator('button:focus')).toHaveAttribute('aria-pressed', 'true')
    await expect(status()).toHaveText(/^Selected origin\//)

    await window.keyboard.press('Home')
    await window.keyboard.press('ArrowRight')
    await expect(checkoutButton()).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('Switched to feature/local')
    expect(await headInGit()).toBe('feature/local')
  })

  test('checks out a remote branch as a new local branch that tracks it', async () => {
    await launch([{ id: 'repo', path: repo }])
    await sidebar().getByRole('button', { name: 'origin/feature/remote', exact: true }).click()
    await checkoutButton().click()
    await expect(status()).toHaveText('Switched to a new branch feature/remote, tracking origin/feature/remote')
    await expect(window.getByTestId('header-branch')).toHaveText('feature/remote')
    await expect(sidebar().getByRole('button', { name: /^feature\/remote\s*HEAD/ })).toBeVisible()
    expect((await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/remote@{upstream}')).trim()).toBe('origin/feature/remote')
  })

  test('asks before leaving a detached HEAD’s commits behind; Esc keeps them, Switch anyway leaves', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--detach', 'main')
    await commitInFixture(fixtures, repo, 'a.txt', 'a\n', 'Detached one')
    await commitInFixture(fixtures, repo, 'b.txt', 'b\n', 'Detached two')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByTestId('header-branch')).toHaveText('detached HEAD')

    await sidebar().getByRole('button', { name: 'main', exact: true }).click()
    await checkoutButton().click()
    const dialog = window.getByRole('dialog', { name: 'Leave 2 commits behind?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('After switching to main')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()

    await window.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Checkout cancelled; nothing changed')
    expect(await headInGit()).toBe('HEAD')

    await checkoutButton().click()
    await dialog.getByRole('button', { name: 'Switch anyway' }).click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect(await headInGit()).toBe('main')
  })
})

test.describe('creating branches', () => {
  let repo: string
  let repositories = 0
  const dialog = () => window.getByRole('dialog', { name: 'New branch' })
  const headInGit = async () => (await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).trim()
  const tipInGit = async (ref: string) => (await fixtureGit(repo, 'rev-parse', ref)).trim()

  test.beforeEach(async () => {
    repo = await createRepositoryWithRemote(fixtures, `new-branch-e2e-${++repositories}`)
  })

  async function openDialog(): Promise<void> {
    await expect(diffHeading()).toBeVisible()
    await sidebar().getByRole('button', { name: 'New branch…' }).click()
    await expect(dialog()).toBeVisible()
  }

  test('creates a branch from a remote branch and switches to it, tracking nothing', async () => {
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByLabel('Branch to start from').selectOption({ label: 'origin/feature/remote' })
    await dialog().getByLabel('Branch name').fill('feature/next')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog()).toBeHidden()
    await expect(status()).toHaveText('Switched to a new branch feature/next, from origin/feature/remote')
    await expect(window.getByTestId('header-branch')).toHaveText('feature/next')
    await expect(sidebar().getByRole('button', { name: /^feature\/next\s*HEAD/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await headInGit()).toBe('feature/next')
    expect(await tipInGit('refs/heads/feature/next')).toBe(await tipInGit('refs/remotes/origin/feature/remote'))
    await expect(fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/next@{upstream}')).rejects.toThrow()
  })

  test('creates a branch at an older commit without switching', async () => {
    const first = (await fixtureGit(repo, 'rev-list', '--max-parents=0', 'HEAD')).trim()
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByRole('radio', { name: 'Commit' }).check()
    await dialog().getByLabel('Commit to start from').selectOption(first)
    await dialog().getByRole('checkbox', { name: 'Check out the new branch' }).uncheck()
    await dialog().getByLabel('Branch name').fill('from-the-start')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(status()).toHaveText(`Created from-the-start from ${first.slice(0, 7)}`)
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    await expect(commitHash()).toHaveText(new RegExp(`^${first.slice(0, 7)}`))
    expect(await tipInGit('refs/heads/from-the-start')).toBe(first)
    expect(await headInGit()).toBe('main')
  })

  test('a switch git refuses keeps the dialog open with the reason, and creates nothing', async () => {
    await commitInFixture(fixtures, repo, 'shared.txt', 'on main\n', 'Add shared on main')
    await writeFile(join(repo, 'shared.txt'), 'edited\n')
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByLabel('Branch to start from').selectOption({ label: 'feature/local' })
    await dialog().getByLabel('Branch name').fill('topic')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog().getByRole('alert')).toHaveText(
      'your changes to shared.txt would be overwritten by switching to topic. Commit or stash them first.',
    )
    await expect(fixtureGit(repo, 'rev-parse', '--verify', 'refs/heads/topic')).rejects.toThrow()
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog()).toBeHidden()
    expect(await headInGit()).toBe('main')
  })

  test('a failing post-checkout hook doesn’t make a branch that was created look as if it wasn’t', async () => {
    // Git's switch exits with this hook's status, although by then the branch exists and is checked out.
    await mkdir(join(repo, '.git', 'hooks'), { recursive: true })
    await writeFile(join(repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\necho "lint: command not found" >&2\nexit 1\n', { mode: 0o755 })
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByLabel('Branch name').fill('topic')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog()).toBeHidden()
    await expect(status()).toHaveText(
      'Switched to a new branch topic, from main; the repository’s post-checkout hook failed: lint: command not found',
    )
    await expect(window.getByTestId('header-branch')).toHaveText('topic')
    expect(await headInGit()).toBe('topic')
  })
})

test.describe('deleting branches', () => {
  let repo: string
  let name: string
  let repositories = 0
  const branch = (label: string) => sidebar().getByRole('button', { name: label, exact: true })
  const question = (label: string) => window.getByRole('dialog', { name: `Delete ${label}?` })
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const hasRef = (folder: string, ref: string) =>
    fixtureGit(folder, 'rev-parse', '--verify', '--quiet', ref).then(
      () => true,
      () => false,
    )

  test.beforeEach(async () => {
    name = `delete-e2e-${++repositories}`
    repo = await createRepositoryWithRemote(fixtures, name)
    // What a clone would have: git before 2.48 doesn't set it on a fetch.
    await gitInFixture(fixtures, repo, 'remote', 'set-head', 'origin', 'main')
  })

  /** Selects a branch and presses its Delete button. */
  async function pressDelete(label: string): Promise<void> {
    await branchRow(label).click()
    await branch(`Delete ${label}`).click()
  }

  test('deletes a local branch that is also on origin without asking, and leaves origin’s alone', async () => {
    const tip = await tipOf(repo, 'feature/local')
    await launch([{ id: 'repo', path: repo }])
    await expect(branch('Delete main')).toBeDisabled()
    await pressDelete('feature/local')
    await expect(status()).toHaveText(`Deleted feature/local (was ${tip.slice(0, 7)})`)
    await expect(branchRow('feature/local')).toHaveCount(0)
    expect(await hasRef(repo, 'refs/heads/feature/local')).toBe(false)
    expect(await tipOf(originOf(fixtures, name), 'feature/local')).toBe(tip)
  })

  test('asks before commits are left on no branch; Esc keeps them, Delete takes them', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'spike')
    await commitInFixture(fixtures, repo, 'spike.txt', 'spike\n', 'Try something')
    await gitInFixture(fixtures, repo, 'switch', '--quiet', 'main')
    const tip = (await tipOf(repo, 'spike')).slice(0, 7)
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('spike')
    await expect(question('spike')).toContainText('1 commit is on no other branch or tag')
    await expect(question('spike')).toContainText(tip)
    await window.keyboard.press('Escape')
    await expect(question('spike')).toBeHidden()
    expect(await hasRef(repo, 'refs/heads/spike')).toBe(true)

    await branch('Delete spike').click()
    await question('spike').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText(`Deleted spike (was ${tip})`)
    expect(await hasRef(repo, 'refs/heads/spike')).toBe(false)
  })

  test('deletes a remote branch on origin, and its local copy when asked to', async () => {
    await gitInFixture(fixtures, repo, 'branch', '--track', 'feature/remote', 'origin/feature/remote')
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/feature/remote')
    const dialog = question('origin/feature/remote')
    await dialog.getByRole('checkbox', { name: 'Also delete local feature/remote' }).check()
    await expect(dialog).toContainText('1 commit is on no other branch or tag')
    await dialog.getByRole('button', { name: 'Delete both' }).click()
    await expect(status()).toHaveText(/^Deleted origin\/feature\/remote \(was \w{7}\) · Deleted feature\/remote \(was \w{7}\)$/)
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/feature/remote')).toBe(false)
    expect(await hasRef(repo, 'refs/remotes/origin/feature/remote')).toBe(false)
    expect(await hasRef(repo, 'refs/heads/feature/remote')).toBe(false)
  })

  test('keeps a remote branch a colleague has pushed to since the last fetch', async () => {
    const colleague = await cloneOriginInFixture(fixtures, name)
    await gitInFixture(fixtures, colleague, 'switch', '--quiet', 'feature/remote')
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Colleague’s work')
    await gitInFixture(fixtures, colleague, 'push', '--quiet')
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/feature/remote')
    await question('origin/feature/remote').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText(
      'Failed: origin/feature/remote has changed on the remote since the last fetch. Fetch, then try again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'feature/remote')).toBe(await tipOf(colleague, 'HEAD'))
    await expect(branch('origin/feature/remote')).toBeAttached()
  })

  test('asks origin before deleting what the repository has as its default branch, and keeps it when it still is', async () => {
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/main')
    await expect(question('origin/main').getByTestId('listed-as-default')).toContainText('default branch')
    await expect(question('origin/main').getByTestId('may-sign-in')).toContainText('possibly twice')
    await question('origin/main').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText('Failed: origin/main is its remote’s default branch, which can’t be deleted here')
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/main')).toBe(true)
    await expect(branch('origin/main')).toBeAttached()
  })

  test('deletes a branch the repository still has as origin’s default, now that origin’s default is another', async () => {
    // What a clone made while feature/remote was the default would still say: no fetch updates it.
    await gitInFixture(fixtures, repo, 'remote', 'set-head', 'origin', 'feature/remote')
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/feature/remote')
    await expect(question('origin/feature/remote').getByTestId('listed-as-default')).toContainText('default branch')
    await question('origin/feature/remote').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText(/^Deleted origin\/feature\/remote \(was \w{7}\)$/)
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/feature/remote')).toBe(false)
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/main')).toBe(true)
  })

  test('knows which branch is checked out though a tag has its name, and says from the keyboard why it stays', async () => {
    // `git symbolic-ref --short HEAD` answers 'heads/main' here, to tell the branch from the tag.
    await gitInFixture(fixtures, repo, 'tag', 'main')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    const bin = branch('Delete main')
    await expect(bin).toBeDisabled()
    // Not really disabled, which would take it out of reach of the keyboard: it can be focused and pressed.
    await bin.focus()
    await expect(bin).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('main is checked out: check out another branch to delete it')
    expect(await hasRef(repo, 'refs/heads/main')).toBe(true)
  })

  test('says “Deleting…” of the branch being deleted, not of another row selected meanwhile', async () => {
    await launch([{ id: 'repo', path: repo }])
    await expect(commitHeading()).toBeVisible()
    await answerSlowly(IpcChannel.DeleteBranch, { ok: true, value: { message: 'Deleted feature/local (was 0000000)' } }, 2500)
    await pressDelete('feature/local')
    await expect(branch('Deleting feature/local…')).toBeDisabled()

    await branch('origin/feature/remote').click()
    await expect(branch('Delete origin/feature/remote')).toBeDisabled()
    await expect(sidebar().getByRole('button', { name: /^Deleting / })).toHaveCount(0)
    await expect(status()).toHaveText('Deleted feature/local (was 0000000)')
  })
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
      contents.openDevTools()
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

test.describe('fetching, pulling and pushing', () => {
  let name: string
  let repo: string
  /** A colleague's clone of the same origin, who pushes the commits there is to fetch and pull. */
  let colleague: string
  let repositories = 0
  const headerButton = (label: string) => window.getByRole('banner').getByRole('button', { name: label, exact: true })
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const colleaguePushes = async (...files: string[]) => {
    for (const file of files) await commitInFixture(fixtures, colleague, file, `${file}\n`, `Colleague adds ${file}`)
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
  }

  test.beforeEach(async () => {
    name = `remote-e2e-${++repositories}`
    repo = await createRepositoryWithRemote(fixtures, name)
    colleague = await cloneOriginInFixture(fixtures, name)
  })

  test('Fetch brings in a colleague’s commit and shows the branch is behind', async () => {
    await rm(join(repo, '.git', 'FETCH_HEAD'))
    await launch([{ id: 'repo', path: repo }])
    await expect(window.locator('footer')).toContainText('Last fetch: never')
    await colleaguePushes('theirs.txt')

    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch updated')
    await expect(window.getByRole('banner')).toContainText('↓1 vs origin')
    await expect(window.locator('footer')).toContainText('Last fetch: just now')
    expect(await tipOf(repo, 'origin/main')).toBe(await tipOf(colleague, 'main'))
  })

  test('each branch shows its tip’s short hash, and a fetch moves the remote branch’s hash', async () => {
    await launch([{ id: 'repo', path: repo }])
    const branchHash = (name: string) => branchRow(name).getByTestId('branch-hash')
    const tip = (await tipOf(repo, 'main')).slice(0, 7)
    await expect(branchHash('main')).toHaveText(tip)
    await expect(branchHash('origin/main')).toHaveText(tip)

    await colleaguePushes('theirs.txt')
    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch updated')
    await expect(branchHash('origin/main')).toHaveText((await tipOf(colleague, 'main')).slice(0, 7))
    await expect(branchHash('main')).toHaveText(tip)
  })

  test('says what each branch tracks: nothing though origin has its name, another branch, and one a colleague deleted', async () => {
    // feature/local was never made to track origin/feature/local. 'release' tracks a branch that isn't called release.
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--track', 'release', 'origin/main')
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--track', 'feature/remote', 'origin/feature/remote')
    await launch([{ id: 'repo', path: repo }])
    const tracking = (branch: string) => branchRow(branch).getByTestId('branch-tracking')

    await expect(tracking('feature/local')).toHaveText('not tracking origin/feature/local')
    await expect(branchRow('feature/local')).toHaveAccessibleName(
      'feature/local This branch isn’t tracking origin/feature/local, though it has the same name',
    )
    await expect(tracking('release')).toHaveText('tracks origin/main')
    await expect(tracking('feature/remote')).toHaveCount(0)
    await expect(tracking('main')).toHaveCount(0)

    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')
    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch removed')
    await expect(tracking('feature/remote')).toHaveText('remote deleted')
    await expect(tracking('feature/remote')).toHaveAttribute('data-kind', 'warning')

    // The header says the same of the checked-out branch, and names the branch it is compared with.
    const headerSync = window.getByTestId('header-sync')
    const checkOut = async (branch: string) => {
      await branchRow(branch).click()
      await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
      await expect(window.getByTestId('header-branch')).toHaveText(branch)
    }
    await checkOut('feature/remote')
    await expect(headerSync).toHaveText('origin/feature/remote was deleted')
    await checkOut('feature/local')
    await expect(headerSync).toHaveText('not tracking origin/feature/local')
    await commitInFixture(fixtures, repo, 'release.txt', 'release\n', 'Release work')
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--force', 'release', 'feature/local')
    await checkOut('release')
    await expect(headerSync).toHaveText('↑2 vs origin/main')
  })

  test('in a repository with no remote, no branch is marked and the header says nothing of tracking', async () => {
    const alone = await createScratchRepository(fixtures, `no-remote-e2e-${repositories}`)
    await gitInFixture(fixtures, alone, 'branch', '--quiet', 'topic')
    await launch([{ id: 'alone', path: alone }])
    await expect(sidebar().getByRole('button', { name: 'topic', exact: true })).toBeVisible()
    await expect(sidebar().getByTestId('branch-tracking')).toHaveCount(0)
    await expect(window.getByTestId('header-sync')).toHaveCount(0)
  })

  test('Pull fast-forwards the checked-out branch, and the new commits show', async () => {
    await launch([{ id: 'repo', path: repo }])
    await colleaguePushes('one.txt', 'two.txt')

    await headerButton('Pull').click()
    await expect(status()).toHaveText('Pulled 2 commits from origin/main')
    await expect(window.getByRole('option', { name: /Colleague adds two\.txt/ })).toBeVisible()
    await expect(window.getByRole('banner')).not.toContainText('vs origin')
    expect(await tipOf(repo, 'main')).toBe(await tipOf(colleague, 'main'))
  })

  test('when both sides have new commits, Pull changes nothing and offers the merge, which works', async () => {
    await gitInFixture(fixtures, repo, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, repo, 'config', 'user.email', 'grace@example.com')
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Mine')
    const mine = await tipOf(repo, 'main')
    await launch([{ id: 'repo', path: repo }])
    await colleaguePushes('theirs.txt')

    await headerButton('Pull').click()
    await expect(status()).toHaveText('main and origin/main both have new commits, so Pull can’t just move main forward')
    await expect(window.getByRole('banner')).toContainText('↑1 ↓1 vs origin')
    expect(await tipOf(repo, 'main')).toBe(mine)

    const dialog = window.getByRole('dialog', { name: 'Merge origin/main into main?' })
    await expect(dialog.getByTestId('merge-conflicts')).toHaveText('No conflicts.')
    await dialog.getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Merged origin/main into main (1 commit)')
    await expect(window.getByRole('option', { name: /Merge remote-tracking branch 'origin\/main'/ })).toBeVisible()
    expect(await fixtureGit(repo, 'log', '-1', '--format=%P').then((out) => out.trim())).toBe(`${mine} ${await tipOf(colleague, 'main')}`)
  })

  test('with a local branch named like a remote one, the Merge dialog says which is merged, and merges that one', async () => {
    // Someone made a local branch called origin/main and committed to it; origin's main is elsewhere.
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'origin/main')
    await commitInFixture(fixtures, repo, 'stray.txt', 'stray\n', 'Work on the stray branch')
    await gitInFixture(fixtures, repo, 'switch', '--quiet', 'main')
    await launch([{ id: 'repo', path: repo }])

    await headerButton('Merge…').click()
    const dialog = window.getByRole('dialog', { name: 'Merge into main' })
    const sharedNameNote = dialog.getByTestId('merge-shared-name')
    await dialog.getByLabel('Branch to merge').selectOption('feature/local')
    await expect(dialog.getByTestId('merge-effect')).toContainText('feature/local has 1 commit that main doesn’t.')
    await expect(sharedNameNote).toBeHidden()

    await dialog.getByLabel('Branch to merge').selectOption('origin/main')
    await expect(sharedNameNote).toHaveText(
      'origin/main is the name of a local branch and of a remote one. This merges the local branch. To merge the remote one, rename or delete the local branch first.',
    )
    await expect(dialog.getByTestId('merge-effect')).toHaveText(
      'origin/main has 1 commit that main doesn’t. main moves forward to origin/main; no merge commit.',
    )
    await dialog.getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Moved main forward to origin/main (1 commit)')
    expect(await tipOf(repo, 'main')).toBe(await tipOf(repo, 'refs/heads/origin/main'))
    expect(await tipOf(repo, 'main')).not.toBe(await tipOf(repo, 'refs/remotes/origin/main'))
  })

  test('Push sends the branch’s commits, and the branch is level with origin again', async () => {
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Mine')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByRole('banner')).toContainText('↑1 vs origin')

    await headerButton('Push').click()
    await expect(status()).toHaveText('Pushed 1 commit to origin/main')
    await expect(window.getByRole('banner')).not.toContainText('vs origin')
    expect(await tipOf(originOf(fixtures, name), 'main')).toBe(await tipOf(repo, 'main'))
  })

  test('Push refuses when origin has commits the branch lacks, and origin keeps them', async () => {
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Mine')
    await launch([{ id: 'repo', path: repo }])
    await colleaguePushes('theirs.txt')

    await headerButton('Push').click()
    await expect(status()).toHaveText('Failed: origin/main has commits that main doesn’t have. Pull them first, then push again.')
    await expect(window.getByTestId('toasts').getByRole('alert').getByRole('paragraph')).toHaveText(
      'Failed: origin/main has commits that main doesn’t have. Pull them first, then push again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'main')).toBe(await tipOf(colleague, 'main'))
  })

  /** Focuses a header button and presses it from the keyboard, which reaches one that is marked unavailable too. */
  const pressFromKeyboard = async (label: string) => {
    await headerButton(label).focus()
    await expect(headerButton(label)).toBeFocused()
    await window.keyboard.press('Enter')
  }
  const expectUnavailable = async (label: string, reason: string) => {
    await expect(headerButton(label)).toHaveAttribute('aria-disabled', 'true')
    await expect(headerButton(label)).toHaveAccessibleDescription(reason)
  }

  test('on a new branch Pull says there is nothing to pull, and Push creates the branch on origin, which it then tracks', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'feature/fresh')
    await commitInFixture(fixtures, repo, 'fresh.txt', 'fresh\n', 'Fresh work')
    await launch([{ id: 'repo', path: repo }])

    await expectUnavailable('Pull', 'feature/fresh is local only, so there is nothing to pull')
    await pressFromKeyboard('Pull')
    await expect(status()).toHaveText('feature/fresh is local only, so there is nothing to pull')
    await expect(window.getByTestId('toasts').getByRole('alert')).toHaveCount(0)

    await expect(headerButton('Push')).toHaveAccessibleDescription('Push will create origin/feature/fresh and track it')
    await headerButton('Push').click()
    await expect(status()).toHaveText('Pushed feature/fresh to origin as a new branch; it now tracks origin/feature/fresh')
    await expect(sidebar().getByRole('button', { name: 'origin/feature/fresh', exact: true })).toBeVisible()
    expect((await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/fresh@{upstream}')).trim()).toBe('origin/feature/fresh')
    await expect(headerButton('Pull')).toBeEnabled()
    await expect(headerButton('Push')).toHaveAccessibleDescription('')
  })

  test('with no remote, Fetch, Pull and Push are all unavailable, and pressing one says why', async () => {
    const alone = await createScratchRepository(fixtures, `nowhere-e2e-${repositories}`)
    await launch([{ id: 'alone', path: alone }])
    for (const label of ['Fetch', 'Pull', 'Push']) await expectUnavailable(label, 'This repository has no remote')

    await pressFromKeyboard('Fetch')
    await expect(status()).toHaveText('This repository has no remote')
    await expect(window.getByTestId('toasts').getByRole('alert')).toHaveCount(0)
  })

  test('with a detached HEAD, Pull and Push say that no branch is checked out, and Fetch still runs', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--detach')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByTestId('header-branch')).toHaveText('detached HEAD')
    for (const label of ['Pull', 'Push']) await expectUnavailable(label, 'No branch is checked out')

    await pressFromKeyboard('Push')
    await expect(status()).toHaveText('No branch is checked out')
    await expect(headerButton('Fetch')).toBeEnabled()
    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: everything was up to date')
  })

  test('with several remotes and none called origin, a new branch has nowhere to be pushed, and Push says so', async () => {
    await gitInFixture(fixtures, repo, 'remote', 'rename', 'origin', 'upstream')
    await gitInFixture(fixtures, repo, 'remote', 'add', 'backup', originOf(fixtures, name))
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'feature/fresh')
    await launch([{ id: 'repo', path: repo }])

    await expectUnavailable('Push', 'No remote is called origin, so there is nowhere to push it')
    await expectUnavailable('Pull', 'feature/fresh is local only, so there is nothing to pull')
    await pressFromKeyboard('Push')
    await expect(status()).toHaveText('No remote is called origin, so there is nowhere to push it')
    await expect(headerButton('Fetch')).toBeEnabled()
  })

  test('once its remote branch is deleted, Pull says so and Push offers to create it again', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--track', '-c', 'feature/remote', 'origin/feature/remote')
    await launch([{ id: 'repo', path: repo }])
    await expect(headerButton('Pull')).toBeEnabled()
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')

    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch removed')
    await expectUnavailable('Pull', 'origin/feature/remote was deleted')
    await expect(headerButton('Push')).toHaveAccessibleDescription('Push will create origin/feature/remote again')
    await headerButton('Push').click()
    await expect(status()).toHaveText('Pushed feature/remote, creating origin/feature/remote again')
    await expect(headerButton('Pull')).toBeEnabled()
  })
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
  userData = await mkdtemp(join(tmpdir(), 'git-manager-userdata-'))
  await open({ ...withoutPath, PATH: join(tmpdir(), 'no-git-here'), GIT_MANAGER_USER_DATA: userData } as Record<string, string>)
  await expect(window.getByRole('heading', { name: 'Git Manager needs Git for Windows' })).toBeVisible()
  await expect(window.getByText('Git wasn’t found on this computer.')).toBeVisible()
})
