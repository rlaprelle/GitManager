import { type Page, expect, test } from '@playwright/test'
import { expectCommit, header, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: deleting branches. The others, by area, are beside it.

useBrowserApp()

test.describe('deleting a branch', () => {
  const branch = (page: Page, name: string) => sidebar(page).getByRole('button', { name, exact: true })
  const deleteButton = (page: Page, name: string) => branch(page, `Delete ${name}`)

  test.beforeEach(async ({ page }) => {
    await expectCommit(page, '9f3a1c2')
  })

  test('a local branch whose commits are all elsewhere just goes, and its remote branch stays', async ({ page }) => {
    await branch(page, 'bugfix/sku-null-check').click()
    await deleteButton(page, 'bugfix/sku-null-check').click()
    await expect(status(page)).toHaveText('Deleted bugfix/sku-null-check (was 2d6e914)')
    await expect(branch(page, 'bugfix/sku-null-check')).toHaveCount(0)
    await expect(branch(page, 'origin/bugfix/sku-null-check')).toBeAttached()
  })

  test('asks before leaving commits on no branch; Esc keeps them, Delete takes them', async ({ page }) => {
    await branch(page, 'main').click()
    await sidebar(page).getByRole('button', { name: 'Checkout' }).click()
    await expect(header(page).getByTestId('header-branch')).toHaveText('main')
    const feature = 'feature/stock-reservations'
    await sidebar(page).getByRole('button', { name: /^feature\/stock-reservations/ }).click()
    await deleteButton(page, feature).click()

    const dialog = page.getByRole('dialog', { name: `Delete ${feature}?` })
    await expect(dialog).toContainText('2 commits are on no other branch or tag')
    await expect(dialog).toContainText('9f3a1c2')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(status(page)).toHaveText('Delete cancelled; nothing changed')

    await deleteButton(page, feature).click()
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status(page)).toHaveText(`Deleted ${feature} (was 9f3a1c2)`)
    await expect(sidebar(page).getByRole('button', { name: /^feature\/stock-reservations/ })).toHaveCount(0)
    await expect(page.getByRole('option', { name: /Add reservation expiry job/ })).toHaveCount(0)
  })

  test('always asks about a remote branch, and can take its local copy too', async ({ page }) => {
    await branch(page, 'origin/bugfix/sku-null-check').click()
    await deleteButton(page, 'origin/bugfix/sku-null-check').click()
    const dialog = page.getByRole('dialog', { name: 'Delete origin/bugfix/sku-null-check?' })
    await expect(dialog).toContainText('for everyone who uses it')
    const alsoLocal = dialog.getByRole('checkbox', { name: 'Also delete local bugfix/sku-null-check' })
    await expect(alsoLocal).not.toBeChecked()
    await alsoLocal.check()
    await dialog.getByRole('button', { name: 'Delete both' }).click()
    await expect(status(page)).toHaveText(
      'Deleted origin/bugfix/sku-null-check (was 2d6e914) · Deleted bugfix/sku-null-check (was 2d6e914)',
    )
    await expect(branch(page, 'origin/bugfix/sku-null-check')).toHaveCount(0)
    await expect(branch(page, 'bugfix/sku-null-check')).toHaveCount(0)
  })

  test('a branch whose remote branch was deleted says so, in its row and in the header once it is checked out', async ({ page }) => {
    const row = sidebar(page).getByRole('button', { name: /^bugfix\/sku-null-check/ })
    await expect(row.getByTestId('branch-tracking')).toHaveCount(0)

    await branch(page, 'origin/bugfix/sku-null-check').click()
    await deleteButton(page, 'origin/bugfix/sku-null-check').click()
    const dialog = page.getByRole('dialog', { name: 'Delete origin/bugfix/sku-null-check?' })
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status(page)).toHaveText('Deleted origin/bugfix/sku-null-check (was 2d6e914)')

    await expect(row.getByTestId('branch-tracking')).toHaveText('remote deleted')
    await expect(row.getByTestId('branch-tracking')).toHaveAttribute('data-kind', 'warning')
    // The mark is for the eye: the row's name and its tooltip say it as a sentence.
    const sentence = 'origin/bugfix/sku-null-check, which this branch tracks, was deleted'
    await expect(row).toHaveAccessibleName(`bugfix/sku-null-check ${sentence}`)
    // One tooltip for the whole row, the name included: the name's own would hide the sentence over the name.
    await expect(row).toHaveAttribute('title', `bugfix/sku-null-check\n${sentence}`)
    await expect(row.getByText('bugfix/sku-null-check', { exact: true })).not.toHaveAttribute('title')

    await row.click()
    await sidebar(page).getByRole('button', { name: 'Checkout' }).click()
    await expect(header(page).getByTestId('header-branch')).toHaveText('bugfix/sku-null-check')
    await expect(header(page).getByTestId('header-sync')).toHaveText('origin/bugfix/sku-null-check was deleted')
  })

  test('with its remote branch deleted, Pull is unavailable and says why, and Push says it will create the branch again', async ({ page }) => {
    await branch(page, 'origin/bugfix/sku-null-check').click()
    await deleteButton(page, 'origin/bugfix/sku-null-check').click()
    await page.getByRole('dialog', { name: 'Delete origin/bugfix/sku-null-check?' }).getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status(page)).toHaveText('Deleted origin/bugfix/sku-null-check (was 2d6e914)')
    await sidebar(page).getByRole('button', { name: /^bugfix\/sku-null-check/ }).click()
    await sidebar(page).getByRole('button', { name: 'Checkout' }).click()
    await expect(header(page).getByTestId('header-branch')).toHaveText('bugfix/sku-null-check')

    const pull = header(page).getByRole('button', { name: 'Pull' })
    await expect(pull).toHaveAttribute('aria-disabled', 'true')
    await expect(pull).toHaveAccessibleDescription('origin/bugfix/sku-null-check was deleted')
    // Playwright won't click what is marked unavailable; a mouse can, and is told why as the keyboard is.
    await pull.click({ force: true })
    await expect(status(page)).toHaveText('origin/bugfix/sku-null-check was deleted')

    const push = header(page).getByRole('button', { name: 'Push' })
    await expect(push).toBeEnabled()
    await expect(push).toHaveAccessibleDescription('Push will create origin/bugfix/sku-null-check again')
    await push.click()
    await expect(status(page)).toHaveText('Pushed bugfix/sku-null-check, creating origin/bugfix/sku-null-check again')
    await expect(branch(page, 'origin/bugfix/sku-null-check')).toBeVisible()
    await expect(pull).toBeEnabled()
    await expect(push).toHaveAccessibleDescription('')
  })

  test('the checked-out branch’s name can be read beside its badge and bin, at the smallest desktop size too', async ({ page }) => {
    const row = sidebar(page).getByRole('button', { name: /^feature\/stock-reservations/ })
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1024, height: 640 },
    ]) {
      await page.setViewportSize(size)
      await expect(deleteButton(page, 'feature/stock-reservations')).toBeVisible()
      await expect(row.getByTestId('branch-hash')).toBeHidden()
      const name = await row.getByTitle('feature/stock-reservations').boundingBox()
      expect(name!.width, `${size.width} wide`).toBeGreaterThan(50)
    }
  })

  test('at the smallest desktop size the selected row shows its branch’s name beside its buttons, rather than the hash', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 })
    const row = branch(page, 'bugfix/sku-null-check')
    await expect(row.getByTestId('branch-hash')).toBeVisible()
    await row.click()
    await expect(sidebar(page).getByRole('button', { name: 'Checkout' })).toBeVisible()
    await expect(deleteButton(page, 'bugfix/sku-null-check')).toBeVisible()
    await expect(row.getByTestId('branch-hash')).toBeHidden()
    // Still the row's description, so a screen reader loses nothing.
    await expect(row).toHaveAccessibleDescription('2d6e914')
    const name = await row.getByTitle('bugfix/sku-null-check').boundingBox()
    expect(name!.width).toBeGreaterThan(50)
  })

  test('keeps the checked-out branch, saying why from the keyboard too, and a checked-out local copy', async ({ page }) => {
    const why = 'feature/stock-reservations is checked out: check out another branch to delete it'
    const current = deleteButton(page, 'feature/stock-reservations')
    await expect(current).toBeDisabled()
    await expect(current).toHaveAttribute('title', why)
    // Not really disabled, which would put it out of the keyboard's reach: it takes focus, and pressing it says why.
    await current.focus()
    await expect(current).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(status(page)).toHaveText(why)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await branch(page, 'origin/feature/stock-reservations').click()
    await deleteButton(page, 'origin/feature/stock-reservations').click()
    const dialog = page.getByRole('dialog', { name: 'Delete origin/feature/stock-reservations?' })
    await expect(dialog.getByRole('checkbox')).toBeDisabled()
    await expect(dialog).toContainText('It’s checked out, so it stays.')
    await expect(dialog.getByTestId('may-sign-in')).toContainText('Git may ask you to sign in, possibly twice')
  })

  test('keeps a branch another worktree has checked out, saying why from the keyboard', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^build-tools on/ }).click()
    await sidebar(page).getByRole('button', { name: /^spike\/gradle-9(\s|$)/ }).click()
    const bin = deleteButton(page, 'spike/gradle-9')
    const why = 'spike/gradle-9 is checked out in C:\\dev\\build-tools-gradle: check out another branch there to delete it, or run “git worktree prune” if that folder has gone'
    await expect(bin).toHaveAttribute('aria-disabled', 'true')
    await expect(bin).toHaveAttribute('title', why)
    await bin.focus()
    await page.keyboard.press('Enter')
    await expect(status(page)).toHaveText(why)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(sidebar(page).getByRole('button', { name: /^spike\/gradle-9(\s|$)/ })).toBeAttached()
  })

  test('asks about the remote’s default branch like any other, warning what it is, and deletes nothing when the remote says it still is', async ({ page }) => {
    await branch(page, 'origin/main').click()
    await deleteButton(page, 'origin/main').click()
    const dialog = page.getByRole('dialog', { name: 'Delete origin/main?' })
    await expect(dialog.getByTestId('listed-as-default')).toContainText(
      'This repository has origin/main down as its remote’s default branch.',
    )
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status(page)).toHaveText('Failed: origin/main is its remote’s default branch, which can’t be deleted here')
    await expect(branch(page, 'origin/main')).toBeAttached()
  })
})
