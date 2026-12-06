import { type Locator, type Page, expect, test } from '@playwright/test'
import {
  contentSecurityPolicy,
  foreignResourceUrls,
  historyRowClearance,
  injectionAttempts,
  policyViolationsOnReload,
  primaryFontsLoaded,
} from './support/pageChecks'

// Acceptance pass: drives each capability of the main window through the UI.

const status = (page: Page) => page.locator('footer [role="status"]')
const header = (page: Page) => page.locator('header')
const diffViewer = (page: Page) => page.getByRole('region', { name: 'Diff viewer' })
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Repositories and branches' })

/** The diff area heads the selected commit with its hash (full or short) and, when given, its subject. */
async function expectCommit(page: Page, hash: string, subject?: string): Promise<void> {
  const details = diffViewer(page).getByTestId('commit-details')
  await expect(details.getByTestId('commit-hash')).toHaveText(new RegExp(`^${hash}`))
  if (subject !== undefined) await expect(details.getByRole('heading', { level: 2 })).toHaveText(subject)
}

// The desktop app's minimum window content size (electron/main/index.ts).
const SMALLEST_DESKTOP = { width: 1024, height: 640 }

test.beforeEach(async ({ page }) => {
  await page.goto('/')
  await expect(header(page)).toBeVisible()
})

test('opens on the first repository, its newest commit and first file', async ({ page }) => {
  await expect(header(page).getByTestId('header-repo')).toHaveText('inventory-service')
  await expect(header(page).getByTestId('header-branch')).toHaveText('feature/stock-reservations')
  await expect(header(page)).toContainText('↑2 vs origin')
  await expectCommit(page, '9f3a1c2', 'Add reservation expiry job')
  await expect(status(page)).toHaveText('Ready')
})

test('switching repository reloads branches and history', async ({ page }) => {
  await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()

  await expect(header(page).getByTestId('header-repo')).toHaveText('storefront-web')
  await expect(page.getByText('3 commits · all branches')).toBeVisible()
  await expect(sidebar(page).getByRole('button', { name: 'origin/develop' })).toBeVisible()
  await expect(status(page)).toHaveText('Opened storefront-web')
})

test('selecting a branch jumps to its tip, and Checkout moves HEAD', async ({ page }) => {
  await sidebar(page).getByRole('button', { name: 'main', exact: true }).click()
  await expectCommit(page, 'c81f5a3', "Merge branch 'bugfix/sku-null-check'")

  await sidebar(page).getByRole('button', { name: 'Checkout' }).click()
  await expect(header(page).getByTestId('header-branch')).toHaveText('main')
  await expect(status(page)).toHaveText('Switched to main')
  await expect(page.getByRole('option', { name: /HEAD → main/ })).toBeVisible()
})

