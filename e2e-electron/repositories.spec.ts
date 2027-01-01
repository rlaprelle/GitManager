import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import {
  commitInFixture,
  createLongRepository,
  createRepositoryWithRemote,
  createScratchRepository,
  gitInFixture,
  originOf,
  switchToNewBranchInFixture,
} from '../electron/main/git/__tests__/fixtures'
import { IpcChannel } from '../electron/shared/channels'
import { cloneCancelledLeavingFiles } from '../src/lib/clone'
import { fullDateLabel } from '../src/lib/format'
import {
  answerSlowly,
  app,
  closeApp,
  diffHeading,
  diffViewer,
  fixtures,
  folderPickerChooses,
  launch,
  pressEscapeRepeatedly,
  relaunch,
  savedRepositoryPaths,
  sidebar,
  status,
  useDesktopApp,
  window,
} from './support/desktopApp'
import { gitAtRest } from './support/mainProcess'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: the repository list: adding, cloning, a folder that has gone, and changes made outside the app. The
// others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

test('on first run, invites the user to add a repository and opens the one they choose', async () => {
  await launch([])
  await expect(window.getByRole('heading', { name: 'Add a repository to get started' })).toBeVisible()
  await folderPickerChooses(join(fixtures.sample, 'config'))
  await window.getByRole('button', { name: 'Add repository…' }).click()
  await expect(window.getByTestId('header-repo')).toHaveText('sample')
  await expect(status()).toHaveText(`Added sample, in ${fixtures.sample}`)
})

test('on first run, adds the repositories in the folder the user picks, remembers them, and opens the first', async () => {
  const folder = join(fixtures.root, 'folder-of-repositories')
  await mkdir(join(folder, 'older'), { recursive: true })
  for (const name of ['api', 'tools', join('older', 'site')]) {
    await createScratchRepository(fixtures, join('folder-of-repositories', name))
  }
  await gitInFixture(fixtures, join(folder, 'api'), 'worktree', 'add', '--quiet', '-b', 'hotfix', join(folder, 'api-hotfix'))

  await launch([])
  await folderPickerChooses(folder)
  await window.getByRole('button', { name: 'Add repository…' }).click()
  const dialog = window.getByRole('dialog', { name: 'Add repositories' })
  await expect(dialog.getByTestId('folder-searched')).toHaveText(folder)
  await expect(dialog.getByTestId('folder-search-summary')).toHaveText('4 found')
  await expect(dialog.getByRole('checkbox', { name: 'api-hotfix Worktree of api' })).not.toBeChecked()
  await dialog.getByRole('checkbox', { name: 'tools' }).uncheck()
  await dialog.getByRole('button', { name: 'Add 2 repositories' }).click()

  await expect(status()).toHaveText('Added 2 repositories')
  await expect(window.getByTestId('header-repo')).toHaveText('api')
  expect(await savedRepositoryPaths()).toEqual([join(folder, 'api'), join(folder, 'older', 'site')])
  await sidebar().getByRole('button', { name: /^site/ }).click()
  await expect(window.getByTestId('header-repo')).toHaveText('site')

  await folderPickerChooses(folder)
  await sidebar().getByRole('button', { name: 'Add repository' }).click()
  await expect(dialog.getByTestId('folder-search-summary')).toHaveText('4 found, 3 already in your list')
})

test('a folder git can’t read as a repository is said, not searched', async () => {
  const damaged = join(fixtures.root, 'damaged-repository')
  await mkdir(join(damaged, '.git'), { recursive: true })
  await launch([])
  await folderPickerChooses(damaged)
  await window.getByRole('button', { name: 'Add repository…' }).click()
  await expect(status()).toHaveText(`Failed: ${damaged} has a .git folder, but git can’t read it as a repository`)
  await expect(window.getByRole('dialog', { name: 'Add repositories' })).toBeHidden()
})

