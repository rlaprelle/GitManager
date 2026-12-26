import { type Page, expect, test } from '@playwright/test'
import { expectCommit, header, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: checking out and creating branches. The others, by area, are beside it.

useBrowserApp()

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

test('a branch another worktree has checked out is marked, and Checkout says from the keyboard why it can’t be', async ({ page }) => {
  await sidebar(page).getByRole('button', { name: /^build-tools on/ }).click()
  await expect(header(page).getByTestId('header-repo')).toHaveText('build-tools')
  const row = sidebar(page).getByRole('button', { name: /^spike\/gradle-9(\s|$)/ })
  await expect(row.getByTestId('branch-held')).toBeVisible()
  await expect(row).toHaveAttribute('title', /\nChecked out in C:\\dev\\build-tools-gradle$/)
  await expect(row).toHaveAccessibleName(/\. Checked out in C:\\dev\\build-tools-gradle$/)

  await row.click()
  const checkout = sidebar(page).getByRole('button', { name: 'Checkout' })
  const why = 'spike/gradle-9 is checked out in C:\\dev\\build-tools-gradle, and a branch can be checked out in only one folder at a time'
  await expect(checkout).toHaveAttribute('aria-disabled', 'true')
  await expect(checkout).toHaveAccessibleDescription(why)
  await checkout.focus()
  await page.keyboard.press('Enter')
  await expect(status(page)).toHaveText(why)
  await expect(header(page).getByTestId('header-branch')).toHaveText('main')

  // Beside the buttons there is no room for the icon as well as the name; the tooltip and the name still say it.
  await expect(row.getByTestId('branch-held')).toBeHidden()
  await expect(row).toHaveAccessibleName(/\. Checked out in C:\\dev\\build-tools-gradle$/)
  const bazel = sidebar(page).getByRole('button', { name: /^spike\/bazel(\s|$)/ })
  await bazel.click()
  await expect(checkout).toHaveAttribute('aria-disabled', 'true')
  expect(await bazel.getByText('spike/bazel', { exact: true }).evaluate((name) => name.scrollWidth - name.clientWidth)).toBe(0)

  // In that worktree it is the checked-out one, and the repository's own is the one held.
  await sidebar(page).getByRole('button', { name: 'Worktrees of build-tools' }).click()
  await sidebar(page).getByRole('button', { name: /^build-tools-gradle on/ }).click()
  await expect(row).toContainText('HEAD')
  await expect(row.getByTestId('branch-held')).toHaveCount(0)
  await expect(sidebar(page).getByRole('button', { name: /^main\s/ }).getByTestId('branch-held')).toBeVisible()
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

test.describe('finding a branch', () => {
  const box = (page: Page) => sidebar(page).getByRole('textbox', { name: 'Find a branch' })
  const button = (page: Page) => sidebar(page).getByRole('button', { name: 'Find a branch', exact: true })
  const branchRows = (page: Page) =>
    sidebar(page).locator('[aria-label="Local branches"] [role="row"], [aria-label="Remote branches"] [role="row"]')

  test('with the mouse: the button shows the box, typing narrows Local and Remote, and a click selects', async ({ page }) => {
    await expect(box(page)).toHaveCount(0)
    await expect(branchRows(page)).toHaveCount(7)
    await button(page).click()
    await expect(box(page)).toBeFocused()
    await page.keyboard.type('release')
    await expect(branchRows(page)).toHaveCount(1)
    await expect(sidebar(page).getByRole('grid', { name: 'Local branches' })).toHaveCount(0)
    await sidebar(page).getByRole('button', { name: 'origin/release/2.4', exact: true }).click()
    await expectCommit(page, 'e5d9a72', 'Extract pricing client')

    await box(page).fill('no such branch')
    await expect(sidebar(page).getByRole('region', { name: 'Branches' }).getByTestId('find-result')).toHaveText('No branches match “no such branch”')
    await button(page).click()
    await expect(box(page)).toHaveCount(0)
    await expect(branchRows(page)).toHaveCount(7)
  })

  test('with the keyboard: Ctrl+B, a few letters and Enter select the branch without checking it out, and the box goes', async ({ page }) => {
    await expect(branchRows(page)).toHaveCount(7)
    await page.keyboard.press('Control+b')
    await expect(box(page)).toBeFocused()
    await page.keyboard.type('SKU null')
    await expect(branchRows(page)).toHaveCount(2)
    await page.keyboard.press('Enter')
    await expectCommit(page, '2d6e914', 'Guard against null SKU in lookup')
    const row = sidebar(page).getByRole('button', { name: 'bugfix/sku-null-check', exact: true })
    await expect(row).toHaveAttribute('aria-pressed', 'true')
    await expect(row).toBeFocused()
    await expect(header(page).getByTestId('header-branch')).toHaveText('feature/stock-reservations')
    await expect(box(page)).toHaveCount(0)
    await expect(branchRows(page)).toHaveCount(7)

    // Down goes into what it found, Esc there clears the text, and Esc in the empty box closes it.
    await page.keyboard.press('Control+b')
    await page.keyboard.type('main')
    await page.keyboard.press('ArrowDown')
    await expect(sidebar(page).getByRole('button', { name: 'main', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(branchRows(page)).toHaveCount(7)
    await box(page).focus()
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
    await expect(sidebar(page).getByRole('button', { name: 'main', exact: true })).toBeFocused()
  })

  test('opening another repository clears the text', async ({ page }) => {
    await button(page).click()
    await page.keyboard.type('zzz')
    await expect(sidebar(page).getByRole('region', { name: 'Branches' }).getByTestId('find-result')).toHaveText('No branches match “zzz”')
    await sidebar(page).getByRole('button', { name: /^pricing-api/ }).click()
    await expect(box(page)).toHaveValue('')
    await expect(sidebar(page).getByRole('region', { name: 'Branches' }).getByTestId('find-result')).toHaveText('')
  })
})
