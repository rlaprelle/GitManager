import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, createStagingRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { app, commitHeading, diffViewer, fixtures, launch, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: staging the uncommitted changes and committing them, part of the uncommitted area.

useDesktopApp()

test.describe('staging and committing', () => {
  const staged = () => window.getByRole('listbox', { name: 'Staged files' })
  const notStaged = () => window.getByRole('listbox', { name: 'Files not staged' })
  /** A file's row in a group, by its whole name: the row's accessible name is its status letter, its name, then the rest. */
  const fileRow = (group: ReturnType<typeof staged>, name: string) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return group.getByRole('option', { name: new RegExp(`^\\S ${escaped}(\\s|$)`) })
  }
  const summary = () => window.getByRole('textbox', { name: 'Commit summary' })
  const commitButton = () => diffViewer().getByTestId('commit-button')
  const stagedInGit = async (repo: string) => (await gitInFixture(fixtures, repo, 'diff', '--cached', '--name-only')).split('\n').filter(Boolean)

  test('stages and unstages in git, then commits what is staged with the message written', async () => {
    const repo = await createStagingRepository(fixtures, 'e2e-staging', { identity: true })
    await launch([{ id: 'staging', path: repo }])
    await expect(commitButton()).toHaveText('Commit 2 files to main')
    await expect(diffViewer().getByRole('heading', { level: 3 })).toHaveText(['Staged · 2', 'Not staged · 4'])

    const changed = fileRow(notStaged(), 'changed.txt')
    await changed.hover()
    await changed.getByTestId('stage-toggle').click()
    await expect(status()).toHaveText('Staged changed.txt')
    await expect(fileRow(staged(), 'changed.txt')).toBeVisible()
    expect(await stagedInGit(repo)).toEqual(['changed.txt', 'partly.txt', 'staged.txt'])

    // The status says so before the operation is over, and until then Enter does nothing, as the buttons show.
    await expect(diffViewer().getByRole('button', { name: 'Stage all', exact: true })).toBeEnabled()
    await fileRow(staged(), 'staged.txt').click()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('Unstaged staged.txt')
    await expect(fileRow(notStaged(), 'staged.txt')).toBeVisible()
    // The selection, and the focus, stay in Staged: on the row that took its place, the last one now.
    await expect(fileRow(staged(), 'partly.txt')).toBeFocused()
    expect(await stagedInGit(repo)).toEqual(['changed.txt', 'partly.txt'])

    // An untracked folder is staged whole: its files are then listed one by one.
    await diffViewer().getByRole('button', { name: 'Stage all', exact: true }).click()
    await expect(notStaged()).toHaveCount(0)
    await expect(fileRow(staged(), 'one.txt')).toBeVisible()
    expect(await stagedInGit(repo)).toEqual(['build/one.txt', 'build/two.txt', 'changed.txt', 'new.txt', 'partly.txt', 'staged.txt'])

    await summary().fill('Stage and commit from the app')
    await diffViewer().getByRole('button', { name: 'Description' }).click()
    await window.getByRole('textbox', { name: 'Commit description' }).fill('Every file, the folder too.')
    await commitButton().click()
    await expect(status()).toHaveText(/^Committed [0-9a-f]{7} to main: Stage and commit from the app$/)
    // Nothing is left uncommitted: the new commit opens.
    await expect(commitHeading()).toHaveText('Stage and commit from the app')
    expect(await gitInFixture(fixtures, repo, 'log', '-1', '--format=%an%n%B')).toBe('Grace Hopper\nStage and commit from the app\n\nEvery file, the folder too.\n\n')
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
  })

  test('staging the last conflicted file of a stash pop that stopped makes Commit available', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-stash-conflict')
    await gitInFixture(fixtures, repo, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, repo, 'config', 'user.email', 'grace@example.com')
    await writeFile(join(repo, 'README.md'), '# stashed\n')
    await gitInFixture(fixtures, repo, 'stash', '--quiet')
    await commitInFixture(fixtures, repo, 'README.md', '# committed\n', 'Change the README')
    // The stashed edit and the commit both change README's one line: the pop stops, README conflicted.
    await gitInFixture(fixtures, repo, 'stash', 'pop', '--quiet').catch(() => {})
    await writeFile(join(repo, 'README.md'), '# resolved\n')
    await launch([{ id: 'stash', path: repo }])

    await summary().fill('Keep the stashed README')
    await expect(commitButton()).toHaveAttribute('aria-disabled', 'true')
    await expect(commitButton()).toHaveAttribute('title', /^Unresolved conflicts/)

    await fileRow(notStaged(), 'README.md').click()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('Staged README.md')
    await expect(commitButton()).not.toHaveAttribute('aria-disabled')
    await commitButton().click()
    await expect(status()).toHaveText(/^Committed [0-9a-f]{7} to main: Keep the stashed README$/)
    expect(await gitInFixture(fixtures, repo, 'show', 'HEAD:README.md')).toBe('# resolved\n')
  })

  test('a hook that refuses the commit is named, with what it said, and the message stays', async () => {
    const repo = await createStagingRepository(fixtures, 'e2e-refusing-hook', { identity: true })
    const hook = ['#!/bin/sh', 'echo "lint: checking 3 files"', 'echo "partly.txt:3 trailing words" >&2', 'exit 1', ''].join('\n')
    await writeFile(join(repo, '.git', 'hooks', 'pre-commit'), hook, { mode: 0o755 })
    const before = await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')
    await launch([{ id: 'hook', path: repo }])
    // Until the staged files are read, Commit refuses with "Nothing is staged" rather than running the hook.
    await expect(commitButton()).toHaveText('Commit 2 files to main')

    await summary().fill('Never committed')
    await summary().press('Control+Enter')
    const failure = diffViewer().getByTestId('commit-failure')
    await expect(failure).toContainText('The pre-commit hook refused the commit:')
    await expect(failure).toContainText('partly.txt:3 trailing words')
    await expect(status()).toHaveText(/^Failed: The pre-commit hook refused the commit:/)
    await expect(summary()).toHaveValue('Never committed')
    expect(await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')).toBe(before)

    await failure.getByRole('button', { name: 'Dismiss' }).click()
    await expect(failure).toHaveCount(0)
  })

  test('at the smallest window, a long refusal scrolls to its last line, with Dismiss in view', async () => {
    const repo = await createStagingRepository(fixtures, 'e2e-long-refusal', { identity: true })
    // More lines than the refusal keeps: it keeps the last, where a hook's verdict is.
    const hook = ['#!/bin/sh', 'i=1', 'while [ $i -le 30 ]; do echo "check $i failed" >&2; i=$((i+1)); done', 'exit 1', ''].join('\n')
    await writeFile(join(repo, '.git', 'hooks', 'pre-commit'), hook, { mode: 0o755 })
    await launch([{ id: 'long', path: repo }])
    await expect(commitButton()).toHaveText('Commit 2 files to main')
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1024, 640))
    await expect.poll(() => window.evaluate(() => globalThis.innerWidth)).toBe(1024)

    await summary().fill('Never committed')
    await diffViewer().getByRole('button', { name: 'Description' }).click()
    await summary().press('Control+Enter')
    const failure = diffViewer().getByTestId('commit-failure')
    await expect(failure).toContainText('check 30 failed')
    await expect(failure.getByRole('button', { name: 'Dismiss' })).toBeInViewport({ ratio: 1 })
    // The text is wholly inside what is on screen, and scrolled to its end shows the last line there.
    const text = failure.locator('p')
    await expect(text).toBeInViewport({ ratio: 1 })
    const lastLine = await text.evaluate((element) => {
      element.scrollTop = element.scrollHeight
      const range = document.createRange()
      const node = element.firstChild!
      range.setStart(node, node.textContent!.lastIndexOf('check 30 failed'))
      range.setEnd(node, node.textContent!.length)
      const line = range.getBoundingClientRect()
      const box = element.getBoundingClientRect()
      return { inside: line.top >= box.top && line.bottom <= box.bottom + 0.5, onScreen: line.bottom <= globalThis.innerHeight }
    })
    expect(lastLine).toEqual({ inside: true, onScreen: true })
  })

  test('asks who is committing when git doesn’t know, and saves the answer in the global config', async () => {
    const repo = await createStagingRepository(fixtures, 'e2e-no-identity', { identity: false })
    // A global config of this test's own, since the app writes to it.
    const globalConfig = join(fixtures.root, 'identity-test.gitconfig')
    await writeFile(globalConfig, '')
    await launch([{ id: 'identity', path: repo }], { GIT_CONFIG_GLOBAL: globalConfig })

    await summary().fill('Committed by someone new')
    await commitButton().click()
    const dialog = window.getByRole('dialog', { name: 'Who is committing?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('saved in your global git config')
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Ada Lovelace')
    await dialog.getByRole('textbox', { name: 'Email' }).fill('ada@example.com')
    await dialog.getByRole('button', { name: 'Save and commit' }).click()

    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText(/^Committed [0-9a-f]{7} to main: Committed by someone new$/)
    expect(await gitInFixture(fixtures, repo, 'log', '-1', '--format=%an <%ae>')).toBe('Ada Lovelace <ada@example.com>\n')
    const saved = await readFile(globalConfig, 'utf8')
    expect(saved).toContain('name = Ada Lovelace')
    expect(saved).toContain('email = ada@example.com')
  })
})
