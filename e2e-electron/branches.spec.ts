import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createRepositoryWithRemote, fixtureGit, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import {
  branchRow,
  commitHash,
  commitHeading,
  diffHeading,
  fixtures,
  launch,
  sidebar,
  status,
  useDesktopApp,
  window,
} from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: checking out and creating branches. The others, by area, are beside it; support/desktopApp.ts
// launches the app.

useDesktopApp()

test.describe('checking out branches', () => {
  let repo: string
  let repositories = 0
  const checkoutButton = () => sidebar().getByRole('button', { name: 'Checkout', exact: true })
  const headInGit = async () => (await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).trim()

  test.beforeEach(async () => {
    repo = await createRepositoryWithRemote(fixtures, `checkout-e2e-${++repositories}`)
  })

  test('switches to a local branch', async () => {
    await launch([{ id: 'repo', path: repo }])
    await branchRow('feature/local').click()
    await checkoutButton().click()
    await expect(status()).toHaveText('Switched to feature/local')
    await expect(window.getByTestId('header-branch')).toHaveText('feature/local')
    await expect(sidebar().getByRole('button', { name: /^feature\/local\s*HEAD/ })).toBeVisible()
    expect(await headInGit()).toBe('feature/local')
  })

  test('the arrow keys select a real repository’s branches, local then remote, and Checkout is a key away', async () => {
    await launch([{ id: 'repo', path: repo }])
    await expect(commitHeading()).toBeVisible()
    await sidebar().getByRole('button', { name: /^main\s*HEAD/ }).focus()

    await window.keyboard.press('Home')
    await expect(branchRow('feature/local')).toBeFocused()
    await expect(branchRow('feature/local')).toHaveAttribute('aria-pressed', 'true')
    const tip = (await fixtureGit(repo, 'rev-parse', '--short=7', 'feature/local')).trim()
    await expect(status()).toHaveText(`Selected feature/local (tip ${tip})`)
    await expect(commitHash()).toHaveText(new RegExp(`^${tip}`))

    // The end of the list is a remote branch: the keys run from Local into Remote.
    await window.keyboard.press('End')
    await expect(sidebar().getByRole('grid', { name: 'Remote branches' }).locator('button:focus')).toHaveAttribute('aria-pressed', 'true')
    await expect(status()).toHaveText(/^Selected origin\//)

    await window.keyboard.press('Home')
    await window.keyboard.press('ArrowRight')
    await expect(checkoutButton()).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('Switched to feature/local')
    expect(await headInGit()).toBe('feature/local')
  })

  test('finds a branch with the keyboard alone, selecting it, and Checkout is still a step of its own', async () => {
    await launch([{ id: 'repo', path: repo }])
    await expect(commitHeading()).toBeVisible()
    const box = sidebar().getByRole('textbox', { name: 'Find a branch' })
    await expect(box).toHaveCount(0)
    await window.keyboard.press('Control+b')
    await expect(box).toBeFocused()
    await window.keyboard.type('LOCAL feat')
    await expect(branchRow('main')).toHaveCount(0)
    await expect(sidebar().getByRole('button', { name: 'origin/feature/remote', exact: true })).toHaveCount(0)
    await window.keyboard.press('ArrowDown')
    await expect(branchRow('feature/local')).toBeFocused()
    await window.keyboard.press('Control+b')
    await expect(box).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(box).toHaveCount(0)
    await expect(branchRow('feature/local')).toBeFocused()
    await expect(branchRow('feature/local')).toHaveAttribute('aria-pressed', 'true')
    await expect(branchRow('main')).toBeVisible()
    expect(await headInGit()).toBe('main')

    await window.keyboard.press('ArrowRight')
    await expect(checkoutButton()).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('Switched to feature/local')
    expect(await headInGit()).toBe('feature/local')
  })

  test('checks out a remote branch as a new local branch that tracks it', async () => {
    await launch([{ id: 'repo', path: repo }])
    await sidebar().getByRole('button', { name: 'origin/feature/remote', exact: true }).click()
    await checkoutButton().click()
    await expect(status()).toHaveText('Switched to a new branch feature/remote, tracking origin/feature/remote')
    await expect(window.getByTestId('header-branch')).toHaveText('feature/remote')
    await expect(sidebar().getByRole('button', { name: /^feature\/remote\s*HEAD/ })).toBeVisible()
    expect((await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/remote@{upstream}')).trim()).toBe('origin/feature/remote')
  })

  test('tracks a remote branch the clone’s Fetch skipped, adding it to what Fetch updates (#166)', async () => {
    // As a --single-branch clone, or one narrowed with `git remote set-branches`, is set up.
    await gitInFixture(fixtures, repo, 'config', '--replace-all', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main')
    await launch([{ id: 'repo', path: repo }])
    await sidebar().getByRole('button', { name: 'origin/feature/remote', exact: true }).click()
    await checkoutButton().click()
    await expect(status()).toHaveText(
      'Switched to a new branch feature/remote, tracking origin/feature/remote (now added to what Fetch updates, so it may be out of date until you fetch)',
    )
    await expect(window.getByTestId('header-branch')).toHaveText('feature/remote')
    expect((await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/remote@{upstream}')).trim()).toBe('origin/feature/remote')
    expect((await fixtureGit(repo, 'config', '--get-all', 'remote.origin.fetch')).trim().split('\n')).toEqual([
      '+refs/heads/main:refs/remotes/origin/main',
      '+refs/heads/feature/remote:refs/remotes/origin/feature/remote',
    ])
  })

  test('a branch another worktree has checked out says which folder has it when Checkout or Delete is pressed', async () => {
    const worktree = `${repo}-worktree`
    await gitInFixture(fixtures, repo, 'worktree', 'add', '--quiet', worktree, 'feature/local')
    await launch([{ id: 'repo', path: repo }])
    await branchRow('feature/local').click()
    // aria-disabled, so it is pressed with the keyboard, which can reach it.
    await sidebar().getByRole('button', { name: 'Delete feature/local' }).focus()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText(`feature/local is checked out in ${worktree}: check out another branch there to delete it, or run “git worktree prune” if that folder has gone`)
    await checkoutButton().focus()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText(`feature/local is checked out in ${worktree}, and a branch can be checked out in only one folder at a time`)
    expect(await headInGit()).not.toBe('feature/local')
    expect(await gitInFixture(fixtures, repo, 'branch', '--list', 'feature/local')).toContain('feature/local')
  })

  test('asks before leaving a detached HEAD’s commits behind; Esc keeps them, Switch anyway leaves', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--detach', 'main')
    await commitInFixture(fixtures, repo, 'a.txt', 'a\n', 'Detached one')
    await commitInFixture(fixtures, repo, 'b.txt', 'b\n', 'Detached two')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByTestId('header-branch')).toHaveText('detached HEAD')

    await sidebar().getByRole('button', { name: 'main', exact: true }).click()
    await checkoutButton().click()
    const dialog = window.getByRole('dialog', { name: 'Leave 2 commits behind?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('After switching to main')
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()

    await window.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Checkout cancelled; nothing changed')
    expect(await headInGit()).toBe('HEAD')

    await checkoutButton().click()
    await dialog.getByRole('button', { name: 'Switch anyway' }).click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect(await headInGit()).toBe('main')
  })
})

test.describe('creating branches', () => {
  let repo: string
  let repositories = 0
  const dialog = () => window.getByRole('dialog', { name: 'New branch' })
  const headInGit = async () => (await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).trim()
  const tipInGit = async (ref: string) => (await fixtureGit(repo, 'rev-parse', ref)).trim()

  test.beforeEach(async () => {
    repo = await createRepositoryWithRemote(fixtures, `new-branch-e2e-${++repositories}`)
  })

  async function openDialog(): Promise<void> {
    await expect(diffHeading()).toBeVisible()
    await sidebar().getByRole('button', { name: 'New branch…' }).click()
    await expect(dialog()).toBeVisible()
  }

  test('creates a branch from a remote branch and switches to it, tracking nothing', async () => {
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByLabel('Branch to start from').selectOption({ label: 'origin/feature/remote' })
    await dialog().getByLabel('Branch name').fill('feature/next')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog()).toBeHidden()
    await expect(status()).toHaveText('Switched to a new branch feature/next, from origin/feature/remote')
    await expect(window.getByTestId('header-branch')).toHaveText('feature/next')
    await expect(sidebar().getByRole('button', { name: /^feature\/next\s*HEAD/ })).toHaveAttribute('aria-pressed', 'true')
    expect(await headInGit()).toBe('feature/next')
    expect(await tipInGit('refs/heads/feature/next')).toBe(await tipInGit('refs/remotes/origin/feature/remote'))
    await expect(fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/next@{upstream}')).rejects.toThrow()
  })

  test('creates a branch at an older commit without switching', async () => {
    const first = (await fixtureGit(repo, 'rev-list', '--max-parents=0', 'HEAD')).trim()
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByRole('radio', { name: 'Commit' }).check()
    await dialog().getByLabel('Commit to start from').selectOption(first)
    await dialog().getByRole('checkbox', { name: 'Check out the new branch' }).uncheck()
    await dialog().getByLabel('Branch name').fill('from-the-start')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(status()).toHaveText(`Created from-the-start from ${first.slice(0, 7)}`)
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    await expect(commitHash()).toHaveText(new RegExp(`^${first.slice(0, 7)}`))
    expect(await tipInGit('refs/heads/from-the-start')).toBe(first)
    expect(await headInGit()).toBe('main')
  })

  test('a switch git refuses keeps the dialog open with the reason, and creates nothing', async () => {
    await commitInFixture(fixtures, repo, 'shared.txt', 'on main\n', 'Add shared on main')
    await writeFile(join(repo, 'shared.txt'), 'edited\n')
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByLabel('Branch to start from').selectOption({ label: 'feature/local' })
    await dialog().getByLabel('Branch name').fill('topic')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog().getByRole('alert')).toHaveText(
      'your changes to shared.txt would be overwritten by switching to topic. Commit or stash them first.',
    )
    await expect(fixtureGit(repo, 'rev-parse', '--verify', 'refs/heads/topic')).rejects.toThrow()
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog()).toBeHidden()
    expect(await headInGit()).toBe('main')
  })

  test('a failing post-checkout hook doesn’t make a branch that was created look as if it wasn’t', async () => {
    // Git's switch exits with this hook's status, although by then the branch exists and is checked out.
    await mkdir(join(repo, '.git', 'hooks'), { recursive: true })
    await writeFile(join(repo, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\necho "lint: command not found" >&2\nexit 1\n', { mode: 0o755 })
    await launch([{ id: 'repo', path: repo }])
    await openDialog()
    await dialog().getByLabel('Branch name').fill('topic')
    await dialog().getByRole('button', { name: 'Create branch' }).click()

    await expect(dialog()).toBeHidden()
    await expect(status()).toHaveText(
      'Switched to a new branch topic, from main; the repository’s post-checkout hook failed: lint: command not found',
    )
    await expect(window.getByTestId('header-branch')).toHaveText('topic')
    expect(await headInGit()).toBe('topic')
  })
})
