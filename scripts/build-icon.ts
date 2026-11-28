// Renders build/icon.svg and build/icon-small.svg at every Windows icon size and packs them
// into build/icon.ico, which electron-builder embeds in the exe and installer.
// Run with `npm run icon` after editing either SVG; the .ico is committed.
// How it is made is in iconImages.ts; this file only supplies the real browser and the real files.

import { chromium } from '@playwright/test'
import { ICON_SIZES, buildIcon } from './iconImages.ts'

const fromRoot = (path: string) => new URL(`../${path}`, import.meta.url)

await buildIcon(() => chromium.launch(), {
  largeSvg: fromRoot('build/icon.svg'),
  smallSvg: fromRoot('build/icon-small.svg'),
  ico: fromRoot('build/icon.ico'),
})
console.log(`build/icon.ico: ${ICON_SIZES.join(', ')} px`)
