import { defineConfig } from '@playwright/test'
import { reporters } from './e2e/support/reporters'

// Drives the built desktop app (out/), so `npm run test:e2e:app` builds first.
// No web server: each test launches Electron itself.
export default defineConfig({
  testDir: './e2e-electron',
  // The unit tests of the suite's helpers (support/__tests__) are Vitest's.
  testIgnore: '**/__tests__/**',
  reporter: reporters,
  // Fetches Electron's binary, if this checkout hasn't yet, before the workers all try to at once.
  globalSetup: './e2e-electron/support/installElectron.ts',
  // The spec files (one per area) run side by side locally, each test's app with its window kept off screen.
  // CI stays at one at a time until a branch run on two workers, repeated five times, has passed every time:
  // a test that fails only when another app is running beside it would otherwise fail pull requests at random.
  workers: process.env.CI ? 1 : 4,
  // No `trace` or `screenshot` setting: neither reaches an Electron app. The suite records its own
  // (e2e-electron/support/failureEvidence.ts), and a failed test keeps them.
})
