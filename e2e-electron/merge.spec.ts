import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  MERGE_TEXT,
  commitInFixture,
  createMergeRepository,
  fixtureGit,
  gitInFixture,
  moveFoldersInFixture,
} from '../electron/main/git/__tests__/fixtures'
import { IpcChannel } from '../electron/shared/channels'
import {
  answerSlowly,
  app,
  branchRow,
  fixtures,
  launch,
  pressEscapeRepeatedly,
  relaunch,
  sidebar,
  status,
  useDesktopApp,
  window,
} from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: merging, on a real repository. The others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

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

  const historyRows = () => window.getByRole('listbox', { name: 'Commits' }).getByRole('option')

  async function pickBranch(branch: string) {
    await window.getByRole('banner').getByRole('button', { name: 'Merge…' }).click()
    await mergeDialog().getByLabel('Branch to merge').selectOption(branch)
  }

  test('files whose folder was moved are put where the dialog says they will be', async () => {
    await moveFoldersInFixture(fixtures, repo)
    await window.keyboard.press('F5')
    await expect(window.getByRole('option', { name: /Sort the helpers into folders/ })).toBeVisible()
    await pickBranch('feature/money')
    await expect(mergeDialog().getByTestId('merge-conflicts')).toHaveText('No conflicts.')
    await expect(mergeDialog().getByTestId('merge-places').getByRole('paragraph')).toHaveText([
      'utils/ was moved to lib/, so utils/money.ts will go in lib/ too.',
      'The files around tools/tax.ts have moved, but it will stay where it is.',
    ])
    await mergeDialog().getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Merged feature/money into main (1 commit)')
    expect(await onDisk('lib/money.ts')).toBe('export const money = 1\n')
    expect(await onDisk('tools/tax.ts')).toBe('export const tax = 2\n')
    expect(await git('status', '--porcelain=v1')).toBe('')
  })

  test('a merge commit heads the history at once, though the repository list takes long to read', async () => {
    const selected = historyRows().filter({ hasText: 'Sessions last 30 minutes' })
    await selected.click()
    await listRepositoriesSlowly()
    await pickBranch('feature/apart')
    await mergeDialog().getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Merged feature/apart into main (1 commit)')

    const merge = historyRows().first()
    await expect(merge).toContainText("Merge branch 'feature/apart'")
    await expect(merge).toContainText((await git('rev-parse', 'main')).slice(0, 7))
    await expect(merge.getByTestId('commit-description')).toContainText('main')
    await expect(merge).toBeInViewport()
    await expect(branchRow('main')).toHaveAccessibleDescription((await git('rev-parse', 'main')).slice(0, 7))
    // The commit the user was on is still the one selected.
    await expect(selected).toHaveAttribute('aria-selected', 'true')
    // All of it while the list was still being read.
    await expect.poll(listReadings).toEqual({ begun: 1, ended: 0 })
  })

  /** From now on the app waits far longer for the repository list than these tests do: there are many on it, say. */
  async function listRepositoriesSlowly() {
    await app!.evaluate(({ ipcMain }, channel) => {
      const readings = { begun: 0, ended: 0 }
      Object.assign(globalThis, { listReadings: readings })
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, async () => {
        readings.begun++
        await new Promise((resolve) => setTimeout(resolve, 60_000))
        readings.ended++
        return { ok: true, value: [] }
      })
    }, IpcChannel.ListRepositories)
  }

  const listReadings = () =>
    app!.evaluate(() => (globalThis as unknown as { listReadings: { begun: number; ended: number } }).listReadings)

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
    // No new commit: the history shows main on the other branch's, which it already had.
    const ahead = historyRows().filter({ hasText: 'Get ahead' })
    await expect(ahead.getByTestId('commit-description')).toHaveText(/main.*feature\/ahead|feature\/ahead.*main/)
    await expect(historyRows().filter({ hasText: 'Merge branch' })).toHaveCount(0)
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
