import { rm } from 'node:fs/promises'
import type { ElectronApplication, TestInfo } from '@playwright/test'

// What a failed desktop test leaves to be read afterwards: a trace of each launch of the app, and a
// picture of each window as it closed.
//
// Playwright's own `trace` and `screenshot` settings reach only the browsers it launches itself, and
// an Electron app is not one of them, so this suite records its own. Whether a test failed is known
// only once it has ended, which is after the app has closed. So what was recorded is put aside at
// each close, and kept or deleted when the test ends.

interface SetAside {
  /** What the report calls it. A 'trace' is one the report can open in the trace viewer. */
  name: string
  path: string
  contentType: string
}

export interface FailureEvidence {
  /** Starts tracing an app that has just been launched. */
  record(app: ElectronApplication): Promise<void>
  /** Puts aside the trace of an app that is about to close, and a picture of each of its windows. */
  collect(app: ElectronApplication, testInfo: TestInfo): Promise<void>
  /** When a test has ended: a failed one gets what was put aside among its results; a passed one keeps nothing. */
  settle(testInfo: TestInfo): Promise<void>
}

export function createFailureEvidence(): FailureEvidence {
  let setAside: SetAside[] = []
  let launches = 0

  async function collectTrace(app: ElectronApplication, testInfo: TestInfo, launch: number): Promise<void> {
    const path = testInfo.outputPath(`launch-${launch}-trace.zip`)
    await app.context().tracing.stop({ path })
    setAside.push({ name: 'trace', path, contentType: 'application/zip' })
  }

  async function collectScreenshots(app: ElectronApplication, testInfo: TestInfo, launch: number): Promise<void> {
    const windows = app.windows()
    for (const [index, window] of windows.entries()) {
      const path = testInfo.outputPath(`launch-${launch}-window-${index + 1}.png`)
      await window.screenshot({ path, timeout: 5000 })
      setAside.push({ name: 'screenshot', path, contentType: 'image/png' })
    }
  }

  return {
    async record(app) {
      await app.context().tracing.start({ screenshots: true, snapshots: true, sources: true })
    },

    async collect(app, testInfo) {
      launches += 1
      // Each on its own, and neither allowed to fail the test: an app that crashed or hung has
      // nothing to give, and that must not hide the failure that is the real news.
      await collectScreenshots(app, testInfo, launches).catch(() => undefined)
      await collectTrace(app, testInfo, launches).catch(() => undefined)
    },

    async settle(testInfo) {
      const collected = setAside
      setAside = []
      launches = 0
      const failed = testInfo.status !== testInfo.expectedStatus
      for (const evidence of collected) {
        // attach() copies the file into the test's results, so the copy put aside goes either way.
        if (failed) await testInfo.attach(evidence.name, { path: evidence.path, contentType: evidence.contentType })
        await rm(evidence.path, { force: true })
      }
    },
  }
}
