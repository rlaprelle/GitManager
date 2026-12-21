import { type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: uncommitted changes. The others, by area, are beside it.

useBrowserApp()

test.describe('uncommitted changes', () => {
  const commits = (page: Page) => page.getByRole('listbox', { name: 'Commits' })
  const row = (page: Page) => commits(page).getByTestId('uncommitted-row')
  const staged = (page: Page) => page.getByRole('listbox', { name: 'Staged files' })
  const notStaged = (page: Page) => page.getByRole('listbox', { name: 'Files not staged' })
  /** Every row of the two groups: a partly staged file is in each. */
  const allRows = (page: Page) => page.getByRole('option').filter({ has: page.getByTestId('stage-toggle') })
  const fileRow = (page: Page, name: RegExp) => notStaged(page).getByRole('option', { name })
  const details = (page: Page) => diffViewer(page).getByTestId('uncommitted-details')

  test.beforeEach(async ({ page }) => {
    await expectCommit(page, '9f3a1c2')
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
  })

  test('a repository with changes opens on their row, above the newest commit, with no author, date or hash', async ({ page }) => {
    await expect(sidebar(page).getByRole('button', { name: 'storefront-web on develop, 1 ahead, 7 changed' })).toBeVisible()
    await expect(row(page)).toHaveAttribute('aria-selected', 'true')
    await expect(row(page)).toHaveAccessibleName('Uncommitted changes, 7 files, not committed yet')
    await expect(commits(page).getByRole('option').first()).toHaveAttribute('data-testid', 'uncommitted-row')
    await expect(row(page)).toHaveText(/^Uncommitted changes\s*7 files\s*Not committed yet$/)

    await expect(details(page).getByRole('heading', { level: 2 })).toHaveText('Uncommitted changes')
    await expect(details(page).getByRole('button', { name: 'Commit 2 files to develop' })).toBeVisible()
    await expect(diffViewer(page).getByTestId('commit-details')).toHaveCount(0)
    await expect(diffViewer(page).getByTestId('commit-hash')).toHaveCount(0)
  })

  test('lists what is staged and what isn’t, a partly staged file in both, marked by what kind of path it is', async ({ page }) => {
    await expect(staged(page).getByRole('option')).toHaveCount(2)
    await expect(notStaged(page).getByRole('option')).toHaveCount(6)
    const marks = (name: RegExp) => fileRow(page, name).getByTestId('change-mark')
    await expect(marks(/CartDrawer\.tsx/)).toHaveText(['partly staged'])
    await expect(staged(page).getByRole('option', { name: /CartDrawer\.tsx/ }).getByTestId('change-mark')).toHaveText(['partly staged'])
    await expect(staged(page).getByRole('option', { name: /useCart\.ts/ })).toContainText('renamed from useBasket.ts')
    await expect(marks(/theme\.css/)).toHaveCount(0)
    await expect(marks(/design-tokens/)).toHaveText(['submodule'])
    await expect(marks(/checkout\//)).toHaveText(['untracked'])
    await expect(fileRow(page, /\.env\.example/)).toContainText('?')
  })

  test('each half of a change has its diff in both views: the staged one against the last commit, the rest against it', async ({ page }) => {
    await expect(staged(page).getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('unified-diff')).toContainText('return <EmptyCart onClose={onClose} />')

    await diffViewer(page).getByRole('button', { name: 'Simple diff' }).click()
    const diff = page.getByTestId('side-by-side-diff')
    await expect(diff.getByTestId('left-label')).toHaveText('CartDrawer.tsx @ HEAD')
    await expect(diff.getByTestId('right-label')).toHaveText('CartDrawer.tsx (staged)')
    await expect(diff.locator('[data-side="right"][data-cell="add"]')).toHaveText([
      "import { EmptyCart } from './EmptyCart'",
      '  if (items.length === 0) return <EmptyCart onClose={onClose} />',
    ])

    await fileRow(page, /CartDrawer\.tsx/).click()
    await expect(diff.getByTestId('left-label')).toHaveText('CartDrawer.tsx (staged)')
    await expect(diff.getByTestId('right-label')).toHaveText('CartDrawer.tsx (working tree)')
    await expect(diff.locator('[data-side="right"][data-cell="add"]')).toHaveText([
      '  const { items, total, remove } = useCart()',
      '    <Drawer open={open} onClose={onClose} title="Your cart">',
      '          <CartLine key={item.id} item={item} onRemove={remove} />',
      '      <p className="cart-note">Shipping is worked out at checkout</p>',
    ])
  })

  test('an untracked folder lists its files, and a submodule shows its two commits', async ({ page }) => {
    await fileRow(page, /checkout\//).click()
    const folder = diffViewer(page).getByRole('list', { name: 'Files in the folder' })
    await expect(folder.getByRole('listitem')).toHaveText(['docs/checkout/empty-cart.png', 'docs/checkout/flow.md'])
    await expect(diffViewer(page).getByRole('button', { name: 'Simple diff' })).toHaveCount(0)

    await fileRow(page, /design-tokens/).click()
    await expect(diffViewer(page).getByTestId('submodule-from')).toHaveText('3b9e1f0')
    await expect(diffViewer(page).getByTestId('submodule-to')).toHaveText('e47a20d')
    await expect(diffViewer(page).getByTestId('submodule-change')).toContainText('Have uncommitted changes')
  })

  test('a click leaves the row for a commit and comes back, and the arrow keys move between them', async ({ page }) => {
    await commits(page).getByRole('option').nth(1).click()
    await expectCommit(page, '5f8c2a4')
    await expect(row(page)).toHaveAttribute('aria-selected', 'false')

    await row(page).click()
    await expect(status(page)).toHaveText('Viewing uncommitted changes')
    await expect(details(page)).toBeVisible()

    await row(page).focus()
    await page.keyboard.press('ArrowDown')
    await expectCommit(page, '5f8c2a4')
    await page.keyboard.press('ArrowUp')
    await expect(row(page)).toBeFocused()
    await expect(row(page)).toHaveAttribute('aria-selected', 'true')
    await expect(allRows(page)).toHaveCount(8)
  })

  test('at the smallest desktop size the row, its files and the diff fit without page scroll', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await expect(row(page)).toBeInViewport()
    await expect(diffViewer(page)).toBeInViewport({ ratio: 1 })
    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }))
    expect(overflow).toEqual({ x: 0, y: 0 })
  })
})
