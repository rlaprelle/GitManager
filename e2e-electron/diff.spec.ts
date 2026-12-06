import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  commitInFixture,
  commitManyInFixture,
  createScratchRepository,
  renameInFixture,
} from '../electron/main/git/__tests__/fixtures'
import { IpcChannel } from '../electron/shared/channels'
import { DIFF_TOO_LARGE } from '../src/lib/largeDiff'
import {
  answerSlowly,
  diffViewer,
  fixtures,
  folderPickerChooses,
  launch,
  status,
  useDesktopApp,
  window,
} from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: diffs: renames, large diffs, and comparing files. The others, by area, are beside it;
// support/desktopApp.ts launches the app.

useDesktopApp()

test('compares a file picked anywhere on disk with a file as it is on a branch', async () => {
  const outside = join(fixtures.root, 'compare-picked-README.md')
  await writeFile(outside, '# Sample\n\nPicked from disk.\n')
  await launch()
  await expect(status()).toHaveText('Ready')
  await diffViewer().getByRole('button', { name: 'Compare two files…' }).click()

  await folderPickerChooses(outside) // the same dialog.showOpenDialog serves the file picker
  await window.getByRole('button', { name: 'Browse for the left file' }).click()
  await expect(window.getByLabel('Left file', { exact: true })).toHaveValue(outside)
  await expect(window.getByLabel('Left file: version')).toHaveValue(':on-disk')

  await window.getByLabel('Right file: version').selectOption('origin/main')
  await window.getByRole('button', { name: 'Browse for the right file' }).click()
  const files = window.getByRole('dialog', { name: /^Files on origin\/main/ })
  await files.getByRole('button', { name: 'README.md', exact: true }).click()

  await expect(window.getByTestId('left-label')).toHaveText('compare-picked-README.md')
  await expect(window.getByTestId('right-label')).toHaveText('origin/main · README.md')
  await expect(window.locator('[data-side="left"][data-cell="del"]').filter({ hasText: 'Picked from disk.' })).toHaveCount(1)
})

test('shows a renamed and edited file as one rename, diffed against its old self', async () => {
  const repo = await createScratchRepository(fixtures, 'with-rename')
  const notes = Array.from({ length: 8 }, (_, i) => `note ${i + 1}`)
  await commitInFixture(fixtures, repo, 'notes.txt', notes.join('\n') + '\n', 'Take notes')
  const edited = notes.map((line, i) => (i === 2 ? 'note three, edited' : line))
  await renameInFixture(fixtures, repo, 'notes.txt', 'docs/notes.md', 'Move the notes', edited.join('\n') + '\n')
  await launch([{ id: 'with-rename', path: repo }])

  await expect(diffViewer()).toContainText('Move the notes')
  await expect(diffViewer()).toContainText('1 file changed')
  await expect(diffViewer()).toContainText('renamed from notes.txt')
  const diff = window.getByTestId('unified-diff')
  await expect(diff.locator('[data-kind="del"]')).toHaveText([/note 3/])
  await expect(diff.locator('[data-kind="add"]')).toHaveText([/note three, edited/])
})

test('summarises a large diff, says when one is too large for git’s output, and lists thousands of files', async () => {
  const repo = await createScratchRepository(fixtures, 'large-diffs')
  // In git's order: big.txt, then 3,000 files under gen/, then huge.txt, which is last.
  const files = new Map([['big.txt', Array.from({ length: 2500 }, (_, i) => `line ${i}`).join('\n') + '\n']])
  for (let i = 0; i < 3000; i++) files.set(`gen/file${String(i).padStart(4, '0')}.txt`, `generated ${i}\n`)
  files.set('huge.txt', 'huge in name only\n')
  await commitManyInFixture(fixtures, repo, files, 'Add generated and huge files')
  await launch([{ id: 'large-diffs', path: repo }])

  await expect(diffViewer()).toContainText('3,002 files changed')
  const summary = window.getByTestId('large-diff')
  await expect(summary).toContainText('2,500 lines added and 0 removed')
  await summary.getByRole('button', { name: 'Show the diff anyway' }).click()
  await expect(window.getByTestId('unified-diff').locator('[data-kind="add"]')).toHaveCount(2500)

  // Main answers as it does for a diff over git's 64 MB (proved with real git, at a small limit, in
  // GitCliDataSource.reading.spec), without this test writing 64 MB.
  await answerSlowly(IpcChannel.GetFileDiff, { ok: false, message: DIFF_TOO_LARGE }, 0)
  const rows = window.getByRole('listbox', { name: 'Changed files' }).getByRole('option')
  expect(await rows.count(), 'rows in the page').toBeLessThan(60)
  await rows.first().focus()
  await window.keyboard.press('End')
  const huge = window.getByRole('listbox', { name: 'Changed files' }).getByRole('option', { name: /huge\.txt/ })
  await expect(huge).toBeFocused()
  await expect(huge).toHaveAttribute('aria-posinset', '3002')
  await expect(diffViewer()).toContainText(DIFF_TOO_LARGE)
  await expect(status()).toHaveText(DIFF_TOO_LARGE)
  // The diff area says it: there is no toast to dismiss as well.
  await expect(window.getByTestId('toasts').locator('[data-kind]')).toHaveCount(0)
})
