import { rm, writeFile } from 'node:fs/promises'
import type { ElectronApplication, Page, TestInfo } from '@playwright/test'
import { whatMainDid } from './mainProcess'

// What a failed desktop test leaves to be read afterwards: a trace of each launch of the app, a
// picture of each window as it closed, and what the main process had done.
//
// Playwright's own `trace` and `screenshot` settings reach only the browsers it launches itself, and
// an Electron app is not one of them, so this suite records its own. Whether a test failed is known
// only once it has ended, which is after the app has closed. So what was recorded is put aside at
// each close, and kept or deleted when the test ends.

/** How long putting evidence aside may take. An app that has hung has none to give, and must still be closed. */
const COLLECT_LIMIT_MS = 10_000

interface SetAside {
  /** What the report calls it. A 'trace' is one the report can open in the trace viewer. */
  name: string
  path: string
  contentType: string
}

export interface FailureEvidence {
  /** Starts tracing an app that has just been launched. */
  record(app: ElectronApplication): Promise<void>
  /** Puts aside the trace of an app that is about to close, and a picture of each of its windows. Never fails. */
  collect(app: ElectronApplication, testInfo: TestInfo): Promise<void>
  /** When a test has ended: a failed one gets what was put aside among its results; a passed one keeps nothing. */
  settle(testInfo: TestInfo): Promise<void>
}

export function createFailureEvidence(): FailureEvidence {
  let setAside: SetAside[] = []
  let launches = 0

  /**
   * Everything is tried, and nothing is allowed to fail the test: a window that can't be pictured, or
   * an app that crashed, must not hide the failure that is the real news.
   */
  async function gather(app: ElectronApplication, testInfo: TestInfo, launch: number, found: SetAside[]): Promise<void> {
    for (const [index, window] of app.windows().entries()) {
      const path = testInfo.outputPath(`launch-${launch}-window-${index + 1}.png`)
      if (await pictured(window, path)) found.push({ name: 'screenshot', path, contentType: 'image/png' })
    }
    const mainProcess = testInfo.outputPath(`launch-${launch}-main-process.txt`)
    if (await succeeded(whatMainDid(app).then((text) => writeFile(mainProcess, text)))) found.push({ name: 'main process', path: mainProcess, contentType: 'text/plain' })
    const path = testInfo.outputPath(`launch-${launch}-trace.zip`)
    if (await succeeded(app.context().tracing.stop({ path }))) found.push({ name: 'trace', path, contentType: 'application/zip' })
  }

  function pictured(window: Page, path: string): Promise<boolean> {
    return succeeded(window.screenshot({ path, timeout: 5000 }))
  }

  return {
    async record(app) {
      await app.context().tracing.start({ screenshots: true, snapshots: true, sources: true })
    },

    async collect(app, testInfo) {
      launches += 1
      const found: SetAside[] = []
      await withinLimit(gather(app, testInfo, launches, found), COLLECT_LIMIT_MS)
      // A copy: whatever arrives after the limit is too late, and must not turn up in a later test.
      setAside.push(...found)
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

/** Whether the work was done, in place of its failure. */
function succeeded(work: Promise<unknown>): Promise<boolean> {
  return work.then(
    () => true,
    () => false,
  )
}

/** Waits for the work, but no longer than the limit; the work itself is left to finish or not. */
async function withinLimit(work: Promise<void>, limitMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, limitMs)
  })
  try {
    await Promise.race([work, limit])
  } finally {
    clearTimeout(timer)
  }
}