test('on first run, clones a repository from its URL into the folder the user picks, and remembers it', async () => {
  await createRepositoryWithRemote(fixtures, 'clone-e2e')
  const url = pathToFileURL(originOf(fixtures, 'clone-e2e')).href
  const parent = await mkdtemp(join(tmpdir(), 'git-manager-clone-'))
  try {
    await launch([])
    await folderPickerChooses(parent)
    await window.getByRole('button', { name: 'Clone repository…' }).click()
    const dialog = window.getByRole('dialog', { name: 'Clone a repository' })
    await dialog.getByRole('button', { name: 'Browse…' }).click()
    await expect(dialog.getByTestId('clone-folder')).toHaveText(parent)
    await dialog.getByLabel('Repository URL').fill(url)
    await expect(dialog.getByLabel('Folder name')).toHaveValue('clone-e2e-origin')
    await dialog.getByLabel('Folder name').fill('cloned')
    await dialog.getByRole('button', { name: 'Clone', exact: true }).click()

    await expect(status()).toHaveText(`Cloned cloned, in ${join(parent, 'cloned')}`)
    await expect(window.getByTestId('header-repo')).toHaveText('cloned')
    await expect(window.getByTestId('header-branch')).toHaveText('main')
    await expect(window.getByRole('option', { name: /Work locally/ })).toBeVisible()
    expect(await savedRepositoryPaths()).toEqual([join(parent, 'cloned')])
    expect(await readdir(join(parent, 'cloned'))).toContain('.git')
  } finally {
    await closeApp()
    await rm(parent, { recursive: true, force: true })
  }
})

test('Esc can’t push the Clone dialog aside while a clone runs, so a failure is still seen there', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'git-manager-clone-'))
  try {
    await launch([])
    await answerSlowly(IpcChannel.CloneRepository, { ok: false, message: 'made to fail for the test' }, 2500)
    await folderPickerChooses(parent)
    await window.getByRole('button', { name: 'Clone repository…' }).click()
    const dialog = window.getByRole('dialog', { name: 'Clone a repository' })
    await dialog.getByRole('button', { name: 'Browse…' }).click()
    await dialog.getByLabel('Repository URL').fill('https://example.com/tools.git')
    await dialog.getByRole('button', { name: 'Clone', exact: true }).click()
    await pressEscapeRepeatedly()

    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('alert')).toHaveText('made to fail for the test', { timeout: 10_000 })
    await expect(dialog.getByLabel('Repository URL')).toHaveValue('https://example.com/tools.git')
  } finally {
    await closeApp()
    await rm(parent, { recursive: true, force: true })
  }
})

test('a cancelled clone that couldn’t remove its files says where, as a warning that stays', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'git-manager-clone-'))
  // What main answers when something the clone started still held a file after Cancel: no test machine
  // can be relied on to hold one, so main's answer is swapped for it.
  const leftovers = cloneCancelledLeavingFiles(join(parent, 'tools'))
  try {
    await launch([])
    await answerSlowly(IpcChannel.CloneRepository, { ok: false, message: leftovers }, 500)
    await folderPickerChooses(parent)
    await window.getByRole('button', { name: 'Clone repository…' }).click()
    const dialog = window.getByRole('dialog', { name: 'Clone a repository' })
    await dialog.getByRole('button', { name: 'Browse…' }).click()
    await dialog.getByLabel('Repository URL').fill('https://example.com/tools.git')
    await dialog.getByRole('button', { name: 'Clone', exact: true }).click()

    await expect(window.getByTestId('toasts').locator('[data-kind="warning"]')).toContainText(leftovers, { timeout: 10_000 })
    await expect(status()).toHaveText(leftovers)
    await expect(dialog.getByRole('alert')).toHaveCount(0)
  } finally {
    await closeApp()
    await rm(parent, { recursive: true, force: true })
  }
})

test('lists a repository whose folder is gone, says so, and lets the user remove it', async () => {
  const gone = join(fixtures.root, 'moved-away')
  await launch([
    { id: 'sample', path: fixtures.sample },
    { id: 'gone', path: gone },
  ])
  await expect(status()).toHaveText('Ready')
  await expect(sidebar().getByRole('button', { name: /^moved-away/ })).toContainText('Folder not found')
  await sidebar().getByRole('button', { name: 'Remove moved-away from the list' }).click()
  await expect(sidebar().getByRole('button', { name: /^moved-away/ })).toHaveCount(0)
})

