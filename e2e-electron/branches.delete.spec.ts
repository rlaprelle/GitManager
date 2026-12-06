import { expect, test } from '@playwright/test'
import {
  cloneOriginInFixture,
  commitInFixture,
  createRepositoryWithRemote,
  fixtureGit,
  gitInFixture,
  originOf,
} from '../electron/main/git/__tests__/fixtures'
import { IpcChannel } from '../electron/shared/channels'
import {
  answerSlowly,
  branchRow,
  commitHeading,
  fixtures,
  launch,
  sidebar,
  status,
  useDesktopApp,
  window,
} from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: deleting branches. The others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

test.describe('deleting branches', () => {
  let repo: string
  let name: string
  let repositories = 0
  const branch = (label: string) => sidebar().getByRole('button', { name: label, exact: true })
  const question = (label: string) => window.getByRole('dialog', { name: `Delete ${label}?` })
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const hasRef = (folder: string, ref: string) =>
    fixtureGit(folder, 'rev-parse', '--verify', '--quiet', ref).then(
      () => true,
      () => false,
    )

  test.beforeEach(async () => {
    name = `delete-e2e-${++repositories}`
    repo = await createRepositoryWithRemote(fixtures, name)
    // What a clone would have: git before 2.48 doesn't set it on a fetch.
    await gitInFixture(fixtures, repo, 'remote', 'set-head', 'origin', 'main')
  })

  /** Selects a branch and presses its Delete button. */
  async function pressDelete(label: string): Promise<void> {
    await branchRow(label).click()
    await branch(`Delete ${label}`).click()
  }

  test('deletes a local branch that is also on origin without asking, and leaves origin’s alone', async () => {
    const tip = await tipOf(repo, 'feature/local')
    await launch([{ id: 'repo', path: repo }])
    await expect(branch('Delete main')).toBeDisabled()
    await pressDelete('feature/local')
    await expect(status()).toHaveText(`Deleted feature/local (was ${tip.slice(0, 7)})`)
    await expect(branchRow('feature/local')).toHaveCount(0)
    expect(await hasRef(repo, 'refs/heads/feature/local')).toBe(false)
    expect(await tipOf(originOf(fixtures, name), 'feature/local')).toBe(tip)
  })

  test('asks before commits are left on no branch; Esc keeps them, Delete takes them', async () => {
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '-c', 'spike')
    await commitInFixture(fixtures, repo, 'spike.txt', 'spike\n', 'Try something')
    await gitInFixture(fixtures, repo, 'switch', '--quiet', 'main')
    const tip = (await tipOf(repo, 'spike')).slice(0, 7)
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('spike')
    await expect(question('spike')).toContainText('1 commit is on no other branch or tag')
    await expect(question('spike')).toContainText(tip)
    await window.keyboard.press('Escape')
    await expect(question('spike')).toBeHidden()
    expect(await hasRef(repo, 'refs/heads/spike')).toBe(true)

    await branch('Delete spike').click()
    await question('spike').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText(`Deleted spike (was ${tip})`)
    expect(await hasRef(repo, 'refs/heads/spike')).toBe(false)
  })

  test('deletes a remote branch on origin, and its local copy when asked to', async () => {
    await gitInFixture(fixtures, repo, 'branch', '--track', 'feature/remote', 'origin/feature/remote')
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/feature/remote')
    const dialog = question('origin/feature/remote')
    await dialog.getByRole('checkbox', { name: 'Also delete local feature/remote' }).check()
    await expect(dialog).toContainText('1 commit is on no other branch or tag')
    await dialog.getByRole('button', { name: 'Delete both' }).click()
    await expect(status()).toHaveText(/^Deleted origin\/feature\/remote \(was \w{7}\) · Deleted feature\/remote \(was \w{7}\)$/)
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/feature/remote')).toBe(false)
    expect(await hasRef(repo, 'refs/remotes/origin/feature/remote')).toBe(false)
    expect(await hasRef(repo, 'refs/heads/feature/remote')).toBe(false)
  })

  test('keeps a remote branch a colleague has pushed to since the last fetch', async () => {
    const colleague = await cloneOriginInFixture(fixtures, name)
    await gitInFixture(fixtures, colleague, 'switch', '--quiet', 'feature/remote')
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Colleague’s work')
    await gitInFixture(fixtures, colleague, 'push', '--quiet')
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/feature/remote')
    await question('origin/feature/remote').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText(
      'Failed: origin/feature/remote has changed on the remote since the last fetch. Fetch, then try again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'feature/remote')).toBe(await tipOf(colleague, 'HEAD'))
    await expect(branch('origin/feature/remote')).toBeAttached()
  })

  test('asks origin before deleting what the repository has as its default branch, and keeps it when it still is', async () => {
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/main')
    await expect(question('origin/main').getByTestId('listed-as-default')).toContainText('default branch')
    await expect(question('origin/main').getByTestId('may-sign-in')).toContainText('possibly twice')
    await question('origin/main').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText('Failed: origin/main is its remote’s default branch, which can’t be deleted here')
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/main')).toBe(true)
    await expect(branch('origin/main')).toBeAttached()
  })

  test('deletes a branch the repository still has as origin’s default, now that origin’s default is another', async () => {
    // What a clone made while feature/remote was the default would still say: no fetch updates it.
    await gitInFixture(fixtures, repo, 'remote', 'set-head', 'origin', 'feature/remote')
    await launch([{ id: 'repo', path: repo }])
    await pressDelete('origin/feature/remote')
    await expect(question('origin/feature/remote').getByTestId('listed-as-default')).toContainText('default branch')
    await question('origin/feature/remote').getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(status()).toHaveText(/^Deleted origin\/feature\/remote \(was \w{7}\)$/)
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/feature/remote')).toBe(false)
    expect(await hasRef(originOf(fixtures, name), 'refs/heads/main')).toBe(true)
  })

  test('knows which branch is checked out though a tag has its name, and says from the keyboard why it stays', async () => {
    // `git symbolic-ref --short HEAD` answers 'heads/main' here, to tell the branch from the tag.
    await gitInFixture(fixtures, repo, 'tag', 'main')
    await launch([{ id: 'repo', path: repo }])
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    const bin = branch('Delete main')
    await expect(bin).toBeDisabled()
    // Not really disabled, which would take it out of reach of the keyboard: it can be focused and pressed.
    await bin.focus()
    await expect(bin).toBeFocused()
    await window.keyboard.press('Enter')
    await expect(status()).toHaveText('main is checked out: check out another branch to delete it')
    expect(await hasRef(repo, 'refs/heads/main')).toBe(true)
  })

  test('says “Deleting…” of the branch being deleted, not of another row selected meanwhile', async () => {
    await launch([{ id: 'repo', path: repo }])
    await expect(commitHeading()).toBeVisible()
    await answerSlowly(IpcChannel.DeleteBranch, { ok: true, value: { message: 'Deleted feature/local (was 0000000)' } }, 2500)
    await pressDelete('feature/local')
    await expect(branch('Deleting feature/local…')).toBeDisabled()

    await branch('origin/feature/remote').click()
    await expect(branch('Delete origin/feature/remote')).toBeDisabled()
    await expect(sidebar().getByRole('button', { name: /^Deleting / })).toHaveCount(0)
    await expect(status()).toHaveText('Deleted feature/local (was 0000000)')
  })
})
