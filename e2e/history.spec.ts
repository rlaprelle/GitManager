import { type Locator, type Page, expect, test } from '@playwright/test'
import { historyRowClearance } from './support/pageChecks'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: the history, the changed files and a commit’s details. The others, by area, are beside it.

useBrowserApp()

test.describe('moving through the history and the changed files with the keyboard', () => {
  const commits = (page: Page) => page.getByRole('listbox', { name: 'Commits' })
  const changedFiles = (page: Page) => page.getByRole('listbox', { name: 'Changed files' })
  const shortHashOf = (row: Locator) => row.locator('span.font-mono').last().innerText()

  test('the history is one Tab stop, and the arrow keys, Home and End move through it, showing each commit', async ({ page }) => {
    const rows = commits(page).getByRole('option')
    await expect(rows).toHaveCount(10)
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true')
    await rows.first().focus()

    await page.keyboard.press('ArrowDown')
    await expect(rows.nth(1)).toBeFocused()
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(rows.first()).toHaveAttribute('aria-selected', 'false')
    await expect(status(page)).toHaveText(`Viewing commit ${await shortHashOf(rows.nth(1))}`)
    await expectCommit(page, await shortHashOf(rows.nth(1)))

    // The end of the list is where the keys stop: there is no going round to the top.
    await page.keyboard.press('End')
    await expect(rows.last()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows.last()).toBeFocused()
    await expectCommit(page, await shortHashOf(rows.last()))
    await expect(changedFiles(page).getByRole('option').first()).toBeVisible()

    await page.keyboard.press('Home')
    await expect(rows.first()).toBeFocused()
    await expectCommit(page, '9f3a1c2', 'Add reservation expiry job')
    await expect(page.getByTestId('unified-diff')).toContainText('public class ReservationExpiryJob')

    // Tab leaves the list, and coming back lands on the selected commit, not the first row.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(commits(page).locator('[tabindex="0"]')).toHaveCount(1)
    await page.keyboard.press('Tab')
    await expect(commits(page).locator(':focus')).toHaveCount(0)
    await page.keyboard.press('Shift+Tab')
    await expect(rows.nth(2)).toBeFocused()
  })

  test('the row the keys are on shows the focus ring, and Enter on a row does what a click does', async ({ page }) => {
    const rows = commits(page).getByRole('option')
    await rows.first().focus()
    await page.keyboard.press('ArrowDown')
    const outline = await rows.nth(1).evaluate((row) => {
      const style = getComputedStyle(row)
      return { style: style.outlineStyle, width: style.outlineWidth }
    })
    expect(outline).toEqual({ style: 'solid', width: '2px' })

    await rows.nth(4).focus()
    await page.keyboard.press('Enter')
    await expect(rows.nth(4)).toHaveAttribute('aria-selected', 'true')
    await expect(status(page)).toHaveText(`Viewing commit ${await shortHashOf(rows.nth(4))}`)
  })

  test('a commit the keys move up to is never left under the column headings', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    const rows = commits(page).getByRole('option')
    await rows.first().focus()
    await page.keyboard.press('End')
    await expect(rows.last()).toBeFocused()
    expect(await historyRowClearance(rows.last()), 'the last row is in sight').toBeGreaterThanOrEqual(-1)

    for (let index = 8; index >= 0; index--) {
      await page.keyboard.press('ArrowUp')
      await expect(rows.nth(index)).toBeFocused()
      expect(await historyRowClearance(rows.nth(index)), `row ${index} is in sight, under the headings`).toBeGreaterThanOrEqual(-1)
    }
  })

  test('the changed files are one Tab stop, and the arrow keys show each file’s diff', async ({ page }) => {
    const files = changedFiles(page).getByRole('option')
    await expect(files).toHaveCount(2)
    await files.first().focus()

    await page.keyboard.press('ArrowDown')
    await expect(files.nth(1)).toBeFocused()
    await expect(files.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('unified-diff')).toContainText('hold-duration: 15m')

    await page.keyboard.press('ArrowUp')
    await expect(files.first()).toBeFocused()
    await expect(page.getByTestId('unified-diff')).toContainText('public class ReservationExpiryJob')

    await expect(changedFiles(page).locator('[tabindex="0"]')).toHaveCount(1)
    await page.keyboard.press('Tab')
    await expect(changedFiles(page).locator(':focus')).toHaveCount(0)
  })
})

test.describe('a commit’s details', () => {
  const details = (page: Page) => diffViewer(page).getByTestId('commit-details')
  const commitRow = (page: Page, subject: string) =>
    page.getByRole('listbox', { name: 'Commits' }).getByRole('option', { name: new RegExp(subject) })

  test('heads the diff with who wrote the commit, its hash and parent, and the start of its message', async ({ page }) => {
    await expect(details(page)).toContainText('You <you@example.com> · Today 11:42')
    await expect(details(page).getByTestId('commit-hash')).toHaveText('9f3a1c2')
    await expect(details(page).getByRole('button', { name: 'Go to parent 4e7b0d9' })).toBeVisible()
    await expect(details(page).getByTestId('message-preview')).toHaveText(/^Reservations that are never checked out/)
    await expect(details(page)).not.toContainText('Refs: INV-212')
  })

  test('says who committed a commit someone else wrote, and when', async ({ page }) => {
    await commitRow(page, 'Paginate GET /items').click()
    await expect(details(page)).toContainText(/committed .+ by J\. Lindqvist <j\.lindqvist@example\.com>/)
  })

  test('opens the whole message in place, and the files and diff stay in sight on the smallest window', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await details(page).getByRole('button', { name: 'Show the whole message' }).click()
    const whole = details(page).getByRole('region', { name: 'Whole message' })
    await expect(whole).toContainText('Refs: INV-212')
    // It scrolls within the room it has, rather than growing.
    expect(await whole.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true)

    const files = page.getByRole('listbox', { name: 'Changed files' })
    await expect(files).toBeInViewport()
    const diff = diffViewer(page).getByTestId('unified-diff')
    await expect(diff).toBeInViewport()
    const shown = (await diff.boundingBox())!
    expect(SMALLEST_DESKTOP.height - shown.y).toBeGreaterThan(40)

    await details(page).getByRole('button', { name: 'Show less' }).click()
    await expect(whole).toHaveCount(0)
  })

  test('goes to a parent clicked in the header, selecting it in the history', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: 'main', exact: true }).click()
    await expectCommit(page, 'c81f5a3')
    await details(page).getByRole('button', { name: 'Go to parent 2d6e914' }).click()
    await expect(commitRow(page, 'Guard against null SKU')).toHaveAttribute('aria-selected', 'true')
    await expectCommit(page, '2d6e914', 'Guard against null SKU in lookup')
  })

  test('warns when a parent isn’t in the history at all', async ({ page }) => {
    await commitRow(page, 'Add actuator health endpoints').click()
    await details(page).getByRole('button', { name: 'Go to parent 0d4c2aa' }).click()
    await expect(page.getByTestId('toasts')).toContainText('0d4c2aa isn’t in this repository’s history')
    await expectCommit(page, 'b91e6c4')
  })

  test('copies the hash with one click', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await details(page).getByRole('button', { name: 'Copy the full hash' }).click()
    await expect(status(page)).toHaveText('Copied the full hash of 9f3a1c2')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('9f3a1c2')
  })
})
