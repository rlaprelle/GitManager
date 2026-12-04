import { defineConfig } from '@playwright/test'
import { reporters } from './e2e/support/reporters'

// Drives the built desktop app (out/), so `npm run test:e2e:app` builds first.
// No web server: each test launches Electron itself.
export default defineConfig({
  testDir: './e2e-electron',
  reporter: reporters,
  // One Electron instance at a time keeps launches predictable on Windows.
  workers: 1,
  // No `trace` or `screenshot` setting: neither reaches an Electron app. The suite records its own
  // (e2e-electron/support/failureEvidence.ts), and a failed test keeps them.
})
