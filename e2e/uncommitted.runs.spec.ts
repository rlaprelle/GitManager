import { type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: staging and unstaging one block of a file's changes at a time, part of the uncommitted area.

useBrowserApp()

const staged = (page: Page) => page.getByRole('listbox', { name: 'Staged files' })
const notStaged = (page: Page) => page.getByRole('listbox', { name: 'Files not staged' })
const cartIn = (list: ReturnType<typeof staged>) => list.getByRole('option', { name: /CartDrawer\.tsx/ })
const runButtons = (page: Page) => diffViewer(page).getByTestId('run-toggle')
const unified = (page: Page) => page.getByTestId('unified-diff')

test.describe('staging part of a file', () => {
  test.beforeEach(async ({ page }) => {
    await expectCommit(page, '9f3a1c2')
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(staged(page)).toBeVisible()
  })

  test('each block of a file’s changes has its own Stage button, which stages it alone', async ({ page }) => {
    await cartIn(notStaged(page)).click()
    // Four blocks in one hunk: each a button, named by the line it starts at.
    await expect(unified(page).getByText(/^@@/)).toHaveCount(1)
    await expect(runButtons(page)).toHaveText(['Stage', 'Stage', 'Stage', 'Stage'])
    await expect(runButtons(page).nth(1)).toHaveAccessibleName('Stage the block at line 17')

    await diffViewer(page).getByRole('button', { name: 'Stage the block at line 17' }).click()
    await expect(status(page)).toHaveText('Staged a block of src/cart/CartDrawer.tsx')
    await expect(cartIn(notStaged(page))).toHaveAttribute('aria-selected', 'true')
    await expect(runButtons(page)).toHaveCount(3)
    // Its lines are context now: the same in what is staged and in the working tree.
    await expect(unified(page).locator('[data-kind="context"]', { hasText: 'title="Your cart"' })).toHaveCount(1)
    await expect(unified(page).locator('[data-kind="add"]', { hasText: 'title="Your cart"' })).toHaveCount(0)

    // The staged half now has that block too, and it is the one marked partly staged.
    await cartIn(staged(page)).click()
    await expect(cartIn(staged(page))).toContainText('partly staged')
    await expect(runButtons(page)).toHaveText(['Unstage', 'Unstage', 'Unstage'])
    await expect(unified(page).locator('[data-kind="add"]', { hasText: 'title="Your cart"' })).toHaveCount(1)
  })

  test('a block is unstaged from the simple diff, and the last one takes the row out of the staged group', async ({ page }) => {
    await cartIn(staged(page)).click()
    await diffViewer(page).getByRole('button', { name: 'Simple diff' }).click()
    await expect(runButtons(page)).toHaveText(['Unstage', 'Unstage'])
    await expect(page.locator('[data-cell="add"]', { hasText: 'EmptyCart' })).toHaveCount(2)

    await diffViewer(page).getByRole('button', { name: 'Unstage the block at line 2' }).click()
    await expect(status(page)).toHaveText('Unstaged a block of src/cart/CartDrawer.tsx')
    await expect(cartIn(staged(page))).toHaveAttribute('aria-selected', 'true')
    await expect(runButtons(page)).toHaveCount(1)
    await expect(page.locator('[data-cell="add"]', { hasText: 'EmptyCart' })).toHaveCount(1)

    await runButtons(page).click()
    await expect(status(page)).toHaveText('Unstaged a block of src/cart/CartDrawer.tsx')
    await expect(cartIn(staged(page))).toHaveCount(0)
    await expect(cartIn(notStaged(page))).toHaveAttribute('aria-selected', 'true')
    await expect(cartIn(notStaged(page))).not.toContainText('partly staged')
  })

  test('a submodule’s change and a commit’s diff have no block buttons', async ({ page }) => {
    await notStaged(page).getByRole('option', { name: /design-tokens/ }).click()
    await expect(page.getByTestId('submodule-change')).toBeVisible()
    await expect(runButtons(page)).toHaveCount(0)
    await page.getByRole('listbox', { name: 'Commits' }).getByRole('option').nth(1).click()
    await expect(diffViewer(page).getByRole('heading', { level: 2 })).toHaveText('Ignore IDE files')
    await expect(runButtons(page)).toHaveCount(0)
  })

  test('at the smallest desktop size a block’s button sits inside the diff in both views, over no text', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await cartIn(notStaged(page)).click()
    for (const view of ['Git diff', 'Simple diff']) {
      await diffViewer(page).getByRole('button', { name: view }).click()
      const button = runButtons(page).first()
      await expect(button).toBeVisible()
      const fits = await button.evaluate((element) => {
        const box = element.getBoundingClientRect()
        const row = element.parentElement!.getBoundingClientRect()
        const children = [...element.parentElement!.children]
        const buttons = children.filter((child) => child.tagName === 'BUTTON').map((b) => b.getBoundingClientRect())
        const buttonsSpan = Math.max(...buttons.map((b) => b.right)) - Math.min(...buttons.map((b) => b.left))
        const text = children.filter((child) => child.tagName !== 'BUTTON').at(-1)!
        const clear = parseFloat(getComputedStyle(text).paddingRight)
        return { inRow: box.left >= row.left && box.right <= row.right, clearOfText: clear >= buttonsSpan }
      })
      expect(fits).toEqual({ inRow: true, clearOfText: true })
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(overflow).toBe(0)
  })
})
