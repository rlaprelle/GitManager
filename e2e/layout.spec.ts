import { type Locator, type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, diffViewer, expectCommit, header, showDetailedRepositories, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: the layout: narrow and small windows, the header, and pane sizes. The others, by area, are beside it.

useBrowserApp()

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
  await showDetailedRepositories(page)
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
    await drag(page, 'Resize the repository list', 0, -40)
    expect(await heightOf(repositoryList)).toBe(repositoriesBefore - 40)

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
    await page.keyboard.press('ArrowRight')
    expect(await widthOf(sidebar(page))).toBe(sidebarBefore + 16)
  })

  test('at the sidebar’s narrowest, each list’s heading keeps its name and every button in sight', async ({ page }) => {
    await page.setViewportSize(SMALLEST_DESKTOP)
    await drag(page, 'Resize the sidebar', -600, 0)
    for (const name of ['Repositories', 'Branches']) {
      const row = sidebar(page).getByRole('heading', { name, exact: true }).locator('..')
      const fits = await row.evaluate((element) => element.scrollWidth <= element.clientWidth)
      expect(fits, `${name}’s heading fits`).toBe(true)
      for (const button of await row.getByRole('button').all()) await expect(button).toBeInViewport({ ratio: 1 })
    }
  })

  test('at the sidebar’s narrowest, the five filters stay on one line, whole, with counts of two digits and of three', async ({ page }) => {
    await drag(page, 'Resize the sidebar', -600, 0)
    await sidebar(page).getByRole('button', { name: 'Find or filter repositories' }).click()
    const group = sidebar(page).getByRole('group', { name: 'Filter repositories' })
    // The one that is on is bolder, so wider.
    await group.getByRole('button').first().click()
    for (const count of ['88', '888']) {
      // No sample list is so long, so the counts are put there.
      await group.getByRole('button').evaluateAll((buttons, digits) => {
        for (const button of buttons) button.lastChild!.textContent = ` ${digits} `
      }, count)
      await expect(group.getByRole('button')).toHaveText([`Any ${count}`, count, count, count, count])
      const { left, right } = await group.evaluate((element) => {
        const pane = element.closest('section')!.getBoundingClientRect()
        return { left: pane.left, right: pane.right }
      })
      const boxes = await group.getByRole('button').evaluateAll((buttons) =>
        buttons.map((button) => {
          const { x, y, width } = button.getBoundingClientRect()
          return { x, y, right: x + width, whole: button.scrollWidth <= button.clientWidth }
        }),
      )
      expect(new Set(boxes.map(({ y }) => y)).size, count).toBe(1)
      for (const box of boxes) {
        expect(box.whole, count).toBe(true)
        expect(box.x).toBeGreaterThanOrEqual(left + 8)
        expect(box.right, count).toBeLessThanOrEqual(right - 8)
      }
    }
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

  test.describe('the three lists of the sidebar', () => {
    /** A heading and one whole row, with all its lines; Repositories' and Branches' have room for their find boxes too, and Repositories' for its filters. */
    const MINIMUM = { repositories: 188, branches: 156, stashes: 120 }
    const showFindBoxes = async (page: Page) => {
      for (const name of ['Find or filter repositories', 'Find a branch']) await sidebar(page).getByRole('button', { name, exact: true }).click()
      await expect(sidebar(page).getByRole('textbox')).toHaveCount(2)
    }
    const pane = (page: Page, name: 'Repositories' | 'Branches' | 'Stashes') =>
      sidebar(page).locator('section').filter({ has: page.getByRole('heading', { name: new RegExp(`^${name}`) }) })
    const heights = async (page: Page) => ({
      repositories: await heightOf(pane(page, 'Repositories')),
      branches: await heightOf(pane(page, 'Branches')),
      stashes: await heightOf(pane(page, 'Stashes')),
    })
    const total = ({ repositories, branches, stashes }: Awaited<ReturnType<typeof heights>>) => repositories + branches + stashes

    /** Whether a row is drawn whole between its pane's edges, not cut off by its scroller. */
    const wholeIn = (row: Locator, scrollers: Locator) =>
      Promise.all([row.boundingBox(), scrollers.boundingBox()]).then(
        ([inner, outer]) => inner!.y >= outer!.y && inner!.y + inner!.height <= outer!.y + outer!.height,
      )

    test.beforeEach(async ({ page }) => {
      await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
      await expect(pane(page, 'Stashes')).toBeVisible()
    })

    test('the top of Stashes moves by mouse and keyboard, is remembered, and goes back on a double-click', async ({ page }) => {
      const before = await heights(page)
      await drag(page, 'Resize the stashes', 0, -80)
      expect(await heights(page)).toEqual({ ...before, stashes: before.stashes + 80, branches: before.branches - 80 })

      await separator(page, 'Resize the stashes').focus()
      await page.keyboard.press('ArrowDown')
      expect(await heights(page)).toEqual({ ...before, stashes: before.stashes + 64, branches: before.branches - 64 })
      await expect(separator(page, 'Resize the stashes')).toHaveAttribute('aria-valuenow', String(before.stashes + 64))

      await page.reload()
      await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
      await expect(pane(page, 'Stashes')).toBeVisible()
      expect(await heightOf(pane(page, 'Stashes'))).toBe(before.stashes + 64)

      await separator(page, 'Resize the stashes').dblclick()
      expect(await heights(page)).toEqual(before)
    })

    test('a long list of branches gives and takes all of it: moving the top of Stashes leaves Repositories as it was', async ({ page }) => {
      // More branches than any height has room for; no sample has so many, so its own rows are repeated.
      await pane(page, 'Branches')
        .getByRole('row')
        .first()
        .evaluate((row) => {
          for (let copies = 0; copies < 60; copies++) row.parentElement!.append(row.cloneNode(true))
        })
      const before = await heights(page)
      await drag(page, 'Resize the stashes', 0, -80)
      expect(await heights(page)).toEqual({ ...before, stashes: before.stashes + 80, branches: before.branches - 80 })
    })

    test('moving the top of Branches takes nothing from Stashes, and stops when Branches is at its minimum', async ({ page }) => {
      const before = await heights(page)
      await drag(page, 'Resize the repository list', 0, 900)
      const after = await heights(page)
      expect(after).toEqual({ stashes: before.stashes, branches: MINIMUM.branches, repositories: total(before) - before.stashes - MINIMUM.branches })
      await expect(separator(page, 'Resize the repository list')).toHaveAttribute('aria-valuemax', String(after.repositories))

      await drag(page, 'Resize the repository list', 0, -900)
      expect(await heights(page)).toEqual({ stashes: before.stashes, repositories: MINIMUM.repositories, branches: total(before) - before.stashes - MINIMUM.repositories })
    })

    for (const size of [{ width: 1440, height: 900 }, SMALLEST_DESKTOP]) {
      test(`at ${size.width}×${size.height} every list keeps its minimum, with one whole row, wherever the boundaries are dragged`, async ({ page }) => {
        await page.setViewportSize(size)
        await showDetailedRepositories(page)
        const nav = await heightOf(sidebar(page))
        const ends = [900, -900]
        for (const [first, second] of [
          ['Resize the repository list', 'Resize the stashes'],
          ['Resize the stashes', 'Resize the repository list'],
        ] as const) {
          for (const firstBy of ends) {
            for (const secondBy of ends) {
              await drag(page, first, 0, firstBy)
              await drag(page, second, 0, secondBy)
              const now = await heights(page)
              const where = `${first} by ${firstBy}, then ${second} by ${secondBy}`
              for (const list of Object.keys(MINIMUM) as (keyof typeof MINIMUM)[]) expect(now[list], `${list}: ${where}`).toBeGreaterThanOrEqual(MINIMUM[list])
              expect(total(now), where).toBe(nav)
            }
          }
        }

        // All three at their smallest, as far as two of them can be at once: a whole row shows in each.
        await drag(page, 'Resize the repository list', 0, -900)
        await drag(page, 'Resize the stashes', 0, -900)
        expect((await heights(page)).branches).toBe(MINIMUM.branches)
        expect((await heights(page)).repositories).toBe(MINIMUM.repositories)
        await showFindBoxes(page)
        const firstRow = (name: 'Repositories' | 'Branches') => pane(page, name).getByRole('row').first()
        const scroller = (name: 'Repositories' | 'Branches') => pane(page, name).locator('.overflow-auto')
        for (const name of ['Repositories', 'Branches'] as const) {
          await scroller(name).evaluate((element) => (element.scrollTop = 0))
          expect(await wholeIn(firstRow(name), scroller(name)), `${name} shows one whole row`).toBe(true)
        }
        await expect(pane(page, 'Branches').getByRole('heading', { name: 'Local' })).toBeInViewport({ ratio: 1 })
      })
    }

    test('a branch with a second line fits whole in Branches at its minimum, with its find box shown', async ({ page }) => {
      await drag(page, 'Resize the repository list', 0, 900)
      await showFindBoxes(page)
      const scroller = pane(page, 'Branches').locator('.overflow-auto')
      // No sample has such a branch first, so its line is put on the first one here: the row is as tall as one that has it.
      const row = pane(page, 'Branches').getByRole('row').first()
      await row.locator('button > span').first().evaluate((words) => {
        const line = document.createElement('span')
        line.className = 'basis-full truncate text-[11px] text-gm-muted'
        line.textContent = 'tracks team/main'
        words.append(line)
      })
      await scroller.evaluate((element) => (element.scrollTop = 0))
      expect((await row.boundingBox())!.height).toBeGreaterThan(40)
      expect(await wholeIn(row, scroller)).toBe(true)
    })

    test('a shorter window, and stashes that appear, leave every list its minimum', async ({ page }) => {
      // Heights only a tall window has room for: Repositories' first, where there are no stashes, then Stashes'.
      await page.setViewportSize({ width: 1440, height: 1100 })
      await drag(page, 'Resize the stashes', 0, -300)
      const { stashes } = await heights(page)
      await sidebar(page).getByRole('button', { name: /^pricing-api/ }).click()
      await expect(pane(page, 'Stashes')).toHaveCount(0)
      await expect(page.getByRole('separator', { name: 'Resize the stashes' })).toHaveCount(0)
      await drag(page, 'Resize the repository list', 0, 900)
      expect(await heightOf(pane(page, 'Branches'))).toBe(MINIMUM.branches)

      await sidebar(page).getByRole('button', { name: /^storefront-web/ }).click()
      await expect(pane(page, 'Stashes')).toBeVisible()
      const tall = await heights(page)
      expect(tall.stashes).toBe(stashes)
      expect(tall.branches).toBe(MINIMUM.branches)
      expect(total(tall)).toBe(await heightOf(sidebar(page)))

      await page.setViewportSize(SMALLEST_DESKTOP)
      const short = await heights(page)
      for (const list of Object.keys(MINIMUM) as (keyof typeof MINIMUM)[]) expect(short[list], list).toBeGreaterThanOrEqual(MINIMUM[list])
      expect(total(short)).toBe(await heightOf(sidebar(page)))

      // Squeezed, the two boundaries still move only the lists beside them, as far as there is room.
      await drag(page, 'Resize the repository list', 0, -900)
      expect((await heights(page)).stashes).toBe(short.stashes)
    })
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
