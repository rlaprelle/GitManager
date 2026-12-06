import { expect, test as setup } from '@playwright/test'

// Runs once, before any worker starts on the specs (the 'warm-up' project in playwright.config.ts).
//
// The dev server compiles the app's modules when a page first asks for them. Without this, every worker's
// first test asked at the same moment and waited for that one compile, which on a fresh CI machine took
// most of 15 s. The first browser launch on such a machine is slow too, and is done here once. After it,
// each test still loads the app from the same dev server, as before: only the waiting moves here.

setup('the dev server has compiled the app', async ({ page }) => {
  setup.setTimeout(120_000)
  await page.goto('/')
  await expect(page.locator('header')).toBeVisible({ timeout: 110_000 })
})
