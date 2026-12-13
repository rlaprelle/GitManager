import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import {
  diffViewer,
  fixtures,
  launch,
  recycleBin,
  recycleBinRefuses,
  status,
  useDesktopApp,
  window,
} from './support/desktopApp'

// Acceptance pass for the desktop app: discarding tracked files, untracked files, single blocks, and all changes,
// and refusing to discard while a merge is unfinished outside the app.

useDesktopApp()

const exists = async (path: string) => (await stat(path).catch(() => null)) !== null

test.describe('discarding uncommitted changes in real git', () => {
  const notStaged = () => diffViewer().getByRole('listbox', { name: 'Files not staged' })

  const LINES = ['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9', 'line 10', '']

  /** notes.txt with two blocks of edits, other.txt with a staged one, and draft.txt, which git has never seen. */
  async function openWithChanges(name: string): Promise<string> {
    const repo = await createScratchRepository(fixtures, name)
    await commitInFixture(fixtures, repo, 'notes.txt', LINES.join('\n'), 'Add notes')
    await commitInFixture(fixtures, repo, 'other.txt', 'original\n', 'Add other')
    await writeFile(join(repo, 'notes.txt'), LINES.with(1, 'edited 2').with(8, 'edited 9').join('\n'))
    await writeFile(join(repo, 'other.txt'), 'changed other\n')
    await gitInFixture(fixtures, repo, 'add', 'other.txt')
    await writeFile(join(repo, 'draft.txt'), 'only copy\n')
    await launch([{ id: 'discard', path: repo }])
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
    return repo
  }

  async function askToDiscard(path: string) {
    await notStaged().getByRole('option', { name: path }).click()
    await diffViewer().getByTestId('discard-selected-file').click()
    const dialog = window.getByRole('dialog', { name: `Discard ${path}?` })
    await expect(dialog).toBeVisible()
    return dialog
  }

  test('discards one block, and leaves the rest of the file as it was', async () => {
    const repo = await openWithChanges('e2e-discard-block')
    await notStaged().getByRole('option', { name: 'notes.txt' }).click()
    await diffViewer().getByTestId('run-discard').first().click()
    const dialog = window.getByRole('dialog', { name: 'Discard block at line 2?' })
    await expect(dialog).toContainText('The block’s unstaged changes will be reverted. This can’t be undone.')
    await dialog.getByRole('button', { name: 'Discard block' }).click()
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Discarded a block of notes.txt')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe(LINES.with(8, 'edited 9').join('\n'))
  })

  test('puts a file git has no copy of in the Recycle Bin, whole', async () => {
    const repo = await openWithChanges('e2e-discard-new')
    const dialog = await askToDiscard('draft.txt')
    await expect(dialog).toContainText('The new file will be moved to the Recycle Bin.')
    await expect(dialog).not.toContainText('can’t be undone')
    await dialog.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Discarded draft.txt')
    expect(await exists(join(repo, 'draft.txt'))).toBe(false)
    expect(await readFile(join(recycleBin(), 'draft.txt'), 'utf8')).toBe('only copy\n')
  })

  test('discards everything, staged or not, and the uncommitted row goes', async () => {
    const repo = await openWithChanges('e2e-discard-all')
    await diffViewer().getByTestId('discard-all').click()
    const dialog = window.getByRole('dialog', { name: 'Discard all 3 changed files?' })
    await expect(dialog).toContainText(
      '2 files go back to how they were in the last commit, their staged changes included. This can’t be undone.',
    )
    await expect(dialog).toContainText('1 new file will be moved to the Recycle Bin.')
    await dialog.getByRole('button', { name: 'Discard all' }).click()
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Discarded 3 files')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe(LINES.join('\n'))
    expect(await readFile(join(repo, 'other.txt'), 'utf8')).toBe('original\n')
    expect(await readFile(join(recycleBin(), 'draft.txt'), 'utf8')).toBe('only copy\n')
    await expect(window.getByTestId('uncommitted-row')).toHaveCount(0)
  })

  test('undoes a move, with a new file where the moved one was, and has both in the Recycle Bin', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-discard-move')
    await commitInFixture(fixtures, repo, 'notes.txt', LINES.join('\n'), 'Add notes')
    await mkdir(join(repo, 'docs'))
    await gitInFixture(fixtures, repo, 'mv', 'notes.txt', 'docs/notes.txt')
    await writeFile(join(repo, 'notes.txt'), 'new notes\n')
    await launch([{ id: 'move', path: repo }])

    await diffViewer().getByTestId('discard-all').click()
    const dialog = window.getByRole('dialog', { name: 'Discard all 2 changed files?' })
    await expect(dialog).toContainText(
      '1 renamed file goes back to its old name, as it was in the last commit. The one now at the new name will be moved to the Recycle Bin.',
    )
    await expect(dialog).toContainText('1 new file will be moved to the Recycle Bin.')
    await dialog.getByRole('button', { name: 'Discard all' }).click()
    await expect(status()).toHaveText('Discarded 2 files')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe(LINES.join('\n'))
    const binned = await Promise.all((await readdir(recycleBin())).map((name) => readFile(join(recycleBin(), name), 'utf8')))
    expect(binned.sort()).toEqual([LINES.join('\n'), 'new notes\n'])
  })

  test('discards nothing when the Recycle Bin refuses a file, and says so until dismissed', async () => {
    const repo = await openWithChanges('e2e-discard-refused')
    await recycleBinRefuses('in use')
    await diffViewer().getByTestId('discard-all').click()
    await window.getByRole('dialog').getByRole('button', { name: 'Discard all' }).click()
    const refusal = 'Failed: couldn’t move draft.txt to the Recycle Bin: in use'
    await expect(status()).toHaveText(refusal)
    // A failure is too easy to miss in the status bar alone: it is a notification too, until dismissed.
    const failure = window.getByTestId('toasts').getByRole('alert')
    await expect(failure.getByRole('paragraph')).toHaveText(refusal)
    await expect(failure.getByTestId('toast-context')).toHaveText('e2e-discard-refused')
    await failure.getByRole('button', { name: 'Dismiss' }).click()
    await expect(failure).toHaveCount(0)
    await expect(status()).toHaveText(refusal)
    expect(await readFile(join(repo, 'other.txt'), 'utf8')).toBe('changed other\n')
    expect(await readFile(join(repo, 'draft.txt'), 'utf8')).toBe('only copy\n')
  })

  test('refuses to discard while a merge is unfinished outside the app, and says why', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-discard-unfinished')
    await commitInFixture(fixtures, repo, 'shared.txt', 'base\n', 'Base')
    await gitInFixture(fixtures, repo, 'checkout', '-b', 'side')
    await commitInFixture(fixtures, repo, 'shared.txt', 'side\n', 'Side')
    await gitInFixture(fixtures, repo, 'checkout', 'main')
    await commitInFixture(fixtures, repo, 'shared.txt', 'main\n', 'Main')
    await gitInFixture(fixtures, repo, 'merge', 'side').catch(() => {})
    await writeFile(join(repo, 'other.txt'), 'extra\n')

    await launch([{ id: 'unfinished', path: repo }])
    await expect(window.getByTestId('unfinished-operation')).toBeVisible()

    await diffViewer().getByTestId('discard-all').click()
    await expect(status()).toContainText('A merge is in progress here, started outside Git Manager')
    expect(await exists(join(repo, 'other.txt'))).toBe(true)
  })
})
