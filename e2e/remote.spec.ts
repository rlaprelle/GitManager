import { expect, test } from '@playwright/test'
import { header, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: fetch, pull and push. The others, by area, are beside it.

useBrowserApp()

test('each branch shows its tip’s short hash, which follows the branch when a push moves it', async ({ page }) => {
  const local = sidebar(page).getByRole('button', { name: /^feature\/stock-reservations\s*HEAD/ })
  const remote = sidebar(page).getByRole('button', { name: 'origin/feature/stock-reservations', exact: true })
  // The hash is shown, and described to screen readers, without becoming part of the branch's name.
  await expect(local.getByTestId('branch-hash')).toHaveText('9f3a1c2')
  await expect(local).toHaveAccessibleDescription('9f3a1c2')
  await expect(remote.getByTestId('branch-hash')).toHaveText('a07c3be')
  await expect(remote).toHaveAccessibleDescription('a07c3be')

  await header(page).getByRole('button', { name: 'Push' }).click()
  await expect(status(page)).toHaveText('Pushed 2 commits to origin/feature/stock-reservations')
  await expect(remote.getByTestId('branch-hash')).toHaveText('9f3a1c2')
})

test('fetch, pull and push report their result in the status bar, and push clears the ahead count', async ({ page }) => {
  await expect(header(page)).toContainText('↑2 vs origin')
  await header(page).getByRole('button', { name: 'Fetch' }).click()
  await expect(status(page)).toHaveText('Fetched: everything was up to date')
  await expect(page.locator('footer')).toContainText('Last fetch: just now')

  await header(page).getByRole('button', { name: 'Pull' }).click()
  await expect(status(page)).toHaveText('Already up to date with origin/feature/stock-reservations')

  await header(page).getByRole('button', { name: 'Push' }).click()
  await expect(status(page)).toHaveText('Pushed 2 commits to origin/feature/stock-reservations')
  await expect(header(page)).not.toContainText('vs origin')
})
