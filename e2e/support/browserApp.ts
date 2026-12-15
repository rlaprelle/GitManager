import { type Page, expect, test } from '@playwright/test'

// What the browser specs share: the app opened on the sample data before each test, and what they find in
// it. The suite is split by area (e2e/<area>.spec.ts), the same areas as the desktop suite's; each file
// calls useBrowserApp() once.

export const status = (page: Page) => page.locator('footer [role="status"]')
export const header = (page: Page) => page.locator('header')
export const diffViewer = (page: Page) => page.getByRole('region', { name: 'Diff viewer' })
export const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Repositories and branches' })

/** The diff area heads the selected commit with its hash (full or short) and, when given, its subject. */
export async function expectCommit(page: Page, hash: string, subject?: string): Promise<void> {
  const details = diffViewer(page).getByTestId('commit-details')
  await expect(details.getByTestId('commit-hash')).toHaveText(new RegExp(`^${hash}`))
  if (subject !== undefined) await expect(details.getByRole('heading', { level: 2 })).toHaveText(subject)
}

/** Three lines for each repository instead of one, so that the five samples overflow their list at the smallest size. */
export async function showDetailedRepositories(page: Page): Promise<void> {
  await sidebar(page).getByRole('button', { name: 'List options' }).click()
  await page.getByRole('menuitemradio', { name: 'Detailed' }).click()
}

// The desktop app's minimum window content size (electron/main/mainWindow.ts).
export const SMALLEST_DESKTOP = { width: 1024, height: 640 }

/** Opens the app before each test of the file. */
export function useBrowserApp(): void {
  test.beforeEach(async ({ page }) => {
    await page.goto('/')
    await expect(header(page)).toBeVisible()
  })
}
