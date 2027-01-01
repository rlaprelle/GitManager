import { type Locator, type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, header, showDetailedRepositories, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: the repository list: opening, switching, adding, removing, cloning and refreshing, and the keys. The
// others, by area, are beside it.

useBrowserApp()

/** A repository's row button by its name, and not by the start of a longer one: build-tools, not build-tools-gradle. */
const named = (name: string) => new RegExp(`^${name}(?!-)`)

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
  await expect(status(page)).toHaveText('Opened storefront-web, in C:\\dev\\storefront-web')
})

test('opens again on the repository and the diff view it was left on', async ({ page }) => {
  await sidebar(page).getByRole('button', { name: /^pricing-api/ }).click()
  await expect(header(page).getByTestId('header-repo')).toHaveText('pricing-api')
  await expect(page.getByTestId('unified-diff')).toBeVisible()
  await diffViewer(page).getByRole('button', { name: 'Simple diff' }).click()
  await expect(page.getByTestId('unified-diff')).toBeHidden()

  await page.reload()
  await expect(header(page).getByTestId('header-repo')).toHaveText('pricing-api')
  await expect(sidebar(page).getByRole('button', { name: /^pricing-api/ })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('5 commits · all branches')).toBeVisible()
  await expect(page.getByTestId('unified-diff')).toBeHidden()
  await expect(status(page)).toHaveText('Ready')
})

