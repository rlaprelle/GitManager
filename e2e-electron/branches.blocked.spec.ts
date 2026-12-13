import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { branchRow, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: switching branches, pulling, and merging when uncommitted changes are in the way.

useDesktopApp()

test.describe('switching branches, pulling, and merging with uncommitted changes in the way', () => {
  test('offers stash-and-keep, stash-and-carry (clean and conflicting), and Cancel on blocked checkout', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-blocked-checkout')
    await commitInFixture(fixtures, repo, 'shared.txt', 'line 1\nbase\nline 3\n', 'Base')
    await gitInFixture(fixtures, repo, 'checkout', '-b', 'other')
    await commitInFixture(fixtures, repo, 'shared.txt', 'line 1\nother branch\nline 3\n', 'Edit on other')
    await gitInFixture(fixtures, repo, 'checkout', 'main')
    await writeFile(join(repo, 'shared.txt'), 'line 1\nlocal wip\nline 3\n')

    await launch([{ id: 'blocked', path: repo }])

    // 1. Blocked checkout -> Cancel leaves everything as it was.
    await branchRow('other').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: 'Stash changes before switching to other?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('shared.txt')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect(await readFile(join(repo, 'shared.txt'), 'utf8')).toContain('local wip')

    // 2. Stash and leave stashed -> switches cleanly and leaves stash in sidebar.
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    await dialog.getByTestId('blocked-stash-keep').click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('other')
    await expect(status()).toHaveText('Switched to other; your changes were left in a stash')
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(1)

    // 3. Edit shared.txt on other, switch to main with carry -> conflicts on return, stash kept, warning shown.
    await writeFile(join(repo, 'shared.txt'), 'line 1\nconflict from other\nline 3\n')
    await branchRow('main').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const backDialog = window.getByRole('dialog', { name: 'Stash changes before switching to main?' })
    await backDialog.getByTestId('blocked-stash-carry').click()
    await expect(backDialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    const warning = window.getByTestId('toasts').locator('[data-kind="warning"]')
    await expect(warning).toContainText('shared.txt')
    await expect(warning).toContainText('The stash was kept.')
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(2)
  })

  test('offers only to leave an untracked file in a stash, since it can’t come back where the branch has one', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-blocked-untracked')
    await commitInFixture(fixtures, repo, 'README.md', 'hello\n', 'Base')
    await gitInFixture(fixtures, repo, 'checkout', '-b', 'other')
    await commitInFixture(fixtures, repo, 'draft.txt', 'theirs\n', 'Add draft')
    await gitInFixture(fixtures, repo, 'checkout', 'main')
    await writeFile(join(repo, 'draft.txt'), 'mine\n')

    await launch([{ id: 'untracked', path: repo }])
    await branchRow('other').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: 'Stash changes before switching to other?' })
    await expect(dialog).toContainText('draft.txt')
    await expect(dialog.getByTestId('blocked-stash-carry')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Stash and switch' }).click()
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Switched to other; your changes were left in a stash')
    expect(await readFile(join(repo, 'draft.txt'), 'utf8')).toBe('theirs\n')
    expect(await gitInFixture(fixtures, repo, 'show', 'stash@{0}^3:draft.txt')).toBe('mine\n')
  })

  test('stashes, pulls, and brings changes back cleanly, and unblocks MergeDialog with Stash changes', async () => {
    const origin = join(fixtures.root, 'e2e-blocked-pull-origin.git')
    const repo = await createScratchRepository(fixtures, 'e2e-blocked-pull')
    await commitInFixture(fixtures, repo, 'notes.txt', 'line 1\nline 2\nline 3\nline 4\nline 5\n', 'Base')
    await gitInFixture(fixtures, fixtures.root, 'clone', '--quiet', '--bare', repo, origin)
    await gitInFixture(fixtures, repo, 'remote', 'add', 'origin', origin)
    await gitInFixture(fixtures, repo, 'fetch', '--quiet', 'origin')
    await gitInFixture(fixtures, repo, 'branch', '--set-upstream-to=origin/main', 'main')

    // Push a non-overlapping edit to notes.txt from a colleague clone.
    const colleague = join(fixtures.root, 'e2e-blocked-pull-colleague')
    await gitInFixture(fixtures, fixtures.root, 'clone', '--quiet', origin, colleague)
    await commitInFixture(fixtures, colleague, 'notes.txt', 'upstream 1\nline 2\nline 3\nline 4\nline 5\n', 'Upstream edit')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')

    // Also create a feature branch touching notes.txt for MergeDialog test.
    await gitInFixture(fixtures, repo, 'checkout', '-b', 'feature/merge-check')
    await commitInFixture(fixtures, repo, 'merge-file.txt', 'from feature\n', 'Feature commit')
    await gitInFixture(fixtures, repo, 'checkout', 'main')

    // Edit line 5 locally -> blocks fast-forward pull on notes.txt, but merges cleanly on stash pop!
    await writeFile(join(repo, 'notes.txt'), 'line 1\nline 2\nline 3\nline 4\nlocal 5\n')

    await launch([{ id: 'pull-blocked', path: repo }])
    await window.getByRole('banner').getByRole('button', { name: 'Pull' }).click()
    const pullDialog = window.getByRole('dialog', { name: 'Stash changes before pulling main?' })
    await expect(pullDialog).toBeVisible()
    await expect(pullDialog).toContainText('notes.txt')
    await pullDialog.getByTestId('blocked-stash-carry').click()
    await expect(pullDialog).toBeHidden()
    await expect(status()).toHaveText('Pulled 1 commit from origin/main and brought your stashed changes back')
    const afterPull = await readFile(join(repo, 'notes.txt'), 'utf8')
    expect(afterPull).toContain('upstream 1')
    expect(afterPull).toContain('local 5')

    // MergeDialog blocked by uncommitted merge-file.txt -> Stash changes unblocks preview!
    await writeFile(join(repo, 'merge-file.txt'), 'untracked blocker\n')
    await window.getByRole('banner').getByRole('button', { name: 'Merge' }).click()
    const mergeDialog = window.getByRole('dialog', { name: 'Merge into main' })
    await mergeDialog.getByLabel('Branch to merge').selectOption('feature/merge-check')
    await expect(mergeDialog.getByRole('alert')).toContainText('merge-file.txt')
    await mergeDialog.getByTestId('merge-stash').click()
    await expect(mergeDialog.getByRole('alert')).toHaveCount(0)
    await expect(mergeDialog.getByRole('button', { name: 'Merge', exact: true })).toBeEnabled()
  })
})
