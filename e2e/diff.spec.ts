import { type Page, expect, test } from '@playwright/test'
import { diffViewer, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: diffs: the two views, comparing files, and large diffs. The others, by area, are beside it.

useBrowserApp()

test('selecting a commit and a file shows that file’s git diff', async ({ page }) => {
  await page.getByRole('option', { name: /Guard against null SKU in lookup/ }).click()
  await diffViewer(page).getByRole('option', { name: /SkuLookupTest\.java/ }).click()

  const diff = page.getByTestId('unified-diff')
  await expect(diff.locator('[data-kind="hunk"]')).toHaveText('@@ -41,3 +41,9 @@ class SkuLookupTest {')
  await expect(diff).toContainText('void returnsEmptyForNullOrBlankSku()')
})

test('the simple diff shows the change side by side', async ({ page }) => {
  await page.getByRole('option', { name: /Bump Spring Boot to 3\.3\.4/ }).click()
  await diffViewer(page).getByRole('button', { name: 'Simple diff' }).click()

  const diff = page.getByTestId('side-by-side-diff')
  await expect(diff.getByTestId('left-label')).toHaveText('pom.xml @ 6b2f0e1^')
  await expect(diff.locator('[data-side="left"][data-cell="del"]')).toContainText('<version>3.3.2</version>')
  await expect(diff.locator('[data-side="right"][data-cell="add"]')).toContainText('<version>3.3.4</version>')
})

test('compare two files: simple diff only, swap reverses, back returns', async ({ page }) => {
  await diffViewer(page).getByRole('button', { name: 'Compare two files…' }).click()

  await expect(page.getByLabel('Left file', { exact: true })).toHaveValue(/application\.yml$/)
  await expect(page.getByLabel('Right file', { exact: true })).toHaveValue(/application-prod\.yml$/)
  await expect(diffViewer(page).getByRole('button', { name: 'Git diff' })).toBeDisabled()
  await expect(page.getByTestId('left-label')).toHaveText('application.yml')

  await page.getByRole('button', { name: 'Swap left and right files' }).click()
  await expect(page.getByTestId('left-label')).toHaveText('application-prod.yml')
  await expect(page.locator('[data-side="left"][data-cell="del"]').first()).toContainText('db.internal')

  await diffViewer(page).getByRole('button', { name: 'Back to 9f3a1c2' }).click()
  await expect(page.getByTestId('unified-diff')).toBeVisible()
  await expect(status(page)).toHaveText('Viewing commit 9f3a1c2')
})

test('compare a file on two branches, picking it from a branch’s file list, then one from another repository', async ({ page }) => {
  await diffViewer(page).getByRole('button', { name: 'Compare two files…' }).click()
  // The browser build has no file picker, so the working tree offers no Browse….
  await expect(page.getByRole('button', { name: 'Browse for the left file' })).toHaveCount(0)

  await page.getByLabel('Left file: version').selectOption('main')
  await page.getByRole('button', { name: 'Browse for the left file' }).click()
  const files = page.getByRole('dialog', { name: /^Files on main/ })
  await files.getByRole('searchbox', { name: 'Filter files' }).fill('pom')
  await files.getByRole('button', { name: 'pom.xml' }).click()
  await expect(files).toBeHidden()

  await page.getByLabel('Right file: version').selectOption('origin/release/2.4')
  await page.getByLabel('Right file', { exact: true }).fill('pom.xml')
  await page.getByLabel('Right file', { exact: true }).press('Enter')
  await expect(page.getByTestId('left-label')).toHaveText('main · pom.xml')
  await expect(page.getByTestId('right-label')).toHaveText('origin/release/2.4 · pom.xml')
  await expect(page.getByTestId('side-by-side-diff')).toBeVisible()

  await page.getByLabel('Right file: repository').selectOption({ label: 'pricing-api' })
  await expect(page.getByLabel('Right file: version')).toHaveValue('')
  await expect(page.getByTestId('right-label')).toHaveText('pricing-api · pom.xml')

  await page.getByRole('button', { name: 'Swap left and right files' }).click()
  await expect(page.getByTestId('left-label')).toHaveText('pricing-api · pom.xml')
  await expect(page.getByLabel('Left file: repository')).toHaveValue('pricing')
})

test.describe('diffs too large to draw at once, and commits of thousands of files', () => {
  const changedFiles = (page: Page) => page.getByRole('listbox', { name: 'Changed files' })
  const lineText = (page: Page) => page.getByTestId('unified-diff').getByTestId('line-text')

  /** build-tools' commit that generated an API client: 2,502 files, a lockfile of 3,600 changed lines and a minified bundle. */
  async function openGeneratedClient(page: Page): Promise<void> {
    await sidebar(page).getByRole('button', { name: /^build-tools on / }).click()
    await page.getByRole('option', { name: /Generate the API client/ }).click()
    await expect(diffViewer(page)).toContainText('2,502 files changed')
  }

  test('a large diff is summarised, drawn when asked, and summarised again for the next file', async ({ page }) => {
    await openGeneratedClient(page)
    await changedFiles(page).getByRole('option', { name: /package-lock\.json/ }).click()

    const summary = page.getByTestId('large-diff')
    await expect(summary).toContainText('This diff is large, so it isn’t drawn yet')
    await expect(summary).toContainText('1,800 lines added and 1,800 removed')
    await expect(page.getByTestId('unified-diff')).toHaveCount(0)

    await summary.getByRole('button', { name: 'Show the diff anyway' }).click()
    await expect(page.getByTestId('unified-diff').locator('[data-kind="add"]')).toHaveCount(1800)
    await expect(summary).toHaveCount(0)

    await changedFiles(page).getByRole('option', { name: /client\.min\.js/ }).click()
    await changedFiles(page).getByRole('option', { name: /package-lock\.json/ }).click()
    await expect(summary).toBeVisible()
  })

  test('a very long line is cut short, and shown whole when asked, in either diff', async ({ page }) => {
    await openGeneratedClient(page)
    // The bundle is the commit's first file: its one line is cut at LONG_LINE_CHARS.
    const line = lineText(page).nth(1)
    expect((await line.textContent())!.length).toBe(2000)
    const showAll = page.getByTestId('unified-diff').getByRole('button', { name: /^Show all [\d,]+ characters$/ })
    const whole = Number((await showAll.textContent())!.replace(/\D/g, ''))
    expect(whole).toBeGreaterThan(20000)

    await showAll.click()
    expect((await line.textContent())!.length).toBe(whole)
    await expect(showAll).toHaveCount(0)

    await page.getByRole('button', { name: 'Simple diff' }).click()
    const right = page.getByTestId('side-by-side-diff').locator('[data-side="right"][data-cell="add"]')
    await expect(right.getByRole('button', { name: /^Show all/ })).toBeVisible()
    await right.getByRole('button', { name: /^Show all/ }).click()
    expect((await right.getByTestId('line-text').textContent())!.length).toBe(whole)
  })

  test('a commit of thousands of files draws only the rows in sight, and the keys still reach every one', async ({ page }) => {
    await openGeneratedClient(page)
    const files = changedFiles(page).getByRole('option')
    expect(await files.count(), 'rows in the page').toBeLessThan(60)
    await files.first().focus()

    await page.keyboard.press('End')
    const last = changedFiles(page).getByRole('option', { name: /SupplierError\.java/ })
    await expect(last).toBeFocused()
    await expect(last).toHaveAttribute('aria-selected', 'true')
    await expect(last).toHaveAttribute('aria-posinset', '2502')
    await expect(last).toHaveAttribute('aria-setsize', '2502')
    await expect(last).toBeInViewport()
    await expect(diffViewer(page)).toContainText('src/generated/api/warehouses/SupplierError.java')
    expect(await files.count(), 'rows in the page at the end').toBeLessThan(60)

    // Scrolled back to the top with the wheel, the selected row is still there and keeps the focus.
    await changedFiles(page).hover()
    await page.mouse.wheel(0, -200_000)
    await expect(files.first()).toHaveAttribute('aria-posinset', '1')
    await expect(last).toBeFocused()
    await page.keyboard.press('ArrowUp')
    const before = changedFiles(page).getByRole('option', { name: /SupplierLink\.java/ })
    await expect(before).toBeFocused()
    await expect(before).toHaveAttribute('aria-posinset', '2501')
    await expect(before).toBeInViewport()

    await page.keyboard.press('PageUp')
    await expect(changedFiles(page).locator(':focus')).toHaveAttribute('aria-selected', 'true')
    const afterPageUp = Number(await changedFiles(page).locator(':focus').getAttribute('aria-posinset'))
    expect(afterPageUp).toBeLessThan(2501)
    expect(afterPageUp).toBeGreaterThan(2400)

    // Tab leaves the list, and coming back lands on the selected file.
    await page.keyboard.press('Tab')
    await expect(changedFiles(page).locator(':focus')).toHaveCount(0)
    await page.keyboard.press('Shift+Tab')
    await expect(changedFiles(page).locator(':focus')).toHaveAttribute('aria-posinset', String(afterPageUp))

    await page.keyboard.press('Home')
    await expect(files.first()).toBeFocused()
    await expect(files.first()).toHaveAttribute('aria-posinset', '1')
    await expect(page.getByText('2,502 files changed')).toBeInViewport()
  })
})
