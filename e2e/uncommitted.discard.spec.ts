import { type Page, expect, test } from '@playwright/test'
import { diffViewer, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: discarding uncommitted files, blocks, and all changes.

useBrowserApp()

const notStaged = (page: Page) => diffViewer(page).getByRole('listbox', { name: 'Files not staged' })

test.describe('discarding uncommitted changes', () => {
  test.beforeEach(async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(page.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
  })

  test('asks before discarding a file, names it and warns it cannot be undone, and cancels cleanly', async ({ page }) => {
    const row = notStaged(page).getByRole('option', { name: /theme\.css/ })
    await row.click()
    await diffViewer(page).getByTestId('discard-selected-file').click()

    const dialog = page.getByRole('dialog', { name: 'Discard src/styles/theme.css?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('src/styles/theme.css')
    await expect(dialog).toContainText('This can’t be undone.')

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(status(page)).toHaveText('Nothing was discarded')
    await expect(row).toBeVisible()

    // Confirm discarding the file -> removed from uncommitted changes.
    await diffViewer(page).getByTestId('discard-selected-file').click()
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(status(page)).toHaveText('Discarded src/styles/theme.css')
    await expect(notStaged(page).getByRole('option', { name: /theme\.css/ })).toHaveCount(0)
  })

  test('discards a single block of unstaged changes after confirmation', async ({ page }) => {
    await notStaged(page).getByRole('option', { name: /CartDrawer\.tsx/ }).click()
    const discardRunButton = diffViewer(page).getByTestId('run-discard').first()
    await expect(discardRunButton).toBeVisible()
    await discardRunButton.click()

    const dialog = page.getByRole('dialog', { name: /Discard block at line/ })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('src/cart/CartDrawer.tsx')
    await expect(dialog).toContainText('This can’t be undone.')
    await dialog.getByRole('button', { name: 'Discard block' }).click()
    await expect(dialog).toBeHidden()
    await expect(status(page)).toHaveText('Discarded a block of src/cart/CartDrawer.tsx')
  })

  test('Discard all asks first, names the files, and clears all discardable changes', async ({ page }) => {
    await diffViewer(page).getByTestId('discard-all').click()
    const dialog = page.getByRole('dialog', { name: /Discard all \d+ changed files\?/ })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('This can’t be undone.')
    await expect(dialog).toContainText('1 new file and 1 new folder will be moved to the Recycle Bin.')
    await dialog.getByRole('button', { name: 'Discard all' }).click()
    await expect(dialog).toBeHidden()
    await expect(status(page)).toContainText('Discarded ')
    // Only the submodule row stays (submodules aren't discarded).
    await expect(notStaged(page).getByRole('option', { name: /design-tokens/ })).toBeVisible()
    await expect(diffViewer(page).getByTestId('discard-all')).toHaveCount(0)
  })
})
