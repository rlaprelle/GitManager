import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { cloneOriginInFixture, commitInFixture, createRepositoryWithRemote, createScratchRepository, gitInFixture } from '../electron/main/git/__tests__/fixtures'
import { branchRow, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: switching branches, pulling, and merging when uncommitted changes are in the way.

useDesktopApp()

// A checkout or pull that finds changes in the way (it previews whether they could come back before it asks), stashing
// and then switching or pulling, bringing a stash back, and stashing for a merge each run up to 45 git processes one
// after another, about 0.1 s each on Windows, then re-read the repository: 2.5 to 4 s on the suite's 4 workers, and
// past Playwright's default 5 s under load. A wait that holds until such a step has finished gets this much instead:
// not only the first after it, since the screen can change before the step ends (a switch shows the branch, and
// stashing for a merge clears its refusal, before the repository or the merge's preview is read again).
const SLOW_GIT_STEP = { timeout: 15_000 }

test.describe('switching branches, pulling, and merging with uncommitted changes in the way', () => {
  // A test here takes 4 to 25 s alone and up to 50 s beside another suite: the first runs four such steps after launch.
  test.describe.configure({ timeout: 90_000 })

  test('never leaves a conflicted file: changes that conflict stay stashed until they are resolved, and others are brought back', async () => {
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
    await expect(dialog).toBeVisible(SLOW_GIT_STEP)
    await expect(dialog.getByTestId('blocked-return')).toContainText('would conflict in shared.txt')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    expect(await readFile(join(repo, 'shared.txt'), 'utf8')).toContain('local wip')

    // 2. Stash and switch -> switches cleanly, leaves the stash in the sidebar and no file conflicted.
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    await dialog.getByTestId('blocked-stash-keep').click()
    await expect(dialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('other', SLOW_GIT_STEP)
    await expect(status()).toHaveText('Switched to other; your changes were left in a stash')
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' }).getByTestId('stash-row')).toHaveCount(1, SLOW_GIT_STEP)
    await expect(window.getByTestId('unfinished-operation')).toHaveCount(0)
    const onOther = 'line 1\nother branch\nline 3\nline 4\nline 5\n'
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(onOther)

    // 3. Back on main with the changes again, and this time on to resolving: no file changes until that is done.
    await gitInFixture(fixtures, repo, 'switch', '--quiet', 'main')
    await gitInFixture(fixtures, repo, 'stash', 'pop', '--quiet')
    await window.keyboard.press('F5')
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    await branchRow('other').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    await dialog.getByRole('button', { name: 'Stash, switch, and resolve' }).click()
    const resolver = window.getByTestId('merge-resolver')
    await expect(resolver).toBeVisible(SLOW_GIT_STEP)
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(onOther)
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe('')
    await resolver.getByRole('button', { name: 'Bring in theirs for conflict 1' }).click()
    await window.getByRole('button', { name: 'Pop stash', exact: true }).click()
    await expect(resolver).toBeHidden(SLOW_GIT_STEP)
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe('line 1\nlocal wip\nline 3\nline 4\nline 5\n')
    expect(await gitInFixture(fixtures, repo, 'stash', 'list')).toBe('')
    await expect(window.getByTestId('unfinished-operation')).toHaveCount(0)

    // 4. An edit elsewhere in the file fits main's version, so it can be brought back.
    await writeFile(join(repo, 'shared.txt'), 'line 1\nother branch\nline 3\nline 4\nedited on other\n')
    await branchRow('main').click()
    await sidebar().getByRole('button', { name: 'Checkout', exact: true }).click()
    const backDialog = window.getByRole('dialog', { name: 'Stash changes before switching to main?' })
    await backDialog.getByTestId('blocked-stash-carry').click()
    await expect(backDialog).toBeHidden()
    await expect(window.getByTestId('header-branch')).toHaveText('main', SLOW_GIT_STEP)
    await expect(status()).toHaveText('Switched to main and brought your stashed changes back')
    expect((await readFile(join(repo, 'shared.txt'), 'utf8')).replaceAll('\r\n', '\n')).toBe(
      'line 1\nbase\nline 3\nline 4\nedited on other\n',
    )
    await expect(sidebar().getByRole('listbox', { name: 'Stashes' })).toHaveCount(0)
  })

  test('pulls with changes that conflict with what it brings, and goes straight on to resolving them', async () => {
    const repo = await createRepositoryWithRemote(fixtures, 'e2e-pull-resolve')
    const colleague = await cloneOriginInFixture(fixtures, 'e2e-pull-resolve')
    await gitInFixture(fixtures, repo, 'switch', '--quiet', 'main')
    await gitInFixture(fixtures, colleague, 'switch', '--quiet', 'main')
    await commitInFixture(fixtures, colleague, 'README.md', '# Theirs\n', 'Reword the title')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await writeFile(join(repo, 'README.md'), '# Mine\n')

    await launch([{ id: 'pull-resolve', path: repo }])
    await window.getByRole('banner').getByRole('button', { name: 'Pull' }).click()
    const dialog = window.getByRole('dialog', { name: 'Stash changes before pulling main?' })
    await dialog.getByRole('button', { name: 'Stash, pull, and resolve' }).click()
    const resolver = window.getByTestId('merge-resolver')
    await expect(resolver).toBeVisible(SLOW_GIT_STEP)
    expect((await readFile(join(repo, 'README.md'), 'utf8')).trim()).toBe('# Theirs')
    await resolver.getByRole('button', { name: 'Bring in theirs for conflict 1' }).click()
    await window.getByRole('button', { name: 'Pop stash', exact: true }).click()
    await expect(resolver).toBeHidden(SLOW_GIT_STEP)
    expect((await readFile(join(repo, 'README.md'), 'utf8')).trim()).toBe('# Mine')
    expect(await gitInFixture(fixtures, repo, 'status', '--porcelain')).toBe(' M README.md\n')
    expect(await gitInFixture(fixtures, repo, 'stash', 'list')).toBe('')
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
    await expect(dialog.getByTestId('blocked-files')).toContainText(['notes.txt', 'draft.txt'], SLOW_GIT_STEP)
    await expect(dialog).not.toContainText('can come back')
    await expect(dialog.getByTestId('blocked-stash-carry')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Stash and switch' }).click()
    await expect(dialog).toBeHidden()
    await expect(status()).toHaveText('Switched to other; your changes were left in a stash', SLOW_GIT_STEP)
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
    await expect(pullDialog).toBeVisible(SLOW_GIT_STEP)
    await expect(pullDialog).toContainText('notes.txt')
    await pullDialog.getByTestId('blocked-stash-carry').click()
    await expect(pullDialog).toBeHidden()
    await expect(status()).toHaveText('Pulled 1 commit from origin/main and brought your stashed changes back', SLOW_GIT_STEP)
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
    await expect(mergeDialog.getByRole('alert')).toHaveCount(0, SLOW_GIT_STEP)
    await expect(mergeDialog.getByRole('button', { name: 'Merge', exact: true })).toBeEnabled(SLOW_GIT_STEP)
  })
})
