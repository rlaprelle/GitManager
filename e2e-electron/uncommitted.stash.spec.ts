import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { diffViewer, fixtures, launch, relaunch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: stashing tracked and untracked changes, viewing stashes, Apply/Pop/Drop,
// conflict handling, and picking up terminal-created stashes on refresh.

useDesktopApp()

/** The open repository's row: a compact one says its stashes in its description. */
const openRepository = () => sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('button', { pressed: true })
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
    await expect(openRepository()).toHaveAccessibleDescription(/\b1 stash Last commit /)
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
    await expect(openRepository()).toHaveAccessibleDescription(/\b2 stashes Last commit /)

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

  /** A repository whose one stash edits a line of notes.txt that has changed since, and adds plan.txt. */
  async function conflictingStash(name: string): Promise<string> {
    const repo = await createScratchRepository(fixtures, name)
    await commitInFixture(fixtures, repo, 'notes.txt', 'top\nbase\nend\n', 'Base')
    await writeFile(join(repo, 'notes.txt'), 'top\nstashed change\nend\n')
    await writeFile(join(repo, 'plan.txt'), 'from the stash\n')
    await gitInFixture(fixtures, repo, 'add', 'plan.txt')
    await gitInFixture(fixtures, repo, 'stash', 'push', '-m', 'Conflicting stash')
    await commitInFixture(fixtures, repo, 'notes.txt', 'top\ncommitted change\nend\n', 'Diverge')
    return repo
  }

  const stashRows = () => sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')
  const resolver = () => window.getByTestId('merge-resolver')
  const resolverButton = (name: string) => window.getByRole('button', { name, exact: true })

  async function popFirst(): Promise<void> {
    await stashRows().first().click()
    await diffViewer().getByTestId('stash-pop').click()
  }

  test('pops a stash that conflicts once its conflicts are resolved, changing no file before that', async () => {
    const repo = await conflictingStash('e2e-stash-conflict')
    await launch([{ id: 'conflict', path: repo }])
    await popFirst()

    const question = window.getByRole('dialog', { name: 'Pop stash@{0}?' })
    await expect(question.getByTestId('stash-conflicts')).toContainText('Conflicts in 1 file: notes.txt.')
    await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused()
    await question.getByRole('button', { name: 'Resolve conflicts…' }).click()
    await expect(resolver().getByRole('heading', { level: 2 })).toHaveText('Bringing back Conflicting stash onto main')
    await resolverButton('Bring in ours for conflict 1').click()
    await resolverButton('Bring in theirs for conflict 1').click()
    const untouched = async () => {
      expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('top\ncommitted change\nend\n')
      expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
    }
    await untouched()

    // Closing the app in the middle loses nothing, and still changes nothing.
    await relaunch()
    await expect(resolver()).toBeVisible()
    await expect(resolver().getByTestId('merge-left')).toHaveText('All conflicts resolved')
    await untouched()

    const commit = await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')
    await resolverButton('Pop stash').click()
    await expect(resolver()).toBeHidden()
    await expect(status()).toContainText('Applied and removed stash@{0}: Conflicting stash')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('top\ncommitted change\nstashed change\nend\n')
    // What conflicted isn't staged; what was staged still is. Nothing is committed, and the stash is gone.
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe(' M notes.txt\nA  plan.txt\n')
    expect(await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')).toBe(commit)
    expect(await gitInFixture(fixtures, repo, 'stash', 'list')).toBe('')
    await expect(window.getByTestId('unfinished-operation')).toHaveCount(0)
  })

  test('leaves the files and the stash as they were when the conflicts are left', async () => {
    const repo = await conflictingStash('e2e-stash-left')
    await launch([{ id: 'left', path: repo }])
    const before = await gitInFixture(fixtures, repo, 'stash', 'list', '--format=%H')
    await popFirst()
    await window.getByRole('button', { name: 'Resolve conflicts…' }).click()
    await resolverButton('Bring in theirs for conflict 1').click()
    await resolverButton('Leave stashed').click()
    await window.getByRole('dialog', { name: 'Leave these changes stashed?' }).getByRole('button', { name: 'Drop my choices' }).click()
    await expect(resolver()).toBeHidden()
    await expect(status()).toHaveText('Your changes are still in the stash')
    expect(await readFile(join(repo, 'notes.txt'), 'utf8')).toBe('top\ncommitted change\nend\n')
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
    expect(await gitInFixture(fixtures, repo, 'stash', 'list', '--format=%H')).toBe(before)
  })

  test('names a file that can’t be resolved here before anything starts, and changes nothing', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-stash-unresolvable')
    await commitInFixture(fixtures, repo, 'notes.txt', 'base\n', 'Base')
    await writeFile(join(repo, 'notes.txt'), 'stashed change\n')
    await gitInFixture(fixtures, repo, 'stash', 'push', '-m', 'Edits a file since deleted')
    await gitInFixture(fixtures, repo, 'rm', '--quiet', 'notes.txt')
    await gitInFixture(fixtures, repo, 'commit', '--quiet', '-m', 'Delete notes')

    await launch([{ id: 'unresolvable', path: repo }])
    await popFirst()
    const failure = window.getByTestId('toasts').locator('[data-kind="failure"]')
    await expect(failure).toContainText('back would conflict in notes.txt, which can’t be resolved here')
    await expect(failure).toContainText('Nothing was changed, and the stash is still there.')
    await expect(stashRows()).toHaveCount(1)
    await expect(resolver()).toHaveCount(0)
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
  })

  test('says where a stash’s new files will go when their folder has moved, and brings them back there', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-stash-moved')
    await mkdir(join(repo, 'utils'))
    for (const name of ['round', 'sum', 'trim']) await writeFile(join(repo, `utils/${name}.ts`), `export const name = '${name}'\n`)
    await commitInFixture(fixtures, repo, 'README.md', '# Helpers\n', 'Add helpers')
    await gitInFixture(fixtures, repo, 'add', '--all')
    await gitInFixture(fixtures, repo, 'commit', '--quiet', '--allow-empty', '-m', 'Add utils')
    await writeFile(join(repo, 'utils/money.ts'), 'export const money = 1\n')
    await gitInFixture(fixtures, repo, 'add', 'utils/money.ts')
    await gitInFixture(fixtures, repo, 'stash', 'push', '-m', 'Add money')
    await gitInFixture(fixtures, repo, 'mv', 'utils', 'lib')
    await gitInFixture(fixtures, repo, 'commit', '--quiet', '-m', 'Rename utils to lib')

    await launch([{ id: 'moved', path: repo }])
    await popFirst()
    const question = window.getByRole('dialog', { name: 'Pop stash@{0}?' })
    await expect(question.getByTestId('stash-places')).toHaveText('utils/ was moved to lib/, so utils/money.ts will go in lib/ too.')
    await expect(question.getByTestId('stash-conflicts')).toHaveCount(0)
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
    await question.getByRole('button', { name: 'Pop stash' }).click()
    await expect(question).toBeHidden()
    await expect(status()).toContainText('Applied and removed stash@{0}: Add money')
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('A  lib/money.ts\n')
    expect(await exists(join(repo, 'utils/money.ts'))).toBe(false)
  })
})
