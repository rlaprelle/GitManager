import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { diffViewer, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: stashing tracked and untracked changes, viewing stashes, Apply/Pop/Drop,
// conflict handling, and picking up terminal-created stashes on refresh.

useDesktopApp()

const exists = async (path: string) => (await stat(path).catch(() => null)) !== null

test.describe('stashing changes in real git', () => {
  test('creates, views, applies, deletes (after asking), pops, and detects terminal stashes on F5', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-stash')
    await commitInFixture(fixtures, repo, 'notes.txt', 'base line\n', 'Add notes')
    await writeFile(join(repo, 'notes.txt'), 'stashed edit\n')
    await writeFile(join(repo, 'draft.txt'), 'untracked draft\n')

    await launch([{ id: 'stash', path: repo }])
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')

    // 1. Stash tracked + untracked changes with a custom message.
    await diffViewer().getByTestId('stash-button').click()
    const dialog = window.getByRole('dialog', { name: 'Stash uncommitted changes' })
    await expect(dialog).toBeVisible()
    await dialog.getByLabel('Stash message').fill('Pause feature work')
    await expect(dialog.getByTestId('stash-include-untracked')).toBeChecked()
    await dialog.getByRole('button', { name: 'Stash', exact: true }).click()
    await expect(dialog).toBeHidden()

    await expect(status()).toHaveText('Stashed changes on main: Pause feature work')
    await expect(sidebar().getByTestId('repo-stashes')).toContainText('1 stash')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('base line\n')
    expect(await exists(join(repo, 'draft.txt'))).toBe(false)

    // 2. Inspect stash in sidebar: message, branch, files and diffs.
    const stashes = sidebar().getByRole('listbox', { name: 'Stashes' })
    await expect(stashes.getByTestId('stash-row')).toHaveCount(1)
    await expect(stashes.getByTestId('stash-row').first()).toContainText('Pause feature work')
    await expect(stashes.getByTestId('stash-row').first()).toContainText('main')
    await stashes.getByTestId('stash-row').first().click()

    await expect(diffViewer().getByTestId('stash-details')).toContainText('Pause feature work')
    await expect(diffViewer().getByTestId('stash-details')).toContainText('stash@{0}')
    await expect(diffViewer().getByRole('option', { name: /notes\.txt/ })).toBeVisible()
    await expect(diffViewer().getByRole('option', { name: /draft\.txt/ })).toBeVisible()
    await diffViewer().getByRole('option', { name: /draft\.txt/ }).click()
    await expect(diffViewer()).toContainText('untracked draft')

    // 3. Apply keeps the stash and restores both tracked and untracked files.
    await diffViewer().getByTestId('stash-apply').click()
    await expect(status()).toContainText('Applied stash@{0} (stash kept): Pause feature work')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('stashed edit\n')
    expect(await readFile(join(repo, 'draft.txt'), 'utf8')).toBe('untracked draft\n')
    await expect(stashes.getByTestId('stash-row')).toHaveCount(1)

    // 4. Create a second stash in a terminal and press F5 to see it appear.
    await writeFile(join(repo, 'notes.txt'), 'terminal stash edit\n')
    await gitInFixture(fixtures, repo, 'stash', 'push', '-u', '-m', 'From terminal')
    await window.keyboard.press('F5')
    await expect(stashes.getByTestId('stash-row')).toHaveCount(2)
    await expect(sidebar().getByTestId('repo-stashes')).toContainText('2 stashes')

    // 5. Delete the older stash (asks first).
    await stashes.getByTestId('stash-row').nth(1).click()
    await diffViewer().getByTestId('stash-drop').click()
    const confirm = window.getByRole('dialog', { name: 'Delete stash@{1}?' })
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText('Pause feature work')
    await confirm.getByRole('button', { name: 'Delete stash' }).click()
    await expect(confirm).toBeHidden()
    await expect(stashes.getByTestId('stash-row')).toHaveCount(1)

    // 6. Pop the terminal stash cleanly.
    await stashes.getByTestId('stash-row').first().click()
    await diffViewer().getByTestId('stash-pop').click()
    await expect(status()).toContainText('Applied and removed stash@{0}: From terminal')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('terminal stash edit\n')
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' })).toHaveCount(0)
  })

  test('refuses to pop a stash that would conflict, names the files, and leaves them as they were', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-stash-conflict')
    await commitInFixture(fixtures, repo, 'notes.txt', 'base\n', 'Base')
    await writeFile(join(repo, 'notes.txt'), 'stashed change\n')
    await gitInFixture(fixtures, repo, 'stash', 'push', '-m', 'Conflicting stash')
    await commitInFixture(fixtures, repo, 'notes.txt', 'committed change\n', 'Diverge')

    await launch([{ id: 'conflict', path: repo }])
    const stashes = sidebar().getByRole('listbox', { name: 'Stashes' })
    await stashes.getByTestId('stash-row').first().click()
    await diffViewer().getByTestId('stash-pop').click()

    const failure = window.getByTestId('toasts').locator('[data-kind="failure"]')
    await expect(failure).toContainText('back would conflict in notes.txt. Nothing was changed, and the stash is still there.')
    await expect(stashes.getByTestId('stash-row')).toHaveCount(1)
    await expect(window.getByTestId('unfinished-operation')).toHaveCount(0)
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('committed change\n')
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
  })
})
