import type { ReporterDescription } from '@playwright/test'

/**
 * How both suites report their results.
 *
 * On a developer's machine the list in the terminal is enough. On GitHub (which sets CI) a failure
 * is also marked on the pull request, and an HTML report is written to playwright-report/ for the
 * workflow to keep, with each failed test's trace and screenshots inside it.
 */
export const reporters: ReporterDescription[] = process.env.CI
  ? [['list'], ['github'], ['html', { open: 'never' }]]
  : [['list']]
