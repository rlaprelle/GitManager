import { expect, test } from '@playwright/test'
import { createMergeRepository, createRepositoryWithRemote, createStagingRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { unfinishedCommitReason } from '../src/lib/commit'
import { commitHeading, diffViewer, fixtures, launch, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: amending the last commit, part of the uncommitted area.

useDesktopApp()

test.describe('amending the last commit', () => {
  const summary = () => window.getByRole('textbox', { name: 'Commit summary' })
  const commitButton = () => diffViewer().getByTestId('commit-button')
  const amendToggle = () => diffViewer().getByRole('checkbox', { name: 'Amend last commit' })
  const header = () => window.locator('header')
  const lastCommit = (repo: string) => gitInFixture(fixtures, repo, 'log', '-1', '--format=%H %P%n%B')

  test('the checkbox amends the last commit in git with what is staged, and gives back the draft set aside', async () => {
    const repo = await createStagingRepository(fixtures, 'e2e-amend-staged', { identity: true })
    const [before, parent] = (await lastCommit(repo)).split('\n')[0]!.split(' ')
    await launch([{ id: 'amend', path: repo }])
    await expect(commitButton()).toHaveText('Commit 2 files to main')

    await summary().fill('Half written')
    await amendToggle().check()
    await expect(status()).toHaveText(`Amending ${before!.slice(0, 7)}: its message is in the box`)
    await expect(summary()).toHaveValue('Add the files')
    await expect(commitButton()).toHaveText(`Amend ${before!.slice(0, 7)}`)

    await summary().fill('Add the files, and stage some')
    await commitButton().click()
    await expect(status()).toHaveText(new RegExp(`^Amended ${before!.slice(0, 7)} on main, now [0-9a-f]{7}: Add the files, and stage some$`))
    // The amended commit replaces the last one: same parent, the new message, and what was staged in it.
    const [after, afterParent] = (await lastCommit(repo)).split('\n')[0]!.split(' ')
    expect(after).not.toBe(before)
    expect(afterParent).toBe(parent)
    expect((await lastCommit(repo)).split('\n').slice(1).join('\n')).toBe('Add the files, and stage some\n\n')
    expect(await gitInFixture(fixtures, repo, 'diff', '--cached', '--name-only')).toBe('')
    expect(await gitInFixture(fixtures, repo, 'show', '--format=', '--name-only', 'HEAD')).toContain('staged.txt')
    await expect(amendToggle()).not.toBeChecked()
    await expect(summary()).toHaveValue('Half written')
  })

  test('Amend… on a pushed last commit, with nothing changed, warns of the force push and rewords it', async () => {
    const repo = await createRepositoryWithRemote(fixtures, 'e2e-amend-pushed')
    await gitInFixture(fixtures, repo, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, repo, 'config', 'user.email', 'grace@example.com')
    const before = (await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')).trim().slice(0, 7)
    await launch([{ id: 'pushed', path: repo }])
    // The newest commit is a feature branch's (which one depends on the clock): Amend… is offered only on the
    // checked-out branch's last commit.
    await expect(commitHeading()).toHaveText(/^Work (locally|someone pushed)$/)
    await expect(diffViewer().getByTestId('amend-commit')).toHaveCount(0)
    await window.getByRole('listbox', { name: 'Commits' }).getByRole('option', { name: /Start/ }).click()
    await expect(commitHeading()).toHaveText('Start')

    await diffViewer().getByTestId('amend-commit').click()
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
    await expect(diffViewer()).toContainText('Nothing has changed since the last commit')
    await expect(amendToggle()).toBeChecked()
    await expect(summary()).toHaveValue('Start')
    await expect(diffViewer().getByTestId('amend-note')).toHaveText('Nothing is staged, so amending changes only the message')
    // origin has main's commit on three branches; the one main tracks is named.
    await expect(diffViewer().getByTestId('amend-warning')).toHaveText(
      `origin/main (and 2 other remote branches) already has ${before}. Once it is amended, pushing main needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal`,
    )

    await summary().fill('Begin the project')
    await commitButton().click()
    await expect(status()).toHaveText(new RegExp(`^Amended ${before} on main, now [0-9a-f]{7}: Begin the project$`))
    await expect(window.getByTestId('uncommitted-row')).toHaveCount(0)
    await expect(commitHeading()).toHaveText('Begin the project')
    expect(await gitInFixture(fixtures, repo, 'rev-list', '--left-right', '--count', 'main...origin/main')).toBe('1\t1\n')
    await expect(header().getByRole('button', { name: 'Push' })).toHaveAttribute(
      'title',
      'main and origin/main have diverged, so a plain push will be refused. If that is from amending a pushed commit, the push needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal',
    )
    // Pressed anyway, origin refuses it, and the app says so in the same words rather than sending the user to Pull.
    const originTip = await gitInFixture(fixtures, repo, 'ls-remote', 'origin', 'refs/heads/main')
    await header().getByRole('button', { name: 'Push' }).click()
    await expect(status()).toHaveText(
      'Failed: main and origin/main have diverged, so the push was refused. If that is from amending a pushed commit, the push needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal; otherwise pull origin/main’s commits first, then push again.',
    )
    expect(await gitInFixture(fixtures, repo, 'ls-remote', 'origin', 'refs/heads/main')).toBe(originTip)
    expect(await gitInFixture(fixtures, repo, 'rev-list', '--left-right', '--count', 'main...origin/main')).toBe('1\t1\n')
  })

  test('can’t be used while a merge started in a terminal is unfinished, and both the box and Amend… say why', async () => {
    const repo = await createMergeRepository(fixtures, 'e2e-amend-unfinished')
    await gitInFixture(fixtures, repo, 'merge', '--quiet', 'feature/login').catch(() => {})
    const before = await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')
    const reason = unfinishedCommitReason('merge')
    await launch([{ id: 'unfinished', path: repo }])

    // The conflicted merge's changes open first: the box is there, with Amend last commit held back.
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'true')
    await expect(amendToggle()).toHaveAttribute('aria-disabled', 'true')
    await expect(amendToggle()).toHaveAttribute('title', reason)
    await amendToggle().focus()
    await window.keyboard.press('Space')
    await expect(status()).toHaveText(reason)
    await expect(amendToggle()).not.toBeChecked()

    // The checked-out branch's last commit offers Amend…, held back for the same reason.
    await window.getByRole('listbox', { name: 'Commits' }).getByRole('option', { name: /Sessions last 30 minutes/ }).click()
    await expect(commitHeading()).toHaveText('Sessions last 30 minutes')
    const amendCommit = diffViewer().getByTestId('amend-commit')
    await expect(amendCommit).toHaveAttribute('aria-disabled', 'true')
    await expect(amendCommit).toHaveAttribute('title', reason)
    await amendCommit.focus()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText(reason)
    await expect(window.getByTestId('uncommitted-row')).toHaveAttribute('aria-selected', 'false')
    expect(await gitInFixture(fixtures, repo, 'rev-parse', 'HEAD')).toBe(before)
  })
})