test('opens again on the repository it was left on, and on the first that can be read once that one’s folder is gone', async () => {
  const second = await createScratchRepository(fixtures, 'was-open')
  const parked = join(fixtures.root, 'was-open-elsewhere')
  await launch([
    { id: 'gone', path: join(fixtures.root, 'never-there') },
    { id: 'sample', path: fixtures.sample },
    { id: 'was-open', path: second },
  ])
  // Asked of the window each time: relaunching makes another.
  const openRepository = () => window.getByTestId('header-repo')
  // The first one added has no folder, so the app starts on the first one shown that has.
  await expect(openRepository()).toHaveText('sample')
  await sidebar().getByRole('button', { name: /^was-open/ }).click()
  await expect(openRepository()).toHaveText('was-open')
  await expect(window.getByRole('option', { name: /Start/ })).toBeVisible()

  await relaunch()
  await expect(openRepository()).toHaveText('was-open')
  await expect(window.getByRole('option', { name: /Start/ })).toBeVisible()
  await expect(status()).toHaveText('Ready')

  await closeApp()
  await rename(second, parked)
  await relaunch()
  await expect(openRepository()).toHaveText('sample')
  await expect(sidebar().getByRole('button', { name: /^was-open/ })).toContainText('Folder not found')
})

test('the list is compact until Detailed is picked, which is remembered', async () => {
  await launch([{ id: 'sample', path: fixtures.sample }])
  const row = () => sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('button', { name: /^sample on main/ })
  await expect(row()).toHaveAccessibleDescription(new RegExp(`^${fixtures.sample.replaceAll('\\', '\\\\')} On main`))
  await expect(row()).not.toContainText(fixtures.sample)
  await sidebar().getByRole('button', { name: 'List options' }).click()
  await window.getByRole('menuitemradio', { name: 'Detailed' }).click()
  await expect(row()).toContainText(fixtures.sample)

  await relaunch()
  await expect(row()).toContainText(fixtures.sample)
})

test('pins and the order of the list are kept, and by the latest commit a repository moves up once one is made in it', async () => {
  // Its three commits are from 2026-01-01, long before the one this test makes.
  const [old, web] = [await createLongRepository(fixtures, 'old', 3), await createScratchRepository(fixtures, 'web')]
  await launch([
    { id: 'web', path: web },
    { id: 'sample', path: fixtures.sample },
    { id: 'old', path: old },
  ])
  const rows = () => sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const expectOrder = (...names: string[]) => expect(rows()).toHaveText(names.map((name) => new RegExp(`^${name}`)))
  await expectOrder('old', 'sample', 'web')
  // The order is by name, but until one has been opened the app opens the first added.
  await expect(window.getByTestId('header-repo')).toHaveText('web')

  await rows().filter({ hasText: 'sample' }).hover()
  await sidebar().getByRole('button', { name: 'Pin sample' }).click()
  await sidebar().getByRole('button', { name: 'List options' }).click()
  await window.getByRole('menuitemradio', { name: 'Latest commit' }).click()
  await expectOrder('sample', 'web', 'old')
  const third = new Date(Date.UTC(2026, 0, 1, 0, 3)).toISOString()
  await expect(sidebar().getByRole('button', { name: /^old/ })).toHaveAccessibleDescription(new RegExp(`Last commit ${fullDateLabel(third)}$`))
  await sidebar().getByRole('button', { name: /^old/ }).click()
  await expect(window.getByTestId('header-repo')).toHaveText('old')
  await expectOrder('sample', 'web', 'old')
  // A refresh asked for while a repository opens is skipped. Its diff is read last, once the rest is there.
  await expect(window.getByTestId('unified-diff')).toContainText('3')

  // Made outside the app, and so found by a refresh. A commit in the same second as web's goes first by name.
  await commitInFixture(fixtures, old, 'later.txt', 'later\n', 'Later')
  await window.keyboard.press('F5')
  await expectOrder('sample', 'old', 'web')

  await relaunch()
  await expect(window.getByTestId('header-repo')).toHaveText('old')
  await expectOrder('sample', 'old', 'web')
})