test('Checkout on a remote branch creates its local branch and switches to it', async ({ page }) => {
  await sidebar(page).getByRole('button', { name: 'origin/main', exact: true }).click()
  // origin/main already has a local branch, so it offers no Checkout.
  await expect(sidebar(page).getByRole('button', { name: 'Checkout' })).toHaveCount(0)

  await sidebar(page).getByRole('button', { name: 'origin/release/2.4', exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Checkout' }).click()
  await expect(status(page)).toHaveText(
    'Switched to a new branch release/2.4, tracking origin/release/2.4',
  )
  await expect(header(page).getByTestId('header-branch')).toHaveText('release/2.4')
  await expect(sidebar(page).getByRole('button', { name: /^release\/2\.4\s*HEAD/ })).toBeVisible()
})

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

test.describe('creating a branch', () => {
  const newBranchDialog = (page: Page) => page.getByRole('dialog', { name: 'New branch' })

  async function openNewBranchDialog(page: Page) {
    await expectCommit(page, '9f3a1c2')
    await sidebar(page).getByRole('button', { name: 'New branch…' }).click()
    await expect(newBranchDialog(page)).toBeVisible()
  }

  test('creates a branch from the checked-out one and switches to it', async ({ page }) => {
    await openNewBranchDialog(page)
    const dialog = newBranchDialog(page)
    await expect(dialog.getByRole('radio', { name: 'Branch' })).toBeChecked()
    await expect(dialog.getByLabel('Branch to start from').locator('option:checked')).toHaveText('feature/stock-reservations')
    await expect(dialog.getByRole('checkbox', { name: 'Check out the new branch' })).toBeChecked()

    await dialog.getByLabel('Branch name').fill('feature/new-search')
    await dialog.getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog).toBeHidden()
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/new-search')
    await expect(status(page)).toHaveText(
      'Switched to a new branch feature/new-search, from feature/stock-reservations',
    )
    await expect(sidebar(page).getByRole('button', { name: /^feature\/new-search\s*HEAD/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('option', { name: /HEAD → feature\/new-search/ })).toBeVisible()
  })

  test('a new branch is marked local only, in its row and in the header, until it is pushed', async ({ page }) => {
    await openNewBranchDialog(page)
    await newBranchDialog(page).getByLabel('Branch name').fill('feature/new-search')
    await newBranchDialog(page).getByRole('button', { name: 'Create branch' }).click()

    const row = sidebar(page).getByRole('button', { name: /^feature\/new-search\s*HEAD/ })
    await expect(row.getByTestId('branch-tracking')).toHaveText('local only')
    await expect(row.getByTestId('branch-tracking')).toHaveAttribute('data-kind', 'muted')
    const sentence = 'This branch is local only: it tracks no branch on a remote'
    await expect(row).toHaveAccessibleName(`feature/new-search HEAD ${sentence}`)
    await expect(row).toHaveAttribute('title', `feature/new-search\n${sentence}`)
    await expect(header(page).getByTestId('header-sync')).toHaveText('local only')

    await header(page).getByRole('button', { name: 'Push' }).click()
    await expect(status(page)).toHaveText('Pushed feature/new-search to origin as a new branch; it now tracks origin/feature/new-search')
    await expect(row.getByTestId('branch-tracking')).toHaveCount(0)
    await expect(row).toHaveAccessibleName('feature/new-search HEAD')
    await expect(header(page).getByTestId('header-sync')).toHaveCount(0)
  })

  test('on a new branch Pull is unavailable but in reach of the keyboard, and says why; Push says what it will create', async ({ page }) => {
    const pull = header(page).getByRole('button', { name: 'Pull' })
    const push = header(page).getByRole('button', { name: 'Push' })
    // A branch that tracks origin's: nothing is held back, and there is nothing to add.
    await expect(pull).toBeEnabled()
    await expect(pull).toHaveAccessibleDescription('')
    await expect(push).toHaveAccessibleDescription('')

    await openNewBranchDialog(page)
    await newBranchDialog(page).getByLabel('Branch name').fill('feature/new-search')
    await newBranchDialog(page).getByRole('button', { name: 'Create branch' }).click()
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/new-search')

    const reason = 'feature/new-search is local only, so there is nothing to pull'
    await expect(pull).toHaveAttribute('aria-disabled', 'true')
    // The reason is the button's tooltip, and what a screen reader says after its name.
    await expect(pull).toHaveAttribute('title', reason)
    await expect(pull).toHaveAccessibleDescription(reason)
    await expect(header(page).getByRole('button', { name: 'Fetch' })).toBeEnabled()

    // Tab reaches it from Fetch, and pressing it says why in the status bar: nothing ran, so nothing is raised.
    await header(page).getByRole('button', { name: 'Fetch' }).focus()
    await page.keyboard.press('Tab')
    await expect(pull).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(status(page)).toHaveText(reason)
    await expect(page.getByTestId('toasts').getByRole('alert')).toHaveCount(0)

    await expect(push).toBeEnabled()
    await expect(push).toHaveAccessibleDescription('Push will create origin/feature/new-search and track it')
    await push.click()
    await expect(status(page)).toHaveText('Pushed feature/new-search to origin as a new branch; it now tracks origin/feature/new-search')
    await expect(pull).toBeEnabled()
    await expect(pull).toHaveAccessibleDescription('')
    await expect(push).toHaveAccessibleDescription('')
  })

  test('the mark sits beside a short name, and goes under a name it would otherwise squeeze', async ({ page }) => {
    const create = async (name: string) => {
      await openNewBranchDialog(page)
      await newBranchDialog(page).getByLabel('Branch name').fill(name)
      await newBranchDialog(page).getByRole('checkbox', { name: 'Check out the new branch' }).uncheck()
      await newBranchDialog(page).getByRole('button', { name: 'Create branch' }).click()
      await expect(newBranchDialog(page)).toBeHidden()
    }
    const placesIn = async (branch: string) => {
      const row = sidebar(page).getByRole('button', { name: new RegExp(`^${branch}\\s`) })
      await expect(row.getByTestId('branch-tracking')).toHaveText('local only')
      return {
        name: (await row.getByText(branch, { exact: true }).boundingBox())!,
        mark: (await row.getByTestId('branch-tracking').boundingBox())!,
      }
    }
    const longName = 'feature/a-much-longer-name-than-fits-the-row'
    await create('spike')
    await create(longName)

    const short = await placesIn('spike')
    expect(short.mark.x).toBeGreaterThan(short.name.x + short.name.width)
    expect(short.mark.y).toBeLessThan(short.name.y + short.name.height)

    const long = await placesIn(longName)
    expect(long.mark.y).toBeGreaterThanOrEqual(long.name.y + long.name.height - 1)
    // The row is the selected one, so Checkout and Delete are beside it too: the name still has its room.
    expect(long.name.width).toBeGreaterThan(50)
  })

  test('creates a branch at an older commit without switching, and selects it there', async ({ page }) => {
    await page.getByRole('option', { name: /Bump Spring Boot to 3\.3\.4/ }).click()
    await expectCommit(page, '6b2f0e1')
    await sidebar(page).getByRole('button', { name: 'New branch…' }).click()
    const dialog = newBranchDialog(page)
    await dialog.getByRole('radio', { name: 'Commit' }).check()
    await expect(dialog.getByLabel('Commit to start from').locator('option:checked')).toHaveText('6b2f0e1 · Bump Spring Boot to 3.3.4')
    await dialog.getByRole('checkbox', { name: 'Check out the new branch' }).uncheck()
    await dialog.getByLabel('Branch name').fill('spike/boot')
    await dialog.getByRole('button', { name: 'Create branch' }).click()

    await expect(status(page)).toHaveText('Created spike/boot from 6b2f0e1')
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/stock-reservations')
    // A new branch tracks nothing, and its row's name goes on to say so.
    await expect(sidebar(page).getByRole('button', { name: /^spike\/boot\s/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('option', { name: /spike\/boot\s*Bump Spring Boot/ })).toBeVisible()
  })

  test('picking a remote branch from the dropdown starts the branch there', async ({ page }) => {
    await openNewBranchDialog(page)
    const dialog = newBranchDialog(page)
    await dialog.getByRole('radio', { name: 'Commit' }).check()
    // Choosing from the branch dropdown chooses "Branch" too.
    await dialog.getByLabel('Branch to start from').selectOption({ label: 'origin/release/2.4' })
    await expect(dialog.getByRole('radio', { name: 'Branch' })).toBeChecked()
    await dialog.getByLabel('Branch name').fill('hotfix/2.4.1')
    await dialog.getByRole('button', { name: 'Create branch' }).click()
    await expect(status(page)).toHaveText('Switched to a new branch hotfix/2.4.1, from origin/release/2.4')
    await expectCommit(page, 'e5d9a72')
  })

  test('refuses a name already taken, here or on the remote, and Esc closes the dialog', async ({ page }) => {
    await openNewBranchDialog(page)
    const dialog = newBranchDialog(page)
    const create = dialog.getByRole('button', { name: 'Create branch' })
    await expect(create).toBeDisabled()

    await dialog.getByLabel('Branch name').fill('Main')
    await expect(dialog).toContainText('A local branch main already exists')
    await expect(create).toBeDisabled()
    await dialog.getByLabel('Branch name').fill('release/2.4')
    await expect(dialog).toContainText('origin/release/2.4 already exists: check it out to work on it')
    await dialog.getByLabel('Branch name').fill('two words')
    await expect(dialog).toContainText('"two words" can’t be a branch name')
    await expect(create).toBeDisabled()

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(status(page)).toHaveText('Ready')
  })
})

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

test('selecting a commit and a file shows that file’s git diff', async ({ page }) => {
  await page.getByRole('option', { name: /Guard against null SKU in lookup/ }).click()
  await diffViewer(page).getByRole('option', { name: /SkuLookupTest\.java/ }).click()

  const diff = page.getByTestId('unified-diff')
  await expect(diff.locator('[data-kind="hunk"]')).toHaveText('@@ -41,3 +41,9 @@ class SkuLookupTest {')
  await expect(diff).toContainText('void returnsEmptyForNullOrBlankSku()')
})

test.describe('moving through the history and the changed files with the keyboard', () => {
  const commits = (page: Page) => page.getByRole('listbox', { name: 'Commits' })
  const changedFiles = (page: Page) => page.getByRole('listbox', { name: 'Changed files' })
  const shortHashOf = (row: Locator) => row.locator('span.font-mono').last().innerText()

  test('the history is one Tab stop, and the arrow keys, Home and End move through it, showing each commit', async ({ page }) => {
    const rows = commits(page).getByRole('option')
    await expect(rows).toHaveCount(10)
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true')
    await rows.first().focus()

    await page.keyboard.press('ArrowDown')
    await expect(rows.nth(1)).toBeFocused()
    await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(rows.first()).toHaveAttribute('aria-selected', 'false')
    await expect(status(page)).toHaveText(`Viewing commit ${await shortHashOf(rows.nth(1))}`)
    await expectCommit(page, await shortHashOf(rows.nth(1)))

    // The end of the list is where the keys stop: there is no going round to the top.
    await page.keyboard.press('End')
    await expect(rows.last()).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(rows.last()).toBeFocused()
    await expectCommit(page, await shortHashOf(rows.last()))
    await expect(changedFiles(page).getByRole('option').first()).toBeVisible()

    await page.keyboard.press('Home')
    await expect(rows.first()).toBeFocused()
    await expectCommit(page, '9f3a1c2', 'Add reservation expiry job')
    await expect(page.getByTestId('unified-diff')).toContainText('public class ReservationExpiryJob')

    // Tab leaves the list, and coming back lands on the selected commit, not the first row.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(commits(page).locator('[tabindex="0"]')).toHaveCount(1)
    await page.keyboard.press('Tab')
    await expect(commits(page).locator(':focus')).toHaveCount(0)
    await page.keyboard.press('Shift+Tab')
    await expect(rows.nth(2)).toBeFocused()
  })

  test('the row the keys are on shows the focus ring, and Enter on a row does what a click does', async ({ page }) => {
    const rows = commits(page).getByRole('option')
    await rows.first().focus()
    await page.keyboard.press('ArrowDown')
    const outline = await rows.nth(1).evaluate((row) => {
      const style = getComputedStyle(row)
      return { style: style.outlineStyle, width: style.outlineWidth }
    })
    expect(outline).toEqual({ style: 'solid', width: '2px' })

    await rows.nth(4).focus()
    await page.keyboard.press('Enter')
    await expect(rows.nth(4)).toHaveAttribute('aria-selected', 'true')
    await expect(status(page)).toHaveText(`Viewing commit ${await shortHashOf(rows.nth(4))}`)
  })

  test('a commit the keys move up to is never left under the column headings', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    const rows = commits(page).getByRole('option')
    await rows.first().focus()
    await page.keyboard.press('End')
    await expect(rows.last()).toBeFocused()
    expect(await historyRowClearance(rows.last()), 'the last row is in sight').toBeGreaterThanOrEqual(-1)

    for (let index = 8; index >= 0; index--) {
      await page.keyboard.press('ArrowUp')
      await expect(rows.nth(index)).toBeFocused()
      expect(await historyRowClearance(rows.nth(index)), `row ${index} is in sight, under the headings`).toBeGreaterThanOrEqual(-1)
    }
  })

  test('the changed files are one Tab stop, and the arrow keys show each file’s diff', async ({ page }) => {
    const files = changedFiles(page).getByRole('option')
    await expect(files).toHaveCount(2)
    await files.first().focus()

    await page.keyboard.press('ArrowDown')
    await expect(files.nth(1)).toBeFocused()
    await expect(files.nth(1)).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('unified-diff')).toContainText('hold-duration: 15m')

    await page.keyboard.press('ArrowUp')
    await expect(files.first()).toBeFocused()
    await expect(page.getByTestId('unified-diff')).toContainText('public class ReservationExpiryJob')

    await expect(changedFiles(page).locator('[tabindex="0"]')).toHaveCount(1)
    await page.keyboard.press('Tab')
    await expect(changedFiles(page).locator(':focus')).toHaveCount(0)
  })
})

test.describe('moving through the repositories and the branches with the keyboard', () => {
  const repositories = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' })
  const repository = (page: Page, name: string) => repositories(page).getByRole('button', { name: new RegExp(`^${name}`) })
  const removeOf = (page: Page, name: string) => repositories(page).getByRole('button', { name: `Remove ${name} from the list` })
  const localBranches = (page: Page) => sidebar(page).getByRole('grid', { name: 'Local branches' })
  const remoteBranches = (page: Page) => sidebar(page).getByRole('grid', { name: 'Remote branches' })
  const branch = (page: Page, name: string) => sidebar(page).getByRole('button', { name, exact: true })
  /** What has the focus among the rows of the sidebar's lists, if anything there has. */
  const focusInLists = (page: Page) => sidebar(page).locator('[role="grid"] :focus')

  test('the repositories are one Tab stop, and the arrow keys open the repository they stop on', async ({ page }) => {
    await expect(repositories(page).getByRole('row')).toHaveCount(5)
    await repository(page, 'inventory-service').focus()

    await page.keyboard.press('ArrowDown')
    await expect(repository(page, 'pricing-api')).toBeFocused()
    await expect(repository(page, 'pricing-api')).toHaveAttribute('aria-pressed', 'true')
    await expect(header(page).getByTestId('header-repo')).toHaveText('pricing-api')
    await expect(status(page)).toHaveText('Opened pricing-api')
    await expect(header(page).getByTestId('header-branch')).toHaveText('main')
    await expect(page.getByRole('listbox', { name: 'Commits' }).getByRole('option').first()).toBeVisible()

    // Tapped past two repositories to a third: that one is opened.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(repository(page, 'build-tools')).toBeFocused()
    await expect(header(page).getByTestId('header-repo')).toHaveText('build-tools')
    await expect(page.getByRole('listbox', { name: 'Commits' }).getByRole('option').first()).toBeVisible()
    await expect(status(page)).toHaveText('Opened build-tools')

    await page.keyboard.press('End')
    await expect(repository(page, 'dotfiles')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(repository(page, 'inventory-service')).toBeFocused()
    await expect(header(page).getByTestId('header-repo')).toHaveText('inventory-service')
    await expectCommit(page, '9f3a1c2', 'Add reservation expiry job')
  })

  test('a repository’s Remove is reached with Right, and with Tab before Tab leaves the list', async ({ page }) => {
    await repository(page, 'inventory-service').focus()
    await page.keyboard.press('ArrowDown')
    await expect(repositories(page).locator('button[tabindex="0"]')).toHaveCount(2)

    await page.keyboard.press('ArrowRight')
    await expect(removeOf(page, 'pricing-api')).toBeFocused()
    // It is hidden until the mouse or the keyboard is on its row.
    await expect(removeOf(page, 'pricing-api')).toHaveCSS('opacity', '1')
    await page.keyboard.press('ArrowLeft')
    await expect(repository(page, 'pricing-api')).toBeFocused()

    await page.keyboard.press('Tab')
    await expect(removeOf(page, 'pricing-api')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(focusInLists(page)).toHaveCount(0)
    // Back the way it came: the row's buttons, not the repositories under it.
    await page.keyboard.press('Shift+Tab')
    await expect(removeOf(page, 'pricing-api')).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(repository(page, 'pricing-api')).toHaveCount(0)
    await expect(repositories(page).getByRole('row')).toHaveCount(4)
  })

  test('End and Home scroll a list under its heading, which keeps its buttons in sight, and a key at the end of a list leaves the focus where it is', async ({ page }) => {
    // At the smallest desktop size the five repositories don't fit in their pane.
    await page.setViewportSize(SMALLEST_DESKTOP)
    const heading = sidebar(page).getByRole('heading', { name: 'Repositories', exact: true })
    const add = sidebar(page).getByRole('button', { name: 'Add repository' })
    await repository(page, 'inventory-service').focus()

    await page.keyboard.press('End')
    await expect(repository(page, 'dotfiles')).toBeFocused()
    await expect(repository(page, 'inventory-service')).not.toBeInViewport()
    await expect(heading).toBeInViewport({ ratio: 1 })
    await expect(add).toBeInViewport({ ratio: 1 })

    // Nothing is below the last row: the focus stays on its Remove.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    await expect(removeOf(page, 'dotfiles')).toBeFocused()

    await page.keyboard.press('Home')
    await expect(repository(page, 'inventory-service')).toBeFocused()
    await expect(repository(page, 'inventory-service')).toBeInViewport({ ratio: 1 })
    await expect(heading).toBeInViewport({ ratio: 1 })
  })

  test('the branches are one list for the keys, Local then Remote, and moving selects the branch', async ({ page }) => {
    await expect(localBranches(page).getByRole('row')).toHaveCount(3)
    await expect(remoteBranches(page).getByRole('row')).toHaveCount(4)
    await sidebar(page).getByRole('button', { name: /^feature\/stock-reservations\s*HEAD/ }).focus()

    await page.keyboard.press('ArrowDown')
    await expect(branch(page, 'main')).toBeFocused()
    await expect(branch(page, 'main')).toHaveAttribute('aria-pressed', 'true')
    await expect(status(page)).toHaveText('Selected main (tip c81f5a3)')
    await expectCommit(page, 'c81f5a3')
    await expect(page.getByRole('listbox', { name: 'Changed files' }).getByRole('option').first()).toBeVisible()

    // Down from the last local branch is the first remote one.
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(branch(page, 'origin/main')).toBeFocused()
    await expect(branch(page, 'origin/main')).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('End')
    await expect(branch(page, 'origin/release/2.4')).toBeFocused()
    await expectCommit(page, 'e5d9a72')

    // One Tab stop for both: the selected branch's own button, and the buttons beside it.
    await expect(sidebar(page).locator('[role="grid"][aria-label$="branches"] button[aria-pressed][tabindex="0"]')).toHaveCount(1)
    await page.keyboard.press('Shift+Tab')
    await expect(sidebar(page).getByRole('button', { name: 'New branch…' })).toBeFocused()
  })

  test('a branch’s Checkout and Delete are reached with Right, and with Tab before Tab leaves the list', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: /^feature\/stock-reservations\s*HEAD/ }).focus()
    await page.keyboard.press('ArrowDown')
    const checkout = localBranches(page).getByRole('button', { name: 'Checkout', exact: true })
    const bin = localBranches(page).getByRole('button', { name: 'Delete main' })

    await page.keyboard.press('ArrowRight')
    await expect(checkout).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(bin).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(bin).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(branch(page, 'main')).toBeFocused()

    await page.keyboard.press('Tab')
    await expect(checkout).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(bin).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(focusInLists(page)).toHaveCount(0)

    // Checkout is still its own, deliberate step: Enter on the branch selects it and switches nothing.
    await branch(page, 'main').focus()
    await page.keyboard.press('Enter')
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/stock-reservations')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(header(page).getByTestId('header-branch')).toHaveText('main')
    await expect(sidebar(page).getByRole('button', { name: /^main\s*HEAD/ })).toBeVisible()
  })

  test('the row the keys are on shows the focus ring in both lists', async ({ page }) => {
    const ring = (row: Locator) =>
      row.evaluate((element) => {
        const style = getComputedStyle(element)
        return { style: style.outlineStyle, width: style.outlineWidth }
      })
    await sidebar(page).getByRole('button', { name: /^feature\/stock-reservations\s*HEAD/ }).focus()
    await page.keyboard.press('ArrowDown')
    await expect(branch(page, 'main')).toBeFocused()
    expect(await ring(branch(page, 'main'))).toEqual({ style: 'solid', width: '2px' })

    await repository(page, 'inventory-service').focus()
    await page.keyboard.press('ArrowDown')
    await expect(repository(page, 'pricing-api')).toBeFocused()
    expect(await ring(repository(page, 'pricing-api'))).toEqual({ style: 'solid', width: '2px' })
  })
})

test.describe('uncommitted changes', () => {
  const commits = (page: Page) => page.getByRole('listbox', { name: 'Commits' })
  const row = (page: Page) => commits(page).getByTestId('uncommitted-row')
  const changedFiles = (page: Page) => page.getByRole('listbox', { name: 'Changed files' })
  const fileRow = (page: Page, name: RegExp) => changedFiles(page).getByRole('option', { name })
  const details = (page: Page) => diffViewer(page).getByTestId('uncommitted-details')

  test.beforeEach(async ({ page }) => {
    await expectCommit(page, '9f3a1c2')
    await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
  })

  test('a repository with changes opens on their row, above the newest commit, with no author, date or hash', async ({ page }) => {
    await expect(sidebar(page).getByRole('button', { name: /^storefront-web/ })).toContainText('7 changed')
    await expect(row(page)).toHaveAttribute('aria-selected', 'true')
    await expect(row(page)).toHaveAccessibleName('Uncommitted changes, 7 files, not committed yet')
    await expect(commits(page).getByRole('option').first()).toHaveAttribute('data-testid', 'uncommitted-row')
    await expect(row(page)).toHaveText(/^Uncommitted changes\s*7 files\s*Not committed yet$/)

    await expect(details(page).getByRole('heading', { level: 2 })).toHaveText('Uncommitted changes')
    await expect(details(page)).toContainText('7 files changed on develop since its last commit')
    await expect(diffViewer(page).getByTestId('commit-details')).toHaveCount(0)
    await expect(diffViewer(page).getByTestId('commit-hash')).toHaveCount(0)
  })

  test('lists each change once, marked by how much is staged and what kind of path it is', async ({ page }) => {
    await expect(changedFiles(page).getByRole('option')).toHaveCount(7)
    const marks = (name: RegExp) => fileRow(page, name).getByTestId('change-mark')
    await expect(marks(/CartDrawer\.tsx/)).toHaveText(['partly staged'])
    await expect(marks(/useCart\.ts/)).toHaveText(['staged'])
    await expect(fileRow(page, /useCart\.ts/)).toContainText('renamed from useBasket.ts')
    await expect(marks(/theme\.css/)).toHaveCount(0)
    await expect(marks(/design-tokens/)).toHaveText(['submodule'])
    await expect(marks(/checkout\//)).toHaveText(['untracked'])
    await expect(fileRow(page, /\.env\.example/)).toContainText('?')
  })

  test('a change’s diff shows in both views, against the last commit', async ({ page }) => {
    await expect(page.getByTestId('unified-diff')).toContainText('return <EmptyCart onClose={onClose} />')

    await diffViewer(page).getByRole('button', { name: 'Simple diff' }).click()
    const diff = page.getByTestId('side-by-side-diff')
    await expect(diff.getByTestId('left-label')).toHaveText('CartDrawer.tsx @ HEAD')
    await expect(diff.getByTestId('right-label')).toHaveText('CartDrawer.tsx (working tree)')
    await expect(diff.locator('[data-side="right"][data-cell="add"]').first()).toContainText('<EmptyCart onClose={onClose} />')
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
    await expect(changedFiles(page).getByRole('option')).toHaveCount(7)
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

test('add repository explains what to choose', async ({ page }) => {
  await page.getByRole('button', { name: 'Add repository' }).click()
  await expect(status(page)).toHaveText('Add repository: choose a folder that contains a .git directory')
})

test('removing a repository takes it off the sidebar, keeping the open one', async ({ page }) => {
  await sidebar(page).getByRole('button', { name: 'Remove storefront-web from the list' }).click()
  await expect(sidebar(page).getByRole('button', { name: /^storefront-web/ })).toHaveCount(0)
  await expect(status(page)).toHaveText('Removed storefront-web from the list')
  await expect(header(page).getByTestId('header-repo')).toHaveText('inventory-service')
})

test('F5 refreshes the open repository without leaving the selected commit', async ({ page }) => {
  await page.getByRole('option', { name: /Bump Spring Boot to 3\.3\.4/ }).click()
  await page.keyboard.press('F5')
  await expect(status(page)).toHaveText('Refreshed inventory-service')
  await expect(diffViewer(page)).toContainText('Bump Spring Boot to 3.3.4')
})

test('at phone width the panes stack without horizontal page scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBe(0)
  const navBox = await sidebar(page).boundingBox()
  const historyBox = await page.getByRole('region', { name: 'Commit graph' }).boundingBox()
  expect(historyBox!.y).toBeGreaterThan(navBox!.y + navBox!.height - 1)
})

test('at the smallest desktop size the whole window fits without page scroll', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
  }))
  expect(overflow).toEqual({ x: 0, y: 0 })
  await expect(status(page)).toBeInViewport()
})

test('at the smallest desktop size the header stays one row: the branch its note names is cut short, the words are not', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  const note = header(page).getByTestId('header-sync')
  await expect(note).toHaveText('↑2 vs origin/feature/stock-reservations')
  await expect(note).toHaveAttribute('title', '↑2 vs origin/feature/stock-reservations')

  // One row: Push is beside the checked-out branch, not on a row of its own under it.
  const branch = (await header(page).getByTestId('header-branch').boundingBox())!
  const push = (await header(page).getByRole('button', { name: 'Push' }).boundingBox())!
  expect(push.y).toBeLessThan(branch.y + branch.height)

  const named = note.getByTestId('header-sync-branch')
  expect(await named.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  // Room for a few letters and the ellipsis, so it never reads as a stray character.
  expect((await named.boundingBox())!.width).toBeGreaterThanOrEqual(20)
})

test('at the smallest desktop size a long checked-out branch is cut short, and the header stays one row', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  await expectCommit(page, '9f3a1c2')
  const name = `feature/${'a-very-long-branch-name-'.repeat(20)}end`
  await sidebar(page).getByRole('button', { name: 'New branch…' }).click()
  const dialog = page.getByRole('dialog', { name: 'New branch' })
  await dialog.getByLabel('Branch name').fill(name)
  await dialog.getByRole('button', { name: 'Create branch' }).click()
  const chip = header(page).getByTestId('header-branch')
  await expect(chip).toHaveText(name)

  // One row: Push is beside the branch, not on a row of its own under it.
  const branch = (await chip.boundingBox())!
  const push = (await header(page).getByRole('button', { name: 'Push' }).boundingBox())!
  expect(push.y).toBeLessThan(branch.y + branch.height)
  await expect(chip).toHaveAttribute('title', name)
  // The repository's name is whole: in sight, and not cut short.
  const repo = header(page).getByTestId('header-repo')
  await expect(repo).toBeInViewport({ ratio: 1 })
  expect(await repo.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  // Room for a good part of the name, and the panes below keep theirs.
  expect(branch.width).toBeGreaterThan(80)
  await expect(diffViewer(page)).toBeInViewport({ ratio: 1 })
  const overflow = await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight)
  expect(overflow).toBe(0)
})

test('in a browser just wider than the narrow layout, a header note that can’t fit is clipped at the edge of its part, short of Fetch', async ({ page }) => {
  // The longest note: the checked-out branch's remote branch deleted. At 860 wide (the desktop layout's
  // narrowest) its words need more room than the header has left, which the app's smallest window never is.
  await expectCommit(page, '9f3a1c2')
  await sidebar(page).getByRole('button', { name: 'origin/feature/stock-reservations', exact: true }).click()
  await sidebar(page).getByRole('button', { name: 'Delete origin/feature/stock-reservations', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Delete origin/feature/stock-reservations?' })
    .getByRole('button', { name: 'Delete', exact: true })
    .click()
  const note = header(page).getByTestId('header-sync')
  await expect(note).toHaveText('origin/feature/stock-reservations was deleted')

  await page.setViewportSize({ width: 860, height: 640 })
  const part = (await header(page).getByTestId('header-repo').locator('..').boundingBox())!
  const noteBox = (await note.boundingBox())!
  expect(noteBox.x + noteBox.width, 'the note runs past its part: the case this is about').toBeGreaterThan(part.x + part.width + 4)
  // Past the edge nothing of it is drawn, so however far it runs it never lands on Fetch.
  const drawnPastTheEdge = await page.evaluate(
    ({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[data-testid="header-sync"]')),
    { x: part.x + part.width + 4, y: noteBox.y + noteBox.height / 2 },
  )
  expect(drawnPastTheEdge).toBe(false)
  const fetch = (await header(page).getByRole('button', { name: 'Fetch' }).boundingBox())!
  expect(fetch.x).toBeGreaterThan(part.x + part.width)
})

test('at the smallest desktop size the diff stays on screen and a long history scrolls inside its pane', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  await expect(diffViewer(page)).toBeInViewport({ ratio: 1 })
  const history = page.getByRole('region', { name: 'Commit graph' }).locator('.overflow-auto')
  const scroll = await history.evaluate((pane) => ({ content: pane.scrollHeight, visible: pane.clientHeight }))
  expect(scroll.content).toBeGreaterThan(scroll.visible)
})

test('at the smallest desktop size branch labels stay inside the description column', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  const overflowing = await page
    .getByTestId('commit-description')
    .evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth).map((cell) => cell.textContent))
  expect(overflowing).toEqual([])
})

test('at the smallest desktop size a long message keeps the status bar one line, its whole text in the tooltip', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  await expectCommit(page, '9f3a1c2')
  const footer = page.locator('footer')
  const oneLine = (await footer.boundingBox())!.height

  // A branch name has no length limit, so the message naming it can be as long as a git failure listing files.
  // Not checked out, so that only the status bar has the long name to fit.
  const name = `feature/${'a-very-long-branch-name-'.repeat(20)}end`
  await sidebar(page).getByRole('button', { name: 'New branch…' }).click()
  const dialog = page.getByRole('dialog', { name: 'New branch' })
  await dialog.getByLabel('Branch name').fill(name)
  await dialog.getByRole('checkbox', { name: 'Check out the new branch' }).uncheck()
  await dialog.getByRole('button', { name: 'Create branch' }).click()
  await expect(status(page)).toHaveText(`Created ${name} from feature/stock-reservations`)

  expect((await footer.boundingBox())!.height).toBe(oneLine)
  await expect(diffViewer(page)).toBeInViewport({ ratio: 1 })
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
  }))
  expect(overflow).toEqual({ x: 0, y: 0 })
  // Cut short, not wrapped or spilled: the text is wider than the room it is shown in.
  expect(await status(page).evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true)
  await expect(status(page)).toHaveAttribute('title', (await status(page).textContent())!)
})

