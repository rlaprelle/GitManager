import { type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, header, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: amending the last commit, part of the uncommitted area.

useBrowserApp()

const summary = (page: Page) => page.getByRole('textbox', { name: 'Commit summary' })
const commitButton = (page: Page) => page.getByTestId('commit-button')
const amendToggle = (page: Page) => page.getByRole('checkbox', { name: 'Amend last commit' })
const identityDialog = (page: Page) => page.getByRole('dialog', { name: 'Who is committing?' })
const commits = (page: Page) => page.getByRole('listbox', { name: 'Commits' })

async function answerWhoIsCommitting(page: Page): Promise<void> {
  await identityDialog(page).getByRole('textbox', { name: 'Name' }).fill('Ada Lovelace')
  await identityDialog(page).getByRole('textbox', { name: 'Email' }).fill('ada@example.com')
  await identityDialog(page).getByRole('button', { name: 'Save and amend' }).click()
}

test.describe('amending the last commit', () => {
  test.beforeEach(async ({ page }) => {
    await expectCommit(page, '9f3a1c2')
  })

  test('the checkbox fills in the last commit’s message, sets the draft aside and gives it back, and amends with what is staged', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await summary(page).fill('Half written')
    await amendToggle(page).check()
    await expect(status(page)).toHaveText('Amending 5f8c2a4: its message is in the box')
    await expect(summary(page)).toHaveValue('Ignore IDE files')
    await expect(commitButton(page)).toHaveText('Amend 5f8c2a4')

    await amendToggle(page).uncheck()
    await expect(status(page)).toHaveText('Not amending: the message you were writing is back')
    await expect(summary(page)).toHaveValue('Half written')
    await expect(commitButton(page)).toHaveText('Commit 2 files to develop')

    await amendToggle(page).check()
    await summary(page).fill('Ignore IDE files, and show the empty cart')
    await commitButton(page).click()
    await answerWhoIsCommitting(page)
    await expect(status(page)).toHaveText('Amended 5f8c2a4 on develop, now cc00001: Ignore IDE files, and show the empty cart')
    // The amended commit takes the old one's place under the Uncommitted changes row; what was staged went into it.
    await expect(commits(page).getByRole('option').nth(1)).toContainText('Ignore IDE files, and show the empty cart')
    await expect(commits(page)).not.toContainText('5f8c2a4')
    await expect(page.getByRole('listbox', { name: 'Staged files' })).toHaveCount(0)
    await expect(amendToggle(page)).not.toBeChecked()
    await expect(summary(page)).toHaveValue('Half written')
  })

  test('Amend… in a clean repository’s last commit opens the Uncommitted changes row to reword it, warning once a remote branch has it', async ({ page }) => {
    // Pushed first, so origin has the commit about to be amended.
    await header(page).getByRole('button', { name: 'Push' }).click()
    await expect(status(page)).toHaveText('Pushed 2 commits to origin/feature/stock-reservations')
    await expectCommit(page, '9f3a1c2')
    await page.setViewportSize(SMALLEST_DESKTOP)

    await page.getByTestId('amend-commit').click()
    await expect(page.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
    await expect(status(page)).toHaveText('Amending 9f3a1c2: its message is in the box')
    await expect(diffViewer(page)).toContainText('Nothing has changed since the last commit')
    await expect(page.getByTestId('amend-note')).toHaveText('Nothing is staged, so amending changes only the message')
    await expect(page.getByTestId('amend-warning')).toHaveText(
      'origin/feature/stock-reservations already has 9f3a1c2. Once it is amended, pushing feature/stock-reservations needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal',
    )
    await expect(amendToggle(page)).toBeChecked()
    await expect(commitButton(page)).toHaveText('Amend 9f3a1c2')
    await expect(commitButton(page)).toBeInViewport({ ratio: 1 })
    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }))
    expect(overflow).toEqual({ x: 0, y: 0 })

    await summary(page).fill('Reserve stock when an order is placed')
    await commitButton(page).click()
    await answerWhoIsCommitting(page)
    await expect(status(page)).toHaveText('Amended 9f3a1c2 on feature/stock-reservations, now cc00001: Reserve stock when an order is placed')
    // Nothing is left uncommitted, so the row goes and the amended commit opens.
    await expect(page.getByTestId('uncommitted-row')).toHaveCount(0)
    await expectCommit(page, 'cc00001', 'Reserve stock when an order is placed')
    // The old commit stays on origin's branch, and Push says why a plain push will be refused.
    await expect(header(page).getByRole('button', { name: 'Push' })).toHaveAttribute(
      'title',
      'feature/stock-reservations and origin/feature/stock-reservations have diverged, so a plain push will be refused. If that is from amending a pushed commit, the push needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal',
    )
    // Pressed anyway, it is refused in the same words, and points to the terminal rather than to Pull.
    await header(page).getByRole('button', { name: 'Push' }).click()
    await expect(status(page)).toHaveText(
      'Failed: feature/stock-reservations and origin/feature/stock-reservations have diverged, so the push was refused. If that is from amending a pushed commit, the push needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal; otherwise pull origin/feature/stock-reservations’s commits first, then push again.',
    )
    await expect(page.getByTestId('toasts')).toContainText('so the push was refused')
    // Nothing moved: the branch is still one ahead of origin's and one behind it.
    await expect(header(page)).toContainText('↑1 ↓1 vs origin/feature/stock-reservations')
  })
})
