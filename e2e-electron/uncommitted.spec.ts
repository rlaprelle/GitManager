import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  commitInFixture,
  createMergeRepository,
  createScratchRepository,
  createWorkingTreeRepository,
  fixtureGit,
  gitInFixture,
} from '../electron/main/git/__tests__/fixtures'
import { commitHeading, diffViewer, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: uncommitted changes. The others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

test.describe('uncommitted changes', () => {
  const uncommittedRow = () => window.getByRole('listbox', { name: 'Commits' }).getByTestId('uncommitted-row')
  const staged = () => window.getByRole('listbox', { name: 'Staged files' })
  const notStaged = () => window.getByRole('listbox', { name: 'Files not staged' })
  /**
   * A file's row in a group (Not staged unless told), by its whole name ('moved.txt' isn't 'removed.txt'): the
   * row's accessible name is its status letter, its name, then its folder and marks.
   */
  const fileRow = (name: string, group = notStaged()) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return group.getByRole('option', { name: new RegExp(`^\\S ${escaped}(\\s|$)`) })
  }
  const marks = (name: string, group = notStaged()) => fileRow(name, group).getByTestId('change-mark')

  test('opens a repository on its changes: each path once, marked, with a folder’s files and a submodule’s commits', async () => {
    const repo = await createWorkingTreeRepository(fixtures, 'e2e-working-tree')
    await launch([{ id: 'tree', path: repo }])
    await expect(uncommittedRow()).toHaveAttribute('aria-selected', 'true')
    await expect(uncommittedRow()).toHaveAccessibleName('Uncommitted changes, 8 files, not committed yet')
    await expect(sidebar().getByRole('button', { name: /^e2e-working-tree/ })).toHaveAccessibleName(/, 8 changed$/)
    await expect(diffViewer().getByTestId('commit-button')).toHaveText('Commit 3 files to main')

    await expect(staged().getByRole('option')).toHaveCount(3)
    await expect(notStaged().getByRole('option')).toHaveCount(6)
    await expect(marks('staged.txt', staged())).toHaveCount(0)
    await expect(marks('partly.txt', staged())).toHaveText(['partly staged'])
    await expect(marks('partly.txt')).toHaveText(['partly staged'])
    await expect(fileRow('moved.txt', staged())).toContainText('renamed from to-move.txt')
    await expect(marks('changed.txt')).toHaveCount(0)
    await expect(marks('new.txt')).toHaveText(['untracked'])
    await expect(marks('core')).toHaveText(['submodule'])

    await fileRow('partly.txt').click()
    await expect(window.getByTestId('unified-diff')).toContainText('not staged')
    await diffViewer().getByRole('button', { name: 'Simple diff' }).click()
    await expect(window.getByTestId('right-label')).toHaveText('partly.txt (working tree)')

    await fileRow('build/').click()
    await expect(diffViewer().getByRole('list', { name: 'Files in the folder' }).getByRole('listitem')).toHaveText(['build/one.txt', 'build/two.txt'])

    await fileRow('core').click()
    // The last commit has the submodule at one commit; it is checked out at another.
    const committed = (await fixtureGit(repo, 'rev-parse', 'HEAD:libs/core')).trim()
    const checkedOut = (await fixtureGit(join(repo, 'libs', 'core'), 'rev-parse', 'HEAD')).trim()
    await expect(diffViewer().getByTestId('submodule-from')).toHaveText(committed.slice(0, 7))
    await expect(diffViewer().getByTestId('submodule-to')).toHaveText(checkedOut.slice(0, 7))
    await expect(diffViewer().getByTestId('submodule-change')).toContainText('Have uncommitted changes')
  })

  test('keeps up with changes made outside the app while selected, on F5 and when the window regains focus', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-outside-changes')
    await writeFile(join(repo, 'README.md'), '# edited\n')
    await launch([{ id: 'outside', path: repo }])
    await expect(uncommittedRow()).toHaveAccessibleName('Uncommitted changes, 1 file, not committed yet')
    await expect(window.getByTestId('unified-diff')).toContainText('# edited')

    await writeFile(join(repo, 'README.md'), '# edited again\n')
    await writeFile(join(repo, 'notes.md'), 'notes\n')
    await window.keyboard.press('F5')
    await expect(uncommittedRow()).toHaveAccessibleName('Uncommitted changes, 2 files, not committed yet')
    await expect(sidebar().getByRole('button', { name: /^e2e-outside-changes/ })).toHaveAccessibleName(/, 2 changed$/)
    await expect(notStaged().getByRole('option')).toHaveCount(2)
    // README.md stays selected, and its diff is read again.
    await expect(fileRow('README.md')).toHaveAttribute('aria-selected', 'true')
    await expect(window.getByTestId('unified-diff')).toContainText('# edited again')

    // Everything committed in a terminal: the edits, and one more file.
    await commitInFixture(fixtures, repo, 'more.md', 'more\n', 'Committed in a terminal')
    await window.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
    await expect(uncommittedRow()).toHaveCount(0)
    await expect(commitHeading()).toHaveText('Committed in a terminal')
    await expect(sidebar().getByRole('button', { name: /^e2e-outside-changes/ })).not.toHaveAccessibleName(/changed/)
  })

  test('marks the conflicted files of a merge left unfinished in a terminal', async () => {
    const repo = await createMergeRepository(fixtures, 'e2e-unfinished-merge')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByRole('option', { name: /Sessions last 30 minutes/ })).toBeVisible()
    await expect(uncommittedRow()).toHaveCount(0)

    await gitInFixture(fixtures, repo, 'merge', '--quiet', 'feature/login').catch(() => {})
    await window.keyboard.press('F5')
    await uncommittedRow().click()
    await expect(marks('session.ts')).toHaveText(['conflict'])
    await expect(fileRow('login.ts', staged())).toBeVisible()
    await expect(marks('login.ts', staged())).toHaveCount(0)
    await fileRow('session.ts').click()
    await expect(window.getByTestId('unified-diff')).toContainText('<<<<<<<')
  })
})