test('at the smallest desktop size the repository and branch lists scroll under their headings, which keep their buttons in sight', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  const lists = [
    { grid: 'Repositories', heading: 'Repositories', button: 'Add repository' },
    { grid: 'Local branches', heading: 'Branches', button: 'New branch…' },
  ]
  for (const { grid, heading, button } of lists) {
    const scrolled = await sidebar(page)
      .getByRole('grid', { name: grid })
      .evaluate((rows) => {
        let scroller = rows.parentElement!
        while (getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement!
        scroller.scrollTop = scroller.scrollHeight
        return scroller.scrollTop
      })
    expect(scrolled, `${grid} scrolls at this size`).toBeGreaterThan(0)
    await expect(sidebar(page).getByRole('heading', { name: heading, exact: true })).toBeInViewport({ ratio: 1 })
    await expect(sidebar(page).getByRole('button', { name: button })).toBeInViewport({ ratio: 1 })
  }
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
    await sidebar(page).getByRole('button', { name: /^build-tools/ }).click()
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

test.describe('cloning a repository', () => {
  const cloneDialog = (page: Page) => page.getByRole('dialog', { name: 'Clone a repository' })

  async function fillCloneDialog(page: Page, url: string) {
    await sidebar(page).getByRole('button', { name: 'Clone repository' }).click()
    await expect(cloneDialog(page)).toBeVisible()
    await cloneDialog(page).getByRole('button', { name: 'Browse…' }).click()
    await expect(cloneDialog(page).getByTestId('clone-folder')).toHaveText('C:\\dev')
    await cloneDialog(page).getByLabel('Repository URL').fill(url)
  }

  test('clones from a URL into the chosen folder, then lists and opens the clone', async ({ page }) => {
    await fillCloneDialog(page, 'https://github.com/rlaprelle/tools.git')
    await expect(cloneDialog(page).getByLabel('Folder name')).toHaveValue('tools')
    await expect(cloneDialog(page).getByTestId('clone-destination')).toHaveText('C:\\dev\\tools')
    await cloneDialog(page).getByRole('button', { name: 'Clone', exact: true }).click()

    await expect(cloneDialog(page).getByRole('status')).toContainText('Cloning tools…')
    await expect(cloneDialog(page)).toBeHidden()
    await expect(status(page)).toHaveText('Cloned tools')
    await expect(header(page).getByTestId('header-repo')).toHaveText('tools')
    await expect(sidebar(page).getByRole('button', { name: /^tools/ })).toBeVisible()
  })

  test('Cancel clone stops it, and nothing is added', async ({ page }) => {
    await fillCloneDialog(page, 'https://github.com/rlaprelle/tools.git')
    await cloneDialog(page).getByRole('button', { name: 'Clone', exact: true }).click()
    await cloneDialog(page).getByRole('button', { name: 'Cancel clone' }).click()
    await expect(status(page)).toHaveText('Clone cancelled')
    await expect(sidebar(page).getByRole('button', { name: /^tools/ })).toHaveCount(0)
    await cloneDialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(cloneDialog(page)).toBeHidden()
  })

  test('a clone that fails keeps the dialog open and says why', async ({ page }) => {
    await fillCloneDialog(page, 'https://github.com/rlaprelle/pricing-api.git')
    await cloneDialog(page).getByRole('button', { name: 'Clone', exact: true }).click()
    await expect(cloneDialog(page).getByRole('alert')).toHaveText('C:\\dev\\pricing-api already exists and isn’t empty')
    await cloneDialog(page).getByLabel('Folder name').fill('pricing-copy')
    await cloneDialog(page).getByRole('button', { name: 'Clone', exact: true }).click()
    await expect(header(page).getByTestId('header-repo')).toHaveText('pricing-copy')
  })

  test('refuses a URL git could run as a command, and Esc closes the dialog', async ({ page }) => {
    await fillCloneDialog(page, 'ext::sh -c calc')
    await cloneDialog(page).getByLabel('Folder name').click()
    await expect(cloneDialog(page)).toContainText('isn’t a repository URL')
    await expect(cloneDialog(page).getByRole('button', { name: 'Clone', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(cloneDialog(page)).toBeHidden()
  })
})

test.describe('resizing the panes', () => {
  const separator = (page: Page, label: string) => page.getByRole('separator', { name: label })
  const widthOf = async (locator: Locator) => Math.round((await locator.boundingBox())!.width)
  const heightOf = async (locator: Locator) => Math.round((await locator.boundingBox())!.height)

  /** Drags a divider with the mouse, from its centre, by (dx, dy). */
  async function drag(page: Page, label: string, dx: number, dy: number) {
    const box = (await separator(page, label).boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx / 2, y + dy / 2)
    await page.mouse.move(x + dx, y + dy)
    await page.mouse.up()
  }

  test('dragging the sidebar’s edge widens it, the width survives a reload, and double-click resets it', async ({ page }) => {
    const before = await widthOf(sidebar(page))
    await drag(page, 'Resize the sidebar', 90, 0)
    expect(await widthOf(sidebar(page))).toBe(before + 90)
    await expect(separator(page, 'Resize the sidebar')).toHaveAttribute('aria-valuenow', String(before + 90))

    await page.reload()
    await expect(header(page)).toBeVisible()
    expect(await widthOf(sidebar(page))).toBe(before + 90)

    await separator(page, 'Resize the sidebar').dblclick()
    expect(await widthOf(sidebar(page))).toBe(before)
    await page.reload()
    await expect(header(page)).toBeVisible()
    expect(await widthOf(sidebar(page))).toBe(before)
  })

  test('the repository list, diff panel and file list resize by dragging too', async ({ page }) => {
    const repositoryList = sidebar(page).locator('section').first()
    const repositoriesBefore = await heightOf(repositoryList)
    await drag(page, 'Resize the repository list', 0, -60)
    expect(await heightOf(repositoryList)).toBe(repositoriesBefore - 60)

    expect(await heightOf(diffViewer(page))).toBe(400)
    await drag(page, 'Resize the diff panel', 0, -100)
    expect(await heightOf(diffViewer(page))).toBe(500)

    const list = separator(page, 'Resize the file list')
    const before = Number(await list.getAttribute('aria-valuenow'))
    await drag(page, 'Resize the file list', 80, 0)
    await expect(list).toHaveAttribute('aria-valuenow', String(before + 80))
  })

  test('the dividers move with the arrow keys', async ({ page }) => {
    await separator(page, 'Resize the diff panel').focus()
    await page.keyboard.press('ArrowUp')
    await page.keyboard.press('Shift+ArrowUp')
    expect(await heightOf(diffViewer(page))).toBe(400 + 16 + 64)

    const sidebarBefore = await widthOf(sidebar(page))
    await separator(page, 'Resize the sidebar').focus()
    await page.keyboard.press('ArrowLeft')
    expect(await widthOf(sidebar(page))).toBe(sidebarBefore - 16)
  })

  test('at the smallest desktop size, dragging every divider to its limit still fits the window', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await drag(page, 'Resize the sidebar', 600, 0)
    await drag(page, 'Resize the repository list', 0, 600)
    await drag(page, 'Resize the diff panel', 0, -600)
    await drag(page, 'Resize the file list', 600, 0)

    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }))
    expect(overflow).toEqual({ x: 0, y: 0 })
    // Each neighbour keeps its share: History, the branches, and the diff beside the file list.
    expect(await heightOf(page.getByRole('region', { name: 'Commit graph' }))).toBeGreaterThanOrEqual(220)
    await expect(sidebar(page).getByRole('heading', { name: 'Branches' })).toBeInViewport()
    const diff = page.getByTestId('unified-diff')
    await expect(diff).toBeInViewport()
    const listBox = (await separator(page, 'Resize the file list').boundingBox())!
    expect((await diff.boundingBox())!.y).toBeLessThan(listBox.y + listBox.height) // side by side, not wrapped below
  })

  test('a size remembered from a bigger window gives way when the window is smaller', async ({ page }) => {
    const before = await widthOf(sidebar(page))
    await drag(page, 'Resize the sidebar', 400, 0)
    expect(await widthOf(sidebar(page))).toBe(before + 400)
    await page.setViewportSize(SMALLEST_DESKTOP)
    expect(await widthOf(sidebar(page))).toBe(SMALLEST_DESKTOP.width - 720)
  })

  test('at phone width there are no dividers, and the panes stack as before', async ({ page }) => {
    await drag(page, 'Resize the sidebar', 90, 0)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('separator')).toHaveCount(0)
    expect(await widthOf(sidebar(page))).toBe(390)
  })
})

