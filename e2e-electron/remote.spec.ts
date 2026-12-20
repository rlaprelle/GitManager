import { rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  cloneOriginInFixture,
  commitInFixture,
  createRepositoryWithRemote,
  createScratchRepository,
  fixtureGit,
  gitInFixture,
  originOf,
} from '../electron/main/git/__tests__/fixtures'
import { branchRow, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: fetching, pulling and pushing, and what each branch tracks. The others, by area, are beside it;
// support/desktopApp.ts launches the app.

useDesktopApp()

test.describe('fetching, pulling and pushing', () => {
  let name: string
  let repo: string
  /** A colleague's clone of the same origin, who pushes the commits there is to fetch and pull. */
  let colleague: string
  let repositories = 0
  const headerButton = (label: string) => window.getByRole('banner').getByRole('button', { name: label, exact: true })
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const colleaguePushes = async (...files: string[]) => {
    for (const file of files) await commitInFixture(fixtures, colleague, file, `${file}\n`, `Colleague adds ${file}`)
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
  }

  test.beforeEach(async () => {
    name = `remote-e2e-${++repositories}`
    repo = await createRepositoryWithRemote(fixtures, name)
    colleague = await cloneOriginInFixture(fixtures, name)
  })

  test('Fetch brings in a colleague’s commit and shows the branch is behind', async () => {
    await rm(join(repo, '.git', 'FETCH_HEAD'))
    await launch([{ id: 'repo', path: repo }])
    await expect(window.locator('footer')).toContainText('Last fetch: never')
    await colleaguePushes('theirs.txt')

    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch updated')
    await expect(window.getByRole('banner')).toContainText('↓1 vs origin')
    await expect(window.locator('footer')).toContainText('Last fetch: just now')
    expect(await tipOf(repo, 'origin/main')).toBe(await tipOf(colleague, 'main'))
  })

  test('the list says how each repository stands with its remote, as of its last fetch', async () => {
    const alone = await createScratchRepository(fixtures, `${name}-alone`)
    await rm(join(repo, '.git', 'FETCH_HEAD'))
    await launch([
      { id: 'repo', path: repo },
      { id: 'alone', path: alone },
    ])
    const row = (path: string) => sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('button', { name: new RegExp(`^${basename(path)} on `) })
    await expect(row(repo)).toHaveAccessibleDescription(/Not fetched since it was cloned or added$/)
    await expect(row(repo).getByTestId('sync-mark')).toHaveCount(0)
    await expect(row(alone).getByTestId('sync-mark')).toHaveText('no remote')

    await colleaguePushes('theirs.txt')
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Add mine')
    await headerButton('Fetch').click()
    await expect(row(repo).getByTestId('sync-mark')).toHaveText('↑1 ↓1')
    await expect(row(repo)).toHaveAccessibleName(`${name} on main, 1 ahead, 1 behind`)
    await expect(row(repo)).toHaveAccessibleDescription(/1 commit ahead of origin\/main, 1 behind .*Last fetched \w{3} \d{1,2}, \d{4}, \d\d:\d\d$/)
  })

  test('each branch shows its tip’s short hash, and a fetch moves the remote branch’s hash', async () => {
    await launch([{ id: 'repo', path: repo }])
    const branchHash = (name: string) => branchRow(name).getByTestId('branch-hash')
    const tip = (await tipOf(repo, 'main')).slice(0, 7)
    await expect(branchHash('main')).toHaveText(tip)
    await expect(branchHash('origin/main')).toHaveText(tip)

    await colleaguePushes('theirs.txt')
    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch updated')
    await expect(branchHash('origin/main')).toHaveText((await tipOf(colleague, 'main')).slice(0, 7))
    await expect(branchHash('main')).toHaveText(tip)
  })

  test('says what each branch tracks: nothing though origin has its name, another branch, and one a colleague deleted', async () => {
    // feature/local was never made to track origin/feature/local. 'release' tracks a branch that isn't called release.
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--track', 'release', 'origin/main')
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--track', 'feature/remote', 'origin/feature/remote')
    await launch([{ id: 'repo', path: repo }])
    const tracking = (branch: string) => branchRow(branch).getByTestId('branch-tracking')

    await expect(tracking('feature/local')).toHaveText('not tracking origin/feature/local')
    await expect(branchRow('feature/local')).toHaveAccessibleName(
      'feature/local This branch isn’t tracking origin/feature/local, though it has the same name',
    )
    await expect(tracking('release')).toHaveText('tracks origin/main')
    await expect(tracking('feature/remote')).toHaveCount(0)
    await expect(tracking('main')).toHaveCount(0)

    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')
    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch removed')
    await expect(tracking('feature/remote')).toHaveText('remote deleted')
    await expect(tracking('feature/remote')).toHaveAttribute('data-kind', 'warning')

    // The header says the same of the checked-out branch, and names the branch it is compared with.
    const headerSync = window.getByTestId('header-sync')
    const checkOut = async (branch: string) => {
      await branchRow(branch).click()
      await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
      await expect(window.getByTestId('header-branch')).toHaveText(branch)
    }
    await checkOut('feature/remote')
    await expect(headerSync).toHaveText('origin/feature/remote was deleted')
    await checkOut('feature/local')
    await expect(headerSync).toHaveText('not tracking origin/feature/local')
    await commitInFixture(fixtures, repo, 'release.txt', 'release\n', 'Release work')
    await gitInFixture(fixtures, repo, 'branch', '--quiet', '--force', 'release', 'feature/local')
    await checkOut('release')
    await expect(headerSync).toHaveText('↑2 vs origin/main')
  })

  test('in a repository with no remote, no branch is marked and the header says nothing of tracking', async () => {
    const alone = await createScratchRepository(fixtures, `no-remote-e2e-${repositories}`)
    await gitInFixture(fixtures, alone, 'branch', '--quiet', 'topic')
    await launch([{ id: 'alone', path: alone }])
    await expect(sidebar().getByRole('button', { name: 'topic', exact: true })).toBeVisible()
    await expect(sidebar().getByTestId('branch-tracking')).toHaveCount(0)
    await expect(window.getByTestId('header-sync')).toHaveCount(0)
  })

  test('Pull fast-forwards the checked-out branch, and the new commits show', async () => {
    await launch([{ id: 'repo', path: repo }])
    await colleaguePushes('one.txt', 'two.txt')

    await headerButton('Pull').click()
    await expect(status()).toHaveText('Pulled 2 commits from origin/main')
    await expect(window.getByRole('option', { name: /Colleague adds two\.txt/ })).toBeVisible()
    await expect(window.getByRole('banner')).not.toContainText('vs origin')
    expect(await tipOf(repo, 'main')).toBe(await tipOf(colleague, 'main'))
  })

  test('when both sides have new commits, Pull changes nothing and offers the merge, which works', async () => {
    await gitInFixture(fixtures, repo, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, repo, 'config', 'user.email', 'grace@example.com')
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Mine')
    const mine = await tipOf(repo, 'main')
    await launch([{ id: 'repo', path: repo }])
    await colleaguePushes('theirs.txt')

    await headerButton('Pull').click()
    await expect(status()).toHaveText('main and origin/main both have new commits, so Pull can’t just move main forward')
    await expect(window.getByRole('banner')).toContainText('↑1 ↓1 vs origin')
    expect(await tipOf(repo, 'main')).toBe(mine)

    const dialog = window.getByRole('dialog', { name: 'Merge origin/main into main?' })
    await expect(dialog.getByTestId('merge-conflicts')).toHaveText('No conflicts.')
    await dialog.getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Merged origin/main into main (1 commit)')
    await expect(window.getByRole('option', { name: /Merge remote-tracking branch 'origin\/main'/ })).toBeVisible()
    expect(await fixtureGit(repo, 'log', '-1', '--format=%P').then((out) => out.trim())).toBe(`${mine} ${await tipOf(colleague, 'main')}`)
  })

  test('with a local branch named like a remote one, the Merge dialog says which is merged, and merges that one', async () => {
    // Someone made a local branch called origin/main and committed to it; origin's main is elsewhere.
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'origin/main')
    await commitInFixture(fixtures, repo, 'stray.txt', 'stray\n', 'Work on the stray branch')
    await gitInFixture(fixtures, repo, 'switch', '--quiet', 'main')
    await launch([{ id: 'repo', path: repo }])

    await headerButton('Merge…').click()
    const dialog = window.getByRole('dialog', { name: 'Merge into main' })
    const sharedNameNote = dialog.getByTestId('merge-shared-name')
    await dialog.getByLabel('Branch to merge').selectOption('feature/local')
    await expect(dialog.getByTestId('merge-effect')).toContainText('feature/local has 1 commit that main doesn’t.')
    await expect(sharedNameNote).toBeHidden()

    await dialog.getByLabel('Branch to merge').selectOption('origin/main')
    await expect(sharedNameNote).toHaveText(
      'origin/main is the name of a local branch and of a remote one. This merges the local branch. To merge the remote one, rename or delete the local branch first.',
    )
    await expect(dialog.getByTestId('merge-effect')).toHaveText(
      'origin/main has 1 commit that main doesn’t. main moves forward to origin/main; no merge commit.',
    )
    await dialog.getByRole('button', { name: 'Merge', exact: true }).click()
    await expect(status()).toHaveText('Moved main forward to origin/main (1 commit)')
    expect(await tipOf(repo, 'main')).toBe(await tipOf(repo, 'refs/heads/origin/main'))
    expect(await tipOf(repo, 'main')).not.toBe(await tipOf(repo, 'refs/remotes/origin/main'))
  })

  test('Push sends the branch’s commits, and the branch is level with origin again', async () => {
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Mine')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByRole('banner')).toContainText('↑1 vs origin')

    await headerButton('Push').click()
    await expect(status()).toHaveText('Pushed 1 commit to origin/main')
    await expect(window.getByRole('banner')).not.toContainText('vs origin')
    expect(await tipOf(originOf(fixtures, name), 'main')).toBe(await tipOf(repo, 'main'))
  })

  test('Push refuses when origin has commits the branch lacks, and origin keeps them', async () => {
    await commitInFixture(fixtures, repo, 'mine.txt', 'mine\n', 'Mine')
    await launch([{ id: 'repo', path: repo }])
    await colleaguePushes('theirs.txt')

    await headerButton('Push').click()
    await expect(status()).toHaveText('Failed: origin/main has commits that main doesn’t have. Pull them first, then push again.')
    await expect(window.getByTestId('toasts').getByRole('alert').getByRole('paragraph')).toHaveText(
      'Failed: origin/main has commits that main doesn’t have. Pull them first, then push again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'main')).toBe(await tipOf(colleague, 'main'))
  })

  /** Focuses a header button and presses it from the keyboard, which reaches one that is marked unavailable too. */
  const pressFromKeyboard = async (label: string) => {
    await headerButton(label).focus()
    await expect(headerButton(label)).toBeFocused()
    await window.keyboard.press('Enter')
  }
  const expectUnavailable = async (label: string, reason: string) => {
    await expect(headerButton(label)).toHaveAttribute('aria-disabled', 'true')
    await expect(headerButton(label)).toHaveAccessibleDescription(reason)
  }

  test('on a new branch Pull says there is nothing to pull, and Push creates the branch on origin, which it then tracks', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'feature/fresh')
    await commitInFixture(fixtures, repo, 'fresh.txt', 'fresh\n', 'Fresh work')
    await launch([{ id: 'repo', path: repo }])

    await expectUnavailable('Pull', 'feature/fresh is local only, so there is nothing to pull')
    await pressFromKeyboard('Pull')
    await expect(status()).toHaveText('feature/fresh is local only, so there is nothing to pull')
    await expect(window.getByTestId('toasts').getByRole('alert')).toHaveCount(0)

    await expect(headerButton('Push')).toHaveAccessibleDescription('Push will create origin/feature/fresh and track it')
    await headerButton('Push').click()
    await expect(status()).toHaveText('Pushed feature/fresh to origin as a new branch; it now tracks origin/feature/fresh')
    await expect(sidebar().getByRole('button', { name: 'origin/feature/fresh', exact: true })).toBeVisible()
    expect((await fixtureGit(repo, 'rev-parse', '--abbrev-ref', 'feature/fresh@{upstream}')).trim()).toBe('origin/feature/fresh')
    await expect(headerButton('Pull')).toBeEnabled()
    await expect(headerButton('Push')).toHaveAccessibleDescription('')
  })

  test('with no remote, Fetch, Pull and Push are all unavailable, and pressing one says why', async () => {
    const alone = await createScratchRepository(fixtures, `nowhere-e2e-${repositories}`)
    await launch([{ id: 'alone', path: alone }])
    for (const label of ['Fetch', 'Pull', 'Push']) await expectUnavailable(label, 'This repository has no remote')

    await pressFromKeyboard('Fetch')
    await expect(status()).toHaveText('This repository has no remote')
    await expect(window.getByTestId('toasts').getByRole('alert')).toHaveCount(0)
  })

  test('with a detached HEAD, Pull and Push say that no branch is checked out, and Fetch still runs', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--detach')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByTestId('header-branch')).toHaveText('detached HEAD')
    for (const label of ['Pull', 'Push']) await expectUnavailable(label, 'No branch is checked out')

    await pressFromKeyboard('Push')
    await expect(status()).toHaveText('No branch is checked out')
    await expect(headerButton('Fetch')).toBeEnabled()
    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: everything was up to date')
  })

  test('with several remotes and none called origin, a new branch has nowhere to be pushed, and Push says so', async () => {
    await gitInFixture(fixtures, repo, 'remote', 'rename', 'origin', 'upstream')
    await gitInFixture(fixtures, repo, 'remote', 'add', 'backup', originOf(fixtures, name))
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'feature/fresh')
    await launch([{ id: 'repo', path: repo }])

    await expectUnavailable('Push', 'No remote is called origin, so there is nowhere to push it')
    await expectUnavailable('Pull', 'feature/fresh is local only, so there is nothing to pull')
    await pressFromKeyboard('Push')
    await expect(status()).toHaveText('No remote is called origin, so there is nowhere to push it')
    await expect(headerButton('Fetch')).toBeEnabled()
  })

  test('once its remote branch is deleted, Pull says so and Push offers to create it again', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--track', '-c', 'feature/remote', 'origin/feature/remote')
    await launch([{ id: 'repo', path: repo }])
    await expect(headerButton('Pull')).toBeEnabled()
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')

    await headerButton('Fetch').click()
    await expect(status()).toHaveText('Fetched: 1 branch removed')
    await expectUnavailable('Pull', 'origin/feature/remote was deleted')
    await expect(headerButton('Push')).toHaveAccessibleDescription('Push will create origin/feature/remote again')
    await headerButton('Push').click()
    await expect(status()).toHaveText('Pushed feature/remote, creating origin/feature/remote again')
    await expect(headerButton('Pull')).toBeEnabled()
  })
})
