import { expect, test } from '@playwright/test'
import { createLongRepository, fixtureGit } from '../electron/main/git/__tests__/fixtures'
import { historyRowClearance } from '../e2e/support/pageChecks'
import { app, commitHash, commitHeading, diffViewer, fixtures, launch, status, useDesktopApp, window } from './support/desktopApp'
import { withMachineLock } from './support/machineLock'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: the history: long histories, a commit’s details, going to a parent, and the keys. The others, by
// area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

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

  // The Windows clipboard is one for the machine: another run of this suite (from another worktree) must not
  // write it between this one's clearing it and reading it back.
  await withMachineLock('e2e-clipboard', async () => {
    await app!.evaluate(({ clipboard }) => clipboard.clear())
    await details.getByRole('button', { name: 'Copy the full hash' }).click()
    await expect(status()).toHaveText(`Copied the full hash of ${hash!.slice(0, 7)}`)
    expect(await app!.evaluate(({ clipboard }) => clipboard.readText())).toBe(hash)
  })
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
