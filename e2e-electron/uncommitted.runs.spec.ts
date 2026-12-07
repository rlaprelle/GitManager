import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { diffViewer, fixtures, launch, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: staging and unstaging one block of a file's changes at a time, part of the uncommitted area.

useDesktopApp()

test.describe('staging part of a file', () => {
  const staged = () => window.getByRole('listbox', { name: 'Staged files' })
  const notStaged = () => window.getByRole('listbox', { name: 'Files not staged' })
  const runsRow = (group: ReturnType<typeof staged>) => group.getByRole('option', { name: /^\S runs\.txt(\s|$)/ })
  const runButtons = () => diffViewer().getByTestId('run-toggle')
  const text = (lines: string[]) => lines.map((line) => `${line}\n`).join('')

  /** runs.txt, committed with 20 numbered lines, then changed in three blocks: lines 3 and 5 in one hunk, 18 in another. */
  async function repositoryWithRuns(name: string): Promise<string> {
    const repo = await createScratchRepository(fixtures, name)
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
    await commitInFixture(fixtures, repo, 'runs.txt', text(lines), 'Number the lines')
    const changed = lines.flatMap((line, i) => (i === 2 ? ['line three'] : i === 4 ? ['line five', 'and a half'] : i === 17 ? [] : [line]))
    await writeFile(join(repo, 'runs.txt'), text(changed))
    return repo
  }

  test('stages one block in git from the git diff, and unstages it again from the simple diff', async () => {
    const repo = await repositoryWithRuns('e2e-runs')
    await launch([{ id: 'runs', path: repo }])
    await expect(runsRow(notStaged())).toHaveAttribute('aria-selected', 'true')
    await expect(runButtons()).toHaveText(['Stage', 'Stage', 'Stage'])

    await diffViewer().getByRole('button', { name: 'Stage the block at line 5' }).click()
    await expect(status()).toHaveText('Staged a block of runs.txt')
    await expect(runsRow(notStaged())).toHaveAttribute('aria-selected', 'true')
    await expect(runsRow(staged())).toContainText('partly staged')
    await expect(runButtons()).toHaveCount(2)
    // Git has staged that block and nothing else: the other two are still only in the working tree.
    const cached = await gitInFixture(fixtures, repo, 'diff', '--cached', '--', 'runs.txt')
    expect(cached.split('\n').filter((line) => /^[-+][^-+]/.test(line))).toEqual(['-line 5', '+line five', '+and a half'])
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('MM runs.txt\n')

    await runsRow(staged()).click()
    await diffViewer().getByRole('button', { name: 'Simple diff' }).click()
    await expect(runButtons()).toHaveText(['Unstage'])
    await diffViewer().getByRole('button', { name: 'Unstage the block at line 5' }).click()
    await expect(status()).toHaveText('Unstaged a block of runs.txt')
    await expect(staged()).toHaveCount(0)
    await expect(runsRow(notStaged())).toHaveAttribute('aria-selected', 'true')
    expect(await gitInFixture(fixtures, repo, 'diff', '--cached')).toBe('')
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe(' M runs.txt\n')
  })

  test('refuses a block whose file changed since its diff was shown, staging nothing', async () => {
    const repo = await repositoryWithRuns('e2e-runs-changed')
    await launch([{ id: 'runs', path: repo }])
    await expect(runButtons()).toHaveCount(3)
    // Changed outside the app after the diff was read: the hunk the button names isn't git's any more.
    await writeFile(join(repo, 'runs.txt'), text(['line one', ...Array.from({ length: 19 }, (_, i) => `line ${i + 2}`)]))

    await diffViewer().getByRole('button', { name: 'Stage the block at line 5' }).click()
    await expect(status()).toHaveText('Failed: runs.txt has changed since its diff was shown: look at it again')
    expect(await gitInFixture(fixtures, repo, 'diff', '--cached')).toBe('')
    // The changes are read again: the diff on screen is the file as it is now.
    await expect(runButtons()).toHaveCount(1)
    await expect(runButtons()).toHaveAccessibleName('Stage the block at line 1')
  })
})
