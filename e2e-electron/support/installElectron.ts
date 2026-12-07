import { createRequire } from 'node:module'

/**
 * The suite's global setup: makes sure Electron's binary is in node_modules before any worker starts.
 *
 * The electron package doesn't fetch its binary when it is installed: the first `require('electron')` does,
 * unpacking it into node_modules/electron/dist. Playwright requires it in each worker at that worker's first
 * launch, so after a fresh `npm ci` every worker unpacked it into the same folder at once, and the first test
 * of most workers failed ("The process cannot access the file because it is being used by another process",
 * "Electron failed to install correctly"). Required here first, in the runner alone, the workers find it there.
 */
export default function installElectron(): void {
  createRequire(import.meta.url)('electron')
}
