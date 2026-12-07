import { defineConfig, devices } from '@playwright/test'
import { testServerPort } from './config/testServerPort'
import { reporters } from './e2e/support/reporters'

// A port of this run's own, free when the run starts (GIT_MANAGER_E2E_PORT, to choose one), so that other
// worktrees can run the suite at the same time and another local app can't be in the way.
const PORT = await testServerPort(process.env)

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  // Four locally, as the desktop suite: Playwright's default (half the cores: 8 on a 16-core machine) ran no
  // faster here, and two runs of it side by side, from two worktrees, left no memory free, and pages crashed
  // ("Target crashed") or timed out. CI keeps the default (two on GitHub's four-core runner).
  ...(process.env.CI ? {} : { workers: 4 }),
  reporter: reporters,
  use: {
    baseURL: `http://localhost:${PORT}`,
    // What a failed test leaves to be read afterwards. Nothing is retried, so there is no second
    // attempt to record instead.
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Loads the app once before the specs start (e2e/warm-up.setup.ts), so their workers don't all wait
    // for the dev server's first compile at once.
    { name: 'warm-up', testMatch: /warm-up\.setup\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      dependencies: ['warm-up'],
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    // Always start our own server: reusing one risks testing a different app on the same port.
    reuseExistingServer: false,
  },
})