test.describe('merging', () => {
  const INTO = 'feature/stock-reservations'
  const mergeDialog = (page: Page) => page.getByRole('dialog', { name: `Merge into ${INTO}` })
  const resolver = (page: Page) => page.getByTestId('merge-resolver')
  const arrow = (page: Page, name: string) => resolver(page).getByRole('button', { name, exact: true })
  const resultPane = (page: Page) => resolver(page).locator('[data-pane="result"]')
  const complete = (page: Page) => page.getByRole('button', { name: 'Complete merge' })

  async function pickBranch(page: Page, branch: string) {
    await header(page).getByRole('button', { name: 'Merge…' }).click()
    await mergeDialog(page).getByLabel('Branch to merge').selectOption(branch)
  }

  async function openResolver(page: Page) {
    await pickBranch(page, 'main')
    await mergeDialog(page).getByRole('button', { name: 'Resolve conflicts…' }).click()
    await expect(resolver(page)).toBeVisible()
  }

  async function pageOverflow(page: Page) {
    return page.evaluate(() => ({
      x: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      y: document.documentElement.scrollHeight - document.documentElement.clientHeight,
    }))
  }

  test('a clean merge completes from the dialog and appears in the history', async ({ page }) => {
    await pickBranch(page, 'bugfix/sku-null-check')
    await expect(mergeDialog(page).getByTestId('merge-into')).toHaveText(`HEAD → ${INTO}`)
    await expect(mergeDialog(page).getByTestId('merge-conflicts')).toHaveText('No conflicts.')
    await mergeDialog(page).getByRole('button', { name: 'Merge', exact: true }).click()

    await expect(status(page)).toHaveText(`Merged bugfix/sku-null-check into ${INTO} (1 commit)`)
    await expect(mergeDialog(page)).toBeHidden()
    await expect(page.getByRole('option', { name: new RegExp(`Merge branch 'bugfix/sku-null-check' into ${INTO}`) })).toBeVisible()
  })

  test('a branch with nothing new says so and can’t be merged; Esc closes the dialog', async ({ page }) => {
    await pickBranch(page, `origin/${INTO}`)
    await expect(mergeDialog(page).getByRole('alert')).toContainText('already has every commit')
    await expect(mergeDialog(page).getByRole('button', { name: 'Merge', exact: true })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(mergeDialog(page)).toBeHidden()
  })

  test('conflicts are resolved with the arrows, by hand, and completed', async ({ page }) => {
    await pickBranch(page, 'main')
    await expect(mergeDialog(page).getByTestId('merge-conflicts')).toContainText('Conflicts in 2 files')
    await mergeDialog(page).getByRole('button', { name: 'Resolve conflicts…' }).click()

    await expect(status(page)).toHaveText('3 conflicts to resolve in 2 files · Nothing on disk has changed yet')
    await expect(sidebar(page)).toBeHidden()
    await expect(header(page).getByRole('button', { name: 'Fetch' })).toBeDisabled()
    await expect(complete(page)).toBeDisabled()
    await expect(resolver(page).getByTestId('merge-left')).toHaveText('2 conflicts left')
    await expect(resolver(page).getByTestId('merge-base').first()).toContainText('low-stock-threshold: 10')

    // Both sides of the first conflict, theirs first: the result stacks them in that order.
    await arrow(page, 'Bring in theirs for conflict 1').click()
    await arrow(page, 'Bring in ours for conflict 1').click()
    await expect(arrow(page, 'Take back theirs for conflict 1')).toHaveAttribute('aria-pressed', 'true')
    const result = await resultPane(page).allInnerTexts()
    const joined = result.join('\n')
    expect(joined.indexOf('reorder-enabled')).toBeLessThan(joined.indexOf('low-stock-threshold: 25'))
    await expect(resolver(page).getByTestId('merge-settled')).toContainText('Conflict 1: theirs then ours')

    await arrow(page, 'Bring in ours for conflict 2').click()
    await expect(resolver(page).getByTestId('merge-left')).toHaveText('All conflicts resolved')
    await resolver(page).getByRole('button', { name: 'Mark resolved' }).click()
    await expect(resolver(page).getByRole('button', { name: 'Marked resolved' })).toBeDisabled()
    await expect(resolver(page).getByRole('navigation').getByRole('button').first()).toContainText('resolved')

    // A change after marking clears the mark.
    await arrow(page, 'Take back ours for conflict 2').click()
    await expect(resolver(page).getByRole('button', { name: 'Mark resolved' })).toBeDisabled()
    await arrow(page, 'Bring in theirs for conflict 2').click()
    await expect(resolver(page).getByRole('navigation').getByRole('button').first()).toContainText('ready')

    await resolver(page).getByRole('navigation').getByRole('button', { name: /^pom\.xml/ }).click()
    await expect(resolver(page).getByTestId('merge-file')).toHaveText('pom.xml')
    await resolver(page).getByRole('button', { name: 'Edit conflict 1 by hand' }).click()
    const box = resolver(page).getByRole('textbox', { name: 'Lines for conflict 1' })
    await expect(box).toBeFocused()
    await expect(box).toHaveValue(/2\.4\.0-SNAPSHOT[\s\S]*2\.3\.1/)
    await expect(arrow(page, 'Finish editing first').first()).toBeDisabled()
    await box.fill('  <version>2.4.0</version>')
    await resolver(page).getByRole('button', { name: 'Done' }).click()
    await expect(resultPane(page).filter({ hasText: '<version>2.4.0</version>' })).toBeVisible()
    await expect(resolver(page).getByTestId('merge-settled')).toContainText('edited by hand')

    await complete(page).click()
    await expect(status(page)).toHaveText(`Merged main into ${INTO} (2 commits)`)
    await expect(resolver(page)).toBeHidden()
    await expect(sidebar(page)).toBeVisible()
    await expect(page.getByRole('option', { name: new RegExp(`Merge branch 'main' into ${INTO}`) })).toBeVisible()
  })

  test('ribbons are drawn from each changed side to the result', async ({ page }) => {
    await openResolver(page)
    const ribbon = resolver(page).locator('[data-ribbon-side="ours"] path').first()
    await expect(ribbon).toHaveAttribute('d', /^M0,\d/)
  })

  test('the keyboard moves between conflicts and brings sides in', async ({ page }) => {
    await openResolver(page)
    await expect(resolver(page)).toContainText('Conflict 1 of 2')
    await page.keyboard.press('F7')
    await expect(resolver(page)).toContainText('Conflict 2 of 2')
    await expect(resolver(page).locator('[data-conflict="2"]')).toBeFocused()
    await page.keyboard.press('Alt+ArrowLeft')
    await expect(arrow(page, 'Take back theirs for conflict 2')).toBeVisible()
    await page.keyboard.press('Shift+F7')
    await expect(resolver(page)).toContainText('Conflict 1 of 2')
  })

  test('discarding asks once something is decided, and changes nothing', async ({ page }) => {
    await openResolver(page)
    await arrow(page, 'Bring in ours for conflict 1').click()
    await page.getByRole('button', { name: 'Discard merge' }).click()
    const confirm = page.getByRole('dialog', { name: 'Discard this merge?' })
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(arrow(page, 'Take back ours for conflict 1')).toBeVisible()

    await page.getByRole('button', { name: 'Discard merge' }).click()
    await confirm.getByRole('button', { name: 'Discard merge' }).click()
    await expect(status(page)).toHaveText('Merge discarded; nothing changed')
    await expect(sidebar(page)).toBeVisible()
    await expect(page.getByText('10 commits · all branches')).toBeVisible()
  })

  test('a reload picks the merge back up, with its choices', async ({ page }) => {
    await openResolver(page)
    await arrow(page, 'Bring in ours for conflict 1').click()
    await page.reload()
    await expect(status(page)).toHaveText(`Continuing your merge of main into ${INTO} · Nothing on disk has changed yet`)
    await expect(arrow(page, 'Take back ours for conflict 1')).toHaveAttribute('aria-pressed', 'true')
  })

  test('Complete merge and the file list wait while a conflict is being edited by hand', async ({ page }) => {
    await openResolver(page)
    for (const file of ['src/main/resources/application.yml', 'pom.xml']) {
      await resolver(page).getByRole('navigation', { name: 'Conflicted files' }).getByRole('button', { name: file }).click()
      while ((await resolver(page).getByTestId('merge-conflict').count()) > 0) {
        await resolver(page).getByTestId('merge-conflict').first().getByRole('button', { name: /^Use neither side/ }).click()
      }
    }
    await expect(complete(page)).toBeEnabled()

    await resolver(page).getByTestId('merge-settled').first().getByRole('button', { name: 'Edit' }).click()
    await resolver(page).getByRole('textbox', { name: 'Lines for conflict 1' }).fill('<version>2.4.0</version>')
    await expect(complete(page)).toBeDisabled()
    await expect(complete(page)).toHaveAttribute('title', 'Finish or cancel your edit first')
    await expect(resolver(page).getByRole('navigation', { name: 'Conflicted files' }).getByRole('button').first()).toBeDisabled()

    await resolver(page).getByRole('button', { name: 'Done' }).click()
    await expect(resolver(page).locator('[data-pane="result"] [data-source="edited"]')).toContainText('<version>2.4.0</version>')
    await complete(page).click()
    await expect(status(page)).toHaveText(`Merged main into ${INTO} (2 commits)`)
  })

  test('a merge saved and waiting is only replaced once you agree', async ({ page }) => {
    await openResolver(page)
    // As if another branch had been checked out outside the app: the saved merge is for one that isn't current.
    await page.evaluate(() => {
      const key = 'gm.mergeDraft.inventory'
      const saved = JSON.parse(localStorage.getItem(key)!)
      saved.into = saved.request.into = 'release/2.4'
      localStorage.setItem(key, JSON.stringify(saved))
    })
    await page.reload()
    const waiting = 'Your merge of main into release/2.4 is waiting: check out release/2.4 to continue it'
    await expect(status(page)).toHaveText(waiting)
    // Too easy to miss in the status bar alone, so it is a notification as well, naming the repository.
    const notice = page.getByTestId('toasts').getByRole('status')
    await expect(notice.getByRole('paragraph')).toHaveText(waiting)
    await expect(notice.getByTestId('toast-context')).toHaveText('inventory-service')

    await pickBranch(page, 'main')
    await expect(mergeDialog(page).getByTestId('merge-waiting')).toHaveText('Your merge of main into release/2.4 is saved and waiting.')
    await mergeDialog(page).getByRole('button', { name: 'Resolve conflicts…' }).click()
    const asking = page.getByRole('dialog', { name: 'Replace your saved merge?' })
    await expect(asking).toContainText('The choices you made merging main into release/2.4 will be dropped.')
    await asking.getByRole('button', { name: 'Cancel' }).click()
    await expect(asking).toBeHidden()
    await expect(mergeDialog(page)).toBeVisible()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gm.mergeDraft.inventory')!).into)).toBe('release/2.4')

    await mergeDialog(page).getByRole('button', { name: 'Resolve conflicts…' }).click()
    await asking.getByRole('button', { name: 'Replace it' }).click()
    await expect(resolver(page)).toBeVisible()
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('gm.mergeDraft.inventory')!).into)).toBe(INTO)
    // Nothing is waiting any more, so nothing says so.
    await expect(notice).toHaveCount(0)
  })

  test('a merge that can’t be saved says so in a notification, which stays until dismissed and never makes the page scroll', async ({ page }) => {
    // Storage refuses the merge, as it does when its quota is full.
    await page.addInitScript(() => {
      const setItem = Storage.prototype.setItem
      Storage.prototype.setItem = function (key: string, value: string) {
        if (key.startsWith('gm.mergeDraft.')) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        setItem.call(this, key, value)
      }
    })
    await page.reload()
    await page.setViewportSize({ width: 1024, height: 640 })
    await openResolver(page)

    const warnings = page.getByTestId('toasts').getByRole('alert')
    await expect(warnings.getByRole('paragraph')).toHaveText('This merge couldn’t be saved, so closing the app would lose it. Complete or discard it before you close.')
    await expect(warnings.getByTestId('toast-context')).toHaveText('inventory-service')
    expect(await pageOverflow(page)).toEqual({ x: 0, y: 0 })
    await arrow(page, 'Bring in ours for conflict 1').click()
    await expect(warnings).toHaveCount(1)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(warnings).toBeVisible()
    expect((await pageOverflow(page)).x).toBeLessThanOrEqual(0)

    await warnings.getByRole('button', { name: 'Dismiss' }).click()
    await expect(warnings).toHaveCount(0)

    // Nothing was kept, so nothing half-remembered comes back.
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.reload()
    await expect(sidebar(page)).toBeVisible()
    await expect(resolver(page)).toBeHidden()
  })

  test('at the smallest desktop size the page itself doesn’t scroll', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 640 })
    await openResolver(page)
    expect(await pageOverflow(page)).toEqual({ x: 0, y: 0 })
  })

  test('at phone width it is one column, with both sides inside each conflict', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await openResolver(page)
    expect((await pageOverflow(page)).x).toBeLessThanOrEqual(0)
    await expect(resolver(page).locator('[data-pane="ours"]').first()).toBeHidden()
    await expect(resolver(page).getByRole('button', { name: 'Bring in ours for conflict 1' })).toBeHidden()

    await resolver(page).getByRole('button', { name: 'Use ours' }).first().click()
    await resolver(page).getByRole('button', { name: 'Add theirs too' }).click()
    await expect(resolver(page).getByTestId('merge-settled').first()).toContainText('Conflict 1: ours then theirs')
    await resolver(page).getByRole('button', { name: 'Use theirs' }).first().click()
    await resolver(page).getByLabel('Conflicted file', { exact: true }).selectOption('pom.xml')
    await resolver(page).getByRole('button', { name: 'Use ours' }).first().click()
    await complete(page).click()
    await expect(status(page)).toHaveText(`Merged main into ${INTO} (2 commits)`)
  })
})

