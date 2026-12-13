import { expect, test } from '@playwright/test'
import { header, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: switching branches and merging when uncommitted changes are in the way.

useBrowserApp()

test.describe('switching branches and merging with uncommitted changes in the way', () => {
  test.beforeEach(async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
    await expect(header(page).getByTestId('header-branch')).toHaveText('develop')
  })

  test('offers to stash when checkout is blocked; Cancel leaves everything as it was', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^release\/1\.8\b/ }).click()
    await sidebar(page).getByRole('button', { name: 'Checkout', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Stash changes before switching to release/1.8?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('src/cart/CartDrawer.tsx')

    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(header(page).getByTestId('header-branch')).toHaveText('develop')
    await expect(status(page)).toHaveText('Checkout cancelled; nothing changed')
  })

  test('stashes, switches, and brings changes back cleanly, or leaves them stashed', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^release\/1\.8\b/ }).click()
    await sidebar(page).getByRole('button', { name: 'Checkout', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Stash changes before switching to release/1.8?' })
    await dialog.getByTestId('blocked-stash-carry').click()
    await expect(dialog).toBeHidden()
    await expect(header(page).getByTestId('header-branch')).toHaveText('release/1.8')
    await expect(status(page)).toHaveText('Switched to release/1.8 and brought your stashed changes back')
    await expect(page.getByTestId('uncommitted-row')).toBeVisible()

    // Merge dialog blocked by uncommitted changes offers Stash changes and immediately unblocks.
    await header(page).getByRole('button', { name: 'Merge' }).click()
    const mergeDialog = page.getByRole('dialog', { name: 'Merge into release/1.8' })
    await mergeDialog.getByLabel('Branch to merge').selectOption('develop')
    await expect(mergeDialog.getByRole('alert')).toContainText('src/cart/CartDrawer.tsx')
    await mergeDialog.getByTestId('merge-stash').click()
    await expect(mergeDialog.getByRole('alert')).toHaveCount(0)
    await expect(mergeDialog.getByRole('button', { name: 'Merge', exact: true })).toBeEnabled()
    await mergeDialog.getByRole('button', { name: 'Cancel' }).click()
  })

  test('keeps the stash and warns when bringing stashed changes back after switching conflicts', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^feature\/cart-redesign\b/ }).click()
    await sidebar(page).getByRole('button', { name: 'Checkout', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Stash changes before switching to feature/cart-redesign?' })
    await dialog.getByTestId('blocked-stash-carry').click()
    await expect(dialog).toBeHidden()
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/cart-redesign')
    await expect(page.getByTestId('toasts').locator('[data-kind="warning"]')).toContainText('The stash was kept.')
    await expect(sidebar(page).getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(2)
  })
})