test('finds a repository by its name or its folder, and opens it with Enter', async () => {
  const [api, web] = [await createScratchRepository(fixtures, 'find-api'), await createScratchRepository(fixtures, 'find-web')]
  await launch([
    { id: 'sample', path: fixtures.sample },
    { id: 'api', path: api },
    { id: 'web', path: web },
  ])
  const rows = sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const box = sidebar().getByRole('textbox', { name: 'Find a repository' })
  await expect(rows).toHaveCount(3)
  await window.keyboard.press('Control+k')
  await expect(box).toBeFocused()
  // Every one is in the fixtures' folder.
  await window.keyboard.type(basename(fixtures.root))
  await expect(rows).toHaveCount(3)
  await window.keyboard.type(' WEB')
  await expect(rows).toHaveCount(1)
  await window.keyboard.press('Enter')
  await expect(window.getByTestId('header-repo')).toHaveText('find-web')
  await expect(box).toHaveCount(0)
  await expect(rows).toHaveCount(3)
})

test('shows only the repositories with a kind of unfinished work, and keeps the open one’s row once it has none', async () => {
  const [remote, quiet] = [await createRepositoryWithRemote(fixtures, 'filter-remote'), await createScratchRepository(fixtures, 'filter-quiet')]
  await gitInFixture(fixtures, remote, 'switch', 'main')
  await commitInFixture(fixtures, remote, 'pushed-later.txt', 'later\n', 'To push')
  await launch([
    { id: 'sample', path: fixtures.sample },
    { id: 'gone', path: join(fixtures.root, 'filter-gone') },
    { id: 'quiet', path: quiet },
    { id: 'remote', path: remote },
  ])
  const rows = sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('row')
  const filter = (name: string) => sidebar().getByRole('group', { name: 'Filter repositories' }).getByRole('button', { name: new RegExp(`^${name}`) })
  await expect(rows).toHaveCount(4)
  await sidebar().getByRole('button', { name: 'Find or filter repositories' }).click()
  await expect(filter('Anything')).toHaveAccessibleName('Anything that needs attention: 3 repositories')
  await filter('Problems').click()
  await expect(rows).toHaveText([/^filter-gone/])
  await filter('Commits to push').click()
  // The sample is one commit ahead of its remote too.
  await expect(rows).toHaveText([/^filter-remote/, /^sample/])

  await filter('Uncommitted changes').click()
  await expect(rows).toHaveText([/^sample/])
  // Committed outside the app, and so found by a refresh.
  await gitInFixture(fixtures, fixtures.sample, 'add', '--all')
  await gitInFixture(fixtures, fixtures.sample, 'commit', '--quiet', '--message', 'Finish it')
  await window.keyboard.press('F5')
  await expect(filter('Uncommitted changes')).toHaveAccessibleName('Uncommitted changes: no repositories')
  await expect(rows).toHaveText([/^sample/])
  await expect(sidebar().getByRole('region', { name: 'Repositories' }).getByTestId('find-result')).toHaveText('No repositories with uncommitted changes')
})

test('the arrow keys pass over a repository whose folder is gone without opening it, and still reach its Remove', async () => {
  const after = await createScratchRepository(fixtures, 'upstream')
  await launch([
    { id: 'sample', path: fixtures.sample },
    { id: 'gone', path: join(fixtures.root, 'taken-away') },
    { id: 'after', path: after },
  ])
  const repositories = sidebar().getByRole('grid', { name: 'Repositories' })
  const repository = (name: string) => repositories.getByRole('button', { name: new RegExp(`^${name}`) })
  const remove = repositories.getByRole('button', { name: 'Remove taken-away from the list' })
  const openRepository = window.getByTestId('header-repo')
  await expect(diffHeading()).toBeVisible()

  await repository('sample').focus()
  await window.keyboard.press('ArrowDown')
  await expect(repository('taken-away')).toBeFocused()
  // Well past the third of a second the keys rest before a repository is opened.
  await window.waitForTimeout(800)
  await expect(openRepository).toHaveText('sample')
  await expect(repository('taken-away')).toHaveAttribute('aria-pressed', 'false')
  await expect(status()).toHaveText('Ready')

  // Removing it is the fix, so Tab goes to its Remove, though another repository is the open one.
  await window.keyboard.press('Tab')
  await window.keyboard.press('Tab')
  await expect(remove).toBeFocused()
  await window.keyboard.press('ArrowLeft')
  await window.keyboard.press('ArrowLeft')
  await expect(repository('taken-away')).toBeFocused()

  // The keys go on past it, and the repository they stop on opens.
  await window.keyboard.press('ArrowDown')
  await expect(repository('upstream')).toBeFocused()
  await expect(openRepository).toHaveText('upstream')
  await expect(diffViewer()).toContainText('Start')

  // Enter still tries to open it, as a click does.
  await window.keyboard.press('ArrowUp')
  await expect(openRepository).toHaveText('upstream')
  await window.keyboard.press('Enter')
  await expect(openRepository).toHaveText('taken-away')

  await window.keyboard.press('ArrowRight')
  await window.keyboard.press('ArrowRight')
  await expect(remove).toBeFocused()
  await window.keyboard.press('Enter')
  await expect(repositories.getByRole('row')).toHaveCount(2)
  await expect(openRepository).toHaveText('sample')
  // Tab comes back into the list at the open repository.
  await expect(repositories.locator('button[aria-pressed][tabindex="0"]')).toHaveText(/^sample/)
  await expect.poll(savedRepositoryPaths).toEqual([fixtures.sample, after])
})

