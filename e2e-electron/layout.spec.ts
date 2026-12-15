import { expect, test } from '@playwright/test'
import { app, launch, relaunch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: the layout: pane sizes. The others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

test('remembers a dragged pane size after the app is closed and opened again', async () => {
  await launch()
  await expect(status()).toHaveText('Ready')
  // Test at the smallest window, whatever the screen: GitHub's runner can't fit the 1440-wide default,
  // and there the sidebar can't widen past 304 (1024 - the main area's 720), nor narrow past 250. From its default
  // (260), 40 wider fits any size.
  await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1024, 640))
  const divider = window.getByRole('separator', { name: 'Resize the sidebar' })
  // The divider has seen the new size (a drag straight after a resize can be lost).
  await expect(divider).toHaveAttribute('aria-valuemax', '304')
  const widthBefore = Math.round((await sidebar().boundingBox())!.width)
  const box = (await divider.boundingBox())!
  await window.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await window.mouse.down()
  await window.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 })
  await window.mouse.up()
  expect(Math.round((await sidebar().boundingBox())!.width)).toBe(widthBefore + 40)

  // The relaunched window is whatever size the screen allows; the remembered width fits any of them.
  await relaunch()
  await expect(status()).toHaveText('Ready')
  expect(Math.round((await sidebar().boundingBox())!.width)).toBe(widthBefore + 40)
})
