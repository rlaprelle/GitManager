import { type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: staging the uncommitted changes and committing them, part of the uncommitted area.

useBrowserApp()

const staged = (page: Page) => page.getByRole('listbox', { name: 'Staged files' })
const notStaged = (page: Page) => page.getByRole('listbox', { name: 'Files not staged' })
const names = (list: ReturnType<typeof staged>) => list.getByRole('option').locator('.truncate').first()
const inGroup = (list: ReturnType<typeof staged>, name: RegExp) => list.getByRole('option', { name })
const summary = (page: Page) => page.getByRole('textbox', { name: 'Commit summary' })
const commitButton = (page: Page) => page.getByTestId('commit-button')
const identityDialog = (page: Page) => page.getByRole('dialog', { name: 'Who is committing?' })

/** Each group's rows by name, in order. */
async function rowNames(list: ReturnType<typeof staged>): Promise<string[]> {
  if ((await list.count()) === 0) return []
  return list.getByRole('option').evaluateAll((rows) => rows.map((row) => row.querySelector('.truncate')!.textContent!.trim()))
}

test.describe('staging and committing', () => {
  test.beforeEach(async ({ page }) => {
    await expectCommit(page, '9f3a1c2')
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(staged(page)).toBeVisible()
  })

  test('each group is headed by its count, with Stage all or Unstage all beside it', async ({ page }) => {
    await expect(diffViewer(page).getByRole('heading', { level: 3 })).toHaveText(['Staged · 2', 'Not staged · 6'])
    await expect(await rowNames(staged(page))).toEqual(['CartDrawer.tsx', 'useCart.ts'])
    await expect(await rowNames(notStaged(page))).toEqual(['CartDrawer.tsx', 'theme.css', 'analytics.js', 'design-tokens', 'checkout/', '.env.example'])

    await diffViewer(page).getByRole('button', { name: 'Stage all', exact: true }).click()
    await expect(status(page)).toHaveText('Staged 6 files')
    // A submodule's own changes are committed inside it: only its commit can be staged here.
    await expect.poll(() => rowNames(notStaged(page))).toEqual(['design-tokens'])
    await expect(diffViewer(page).getByRole('heading', { level: 3 })).toHaveText(['Staged · 8', 'Not staged · 1'])
    // What is left can't be staged here, so neither its row nor the heading offers to.
    const tokens = inGroup(notStaged(page), /design-tokens/)
    await tokens.hover()
    await expect(tokens.getByTestId('stage-toggle')).toHaveCount(0)
    await expect(diffViewer(page).getByRole('button', { name: 'Stage all', exact: true })).toHaveCount(0)
    await tokens.click()
    await page.keyboard.press('Enter')
    await expect(status(page)).toHaveText('Changes inside vendor/design-tokens are committed in the submodule itself')

    await diffViewer(page).getByRole('button', { name: 'Unstage all' }).click()
    await expect(staged(page)).toHaveCount(0)
    await expect(diffViewer(page)).toContainText('Nothing staged yet')
    // Unstaged, the rename is what git then sees: useBasket.ts deleted, and useCart.ts untracked.
    await expect(sidebar(page).getByRole('button', { name: 'storefront-web on develop, 1 ahead, 9 changed' })).toBeVisible()
  })

  test('a row’s button moves its file to the other group, and the selection stays in its group on the next row', async ({ page }) => {
    const theme = inGroup(notStaged(page), /theme\.css/)
    await theme.click()
    await theme.hover()
    await theme.getByTestId('stage-toggle').click()
    await expect(status(page)).toHaveText('Staged src/styles/theme.css')
    await expect(inGroup(staged(page), /theme\.css/)).toBeVisible()
    await expect(inGroup(notStaged(page), /analytics\.js/)).toHaveAttribute('aria-selected', 'true')

    // A row that isn't selected shows its button when the pointer is over it.
    const useCart = inGroup(staged(page), /useCart\.ts/)
    await expect(useCart.getByTestId('stage-toggle')).toBeHidden()
    await useCart.hover()
    await useCart.getByTestId('stage-toggle').click()
    await expect(status(page)).toHaveText('Unstaged src/cart/useCart.ts')
    await expect(inGroup(notStaged(page), /useCart\.ts/)).toBeVisible()
  })

  test('the keys go through both groups as one list, and Enter or Space moves a file across', async ({ page }) => {
    const first = staged(page).getByRole('option').first()
    await first.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    const drawer = inGroup(notStaged(page), /CartDrawer\.tsx/)
    await expect(drawer).toBeFocused()
    await expect(drawer).toHaveAttribute('aria-selected', 'true')

    await page.keyboard.press('Enter')
    await expect(status(page)).toHaveText('Staged src/cart/CartDrawer.tsx')
    await expect(await rowNames(staged(page))).toEqual(['CartDrawer.tsx', 'useCart.ts'])
    await expect(inGroup(notStaged(page), /theme\.css/)).toHaveAttribute('aria-selected', 'true')
    await expect(inGroup(notStaged(page), /theme\.css/)).toBeFocused()

    await page.keyboard.press('Space')
    await expect(status(page)).toHaveText('Staged src/styles/theme.css')
    await expect(inGroup(staged(page), /theme\.css/)).toBeVisible()
  })

  test('commits what is staged, asking first who is committing, and the commit tops the history', async ({ page }) => {
    await expect(commitButton(page)).toHaveText('Commit 2 files to develop')
    await expect(commitButton(page)).toHaveAttribute('aria-disabled', 'true')
    await expect(commitButton(page)).toHaveAttribute('title', 'Write a summary of the commit first')
    // The button can be reached with the keys, and pressing it says why it can't commit.
    await commitButton(page).focus()
    await page.keyboard.press('Enter')
    await expect(status(page)).toHaveText('Write a summary of the commit first')

    await summary(page).fill('Show the empty cart')
    await diffViewer(page).getByRole('button', { name: 'Description' }).click()
    await expect(page.getByRole('textbox', { name: 'Commit description' })).toBeFocused()
    await page.keyboard.type('With a way back to the shop.')
    await expect(commitButton(page)).not.toHaveAttribute('aria-disabled')
    await commitButton(page).click()

    await expect(identityDialog(page)).toBeVisible()
    await expect(identityDialog(page)).toContainText('saved in your global git config')
    await identityDialog(page).getByRole('textbox', { name: 'Name' }).fill('Ada Lovelace')
    await identityDialog(page).getByRole('textbox', { name: 'Email' }).fill('ada@example.com')
    await identityDialog(page).getByRole('button', { name: 'Save and commit' }).click()

    await expect(identityDialog(page)).toBeHidden()
    await expect(status(page)).toHaveText('Committed cc00001 to develop: Show the empty cart')
    const commits = page.getByRole('listbox', { name: 'Commits' })
    await expect(commits.getByRole('option').nth(1)).toContainText('Show the empty cart')
    await expect(commits.getByRole('option').nth(1)).toContainText('Ada Lovelace')
    // What wasn't staged is still there, and the message box is empty for the next commit.
    await expect(staged(page)).toHaveCount(0)
    await expect(notStaged(page).getByRole('option')).toHaveCount(6)
    await expect(summary(page)).toHaveValue('')
    await expect(sidebar(page).getByRole('button', { name: 'storefront-web on develop, 2 ahead, 6 changed' })).toBeVisible()

    // Git now knows who commits: the next commit asks nothing.
    await diffViewer(page).getByRole('button', { name: 'Stage all', exact: true }).click()
    await summary(page).fill('Commit the rest')
    await summary(page).press('Control+Enter')
    await expect(status(page)).toHaveText('Committed cc00002 to develop: Commit the rest')
  })

  test('the question can be cancelled, committing nothing and keeping the message', async ({ page }) => {
    await summary(page).fill('Show the empty cart')
    await commitButton(page).click()
    await identityDialog(page).getByRole('button', { name: 'Cancel' }).click()
    await expect(identityDialog(page)).toBeHidden()
    await expect(status(page)).toHaveText('Nothing was committed')
    await expect(summary(page)).toHaveValue('Show the empty cart')
  })

  test('a half-written message is kept per repository, and across a reload', async ({ page }) => {
    await summary(page).fill('Show the empty cart')
    await sidebar(page).getByRole('button', { name: /^inventory-service/ }).click()
    await expectCommit(page, '9f3a1c2')
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(summary(page)).toHaveValue('Show the empty cart')

    await page.reload()
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(summary(page)).toHaveValue('Show the empty cart')
  })

  test('at the smallest desktop size the message box, the groups and the diff fit without page scroll', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await summary(page).fill('Show the empty cart')
    await diffViewer(page).getByRole('button', { name: 'Description' }).click()
    await expect(commitButton(page)).toBeInViewport({ ratio: 1 })
    await expect(diffViewer(page)).toBeInViewport({ ratio: 1 })
    await expect(page.getByTestId('unified-diff')).toBeInViewport()
    await expect(staged(page).getByRole('option').first()).toBeInViewport()
    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }))
    expect(overflow).toEqual({ x: 0, y: 0 })
  })
})
