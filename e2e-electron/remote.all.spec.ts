import { execFile } from 'node:child_process'
import { access, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import {
  cloneOriginInFixture,
  commitInFixture,
  createRepositoryWithRemote,
  createScratchRepository,
  gitInFixture,
} from '../electron/main/git/__tests__/fixtures'
import { app, fixtures, launch, sidebar, status, useDesktopApp, window } from './support/desktopApp'

// Acceptance pass for the desktop app: the built app (out/) on real repositories, read with the installed git.
// This file: fetching every repository at once. The others, by area, are beside it; support/desktopApp.ts launches the app.

useDesktopApp()

let repositories = 0
const row = (path: string) => sidebar().getByRole('grid', { name: 'Repositories' }).getByRole('button', { name: new RegExp(`^${basename(path)} on `) })
const button = (name: string) => sidebar().getByRole('button', { name, exact: true })

/** A repository whose origin has one commit more than it, by a colleague. */
async function repositoryBehind(): Promise<string> {
  const name = `all-e2e-${++repositories}`
  const repo = await createRepositoryWithRemote(fixtures, name)
  const colleague = await cloneOriginInFixture(fixtures, name)
  await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Colleague adds theirs')
  await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
  return repo
}

/**
 * Makes the remote's side of git wait while a file exists, so that a fetch takes until `release`. `uploadPack` is the
 * script that waits, and `waiting` says it has begun to. Git starts it through `sh -c`, whose command line names the
 * script too, a moment before the script's own process exists: only the script can say that it does.
 *
 * It waits as an ssh does, in one process. A shell script would start a `sleep` over and over, and one started while
 * `taskkill /T` works through the tree escapes it. Released, it just ends, and the fetch with it: no test goes on.
 */
async function holdFetching(repo: string): Promise<{ release: () => Promise<void>; uploadPack: string; waiting: () => Promise<boolean> }> {
  const held = `${repo}-held`.replaceAll('\\', '/')
  const began = `${repo}-waiting`.replaceAll('\\', '/')
  const uploadPack = `${repo}-upload-pack.mjs`.replaceAll('\\', '/')
  await writeFile(held, '')
  await writeFile(
    uploadPack,
    [
      "import { existsSync, writeFileSync } from 'node:fs'",
      `writeFileSync(${JSON.stringify(began)}, '')`,
      `setInterval(() => existsSync(${JSON.stringify(held)}) || process.exit(1), 100)`,
      '',
    ].join('\n'),
  )
  await gitInFixture(fixtures, repo, 'config', 'remote.origin.uploadpack', `'${process.execPath.replaceAll('\\', '/')}' '${uploadPack}'`)
  const waiting = () => access(began).then(() => true, () => false)
  return { release: () => rm(held, { force: true }), uploadPack, waiting }
}

/** The command lines of this machine's processes that name a file. */
async function runningWith(file: string): Promise<string[]> {
  const [program, ...args] =
    process.platform === 'win32'
      ? ['powershell', '-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object CommandLine']
      : ['ps', '-eo', 'args']
  const { stdout } = await promisify(execFile)(program!, args, { maxBuffer: 64 * 1024 * 1024 })
  return stdout.split('\n').filter((line) => line.includes(file))
}

test('fetches every repository: each row and the open one’s header show what came, and a failure names its reason', async () => {
  const [open, other, broken] = [await repositoryBehind(), await repositoryBehind(), await repositoryBehind()]
  const alone = await createScratchRepository(fixtures, `all-e2e-alone-${repositories}`)
  await gitInFixture(fixtures, broken, 'remote', 'set-url', 'origin', join(fixtures.root, 'gone.git'))
  await launch([
    { id: 'open', path: open },
    { id: 'other', path: other },
    { id: 'broken', path: broken },
    { id: 'alone', path: alone },
  ])
  await expect(row(alone).getByTestId('sync-mark')).toHaveText('no remote')
  await button('Fetch every repository').click()

  const toast = window.getByTestId('toasts')
  await expect(toast).toContainText(`Couldn’t fetch ${basename(broken)}: `)
  await expect(toast).toContainText('The other 2 were fetched.')
  await expect(toast).not.toContainText(basename(alone))
  for (const repo of [open, other]) await expect(row(repo).getByTestId('sync-mark')).toHaveText('↓1')
  await expect(row(broken).getByTestId('not-fetched')).toBeVisible()
  await expect(window.getByRole('banner')).toContainText('↓1 vs origin')
  await expect(window.locator('footer')).toContainText('Last fetch: just now')
})

test('a repository being fetched holds back its Fetch, Pull and Push; cancelling keeps what was fetched', async () => {
  const [held, done] = [await repositoryBehind(), await repositoryBehind()]
  const { release } = await holdFetching(held)
  try {
    await launch([
      { id: 'held', path: held },
      { id: 'done', path: done },
    ])
    await expect(status()).toHaveText('Ready')
    await button('Fetch every repository').click()
    await expect(row(held)).toHaveAccessibleName(/, fetching/)
    await expect(row(done).getByTestId('sync-mark')).toHaveText('↓1')
    await expect(sidebar().getByRole('heading', { name: 'Repositories', exact: true })).toHaveText('1 of 2')
    for (const name of ['Fetch', 'Pull', 'Push']) {
      await expect(window.getByRole('banner').getByRole('button', { name, exact: true })).toHaveAttribute('aria-disabled', 'true')
    }
    // The rest of the app goes on.
    await row(done).click()
    await expect(window.getByRole('banner').getByTestId('header-repo')).toHaveText(basename(done))

    await button('Cancel fetching every repository').click()
    await expect(status()).toHaveText('Fetching was cancelled. 1 of 2 was fetched before that.')
    await expect(row(held).getByTestId('fetch-step')).toHaveCount(0)
    await expect(row(held).getByTestId('sync-mark')).toHaveCount(0)
    await expect(row(done).getByTestId('sync-mark')).toHaveText('↓1')
  } finally {
    await release()
  }
})

test('closing the app while it fetches leaves nothing that git started running', async () => {
  const held = await repositoryBehind()
  const { release, uploadPack, waiting } = await holdFetching(held)
  try {
    await launch([{ id: 'held', path: held }])
    await expect(status()).toHaveText('Ready')
    await button('Fetch every repository').click()
    await expect(row(held)).toHaveAccessibleName(/, fetching/)
    await expect.poll(waiting).toBe(true)
    const ended = new Promise<void>((resolve) => app!.process().once('exit', () => resolve()))
    await app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
    await ended
    // Windows ends git with the app by itself, but not what git started: an ssh, or a sign-in window.
    // The stand-in is one of those, and is still held, so it wouldn't end of itself.
    // Listing the processes starts PowerShell, which can take longer than the usual 5 s on a busy machine.
    await expect.poll(() => runningWith(uploadPack), { timeout: 15_000 }).toEqual([])
  } finally {
    await release()
  }
})
