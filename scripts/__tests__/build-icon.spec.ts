// @vitest-environment node
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IconBrowser, IconFiles } from '../iconImages'

// The `npm run icon` script itself: Playwright and the drawing are replaced, so no browser starts
// and build/icon.ico is never written; what the script hands over is what is checked.
const mocks = vi.hoisted(() => ({
  browser: { fromPlaywright: true },
  launch: vi.fn(),
  buildIcon: vi.fn<(launch: () => Promise<IconBrowser>, files: IconFiles) => Promise<void>>(async () => {}),
}))

vi.mock('@playwright/test', () => ({ chromium: { launch: mocks.launch } }))
vi.mock('../iconImages.ts', () => ({ ICON_SIZES: [16, 256], buildIcon: mocks.buildIcon }))

const REPOSITORY = fileURLToPath(new URL('../..', import.meta.url))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the icon script', () => {
  it('draws the repository’s two SVGs into build/icon.ico with Playwright’s Chromium, and says what it made', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    mocks.launch.mockResolvedValue(mocks.browser)
    await import('../build-icon')

    expect(mocks.buildIcon).toHaveBeenCalledTimes(1)
    const [launch, files] = mocks.buildIcon.mock.calls[0]!
    const inRepository = (file: URL) => relative(REPOSITORY, fileURLToPath(file)).replaceAll('\\', '/')
    expect(inRepository(files.largeSvg)).toBe('build/icon.svg')
    expect(inRepository(files.smallSvg)).toBe('build/icon-small.svg')
    expect(inRepository(files.ico)).toBe('build/icon.ico')

    // No browser until the drawing asks for one.
    expect(mocks.launch).not.toHaveBeenCalled()
    expect(await launch()).toBe(mocks.browser)
    expect(log).toHaveBeenCalledWith('build/icon.ico: 16, 256 px')
  })
})