test('loads nothing from other hosts and renders in the bundled fonts', async ({ page }) => {
  await expect
    .poll(async () => {
      const fonts = await primaryFontsLoaded(page)
      return fonts.loaded.includes(fonts.sans) && fonts.loaded.includes(fonts.mono)
    })
    .toBe(true)
  const fonts = await primaryFontsLoaded(page)
  expect(fonts.sans).toMatch(/^Inter/)
  expect(fonts.mono).toMatch(/^JetBrains Mono/)
  expect(await foreignResourceUrls(page)).toEqual([])
})

// The dev server gets the relaxed dev policy (inline styles and the HMR socket); scripts stay locked down.
test('a content security policy blocks injected scripts without breaking the app', async ({ page }) => {
  // Exactly 'self': no inline scripts, no eval.
  expect(await contentSecurityPolicy(page)).toMatch(/(^|; )script-src 'self'(;|$)/)
  expect((await injectionAttempts(page)).inlineScript).toBe(false)
  const violations = await policyViolationsOnReload(page, () => expect(status(page)).toHaveText('Ready'))
  expect(violations).toEqual([])
})

test('the browser tab shows the app icon', async ({ page }) => {
  const href = await page.locator('link[rel="icon"]').getAttribute('href')
  expect(href).toBeTruthy()
  const response = await page.request.get(new URL(href!, page.url()).href)
  expect(response.ok()).toBe(true)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
  expect(await response.text()).toContain('<svg')
})

