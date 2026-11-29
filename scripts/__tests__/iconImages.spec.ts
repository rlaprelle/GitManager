// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readIcoDirectory } from '../ico'
import { ICON_SIZES, type IconBrowser, type IconFiles, type IconPage, artworkFor, buildIcon, renderPng } from '../iconImages'

const LARGE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><!-- detailed --></svg>'
const SMALL_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><!-- simplified --></svg>'

/** The SVG a page was given to draw, read back out of the image's data: URL. */
function svgIn(html: string): string {
  const encoded = /src="data:image\/svg\+xml;base64,([^"]+)"/.exec(html)?.[1] ?? ''
  return Buffer.from(encoded, 'base64').toString('utf8')
}

/**
 * Stands in for a browser page: records what it was asked to draw, and "draws" a PNG whose
 * length is the size asked for, so a test can tell the images apart.
 */
function fakePage() {
  const drawn: { size: number; svg: string; html: string; decodedBeforeScreenshot: boolean }[] = []
  let viewport = { width: 0, height: 0 }
  let html = ''
  let decoded = false
  const page: IconPage = {
    setViewportSize: async (size) => {
      viewport = size
    },
    setContent: async (content) => {
      html = content
      decoded = false
    },
    locator: (selector) => ({
      // A browser runs the function in the page, on the element; here it gets an image that records being decoded.
      evaluate: async (inPage) => {
        expect(selector).toBe('img')
        const image = {
          decode: async () => {
            decoded = true
          },
        }
        await inPage(image as HTMLImageElement)
      },
    }),
    screenshot: async ({ omitBackground, clip }) => {
      expect(omitBackground).toBe(true)
      expect(clip).toEqual({ x: 0, y: 0, ...viewport })
      drawn.push({ size: clip.width, svg: svgIn(html), html, decodedBeforeScreenshot: decoded })
      return new Uint8Array(clip.width)
    },
  }
  return { page, drawn }
}

function fakeBrowser(page: IconPage) {
  const browser = {
    newPage: vi.fn(async (_options: { deviceScaleFactor: number }) => page),
    close: vi.fn(async () => {}),
  } satisfies IconBrowser
  return browser
}

describe('artworkFor', () => {
  it('gives sizes up to 32 px the simplified drawing, and larger ones the detailed one', () => {
    const artwork = { large: LARGE_SVG, small: SMALL_SVG }
    expect(ICON_SIZES.filter((size) => artworkFor(size, artwork) === SMALL_SVG)).toEqual([16, 20, 24, 32])
    expect(ICON_SIZES.filter((size) => artworkFor(size, artwork) === LARGE_SVG)).toEqual([40, 48, 64, 128, 256])
  })
})

describe('renderPng', () => {
  it('draws the SVG edge to edge at the size asked, on a transparent page, once the image has loaded', async () => {
    const { page, drawn } = fakePage()
    const png = await renderPng(page, LARGE_SVG, 48)
    expect(png).toHaveLength(48)
    expect(drawn).toHaveLength(1)
    expect(drawn[0]).toMatchObject({ size: 48, svg: LARGE_SVG, decodedBeforeScreenshot: true })
    expect(drawn[0]!.html).toContain('margin:0;background:transparent')
    expect(drawn[0]!.html).toContain('width="48" height="48"')
  })
})

describe('buildIcon', () => {
  let folder: string
  let files: IconFiles

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'git-manager-icon-'))
    files = {
      largeSvg: pathToFileURL(join(folder, 'icon.svg')),
      smallSvg: pathToFileURL(join(folder, 'icon-small.svg')),
      ico: pathToFileURL(join(folder, 'icon.ico')),
    }
    writeFileSync(files.largeSvg, LARGE_SVG)
    writeFileSync(files.smallSvg, SMALL_SVG)
  })

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true })
  })

  it('writes an .ico holding every Windows icon size, each drawn from the artwork for that size', async () => {
    const { page, drawn } = fakePage()
    const browser = fakeBrowser(page)
    await buildIcon(async () => browser, files)

    const directory = readIcoDirectory(readFileSync(files.ico))
    expect(directory.map((entry) => entry.size)).toEqual(ICON_SIZES)
    // Each fake PNG is as long as its size, so every entry holds the image drawn for it.
    expect(directory.map((entry) => entry.bytes)).toEqual(ICON_SIZES)
    expect(drawn.map(({ size, svg }) => [size, svg])).toEqual(
      ICON_SIZES.map((size) => [size, size <= 32 ? SMALL_SVG : LARGE_SVG]),
    )
  })

  it('draws at one device pixel per pixel, so the sizes are exact on any screen, and closes the browser', async () => {
    const browser = fakeBrowser(fakePage().page)
    await buildIcon(async () => browser, files)
    expect(browser.newPage).toHaveBeenCalledWith({ deviceScaleFactor: 1 })
    expect(browser.close).toHaveBeenCalledTimes(1)
  })

  it('closes the browser, and writes no icon, when drawing fails', async () => {
    const { page } = fakePage()
    const crashed = new Error('Target page crashed')
    page.screenshot = async () => {
      throw crashed
    }
    const browser = fakeBrowser(page)
    await expect(buildIcon(async () => browser, files)).rejects.toBe(crashed)
    expect(browser.close).toHaveBeenCalledTimes(1)
    expect(() => readFileSync(files.ico)).toThrow()
  })

  it('never opens a browser when the artwork can’t be read', async () => {
    rmSync(files.smallSvg)
    const launch = vi.fn(async () => fakeBrowser(fakePage().page))
    await expect(buildIcon(launch, files)).rejects.toThrow(/icon-small\.svg/)
    expect(launch).not.toHaveBeenCalled()
  })
})
