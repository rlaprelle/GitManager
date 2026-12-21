import { type Page, expect, test } from '@playwright/test'
import { SMALLEST_DESKTOP, header, sidebar, status, useBrowserApp } from './support/browserApp'

// Acceptance pass for the browser version: drives each capability through the UI, on the sample data.
// This file: fetching every repository at once. The others, by area, are beside it.

useBrowserApp()

const FETCH_ALL = 'Fetch every repository'
const CANCEL = 'Cancel fetching every repository'
const button = (page: Page, name: string) => sidebar(page).getByRole('button', { name, exact: true })
/** The pane's heading: its name never changes, what it shows does. */
const heading = (page: Page) => sidebar(page).getByRole('heading', { name: 'Repositories', exact: true })
const row = (page: Page, name: string) => sidebar(page).getByRole('grid', { name: 'Repositories' }).getByRole('button', { name: new RegExp(`^${name} on `) })
const toasts = (page: Page) => page.getByTestId('toasts')

test('fetches every repository with one click, showing where each is, and names at the end what failed and why', async ({ page }) => {
  await button(page, FETCH_ALL).click()
  await expect(heading(page)).toHaveText(/^\d of \d$/)
  // Asked to sign in only after the rest was fetched without it.
  await expect(row(page, 'support-portal').getByTestId('fetch-step')).toHaveText('signing in')
  await expect(row(page, 'warehouse-sync').getByTestId('fetch-step')).toHaveText('waiting')
  await expect(row(page, 'pricing-api')).toHaveAccessibleDescription(/Last fetched/)
  await expect(row(page, 'pricing-api').getByTestId('fetch-step')).toHaveCount(0)
  // One with no remote is never waiting, nor a failure.
  await expect(row(page, 'dotfiles').getByTestId('fetch-step')).toHaveCount(0)

  const failed = row(page, 'theme-tokens')
  await expect(toasts(page)).toContainText('Couldn’t fetch theme-tokens: could not resolve host: git.example.net.')
  await expect(heading(page)).toHaveText('Repositories')
  await expect(failed.getByTestId('not-fetched')).toBeVisible()
  await expect(failed).toHaveAccessibleName(/couldn’t be fetched/)
  await expect(failed).toHaveAccessibleDescription(/could not resolve host: git\.example\.net/)
  await expect(sidebar(page).getByTestId('not-fetched')).toHaveCount(1)
  await expect(page.locator('footer')).toContainText('Last fetch: just now')

  // Its own Fetch works, and takes the mark away.
  await failed.click()
  await header(page).getByRole('button', { name: 'Fetch' }).click()
  await expect(sidebar(page).getByTestId('not-fetched')).toHaveCount(0)
})

test('goes on while the user works, and holds back only what would fetch the open repository twice', async ({ page }) => {
  await button(page, FETCH_ALL).click()
  // support-portal's pretend sign-in is the longest step.
  await row(page, 'support-portal').click()
  await expect(row(page, 'support-portal').getByTestId('fetch-step')).toHaveText('signing in')
  const fetch = header(page).getByRole('button', { name: 'Fetch' })
  await expect(fetch).toHaveAttribute('aria-disabled', 'true')
  await fetch.click({ force: true })
  await expect(status(page)).toHaveText('This repository is being fetched with the others')

  await row(page, 'storefront-web').click()
  await expect(header(page).getByTestId('header-repo')).toHaveText('storefront-web')
  await expect(fetch).not.toHaveAttribute('aria-disabled', 'true')
  await expect(button(page, CANCEL)).toBeVisible()
  await expect(toasts(page)).toContainText('theme-tokens')
  await expect(header(page).getByTestId('header-repo')).toHaveText('storefront-web')
})

test('is cancelled from the keyboard with the same button, keeping what was fetched', async ({ page }) => {
  await button(page, FETCH_ALL).focus()
  await page.keyboard.press('Enter')
  await expect(button(page, CANCEL)).toBeFocused()
  await expect(row(page, 'support-portal').getByTestId('fetch-step')).toHaveText('signing in')
  await page.keyboard.press('Enter')
  await expect(button(page, FETCH_ALL)).toBeFocused()
  await expect(heading(page)).toHaveText('Repositories')
  await expect(sidebar(page).getByTestId('fetch-step')).toHaveCount(0)
  await expect(status(page)).toContainText(/^Fetching was cancelled\. \d of \d were fetched before that\./)
  await expect(page.locator('footer')).toContainText('Last fetch: just now')
})

test('the list’s heading and its five buttons fit on one line at the smallest desktop size, counting or not', async ({ page }) => {
  await page.setViewportSize(SMALLEST_DESKTOP)
  const names = ['Find or filter repositories', 'List options', 'Clone repository', 'Add repository']
  const fits = async (first: string) => {
    const title = (await heading(page).boundingBox())!
    for (const name of [first, ...names]) {
      const box = (await button(page, name).boundingBox())!
      expect(box.x, name).toBeGreaterThanOrEqual(title.x + title.width)
      expect(Math.abs(box.y + box.height / 2 - (title.y + title.height / 2)), name).toBeLessThan(2)
      await expect(button(page, name)).toBeInViewport({ ratio: 1 })
    }
    // One line of text, and not cut short.
    expect(title.height).toBeLessThan(22)
    expect(await heading(page).evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    const nav = (await sidebar(page).boundingBox())!
    expect(nav.width).toBeGreaterThanOrEqual(272)
  }
  await fits(FETCH_ALL)
  await button(page, FETCH_ALL).click()
  await expect(heading(page)).toHaveText(/ of /)
  await fits(CANCEL)
})
