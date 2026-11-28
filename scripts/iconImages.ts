// How build/icon.ico is made from the two SVGs: every Windows icon size is drawn by a browser and
// the PNGs are packed into one file. The browser is handed in, so this can be tested without one;
// build-icon.ts (`npm run icon`) hands it Playwright's Chromium.

import { readFileSync, writeFileSync } from 'node:fs'
import { type IcoImage, packIco } from './ico.ts'

/** The sizes Windows picks from, for the taskbar, Explorer's views and high-DPI screens. */
export const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]
/** Sizes up to this use the simplified small-size artwork. */
export const SMALL_ARTWORK_MAX = 32

/** The parts of a Playwright page that drawing an icon uses. */
export interface IconPage {
  setViewportSize(size: { width: number; height: number }): Promise<void>
  setContent(html: string): Promise<void>
  locator(selector: string): { evaluate(inPage: (image: HTMLImageElement) => Promise<void>): Promise<void> }
  screenshot(options: { omitBackground: boolean; clip: { x: number; y: number; width: number; height: number } }): Promise<Uint8Array>
}

/** The parts of a Playwright browser that drawing the icon uses. */
export interface IconBrowser {
  newPage(options: { deviceScaleFactor: number }): Promise<IconPage>
  close(): Promise<void>
}

/** The two SVGs the icon is drawn from, as text. */
export interface IconArtwork {
  large: string
  small: string
}

/** Where the artwork is read from and the icon is written to. */
export interface IconFiles {
  largeSvg: URL
  smallSvg: URL
  ico: URL
}

/** The artwork for one size: fine detail turns to mud in a small icon, so those get the simplified drawing. */
export function artworkFor(size: number, artwork: IconArtwork): string {
  return size <= SMALL_ARTWORK_MAX ? artwork.small : artwork.large
}

/** Draws `svg` at `size` pixels square, on a transparent background, and answers the PNG. */
export async function renderPng(page: IconPage, svg: string, size: number): Promise<Uint8Array> {
  const source = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(
    `<body style="margin:0;background:transparent"><img src="${source}" width="${size}" height="${size}"></body>`,
  )
  await page.locator('img').evaluate((image: HTMLImageElement) => image.decode())
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
}

/** One PNG per icon size, each from the artwork meant for that size. */
export async function renderIconImages(page: IconPage, artwork: IconArtwork): Promise<IcoImage[]> {
  const images: IcoImage[] = []
  for (const size of ICON_SIZES) {
    images.push({ size, png: await renderPng(page, artworkFor(size, artwork), size) })
  }
  return images
}

/**
 * Reads the artwork, draws every size in a browser from `launch`, and writes the .ico. The browser is
 * closed whether or not that worked, so a failed run leaves no Chromium behind.
 */
export async function buildIcon(launch: () => Promise<IconBrowser>, files: IconFiles): Promise<void> {
  const artwork = { large: readFileSync(files.largeSvg, 'utf8'), small: readFileSync(files.smallSvg, 'utf8') }
  const browser = await launch()
  try {
    // One device pixel per CSS pixel, so a 16 px icon is 16 pixels whatever screen this runs on.
    const page = await browser.newPage({ deviceScaleFactor: 1 })
    writeFileSync(files.ico, packIco(await renderIconImages(page, artwork)))
  } finally {
    await browser.close()
  }
}
