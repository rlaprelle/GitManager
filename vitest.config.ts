import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// Same shape as create-vue's template: Vitest's default file pattern picks up
// src/**/__tests__/*.spec.ts; Playwright's specs are excluded, but not the unit tests of the desktop suite's
// helpers (e2e-electron/support/__tests__).
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['vitest.setup.ts'],
      exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-electron/*.spec.ts', '.claude/**'],
      root: fileURLToPath(new URL('./', import.meta.url)),
      // Only measured by `npm run test:coverage`; `npm test` stays as fast as it was.
      coverage: {
        provider: 'v8',
        // Every file the project ships or runs, whether a test imports it or not: an untested file counts as 0%.
        // Of the acceptance suites' helpers only the machine lock is unit-tested: the rest drive Playwright and the
        // built app, which only the suites themselves exercise.
        include: ['src/**/*.{ts,vue}', 'electron/**/*.ts', 'config/**/*.ts', 'scripts/**/*.ts', 'e2e-electron/support/machineLock.ts'],
        exclude: ['**/__tests__/**', '**/*.d.ts'],
        reporter: ['text', 'html', 'json', 'json-summary'],
        reportsDirectory: 'coverage',
        // The suite is expected to keep all four this high. Nothing is excluded to get there: no ignore
        // comments, no skipped files. The last percent is for code no test can reach by design.
        thresholds: { statements: 99, branches: 99, functions: 99, lines: 99 },
      },
    },
  }),
)
