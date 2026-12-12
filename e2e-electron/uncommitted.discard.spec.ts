import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { diffViewer, fixtures, launch, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: discarding tracked files, untracked files, single blocks, and all changes,
// and refusing to discard while a merge is unfinished outside the app.

useDesktopApp()

const exists = async (path: string) => (await stat(path).catch(() => null)) !== null

test.describe('discarding uncommitted changes in real git', () => {
  const notStaged = () => diffViewer().getByRole('listbox', { name: 'Files not staged' })

  test('discards a single block, a tracked file, an untracked file, and Discard all after confirmation', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-discard')
    await commitInFixture(
      fixtures,
      repo,
      'notes.txt',
      ['line 1', 'line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'line 9', 'line 10', ''].join('\n'),
      'Add notes',
    )
    await commitInFixture(fixtures, repo, 'other.txt', 'original\n', 'Add other')

    await writeFile(
      join(repo, 'notes.txt'),
      ['line 1', 'edited 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8', 'edited 9', 'line 10', ''].join('\n'),
    )
    await writeFile(join(repo, 'other.txt'), 'changed other\n')
    await gitInFixture(fixtures, repo, 'add', 'other.txt')
    await writeFile(join(repo, 'untracked.txt'), 'temporary\n')

    await launch([{ id: 'discard', path: repo }])
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')

    // 1. Discard a single unstaged block of notes.txt.
    await notStaged().getByRole('option', { name: /notes\.txt/ }).click()
    await diffViewer().getByTestId('run-discard').first().click()
    const runDialog = window.getByRole('dialog', { name: /Discard block at line/ })
    await expect(runDialog).toBeVisible()
    await expect(runDialog).toContainText('This can’t be undone.')
    await runDialog.getByRole('button', { name: 'Discard block' }).click()
    await expect(runDialog).toBeHidden()
    await expect(status()).toHaveText('Discarded a block of notes.txt')
    const afterBlock = await readFile(join(repo, 'notes.txt'), 'utf8')
    expect(afterBlock).toContain('line 2\n')
    expect(afterBlock).toContain('edited 9\n')

    // 2. Discard an untracked file -> removed from disk (Recycle Bin on desktop).
    await notStaged().getByRole('option', { name: /untracked\.txt/ }).click()
    await diffViewer().getByTestId('discard-selected-file').click()
    const untrackedDialog = window.getByRole('dialog', { name: 'Discard untracked.txt?' })
    await expect(untrackedDialog).toBeVisible()
    await expect(untrackedDialog).toContainText('This can’t be undone.')
    await untrackedDialog.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(untrackedDialog).toBeHidden()
    await expect(status()).toHaveText('Discarded untracked.txt')
    expect(await exists(join(repo, 'untracked.txt'))).toBe(false)

    // 3. Discard all remaining changes (both staged other.txt and unstaged notes.txt).
    await diffViewer().getByTestId('discard-all').click()
    const allDialog = window.getByRole('dialog', { name: 'Discard all 2 changed files?' })
    await expect(allDialog).toBeVisible()
    await expect(allDialog).toContainText('notes.txt')
    await expect(allDialog).toContainText('other.txt')
    await expect(allDialog).toContainText('This can’t be undone.')
    await allDialog.getByRole('button', { name: 'Discard all' }).click()
    await expect(allDialog).toBeHidden()
    await expect(status()).toHaveText('Discarded 2 files')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toContain('line 9\n')
    expect(await readFile(join(repo, 'other.txt'), 'utf8')).toBe('original\n')
    await expect(window.getByTestId('uncommitted-row')).toHaveCount(0)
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