test('shows commits and branch switches made outside the app, on F5 and when the window regains focus', async () => {
  const repo = await createScratchRepository(fixtures, 'refreshed')
  await launch([{ id: 'refreshed', path: repo }])
  await expect(status()).toHaveText('Ready')
  await window.getByRole('option', { name: /Start/ }).click()

  await commitInFixture(fixtures, repo, 'notes.md', 'outside\n', 'Committed in a terminal')
  await window.keyboard.press('F5')
  await expect(status()).toHaveText('Refreshed refreshed')
  await expect(window.getByRole('option', { name: /Committed in a terminal/ })).toBeVisible()
  // The commit the user was looking at stays selected.
  await expect(diffViewer()).toContainText('Start')

  await switchToNewBranchInFixture(fixtures, repo, 'feature/elsewhere')
  await window.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
  await expect(window.getByTestId('header-branch')).toHaveText('feature/elsewhere')
})

test.describe('the worktrees of a repository', () => {
  let repo: string
  let repositories = 0
  const git = (folder: string, ...args: string[]) => gitInFixture(fixtures, folder, ...args)
  const list = () => sidebar().getByRole('grid', { name: 'Repositories' })
  const row = (name: string) => list().getByRole('button', { name: new RegExp(`^${name} `) })
  const fold = () => list().getByRole('button', { name: `Worktrees of ${basename(repo)}` })
  const openRepository = () => window.getByTestId('header-repo')

  /** Adds a worktree in the repository's own folder, where tools keep them, on a new branch named after it. */
  async function addWorktree(name: string): Promise<string> {
    const folder = join(repo, '.worktrees', name)
    await git(repo, 'worktree', 'add', '--quiet', '-b', `on-${name}`, folder)
    return folder
  }

  /** Removes one as a terminal would, once the app's own git has left its folder. */
  async function removeWorktree(folder: string): Promise<void> {
    await gitAtRest(app!)
    await git(repo, 'worktree', 'remove', folder)
  }

  /** Once the open repository has been read: a refresh is skipped while it opens, and its heading shows before that is over. */
  async function refresh(): Promise<void> {
    await expect(diffHeading()).toBeVisible()
    await gitAtRest(app!)
    await window.keyboard.press('F5')
  }

  test.beforeEach(async () => {
    repo = await createScratchRepository(fixtures, `with-worktrees-${++repositories}`)
    await writeFile(join(repo, '.git', 'info', 'exclude'), '.worktrees/\n')
    await git(repo, 'config', 'user.name', 'Grace Hopper')
    await git(repo, 'config', 'user.email', 'grace@example.com')
  })

  test('are folded away under it; one opens, and a commit made there is on its branch alone', async () => {
    const fix = await addWorktree('fix')
    await writeFile(join(fix, 'fix.txt'), 'fixed\n')
    await git(fix, 'add', 'fix.txt')
    const before = await git(repo, 'rev-parse', 'main')
    await launch([{ id: 'repo', path: repo }])
    await expect(fold()).toHaveAttribute('aria-expanded', 'false')
    await expect(row('fix')).toHaveCount(0)
    await fold().click()
    await expect(row('fix')).toHaveAccessibleName(`fix on on-fix, no remote, 1 changed, worktree of ${basename(repo)}`)

    await row('fix').click()
    await expect(openRepository()).toHaveText('fix')
    await window.getByRole('textbox', { name: 'Commit summary' }).fill('Fix it there')
    await diffViewer().getByTestId('commit-button').click()
    await expect(status()).toHaveText(/^Committed [0-9a-f]{7} to on-fix: Fix it there$/)
    expect(await git(repo, 'log', '-1', '--format=%s', 'on-fix')).toBe('Fix it there\n')
    expect(await git(repo, 'rev-parse', 'main')).toBe(before)
    expect(await git(repo, 'status', '--porcelain')).toBe('')
  })

  test('come and go as git adds and removes them outside the app, and the open one’s repository opens when it goes', async () => {
    await launch([
      { id: 'sample', path: fixtures.sample },
      { id: 'repo', path: repo },
    ])
    await row(basename(repo)).click()
    await expect(openRepository()).toHaveText(basename(repo))
    await expect(fold()).toHaveCount(0)
    const [first, second] = [await addWorktree('first'), await addWorktree('second')]
    await refresh()
    await fold().click()
    await expect(list().getByRole('row')).toHaveText([/^sample/, new RegExp(`^${basename(repo)}`), /^first/, /^second/])

    await removeWorktree(first)
    await refresh()
    await expect(row('first')).toHaveCount(0)
    await row('second').click()
    await expect(openRepository()).toHaveText('second')
    // The header says so before git has started there; the heading, once it has answered.
    await expect(diffHeading()).toBeVisible()
    await removeWorktree(second)
    await refresh()
    await expect(openRepository()).toHaveText(basename(repo))
    await expect(list().getByRole('row')).toHaveCount(2)
  })

  test('one whose .git has gone says so and can’t be opened, and its row goes once git is told to forget it', async () => {
    const lost = await addWorktree('lost')
    await launch([{ id: 'repo', path: repo }])
    await fold().click()
    await rm(join(lost, '.git'))
    await refresh()
    await expect(row('lost')).toHaveAccessibleName(`lost Folder not found, worktree of ${basename(repo)}`)
    await row('lost').click()
    await expect(window.getByTestId('toasts').locator('[data-kind="failure"]').first()).toContainText(`Folder not found: ${lost}`)

    await row(basename(repo)).click()
    await expect(openRepository()).toHaveText(basename(repo))
    await expect(diffHeading()).toBeVisible()
    await window.keyboard.press('ArrowDown')
    await expect(row('lost')).toBeFocused()
    // Its folder is still there, without a .git: git forgets it all the same.
    await git(repo, 'worktree', 'prune')
    await refresh()
    await expect(row('lost')).toHaveCount(0)
    await expect(row(basename(repo))).toBeFocused()
  })

  test('picking one’s folder adds its repository, which alone is saved, and opens the worktree', async () => {
    const picked = await addWorktree('picked')
    await launch([{ id: 'sample', path: fixtures.sample }])
    await expect(diffHeading()).toBeVisible()
    await folderPickerChooses(picked)
    await sidebar().getByRole('button', { name: 'Add repository' }).click()
    await expect(openRepository()).toHaveText('picked')
    await expect(row(basename(repo))).toBeVisible()
    expect(await savedRepositoryPaths()).toEqual([fixtures.sample, repo])
  })

  test('the one the app was left on opens again, its repository folded with only its row in sight', async () => {
    await addWorktree('left-open')
    await addWorktree('other')
    await launch([{ id: 'repo', path: repo }])
    await fold().click()
    await row('left-open').click()
    await expect(openRepository()).toHaveText('left-open')
    await expect(diffHeading()).toBeVisible()

    await relaunch()
    await expect(openRepository()).toHaveText('left-open')
    await expect(fold()).toHaveAttribute('aria-expanded', 'false')
    await expect(list().getByRole('row')).toHaveText([new RegExp(`^${basename(repo)}`), /^left-open/])
  })
})