test.describe('a commit’s details', () => {
  const details = (page: Page) => diffViewer(page).getByTestId('commit-details')
  const commitRow = (page: Page, subject: string) =>
    page.getByRole('listbox', { name: 'Commits' }).getByRole('option', { name: new RegExp(subject) })

  test('heads the diff with who wrote the commit, its hash and parent, and the start of its message', async ({ page }) => {
    await expect(details(page)).toContainText('You <you@example.com> · Today 11:42')
    await expect(details(page).getByTestId('commit-hash')).toHaveText('9f3a1c2')
    await expect(details(page).getByRole('button', { name: 'Go to parent 4e7b0d9' })).toBeVisible()
    await expect(details(page).getByTestId('message-preview')).toHaveText(/^Reservations that are never checked out/)
    await expect(details(page)).not.toContainText('Refs: INV-212')
  })

  test('says who committed a commit someone else wrote, and when', async ({ page }) => {
    await commitRow(page, 'Paginate GET /items').click()
    await expect(details(page)).toContainText(/committed .+ by J\. Lindqvist <j\.lindqvist@example\.com>/)
  })

  test('opens the whole message in place, and the files and diff stay in sight on the smallest window', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await details(page).getByRole('button', { name: 'Show the whole message' }).click()
    const whole = details(page).getByRole('region', { name: 'Whole message' })
    await expect(whole).toContainText('Refs: INV-212')
    // It scrolls within the room it has, rather than growing.
    expect(await whole.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true)

    const files = page.getByRole('listbox', { name: 'Changed files' })
    await expect(files).toBeInViewport()
    const diff = diffViewer(page).getByTestId('unified-diff')
    await expect(diff).toBeInViewport()
    const shown = (await diff.boundingBox())!
    expect(SMALLEST_DESKTOP.height - shown.y).toBeGreaterThan(40)

    await details(page).getByRole('button', { name: 'Show less' }).click()
    await expect(whole).toHaveCount(0)
  })

  test('goes to a parent clicked in the header, selecting it in the history', async ({ page }) => {
    await sidebar(page).getByRole('button', { name: 'main', exact: true }).click()
    await expectCommit(page, 'c81f5a3')
    await details(page).getByRole('button', { name: 'Go to parent 2d6e914' }).click()
    await expect(commitRow(page, 'Guard against null SKU')).toHaveAttribute('aria-selected', 'true')
    await expectCommit(page, '2d6e914', 'Guard against null SKU in lookup')
  })

  test('warns when a parent isn’t in the history at all', async ({ page }) => {
    await commitRow(page, 'Add actuator health endpoints').click()
    await details(page).getByRole('button', { name: 'Go to parent 0d4c2aa' }).click()
    await expect(page.getByTestId('toasts')).toContainText('0d4c2aa isn’t in this repository’s history')
    await expectCommit(page, 'b91e6c4')
  })

  test('copies the hash with one click', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await details(page).getByRole('button', { name: 'Copy the full hash' }).click()
    await expect(status(page)).toHaveText('Copied the full hash of 9f3a1c2')
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('9f3a1c2')
  })
})