test.describe('the two views of the list', () => {
  const rows = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const storefront = (page: Page) => rows(page).getByRole('button', { name: 'storefront-web on develop, 1 ahead, 7 changed' })

  test('a compact row is one line, and its Remove stands in for the count without moving the name', async ({ page }) => {
    for (const row of await rows(page).all()) expect((await row.boundingBox())!.height).toBe(28)
    await expect(storefront(page)).toHaveAccessibleDescription(/storefront-web On develop 1 commit ahead of origin\/develop 7 changed files, 1 stash Last commit \w{3} \d{1,2}, \d{4}, 08:58 Last fetched \w{3} \d{1,2}, \d{4}, \d\d:\d\d$/)

    const row = rows(page).filter({ hasText: 'storefront-web' })
    const name = row.getByText('storefront-web')
    const remove = row.getByRole('button', { name: 'Remove storefront-web from the list' })
    const before = await name.boundingBox()
    await expect(row.getByTestId('changed-count')).toBeVisible()
    await expect(remove).toHaveCSS('opacity', '0')
    await row.hover()
    await expect(row.getByTestId('changed-count')).toBeHidden()
    await expect(remove).toHaveCSS('opacity', '1')
    expect(await name.boundingBox()).toEqual(before)

    // A click leaves the focus on the row, but the mouse has gone: the count is back. The keys' focus counts as hovering.
    await storefront(page).click()
    await page.mouse.move(700, 500)
    await expect(row.getByTestId('changed-count')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(remove).toBeFocused()
    await expect(row.getByTestId('changed-count')).toBeHidden()
    expect(await name.boundingBox()).toEqual(before)
  })

  test('the view is picked in the list’s menu, with the mouse or the keyboard, and remembered', async ({ page }) => {
    const button = sidebar(page).getByRole('button', { name: 'List options' })
    const menu = page.getByRole('menu', { name: 'List options' })
    const choice = (name: string) => menu.getByRole('menuitemradio', { name })
    await rows(page).getByRole('button', { name: /^storefront-web/ }).click()
    await button.click()
    await expect(choice('Compact')).toBeChecked()
    await choice('Detailed').click()
    await expect(menu).toBeHidden()
    await expect(button).toBeFocused()
    await expect(rows(page).first()).toContainText('C:\\dev\\build-tools')
    // The rows no longer all fit: the open one is brought into sight.
    await expect(rows(page).filter({ hasText: 'storefront-web' })).toBeInViewport({ ratio: 0.9 })

    await page.reload()
    await expect(rows(page).first()).toContainText('C:\\dev\\build-tools')
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(choice('Name')).toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(choice('Detailed')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(button).toBeFocused()
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown']) await page.keyboard.press(key)
    await expect(choice('Compact')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(rows(page).first()).not.toContainText('C:\\dev\\build-tools')

    await button.click()
    await menu.getByText('Sort by').click()
    await expect(choice('Name')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()

    await button.click()
    await page.mouse.click(700, 500)
    await expect(menu).toBeHidden()
  })
})

test.describe('how each repository stands with its remote', () => {
  const list = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' })
  const row = (page: Page, name: string) => list(page).getByRole('row').filter({ has: page.getByRole('button', { name: named(name) }) })
  const mark = (page: Page, name: string) => row(page, name).getByTestId('sync-mark')
  const own = (page: Page, name: string) => list(page).getByRole('button', { name: named(name) })

  test('is marked on its row without opening it, the same in both views, and in words for a screen reader', async ({ page }) => {
    const marks = { 'inventory-service': '↑2', 'storefront-web': '↑1', 'warehouse-sync': '↑2 ↓1', 'theme-tokens': 'local only', dotfiles: 'no remote', 'support-portal': 'remote deleted' }
    const expectMarks = async () => {
      for (const [name, text] of Object.entries(marks)) await expect(mark(page, name)).toHaveText(text)
      for (const level of ['build-tools', 'pricing-api']) await expect(mark(page, level)).toHaveCount(0)
    }
    await expectMarks()
    // However wide the mark, it ends where the others do: 8 px from the row's edge, the button's padding.
    for (const name of ['inventory-service', 'support-portal', 'theme-tokens', 'dotfiles']) {
      const { x, width } = (await row(page, name).boundingBox())!
      const box = (await mark(page, name).boundingBox())!
      expect(box.x + box.width, name).toBeCloseTo(x + width - 8, 0)
    }
    for (const fact of ['theme-tokens', 'dotfiles']) await expect(mark(page, fact)).toHaveAttribute('data-kind', 'muted')
    for (const wanting of ['warehouse-sync', 'support-portal']) await expect(mark(page, wanting)).toHaveAttribute('data-kind', 'warning')

    await expect(own(page, 'warehouse-sync')).toHaveAccessibleName('warehouse-sync on feature/bin-locations, 2 ahead, 1 behind')
    await expect(own(page, 'warehouse-sync')).toHaveAccessibleDescription(/2 commits ahead of origin\/feature\/bin-locations, 1 behind .*Last fetched \w{3} \d{1,2}, \d{4}, 09:25$/)
    await expect(own(page, 'theme-tokens')).toHaveAccessibleName('theme-tokens on spike/contrast, local only')
    await expect(own(page, 'theme-tokens')).toHaveAccessibleDescription(/Not fetched since it was cloned or added$/)
    await expect(own(page, 'dotfiles')).toHaveAccessibleDescription(/^C:\\dev\\dotfiles On main This repository has no remote Last commit \w{3} \d{1,2}, \d{4}, 20:11$/)

    await showDetailedRepositories(page)
    await expectMarks()
  })

  for (const view of ['compact', 'detailed'] as const) {
    test(`gives way to Pin and Remove under the mouse or the keyboard when ${view}, without moving the name or running under them`, async ({ page }) => {
      if (view === 'detailed') await showDetailedRepositories(page)
      // The narrowest mark, the widest, two marks, and none.
      for (const name of ['inventory-service', 'support-portal', 'storefront-web', 'build-tools']) {
        const label = row(page, name).getByText(name, { exact: true })
        const pin = row(page, name).getByRole('button', { name: `Pin ${name}` })
        await row(page, name).scrollIntoViewIfNeeded()
        await page.mouse.move(700, 500)
        const before = await row(page, name).boundingBox()
        const labelBefore = await label.boundingBox()
        await row(page, name).hover()
        await expect(pin).toHaveCSS('opacity', '1')
        if (await mark(page, name).count()) await expect(mark(page, name)).toBeHidden()
        expect(await row(page, name).boundingBox(), name).toEqual(before)
        expect(await label.boundingBox(), name).toEqual(labelBefore)
        const branch = await row(page, name).locator('.truncate').last().evaluate((text) => {
          const { right } = text.getBoundingClientRect()
          return right - parseFloat(getComputedStyle(text).paddingRight)
        })
        expect(branch, name).toBeLessThanOrEqual((await pin.boundingBox())!.x)
      }
    })
  }

  test('follows a push, a checkout and a branch deleted on the remote, as the branch list does', async ({ page }) => {
    await expect(mark(page, 'inventory-service')).toHaveText('↑2')
    await header(page).getByRole('button', { name: 'Push', exact: true }).click()
    await expect(status(page)).toHaveText('Pushed 2 commits to origin/feature/stock-reservations')
    await expect(mark(page, 'inventory-service')).toHaveCount(0)
    await expect(own(page, 'inventory-service')).toHaveAccessibleName('inventory-service on feature/stock-reservations')

    // Another repository opened and left keeps saying what it said while it was open.
    await own(page, 'warehouse-sync').click()
    await expect(header(page).getByTestId('header-sync')).toContainText('↑2 ↓1')
    await expect(mark(page, 'warehouse-sync')).toHaveText('↑2 ↓1')
    await own(page, 'dotfiles').click()
    await expect(header(page).getByTestId('header-repo')).toHaveText('dotfiles')
    await expect(mark(page, 'warehouse-sync')).toHaveText('↑2 ↓1')
  })
})

test.describe('the order of the list', () => {
  const rows = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const row = (page: Page, name: string) => rows(page).getByRole('button', { name: named(name) })
  const expectOrder = (page: Page, ...names: string[]) => expect(rows(page)).toHaveText(names.map(named))
  /** The window loses the focus, as when the user goes to another app. */
  const leaveTheWindow = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('blur')))

  test('is by name, or by the latest commit, which opening a repository doesn’t change, and each row says when that was', async ({ page }) => {
    await expectOrder(page, 'build-tools', 'dotfiles', 'inventory-service', 'pricing-api', 'storefront-web', 'support-portal', 'theme-tokens', 'warehouse-sync')
    await sidebar(page).getByRole('button', { name: 'List options' }).click()
    await page.getByRole('menuitemradio', { name: 'Latest commit' }).click()
    const byCommit = ['inventory-service', 'pricing-api', 'storefront-web', 'build-tools', 'dotfiles', 'support-portal', 'theme-tokens', 'warehouse-sync']
    await expectOrder(page, ...byCommit)
    // The newest of build-tools' commits is 'Cache Maven dependencies in CI', six days ago at 11:02.
    await expect(row(page, 'build-tools')).toHaveAccessibleDescription(/Last commit \w{3} \d{1,2}, \d{4}, 11:02 Last fetched /)

    await row(page, 'dotfiles').click()
    await expect(header(page).getByTestId('header-repo')).toHaveText('dotfiles')
    await page.keyboard.press('ArrowUp')
    await expect(header(page).getByTestId('header-repo')).toHaveText('build-tools')
    // It counts as opened once its history is read.
    await expect(page.getByRole('option', { name: /Cache Maven dependencies in CI/ })).toBeVisible()
    await leaveTheWindow(page)
    await expectOrder(page, ...byCommit)
    await page.reload()
    await expectOrder(page, ...byCommit)
    await expect(header(page).getByTestId('header-repo')).toHaveText('build-tools')
  })

  test('a pinned repository goes above a line at the top, with the keyboard still on its Pin, and stays there', async ({ page }) => {
    const lines = () => rows(page).evaluateAll((all) => all.map((each) => getComputedStyle(each, '::before').height).filter((height) => height === '1px').length)
    expect(await lines()).toBe(0)
    await row(page, 'storefront-web').focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expectOrder(page, 'storefront-web', 'build-tools', 'dotfiles', 'inventory-service', 'pricing-api', 'support-portal', 'theme-tokens', 'warehouse-sync')
    await expect(rows(page).getByRole('button', { name: 'Unpin storefront-web' })).toBeFocused()
    expect(await lines()).toBe(1)

    await page.reload()
    await expectOrder(page, 'storefront-web', 'build-tools', 'dotfiles', 'inventory-service', 'pricing-api', 'support-portal', 'theme-tokens', 'warehouse-sync')
    await rows(page).first().hover()
    await rows(page).getByRole('button', { name: 'Unpin storefront-web' }).click()
    await expectOrder(page, 'build-tools', 'dotfiles', 'inventory-service', 'pricing-api', 'storefront-web', 'support-portal', 'theme-tokens', 'warehouse-sync')
    expect(await lines()).toBe(0)
  })
})

test.describe('the worktrees of a repository', () => {
  const pane = (page: Page) => sidebar(page).getByRole('region', { name: 'Repositories' })
  const rows = (page: Page) => pane(page).getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const row = (page: Page, name: string) => rows(page).getByRole('button', { name: named(name) })
  const fold = (page: Page) => pane(page).getByRole('button', { name: 'Worktrees of build-tools' })
  const openOne = (page: Page) => header(page).getByTestId('header-repo')
  const others = ['dotfiles', 'inventory-service', 'pricing-api', 'storefront-web', 'support-portal', 'theme-tokens', 'warehouse-sync']
  const expectRows = (page: Page, ...names: string[]) => expect(rows(page)).toHaveText(names.map(named))
  const search = (page: Page) => pane(page).getByRole('button', { name: 'Find or filter repositories' })

  test('are folded away under it until its button shows them, and the open one keeps its row', async ({ page }) => {
    await expect(fold(page)).toHaveAttribute('aria-expanded', 'false')
    await expect(fold(page)).toHaveAccessibleDescription('Show 3 worktrees')
    await fold(page).click()
    await expect(fold(page)).toHaveAttribute('aria-expanded', 'true')
    await expect(fold(page)).toBeFocused()
    await expectRows(page, 'build-tools', 'build-tools-gradle', 'build-tools-old', 'build-tools-release', ...others)
    await expect(openOne(page)).toHaveText('inventory-service')

    await row(page, 'build-tools-gradle').click()
    await expect(openOne(page)).toHaveText('build-tools-gradle')
    await expect(header(page).getByTestId('header-branch')).toHaveText('spike/gradle-9')
    await fold(page).click()
    await expectRows(page, 'build-tools', 'build-tools-gradle', ...others)
    await expect(openOne(page)).toHaveText('build-tools-gradle')
  })

  test('show folded or not when a filter or the text finds them, and Enter opens the one found, not its repository', async ({ page }) => {
    await search(page).click()
    await pane(page).getByRole('button', { name: /^Uncommitted changes/ }).click()
    await expectRows(page, 'build-tools', 'build-tools-release', 'storefront-web')
    await expect(fold(page)).toHaveCount(0)
    await search(page).click()

    await search(page).click()
    await page.keyboard.type('gradle')
    await expectRows(page, 'build-tools', 'build-tools-gradle')
    await page.keyboard.press('Enter')
    await expect(openOne(page)).toHaveText('build-tools-gradle')
    await expect(row(page, 'build-tools-gradle')).toBeFocused()
  })

  test('are marked as one whose folder has gone, with what to do about it', async ({ page }) => {
    await fold(page).click()
    const missing = row(page, 'build-tools-old')
    await expect(missing).toContainText('Folder not found')
    await expect(missing).toHaveAccessibleName('build-tools-old Folder not found, worktree of build-tools')
    await expect(missing).toHaveAccessibleDescription(/Worktree of build-tools .*run “git worktree prune” in its repository to clear it/)
  })

  test('keep their marks under the mouse, and are passed by the keys, which rest on one whose folder has gone', async ({ page }) => {
    await fold(page).click()
    const release = rows(page).filter({ has: page.getByRole('button', { name: named('build-tools-release') }) })
    await release.hover()
    await expect(release.getByTestId('changed-count')).toBeVisible()
    await expect(release.getByRole('button')).toHaveCount(1)

    await row(page, 'build-tools').focus()
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'build-tools-gradle')).toBeFocused()
    await expect(openOne(page)).toHaveText('build-tools-gradle')
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'build-tools-old')).toBeFocused()
    await expect(openOne(page)).toHaveText('build-tools-gradle')
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'build-tools-release')).toBeFocused()
    await expect(openOne(page)).toHaveText('build-tools-release')
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'dotfiles')).toBeFocused()
    await expect(openOne(page)).toHaveText('dotfiles')
  })

  test('show their names whole at the pane’s own width, the branch giving way first', async ({ page }) => {
    await fold(page).click()
    for (const name of ['build-tools-gradle', 'build-tools-release', 'support-portal']) {
      const label = row(page, name).getByText(name, { exact: true })
      // Not by scrollWidth, a whole number: a name short of a fraction of a pixel is cut all the same.
      const [shown, whole] = await label.evaluate((element: HTMLElement) => {
        const width = () => element.getBoundingClientRect().width
        const before = width()
        element.style.flexShrink = '0'
        const full = width()
        element.style.flexShrink = ''
        return [before, full]
      })
      expect(shown, name).toBeCloseTo(whole!, 2)
    }
    // What is left of a branch can be read, or is out of sight: never a sliver of its first letter.
    for (const [name, branch, inSight] of [['build-tools-gradle', 'spike/gradle-9', true], ['build-tools-release', 'release/2.6', false]] as const) {
      const text = (await row(page, name).getByText(branch, { exact: true }).boundingBox())!
      const line = (await row(page, name).boundingBox())!
      expect(text.y < line.y + line.height, name).toBe(inSight)
      if (inSight) expect(text.width, name).toBeGreaterThan(12)
    }
    // Nor do the marks after them.
    const end = (await rows(page).nth(3).boundingBox())!
    const count = (await rows(page).nth(3).getByTestId('changed-count').boundingBox())!
    expect(count.x + count.width).toBeLessThanOrEqual(end.x + end.width)
  })

  test('leave the keyboard on the open repository when Esc folds away the one it rests on', async ({ page }) => {
    await search(page).click()
    await page.keyboard.type('tools-old')
    await expectRows(page, 'build-tools', 'build-tools-old')
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'build-tools-old')).toBeFocused()
    await page.keyboard.press('Escape')
    await expectRows(page, 'build-tools', ...others)
    await expect(row(page, 'inventory-service')).toBeFocused()
  })

  test('fold and unfold with the keyboard, which stays on the button, the next after the row itself', async ({ page }) => {
    await row(page, 'build-tools').click()
    await page.keyboard.press('ArrowRight')
    await expect(fold(page)).toBeFocused()
    for (const count of [11, 8]) {
      await page.keyboard.press('Enter')
      await expect(rows(page)).toHaveCount(count)
      await expect(fold(page)).toBeFocused()
    }
    // One Tab stop: the rest of the row's own buttons, then out of the list.
    for (const name of ['Pin build-tools', 'Remove build-tools from the list']) {
      await page.keyboard.press('Tab')
      await expect(pane(page).getByRole('button', { name })).toBeFocused()
    }
    await page.keyboard.press('Tab')
    await expect(pane(page).locator('[role="grid"] :focus')).toHaveCount(0)
  })

  for (const [key, next] of [['ArrowDown', 'dotfiles'], ['ArrowUp', 'build-tools']] as const) {
    test(`the row of the open one goes as ${key} leaves it, with the focus on the row the key went to`, async ({ page }) => {
      await fold(page).click()
      await row(page, 'build-tools-gradle').click()
      await fold(page).click()
      await expectRows(page, 'build-tools', 'build-tools-gradle', ...others)
      await row(page, 'build-tools-gradle').focus()
      await page.keyboard.press(key)
      await expect(openOne(page)).toHaveText(next)
      await expectRows(page, 'build-tools', ...others)
      await expect(row(page, next)).toBeFocused()
      await expect(row(page, next)).toHaveAttribute('aria-pressed', 'true')
      // And on from there, by the rows as they now are.
      await page.keyboard.press(key === 'ArrowDown' ? 'ArrowUp' : 'ArrowDown')
      const back = key === 'ArrowDown' ? 'build-tools' : 'dotfiles'
      await expect(row(page, back)).toBeFocused()
      await expect(row(page, back)).toHaveAttribute('aria-pressed', 'true')
    })
  }

  for (const view of ['compact', 'detailed'] as const) {
    test(`fit the pane at the smallest desktop size when ${view}, the arrow in sight before the name`, async ({ page }) => {
      await page.setViewportSize(SMALLEST_DESKTOP)
      if (view === 'detailed') await showDetailedRepositories(page)
      await fold(page).click()
      await expect(rows(page)).toHaveCount(11)
      const overflow = await page.evaluate(() => {
        const { scrollWidth, scrollHeight, clientWidth, clientHeight } = document.documentElement
        return [scrollWidth - clientWidth, scrollHeight - clientHeight]
      })
      expect(overflow).toEqual([0, 0])
      const box = (await pane(page).boundingBox())!
      const parts = [fold(page), fold(page).locator('svg')]
      for (const part of parts) {
        const { x, width } = (await part.boundingBox())!
        expect(x).toBeGreaterThan(box.x)
        expect(x + width).toBeLessThanOrEqual(box.x + box.width)
        await expect(part).toBeInViewport({ ratio: 1 })
      }
      // It is clear of the name, and has a place of its own on every row: a repository without worktrees is no further left.
      const nameAt = async (name: string) => (await row(page, name).getByText(name, { exact: true }).boundingBox())!
      const arrow = (await fold(page).boundingBox())!
      const name = await nameAt('build-tools')
      expect(arrow.x + arrow.width).toBeLessThanOrEqual(name.x)
      expect((await nameAt('dotfiles')).x).toBe(name.x)
      // On the line of the name, whichever the view.
      expect(Math.abs(arrow.y + arrow.height / 2 - (name.y + name.height / 2))).toBeLessThanOrEqual(1)
      // So Pin and Remove are where every other row has them.
      const removeEnd = async (name: string) => {
        const { x, width } = (await pane(page).getByRole('button', { name: `Remove ${name} from the list` }).boundingBox())!
        return x + width
      }
      expect(await removeEnd('build-tools')).toBe(await removeEnd('dotfiles'))
      const [repository, worktree] = [await row(page, 'build-tools').boundingBox(), await row(page, 'build-tools-gradle').boundingBox()]
      expect(worktree!.x - repository!.x).toBe(14)
    })
  }
})

