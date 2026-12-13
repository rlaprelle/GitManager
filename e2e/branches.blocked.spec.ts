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

  test('switches with changes that conflict there, and brings them back once the conflicts are resolved', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^feature\/cart-redesign\b/ }).click()
    await sidebar(page).getByRole('button', { name: 'Checkout', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Stash changes before switching to feature/cart-redesign?' })
    await expect(dialog.getByTestId('blocked-return')).toContainText('would conflict in src/cart/CartDrawer.tsx')
    await dialog.getByRole('button', { name: 'Stash, switch, and resolve' }).click()
    await expect(dialog).toBeHidden()

    const resolver = page.getByTestId('merge-resolver')
    await expect(resolver.getByRole('heading', { level: 2 })).toHaveText('Bringing back Auto-stash before switching to feature/cart-redesign onto feature/cart-redesign')
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/cart-redesign')
    await expect(status(page)).toHaveText('2 conflicts to resolve in 1 file · Nothing on disk has changed yet')
    const pop = page.getByRole('button', { name: 'Pop stash' })
    await expect(pop).toBeDisabled()
    await resolver.getByRole('button', { name: 'Bring in theirs for conflict 1' }).click()
    await resolver.getByRole('button', { name: 'Bring in ours for conflict 2' }).click()
    await expect(resolver.locator('[data-pane="result"]').filter({ hasText: 'Your cart' })).toHaveCount(1)
    await pop.click()

    await expect(resolver).toBeHidden()
    await expect(status(page)).toContainText('Applied and removed stash@{0}')
    await expect(page.getByTestId('unfinished-operation')).toHaveCount(0)
    await expect(sidebar(page).getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(1)
    await page.getByTestId('uncommitted-row').click()
    await expect(page.getByRole('listbox', { name: 'Files not staged' }).getByRole('option', { name: /CartDrawer\.tsx/ })).toBeVisible()
  })

  test('leaves the changes stashed when the conflicts are left, or when asked to from the start', async ({ page }) => {
    const dialog = page.getByRole('dialog', { name: 'Stash changes before switching to feature/cart-redesign?' })
    const stashes = sidebar(page).getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')
    await sidebar(page).getByRole('button', { name: /^feature\/cart-redesign\b/ }).click()
    await sidebar(page).getByRole('button', { name: 'Checkout', exact: true }).click()
    await dialog.getByRole('button', { name: 'Stash and leave stashed' }).click()
    await expect(status(page)).toHaveText('Switched to feature/cart-redesign; your changes were left in a stash')
    await expect(page.getByTestId('merge-resolver')).toHaveCount(0)
    await expect(stashes).toHaveCount(2)

    // Popping it later asks, and resolves them just the same.
    await stashes.first().click()
    await page.getByTestId('stash-pop').click()
    const question = page.getByRole('dialog', { name: 'Pop stash@{0}?' })
    await expect(question.getByTestId('stash-conflicts')).toContainText('Conflicts in 1 file: src/cart/CartDrawer.tsx.')
    await question.getByRole('button', { name: 'Resolve conflicts…' }).click()
    await page.getByRole('button', { name: 'Bring in ours for conflict 1' }).click()
    await page.getByRole('button', { name: 'Leave stashed' }).click()
    const leaving = page.getByRole('dialog', { name: 'Leave these changes stashed?' })
    await expect(leaving).toContainText('the stash is still there')
    await leaving.getByRole('button', { name: 'Drop my choices' }).click()
    await expect(page.getByTestId('merge-resolver')).toHaveCount(0)
    await expect(status(page)).toHaveText('Your changes are still in the stash')
    await expect(stashes).toHaveCount(2)
  })
})
