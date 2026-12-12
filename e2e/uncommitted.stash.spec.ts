import { expect, test } from '@playwright/test'
import { diffViewer, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: creating, viewing, applying, popping, and deleting stashes.

useBrowserApp()

test.describe('stashing changes and bringing them back', () => {
  test.beforeEach(async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(page.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
  })

  test('lists existing stashes with stash count in the repository list, and shows a stash’s files and diff', async ({ page }) => {
    await expect(sidebar(page).getByRole('button', { name: /^storefront-web/ })).toContainText('1 stash')
    const stashes = sidebar(page).getByRole('listbox', { name: 'Stashes' })
    await expect(stashes.getByTestId('stash-row')).toHaveCount(1)
    await expect(stashes.getByTestId('stash-row').first()).toContainText('Checkout promo code input')
    await expect(stashes.getByTestId('stash-row').first()).toContainText('develop')

    await stashes.getByTestId('stash-row').first().click()
    await expect(diffViewer(page).getByTestId('stash-details')).toContainText('Checkout promo code input')
    await expect(diffViewer(page).getByTestId('stash-details')).toContainText('stash@{0}')
    await expect(diffViewer(page)).toContainText('PromoCodeInput.tsx')
    await expect(diffViewer(page)).toContainText('Promo code')
  })

  test('creates a stash with a message, applies it (keeping it), pops it (removing it), and asks before deleting', async ({ page }) => {
    await diffViewer(page).getByTestId('stash-button').click()
    const dialog = page.getByRole('dialog', { name: 'Stash uncommitted changes' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Stash message').fill('Pause cart refactor')
    await dialog.getByRole('button', { name: 'Stash', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(status(page)).toHaveText('Stashed changes on develop: Pause cart refactor')
    await expect(sidebar(page).getByRole('button', { name: /^storefront-web/ })).toContainText('2 stashes')
    const notStaged = diffViewer(page).getByRole('listbox', { name: 'Files not staged' })
    await expect(notStaged.getByRole('option', { name: /CartDrawer\.tsx/ })).toHaveCount(0)
    await expect(notStaged.getByRole('option', { name: /design-tokens/ })).toBeVisible()
    await expect(diffViewer(page).getByTestId('stash-button')).toHaveCount(0)

    const stashes = sidebar(page).getByRole('listbox', { name: 'Stashes' })
    await expect(stashes.getByTestId('stash-row')).toHaveCount(2)
    await stashes.getByTestId('stash-row').first().click()
    await expect(diffViewer(page).getByTestId('stash-details')).toContainText('Pause cart refactor')

    // Apply brings changes back and keeps the stash.
    await diffViewer(page).getByTestId('stash-apply').click()
    await expect(status(page)).toContainText('Applied stash@{0} (stash kept): Pause cart refactor')
    await expect(stashes.getByTestId('stash-row')).toHaveCount(2)
    await page.getByTestId('uncommitted-row').click()
    await expect(notStaged.getByRole('option', { name: /CartDrawer\.tsx/ })).toBeVisible()

    // Delete asks first; Cancel keeps it, Delete stash removes it.
    await stashes.getByTestId('stash-row').first().click()
    await diffViewer(page).getByTestId('stash-drop').click()
    const confirm = page.getByRole('dialog', { name: 'Delete stash@{0}?' })
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText('Pause cart refactor')
    await expect(confirm).toContainText('This can’t be undone.')
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    await expect(stashes.getByTestId('stash-row')).toHaveCount(2)

    await diffViewer(page).getByTestId('stash-drop').click()
    await confirm.getByRole('button', { name: 'Delete stash' }).click()
    await expect(confirm).toBeHidden()
    await expect(status(page)).toHaveText('Deleted stash@{0}: Pause cart refactor')
    await expect(stashes.getByTestId('stash-row')).toHaveCount(1)

    // Pop the remaining stash: brings its changes back and removes it from the list.
    await stashes.getByTestId('stash-row').first().click()
    await diffViewer(page).getByTestId('stash-pop').click()
    await expect(status(page)).toContainText('Applied and removed stash@{0}: Checkout promo code input')
    await expect(sidebar(page).getByRole('listbox', { name: 'Stashes' })).toHaveCount(0)
  })
})
