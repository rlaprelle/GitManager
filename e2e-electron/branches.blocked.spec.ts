import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { commitInFixture, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { branchRow, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: switching branches, pulling, and merging when uncommitted changes are in the way.

useDesktopApp()

test.describe('switching branches, pulling, and merging with uncommitted changes in the way', () => {
  test('never leaves a conflicted file: offers only Cancel and a stash when changes would conflict, and to bring them back when not', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-blocked-checkout')
    await commitInFixture(fixtures, repo, 'shared.txt', 'line 1\nbase\nline 3\nline 4\nline 5\n', 'Base')
    await gitInFixture(fixtures, repo, 'checkout', '-b', 'other')
    await commitInFixture(fixtures, repo, 'shared.txt', 'line 1\nother branch\nline 3\nline 4\nline 5\n', 'Edit on other')
    await gitInFixture(fixtures, repo, 'checkout', 'main')
    await writeFile(join(repo, 'shared.txt'), 'line 1\nlocal wip\nline 3\nline 4\nline 5\n')

    await launch([{ id: 'blocked', path: repo }])

    // 1. Blocked checkout -> Cancel leaves everything as it was.
    await branchRow('other').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: 'Stash changes before switching to other?' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('bringing them back would conflict in shared.txt')
    await expect(dialog.getByTestId('blocked-stash-carry')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect(await readFile(join(repo, 'shared.txt'), 'utf8')).toContain('local wip')

    // 2. Stash and switch -> switches cleanly, leaves the stash in the sidebar and no file conflicted.
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    await dialog.getByTestId('blocked-stash-keep').click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('other')
    await expect(status()).toHaveText('Switched to other; your changes were left in a stash')
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(1)
    await expect(window.getByTestId('unfinished-operation')).toHaveCount(0)
    const onOther = 'line 1\nother branch\nline 3\nline 4\nline 5\n'
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(onOther)

    // 3. Popping it there is refused, naming the file, and changes nothing.
    await sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row').click()
    await window.getByTestId('stash-pop').click()
    await expect(window.getByTestId('toasts').locator('[data-kind="failure"]')).toContainText('back would conflict in shared.txt')
    await expect(window.getByTestId('unfinished-operation')).toHaveCount(0)
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(onOther)

    // 4. An edit elsewhere in the file fits main's version, so it can be brought back.
    await writeFile(join(repo, 'shared.txt'), 'line 1\nother branch\nline 3\nline 4\nedited on other\n')
    await branchRow('main').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const backDialog = window.getByRole('dialog', { name: 'Stash changes before switching to main?' })
    await backDialog.getByTestId('blocked-stash-carry').click()
    await expect(backDialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    await expect(status()).toHaveText('Switched to main and brought your stashed changes back')
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(
      'line 1\nbase\nline 3\nline 4\nedited on other\n',
    )
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(1)
  })

  test('offers only to leave changes in a stash when an untracked file among them can’t come back where the branch has one', async () => {
    const repo = await createScratchRepository(fixtures, 'e2e-blocked-untracked')
    await commitInFixture(fixtures, repo, 'notes.txt', 'one\ntwo\nthree\nfour\n', 'Base')
    await gitInFixture(fixtures, repo, 'checkout', '-b', 'other')
    await commitInFixture(fixtures, repo, 'draft.txt', 'theirs\n', 'Add draft')
    await commitInFixture(fixtures, repo, 'notes.txt', 'ONE\ntwo\nthree\nfour\n', 'Edit notes')
    await gitInFixture(fixtures, repo, 'checkout', 'main')
    await writeFile(join(repo, 'draft.txt'), 'mine\n')
    // This edit alone could come back: git names it first, and the untracked file after it.
    await writeFile(join(repo, 'notes.txt'), 'one\ntwo\nthree\nFOUR\n')

    await launch([{ id: 'untracked', path: repo }])
    await branchRow('other').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const dialog = window.getByRole('dialog', { name: 'Stash changes before switching to other?' })
    await expect(dialog.getByTestId('blocked-files')).toContainText(['notes.txt', 'draft.txt'])
    await expect(dialog).not.toContainText('can come back')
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