test.describe('finding a repository', () => {
  const box = (page: Page) => sidebar(page).getByRole('textbox', { name: 'Find a repository' })
  const rows = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const row = (page: Page, name: string) => rows(page).getByRole('button', { name: named(name) })
  const pane = (page: Page) => sidebar(page).locator('section').first()
  const showBox = (page: Page) => sidebar(page).getByRole('button', { name: 'Find or filter repositories' }).click()

  test('Ctrl+K shows the box, typing leaves what matches, and Enter opens the first match among all the rest', async ({ page }) => {
    await expect(rows(page)).toHaveCount(8)
    await expect(box(page)).toHaveCount(0)
    const closed = (await pane(page).boundingBox())!.height
    await page.keyboard.press('Control+k')
    await expect(box(page)).toBeFocused()
    const height = (await pane(page).boundingBox())!.height
    await page.keyboard.type('WEB store')
    await expect(rows(page)).toHaveCount(1)
    await expect(row(page, 'storefront-web')).toBeVisible()
    // Branches stays where it is while the rows come and go.
    expect((await pane(page).boundingBox())!.height).toBe(height)
    await expect(header(page).getByTestId('header-repo')).toHaveText('inventory-service')

    await page.keyboard.press('Enter')
    await expect(header(page).getByTestId('header-repo')).toHaveText('storefront-web')
    await expect(box(page)).toHaveCount(0)
    await expect(rows(page)).toHaveCount(8)
    await expect(row(page, 'storefront-web')).toBeFocused()
    expect((await pane(page).boundingBox())!.height).toBe(closed)
  })

  test('the button shows the box and hides it again, every repository back', async ({ page }) => {
    const button = sidebar(page).getByRole('button', { name: 'Find or filter repositories' })
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await button.click()
    await expect(box(page)).toBeFocused()
    await page.keyboard.type('pricing')
    await expect(rows(page)).toHaveCount(1)
    await button.click()
    await expect(box(page)).toHaveCount(0)
    await expect(button).toHaveAttribute('aria-expanded', 'false')
    await expect(rows(page)).toHaveCount(8)
  })

  test('Down goes through the matches, Esc clears the text, and Esc again closes the box', async ({ page }) => {
    await showBox(page)
    await page.keyboard.type('dev')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect(row(page, 'dotfiles')).toBeFocused()
    await expect(header(page).getByTestId('header-repo')).toHaveText('dotfiles')
    await expect(box(page)).toHaveValue('dev')

    await box(page).fill('nothing like it')
    await expect(sidebar(page).getByRole('region', { name: 'Repositories' }).getByTestId('find-result')).toHaveText('No repositories match “nothing like it”')
    await expect(header(page).getByTestId('header-repo')).toHaveText('dotfiles')
    await page.keyboard.press('Escape')
    await expect(rows(page)).toHaveCount(8)
    await expect(box(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
    await expect(row(page, 'dotfiles')).toBeFocused()
  })

  test('Esc on the button that clears the text leaves the keyboard in the box', async ({ page }) => {
    await showBox(page)
    await box(page).fill('pricing')
    await box(page).press('Tab')
    await expect(sidebar(page).getByRole('button', { name: 'Clear the text' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveValue('')
    await expect(box(page)).toBeFocused()
  })

  test('Ctrl+K stays out of dialogs, and adding a repository clears the box', async ({ page }) => {
    await showBox(page)
    await box(page).fill('pricing')
    await sidebar(page).getByRole('button', { name: 'Add repository' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add repositories' })
    await expect(dialog.getByTestId('folder-search-summary')).toHaveText('23 found, 10 already in your list')
    await page.keyboard.press('Control+k')
    await expect(box(page)).not.toBeFocused()
    await dialog.getByRole('button', { name: /^Add \d+ repositories/ }).click()
    await expect(box(page)).toHaveValue('')
    await expect(rows(page)).toHaveCount(20)
  })
})

test.describe('showing only the repositories that need attention', () => {
  const pane = (page: Page) => sidebar(page).getByRole('region', { name: 'Repositories' })
  const search = (page: Page) => pane(page).getByRole('button', { name: 'Find or filter repositories' })
  const box = (page: Page) => pane(page).getByRole('textbox', { name: 'Find a repository' })
  const filters = (page: Page) => pane(page).getByRole('group', { name: 'Filter repositories' }).getByRole('button')
  const filter = (page: Page, name: string) => filters(page).and(page.getByRole('button', { name: new RegExp(`^${name}`) }))
  const rows = (page: Page) => pane(page).getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const row = (page: Page, name: string) => rows(page).getByRole('button', { name: named(name) })
  const expectRows = (page: Page, ...names: string[]) => expect(rows(page)).toHaveText(names.map(named))
  const openOne = (page: Page) => header(page).getByTestId('header-repo')
  const said = (page: Page) => pane(page).getByTestId('find-result')

  test('the search button shows five filters, each with its count, in full words; one is on at a time, and goes when chosen again', async ({ page }) => {
    await expect(filters(page)).toHaveCount(0)
    await search(page).click()
    await expect(box(page)).toBeFocused()
    const names = [
      'Anything that needs attention: 6 repositories',
      'Uncommitted changes: 2 repositories',
      'Commits to push: 3 repositories',
      'Commits to pull: 1 repository',
      'Problems: 2 repositories',
    ]
    await expect(filters(page)).toHaveText(['Any 6', '2', '3', '1', '2'])
    for (const [index, name] of names.entries()) {
      await expect(filters(page).nth(index)).toHaveAccessibleName(name)
      await expect(filters(page).nth(index)).toHaveAttribute('title', name)
    }
    const { height } = (await pane(page).boundingBox())!

    await filter(page, 'Commits to push').click()
    await expectRows(page, 'inventory-service', 'storefront-web', 'warehouse-sync')
    await filter(page, 'Problems').click()
    await expectRows(page, 'build-tools', 'build-tools-old', 'support-portal')
    await expect(filter(page, 'Commits to push')).toHaveAttribute('aria-pressed', 'false')
    // Branches stays where it is while the rows come and go.
    expect((await pane(page).boundingBox())!.height).toBe(height)
    await filter(page, 'Problems').click()
    await expect(rows(page)).toHaveCount(8)
    await expect(filters(page)).toHaveCount(5)
  })

  test('the search button is lit while the box is open, and only then', async ({ page }) => {
    const background = () => search(page).evaluate((button) => getComputedStyle(button).backgroundColor)
    const lit = await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('div'))
      probe.style.backgroundColor = 'var(--color-gm-hover)'
      const colour = getComputedStyle(probe).backgroundColor
      probe.remove()
      return colour
    })
    expect(await background()).toBe('rgba(0, 0, 0, 0)')
    // With the keys, so that the mouse over the button isn't what lights it.
    await page.keyboard.press('Control+k')
    await expect(box(page)).toBeFocused()
    expect(await background()).toBe(lit)
    await page.keyboard.press('Escape')
    expect(await background()).toBe('rgba(0, 0, 0, 0)')
  })

  test('the focus ring shows on a filter that is on, which has the ring’s usual colour for its own', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await page.keyboard.press('Tab')
    const any = filter(page, 'Anything')
    await expect(any).toBeFocused()
    await page.keyboard.press('Space')
    await expect(any).toHaveAttribute('aria-pressed', 'true')
    const ring = await any.evaluate((button) => {
      const { outlineStyle, outlineWidth, outlineOffset, outlineColor, backgroundColor } = getComputedStyle(button)
      /** The contrast of two colours, as WCAG reckons it. */
      const light = (colour: string) => {
        const [red, green, blue] = colour.match(/[\d.]+/g)!.map((part) => {
          const value = Number(part) / 255
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * red! + 0.7152 * green! + 0.0722 * blue! + 0.05
      }
      const [dark, bright] = [light(outlineColor), light(backgroundColor)].sort((a, b) => a - b)
      return { style: outlineStyle, width: parseFloat(outlineWidth), offset: parseFloat(outlineOffset), contrast: bright! / dark! }
    })
    expect(ring.style).toBe('solid')
    expect(ring.width).toBe(2)
    expect(ring.contrast).toBeGreaterThan(3)
    // Inside the button, so that no neighbour covers it, with some of the button's colour around it to show against.
    expect(ring.offset).toBeLessThan(-ring.width)

    const { width } = (await any.boundingBox())!
    await page.keyboard.press('Tab')
    expect((await any.boundingBox())!.width).toBe(width)
  })

  test('a filter stays on while repositories are opened, and the one worked in keeps its row until another is', async ({ page }) => {
    await search(page).click()
    await filter(page, 'Commits to push').click()
    await header(page).getByRole('button', { name: 'Push', exact: true }).click()
    await expect(status(page)).toHaveText('Pushed 2 commits to origin/feature/stock-reservations')
    await expect(filter(page, 'Commits to push')).toHaveText('2')
    await expectRows(page, 'inventory-service', 'storefront-web', 'warehouse-sync')
    await page.keyboard.press('F5')
    await expect(status(page)).toHaveText('Refreshed inventory-service')
    await expectRows(page, 'inventory-service', 'storefront-web', 'warehouse-sync')

    // The keys go on from the row that then goes.
    await row(page, 'inventory-service').focus()
    await page.keyboard.press('ArrowDown')
    await expect(openOne(page)).toHaveText('storefront-web')
    await expectRows(page, 'storefront-web', 'warehouse-sync')
    await expect(row(page, 'storefront-web')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(openOne(page)).toHaveText('warehouse-sync')
    await expect(row(page, 'warehouse-sync')).toBeFocused()
  })

  test('the list says so when a filter’s last match goes, beside the row of the repository it went in', async ({ page }) => {
    // Without build-tools, whose missing worktree is a problem too.
    await pane(page).getByRole('button', { name: 'Remove build-tools from the list' }).click()
    await expect(rows(page)).toHaveCount(7)
    await row(page, 'support-portal').click()
    await search(page).click()
    await filter(page, 'Problems').click()
    await expectRows(page, 'support-portal')
    await expect(said(page)).toHaveText('')
    // Its remote branch was deleted: a push makes it again.
    await header(page).getByRole('button', { name: 'Push', exact: true }).click()
    await expect(filter(page, 'Problems')).toHaveAccessibleName('Problems: no repositories')
    await expect(said(page)).toHaveText('No repositories with a problem')
    await expectRows(page, 'support-portal')
    await box(page).fill('pricing')
    await expect(said(page)).toHaveText('No repositories with a problem match “pricing”')
    await expect(rows(page)).toHaveCount(0)
  })

  test('Enter opens the first match and clears the text, keeping the box and the filter', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await filter(page, 'Commits to push').click()
    await page.keyboard.press('Control+k')
    await page.keyboard.type('ware')
    await expectRows(page, 'warehouse-sync')
    await page.keyboard.press('Enter')
    await expect(openOne(page)).toHaveText('warehouse-sync')
    await expect(box(page)).toHaveValue('')
    await expectRows(page, 'inventory-service', 'storefront-web', 'warehouse-sync')
    await expect(row(page, 'warehouse-sync')).toBeFocused()
    // With nothing typed, the filter's first.
    await page.keyboard.press('Control+k')
    await page.keyboard.press('Enter')
    await expect(openOne(page)).toHaveText('inventory-service')
    await expect(filter(page, 'Commits to push')).toHaveAttribute('aria-pressed', 'true')
  })

  test('the keyboard reaches the filters from the box, and Esc takes away the text, the filter and the box in turn', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await page.keyboard.press('Tab')
    await expect(filter(page, 'Anything')).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    await expectRows(page, 'inventory-service', 'storefront-web', 'warehouse-sync')
    await page.keyboard.press('Control+k')
    await page.keyboard.type('front')
    await expectRows(page, 'storefront-web')
    await page.keyboard.press('Escape')
    await expectRows(page, 'inventory-service', 'storefront-web', 'warehouse-sync')
    await page.keyboard.press('Escape')
    await expect(rows(page)).toHaveCount(8)
    await expect(box(page)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(box(page)).toHaveCount(0)
    await expect(filters(page)).toHaveCount(0)
    await expect(row(page, 'inventory-service')).toBeFocused()
  })

  test('hiding the box, and adding repositories, take the filter off', async ({ page }) => {
    await search(page).click()
    await filter(page, 'Problems').click()
    // build-tools is there for its worktree, whose folder has gone.
    await expect(rows(page)).toHaveCount(3)
    await search(page).click()
    await expect(rows(page)).toHaveCount(8)
    await search(page).click()
    await expect(filter(page, 'Problems')).toHaveAttribute('aria-pressed', 'false')

    await filter(page, 'Problems').click()
    await pane(page).getByRole('button', { name: 'Add repository' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add repositories' })
    await expect(dialog.getByTestId('folder-search-summary')).toHaveText('23 found, 10 already in your list')
    await dialog.getByRole('button', { name: /^Add \d+ repositories/ }).click()
    await expect(rows(page)).toHaveCount(20)
    await expect(filter(page, 'Problems')).toHaveAttribute('aria-pressed', 'false')
  })
})

test.describe('moving through the repositories and the branches with the keyboard', () => {
  const repositories = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' })
  const repository = (page: Page, name: string) => repositories(page).getByRole('button', { name: named(name) })
  const removeOf = (page: Page, name: string) => repositories(page).getByRole('button', { name: `Remove ${name} from the list` })
  const pinOf = (page: Page, name: string) => repositories(page).getByRole('button', { name: `Pin ${name}`, exact: true })
  const localBranches = (page: Page) => sidebar(page).getByRole('grid', { name: 'Local branches' })
  const remoteBranches = (page: Page) => sidebar(page).getByRole('grid', { name: 'Remote branches' })
  const branch = (page: Page, name: string) => sidebar(page).getByRole('button', { name, exact: true })
  /** What has the focus among the rows of the sidebar's lists, if anything there has. */
  const focusInLists = (page: Page) => sidebar(page).locator('[role="grid"] :focus')

  test('the repositories are one Tab stop, and the arrow keys open the repository they stop on', async ({ page }) => {
    await expect(repositories(page).getByRole('row')).toHaveCount(8)
    await repository(page, 'inventory-service').focus()

    await page.keyboard.press('ArrowDown')
    await expect(repository(page, 'pricing-api')).toBeFocused()
    await expect(repository(page, 'pricing-api')).toHaveAttribute('aria-pressed', 'true')
    await expect(header(page).getByTestId('header-repo')).toHaveText('pricing-api')
    await expect(status(page)).toHaveText('Opened pricing-api, in C:\\dev\\pricing-api')
    await expect(header(page).getByTestId('header-branch')).toHaveText('main')
    await expect(page.getByRole('listbox', { name: 'Commits' }).getByRole('option').first()).toBeVisible()

    // Tapped past two repositories to a third: that one is opened.
    for (const key of ['ArrowUp', 'ArrowUp', 'ArrowUp']) await page.keyboard.press(key)
    await expect(repository(page, 'build-tools')).toBeFocused()
    await expect(header(page).getByTestId('header-repo')).toHaveText('build-tools')
    await expect(page.getByRole('listbox', { name: 'Commits' }).getByRole('option').first()).toBeVisible()
    await expect(status(page)).toHaveText('Opened build-tools, in C:\\dev\\build-tools')

    await page.keyboard.press('End')
    await expect(repository(page, 'warehouse-sync')).toBeFocused()
    await page.keyboard.press('Home')
    await expect(repository(page, 'build-tools')).toBeFocused()
    // Past dotfiles: the worktrees between them are folded away.
    for (let presses = 0; presses < 2; presses++) await page.keyboard.press('ArrowDown')
    await expect(repository(page, 'inventory-service')).toBeFocused()
    await expect(header(page).getByTestId('header-repo')).toHaveText('inventory-service')
    await expectCommit(page, '9f3a1c2', 'Add reservation expiry job')
  })

  test('a repository’s Pin and Remove are reached with Right, and with Tab before Tab leaves the list', async ({ page }) => {
    await repository(page, 'inventory-service').focus()
    await page.keyboard.press('ArrowDown')
    await expect(repositories(page).locator('button[tabindex="0"]')).toHaveCount(3)

    await page.keyboard.press('ArrowRight')
    await expect(pinOf(page, 'pricing-api')).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(removeOf(page, 'pricing-api')).toBeFocused()
    // It is hidden until the mouse or the keyboard is on its row.
    await expect(removeOf(page, 'pricing-api')).toHaveCSS('opacity', '1')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('ArrowLeft')
    await expect(repository(page, 'pricing-api')).toBeFocused()

    await page.keyboard.press('Tab')
    await expect(pinOf(page, 'pricing-api')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(removeOf(page, 'pricing-api')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(focusInLists(page)).toHaveCount(0)
    // Back the way it came: the row's buttons, not the repositories under it.
    await page.keyboard.press('Shift+Tab')
    await expect(removeOf(page, 'pricing-api')).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(repository(page, 'pricing-api')).toHaveCount(0)
    await expect(repositories(page).getByRole('row')).toHaveCount(7)
  })

  test('End and Home scroll a list under its heading, which keeps its buttons in sight, and a key at the end of a list leaves the focus where it is', async ({ page }) => {
    // At the smallest desktop size the repositories don't fit in their pane with all their lines.
    await page.setViewportSize(SMALLEST_DESKTOP)
    await showDetailedRepositories(page)
    const heading = sidebar(page).getByRole('heading', { name: 'Repositories', exact: true })
    const add = sidebar(page).getByRole('button', { name: 'Add repository' })
    await repository(page, 'inventory-service').focus()

    await page.keyboard.press('End')
    await expect(repository(page, 'warehouse-sync')).toBeFocused()
    await expect(repository(page, 'build-tools')).not.toBeInViewport()
    await expect(heading).toBeInViewport({ ratio: 1 })
    await expect(add).toBeInViewport({ ratio: 1 })

    // Nothing is below the last row: the focus stays on its Remove.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowDown')
    await expect(removeOf(page, 'warehouse-sync')).toBeFocused()

    await page.keyboard.press('Home')
    await expect(repository(page, 'build-tools')).toBeFocused()
    await expect(repository(page, 'build-tools')).toBeInViewport({ ratio: 1 })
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

test.describe('adding the repositories in a folder', () => {
  const dialog = (page: Page) => page.getByRole('dialog', { name: 'Add repositories' })
  const open = (page: Page) => sidebar(page).getByRole('button', { name: 'Add repository' }).click()
  const rows = (page: Page) => sidebar(page).getByRole('grid', { name: 'Repositories' }).getByRole('row')

  test('finds them, ticks the new ones, and adds those left ticked while the open one stays open', async ({ page }) => {
    await open(page)
    await expect(dialog(page).getByTestId('folder-search-summary')).toHaveText('23 found, 10 already in your list')
    const box = (name: string) => dialog(page).getByRole('checkbox', { name, exact: true })
    await expect(box('storefront-web In your list')).toBeChecked()
    await expect(box('storefront-web In your list')).toBeDisabled()
    await expect(box('api-gateway-hotfix Worktree of api-gateway')).not.toBeChecked()
    await expect(box('search-index experiments')).toBeChecked()

    await box('website').uncheck()
    await dialog(page).getByRole('button', { name: 'Add 11 repositories' }).click()
    await expect(dialog(page)).toBeHidden()
    await expect(status(page)).toHaveText('Added 11 repositories')
    // The eleven: api-gateway's worktree, listed with it, is folded away.
    await expect(rows(page)).toHaveCount(19)
    await expect(header(page).getByTestId('header-repo')).toHaveText('inventory-service')
    await sidebar(page).getByRole('button', { name: /^search-index/ }).click()
    await expect(header(page).getByTestId('header-repo')).toHaveText('search-index')

    // What was added is in the list now; what wasn't can still be.
    await open(page)
    await expect(dialog(page).getByTestId('folder-search-summary')).toHaveText('23 found, 22 already in your list')
    await expect(box('website')).toBeChecked()
  })

  test('can be stopped while it looks, keeping what it found, and worked with the keys alone', async ({ page }) => {
    await open(page)
    const stop = dialog(page).getByRole('button', { name: 'Stop looking' })
    await expect(dialog(page).getByRole('checkbox')).not.toHaveCount(0)
    await stop.press('Enter')
    await expect(dialog(page).getByTestId('folder-search-summary')).toContainText('Stopped before the end')
    await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused()
    const found = await dialog(page).getByRole('checkbox').count()
    expect(found).toBeLessThan(18)

    const first = dialog(page).getByRole('checkbox', { name: 'api-gateway', exact: true })
    await dialog(page).getByRole('button', { name: 'Untick all' }).press('Enter')
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await page.keyboard.press('Space')
    await expect(first).toBeChecked()
    await dialog(page).getByRole('button', { name: 'Add 1 repository' }).press('Enter')
    await expect(status(page)).toHaveText('Added 1 repository')
    await expect(rows(page)).toHaveCount(9)
  })

  test('Esc closes it, adding nothing, with the focus back on the button that opened it', async ({ page }) => {
    await open(page)
    await expect(dialog(page).getByRole('heading', { name: 'Add repositories' })).toBeFocused()
    await expect(dialog(page).getByRole('checkbox')).not.toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toBeHidden()
    await expect(rows(page)).toHaveCount(8)
    await expect(sidebar(page).getByRole('button', { name: 'Add repository' })).toBeFocused()
  })

  test('fits a narrow window, its list scrolling inside it', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await open(page)
    await expect(dialog(page).getByTestId('folder-search-summary')).toHaveText('23 found, 10 already in your list')
    const box = (await dialog(page).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(360)
    expect(box.y + box.height).toBeLessThanOrEqual(640)
    expect(await dialog(page).evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  })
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
    await expect(status(page)).toHaveText('Cloned tools, in C:\\dev\\tools')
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
