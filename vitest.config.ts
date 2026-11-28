import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

// Same shape as create-vue's template: Vitest's default file pattern picks up
// src/**/__tests__/*.spec.ts; Playwright's e2e/ specs are excluded.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      exclude: [...configDefaults.exclude, 'e2e/**', 'e2e-electron/**', '.claude/**'],
      root: fileURLToPath(new URL('./', import.meta.url)),
      // Only measured by `npm run test:coverage`; `npm test` stays as fast as it was.
      coverage: {
        provider: 'v8',
        // Every file the project ships or runs, whether a test imports it or not: an untested file counts as 0%.
        include: ['src/**/*.{ts,vue}', 'electron/**/*.ts', 'config/**/*.ts', 'scripts/**/*.ts'],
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
