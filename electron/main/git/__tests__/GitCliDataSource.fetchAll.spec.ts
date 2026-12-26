// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { notSignedIn } from '../../../../src/lib/fetchAll'
import { BEING_FETCHED } from '../../../../src/lib/remoteButtons'
import type { FetchAllStep, Repository } from '../../../../src/types/git'
import type { GitCliDataSource } from '../GitCliDataSource'
import { cloneOriginInFixture, commitInFixture, createScratchRepository, gitInFixture, originOf } from './fixtures'
import type { GitHost } from '../host/GitHost'
import { GitRemotes } from '../parts/GitRemotes'
import { checkoutRepository, fixtures, holdFetching, onThisComputer, sourceFor, useRealGit } from './realGit'

// Fetching every repository with real git, beyond the rules of the contract: whether git and ssh were allowed to ask, which
// remotes of a repository are fetched, and what its reasons say. The order of it all has its tests in src/lib/fetchAll.
useRealGit()

const path = (name: string) => join(fixtures.root, name).replaceAll('\\', '/')

/** A repository with a remote, whose origin has a commit by a colleague that it hasn't fetched. */
async function repositoryBehind() {
  const { folder, name } = await checkoutRepository()
  const colleague = await cloneOriginInFixture(fixtures, name)
  await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Work of a colleague')
  await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
  return { folder, name }
}

/** Runs it, answering how each repository ended, by its id in the list, and the kinds of steps it went through. */
async function fetchAll(source: GitCliDataSource) {
  const steps: FetchAllStep[] = []
  const { ended } = await source.fetchAll((step) => steps.push(step))
  const byId = Object.fromEntries(ended.map((repository) => [repository.id, repository])) as Record<string, Repository>
  const askedFor = steps.flatMap((step) => (step.kind === 'signing-in' ? [step.repoId] : []))
  return { steps, ended: byId, askedFor }
}

let sshStandIns = 0

/**
 * A stand-in ssh for servers that want a sign-in. Told it may not ask (as the quiet pass does), it refuses as ssh would
 * until somebody has signed in; asked properly, it signs in, or is refused when the user `cancels`. Then it runs git's
 * side of the remote here. `asked` answers the hosts somebody was asked to sign in to.
 */
async function standInSsh({ cancels }: { cancels: boolean }) {
  const name = `ssh-${++sshStandIns}`
  const [script, asked, signedIn] = [path(`${name}.sh`), path(`${name}-asked.txt`), path(`${name}-signed-in`)]
  await writeFile(asked, '')
  await writeFile(
    script,
    [
      '#!/bin/sh',
      // Git first asks an ssh it doesn’t know which kind it is.
      '[ "$1" = -G ] && exit 1',
      'for last; do :; done',
      'host=$(printf "%s\\n" "$@" | grep @)',
      'refuse() { echo "$host: Permission denied (publickey)." >&2; exit 255; }',
      `if [ ! -e "${signedIn}-$host" ]; then`,
      '  [ "$SSH_ASKPASS" = false ] && [ "$SSH_ASKPASS_REQUIRE" = force ] && [ "$GCM_INTERACTIVE" = never ] && refuse',
      `  echo "$host" >> '${asked}'`,
      cancels ? '  refuse' : `  touch "${signedIn}-$host"`,
      'fi',
      'eval "$last"',
      '',
    ].join('\n'),
  )
  const over = async (host: string) => {
    const { folder, name: repository } = await repositoryBehind()
    await gitInFixture(fixtures, folder, 'config', 'core.sshCommand', `sh '${script}'`)
    const origin = originOf(fixtures, repository).replaceAll('\\', '/')
    await gitInFixture(fixtures, folder, 'remote', 'set-url', 'origin', `git@${host}:${origin}`)
    return folder
  }
  return { over, asked: async () => (await readFile(asked, 'utf8')).split('\n').filter(Boolean) }
}

describe('fetching every repository with real git: signing in', () => {
  it('asks once for a host, after everything that needs no sign-in, and fetches the others on it quietly', async () => {
    const ssh = await standInSsh({ cancels: false })
    const { folder: open } = await repositoryBehind()
    const source = sourceFor(
      { id: 'first', path: await ssh.over('private.test') },
      { id: 'second', path: await ssh.over('private.test') },
      { id: 'open', path: open },
    )
    const { steps, ended, askedFor } = await fetchAll(source)
    expect(await ssh.asked()).toEqual(['git@private.test'])
    expect(askedFor).toEqual(['first'])
    expect(Object.values(ended).map(({ fetchProblem, sync }) => [fetchProblem, sync])).toEqual(
      Array(3).fill([null, expect.objectContaining({ behind: 1 })]),
    )
    const openEnded = steps.findIndex((step) => step.kind === 'ended' && step.repository.id === 'open')
    expect(openEnded).toBeLessThan(steps.findIndex((step) => step.kind === 'signing-in'))
  })

  it('asks nothing more for a host once a sign-in there wasn’t completed, and goes on with the next', async () => {
    const ssh = await standInSsh({ cancels: true })
    const source = sourceFor(
      { id: 'first', path: await ssh.over('private.test') },
      { id: 'second', path: await ssh.over('private.test') },
      { id: 'other', path: await ssh.over('elsewhere.test') },
    )
    const { ended } = await fetchAll(source)
    expect(await ssh.asked()).toEqual(['git@private.test', 'git@elsewhere.test'])
    expect(ended.first!.fetchProblem).toBe(notSignedIn('private.test'))
    expect(ended.second!.fetchProblem).toBe(notSignedIn('private.test'))
    expect(ended.other!.fetchProblem).toBe(notSignedIn('elsewhere.test'))
  })
})

describe('fetching every repository with real git: what it fetches', () => {
  it('fetches each remote of a repository, naming the one that failed, and leaves out those git fetch --all does', async () => {
    const { folder, name } = await repositoryBehind()
    await gitInFixture(fixtures, folder, 'remote', 'add', 'backup', path('gone-backup.git'))
    for (const [skipped, setting] of [['team/sub', 'skipFetchAll'], ['old', 'skipDefaultUpdate']] as const) {
      await gitInFixture(fixtures, folder, 'remote', 'add', skipped, originOf(fixtures, name))
      await gitInFixture(fixtures, folder, 'config', `remote.${skipped}.${setting}`, 'yes')
    }
    // The last setting git reads is the one that holds: here the repository takes back what it said before.
    await gitInFixture(fixtures, folder, 'remote', 'add', 'kept', originOf(fixtures, name))
    await gitInFixture(fixtures, folder, 'config', 'remote.kept.skipDefaultUpdate', 'true')
    await gitInFixture(fixtures, folder, 'config', 'remote.kept.skipFetchAll', 'false')
    const source = sourceFor({ id: 'repo', path: folder })
    const { ended } = await fetchAll(source)
    expect(ended.repo!.fetchProblem).toMatch(/^backup: .*gone-backup\.git/)
    expect(ended.repo!.sync).toMatchObject({ behind: 1 })
    expect((await source.getBranches('repo')).remote.map((branch) => branch.name.split('/')[0])).not.toContain('team')
    expect((await source.getBranches('repo')).remote.some((branch) => branch.name.startsWith('old/'))).toBe(false)
    expect((await source.getBranches('repo')).remote.map((branch) => branch.name)).toContain('kept/main')
    // As git itself does.
    await gitInFixture(fixtures, folder, 'remote', 'remove', 'backup')
    const all = await gitInFixture(fixtures, folder, '-c', 'advice.fetchShowForcedUpdates=false', 'fetch', '--all')
    expect(all).not.toMatch(/team|old/)
    expect(all).toContain('kept')
  })

  it('cancelled halfway through a repository’s remotes, answers it as it is now, with what had been fetched', async () => {
    const { folder, name } = await repositoryBehind()
    await gitInFixture(fixtures, folder, 'remote', 'add', 'slow', originOf(fixtures, name))
    const release = await holdFetching(folder, 'slow')
    try {
      const source = sourceFor({ id: 'repo', path: folder })
      const run = source.fetchAll(() => {})
      // Origin is fetched first: its new commit is here before the other remote answers.
      await expect.poll(async () => (await source.listRepositories())[0]!.sync, { timeout: 20_000 }).toMatchObject({ behind: 1 })
      await source.cancelFetchAll()
      const result = await run
      expect(result).toMatchObject({ cancelled: true, total: 1, ended: [] })
      expect(result.partlyFetched).toEqual([(await source.listRepositories())[0]])
      expect(result.partlyFetched[0]).toMatchObject({ sync: { behind: 1 }, fetchProblem: null })
    } finally {
      await release()
    }
  })

  it('starts no git once it is cancelled, though signing in was still being worked out', async () => {
    const { folder } = await repositoryBehind()
    const here = onThisComputer(folder)
    const stop = new AbortController()
    const started: string[][] = []
    const host: GitHost = {
      ...here.host,
      run: (path, args, options) => (started.push(args), here.host.run(path, args, options)),
      networkAccess: async () => (stop.abort(), { env: {}, settings: [] }),
    }
    expect(await new GitRemotes().fetchRemote({ ...here, host }, 'origin', { maySignIn: true, signal: stop.signal })).toMatchObject({ ok: false })
    expect(started).toEqual([])
  })

  it('says only that a repository’s folder is gone once it is, not also that it couldn’t be fetched', async () => {
    const broken = await createScratchRepository(fixtures, 'failed-then-gone')
    await gitInFixture(fixtures, broken, 'remote', 'add', 'origin', path('gone-origin.git'))
    const source = sourceFor({ id: 'broken', path: broken })
    await fetchAll(source)
    expect((await source.listRepositories())[0]).toMatchObject({ problem: null, fetchProblem: expect.stringMatching(/\w/) })
    await rm(broken, { recursive: true, force: true })
    expect((await source.listRepositories())[0]).toMatchObject({ problem: 'Folder not found', fetchProblem: null })
  })

  it('leaves out a repository it can’t read: its row says why already', async () => {
    const { folder } = await repositoryBehind()
    const gone = await createScratchRepository(fixtures, 'gone-before-fetching')
    await rm(gone, { recursive: true, force: true })
    const source = sourceFor({ id: 'gone', path: gone }, { id: 'repo', path: folder })
    const result = await source.fetchAll(() => {})
    expect(result).toMatchObject({ cancelled: false, total: 1 })
    expect(result.ended.map(({ id }) => id)).toEqual(['repo'])
  })

  it('doesn’t touch a worktree of a repository while the repository is being fetched', async () => {
    const { folder } = await repositoryBehind()
    const worktree = path('fetch-all-worktree')
    await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', '-b', 'beside', worktree)
    const source = sourceFor({ id: 'repo', path: folder }, { id: 'worktree', path: worktree })
    await source.listRepositories()
    const release = await holdFetching(folder)
    const begun: string[] = []
    let whileHeld: Promise<string[]> | undefined
    const { ended } = await source.fetchAll((step) => {
      if (step.kind !== 'fetching') return
      begun.push(step.repoId)
      whileHeld ??= expect(source.fetch('worktree')).rejects.toThrow(BEING_FETCHED).then(() => [...begun]).finally(release)
    })
    expect(await whileHeld).toEqual(['repo'])
    expect(begun).toEqual(['repo', 'worktree'])
    expect(ended.map(({ id, fetchProblem }) => [id, fetchProblem])).toEqual([['repo', null], ['worktree', null]])
    expect(ended.map(({ worktreeOf }) => worktreeOf)).toEqual([null, 'repo'])
  })
})

describe('fetching every repository with real git: its reasons', () => {
  it('never shows what a remote’s address has to sign in with', async () => {
    const server = createServer((_request, response) => response.writeHead(500).end())
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const at = `127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      const { folder } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'remote', 'set-url', 'origin', `http://sam:s3cret@${at}/team/tools.git`)
      const source = sourceFor({ id: 'repo', path: folder })
      const { fetchProblem } = (await fetchAll(source)).ended.repo!
      expect(fetchProblem).toContain(at)
      expect(fetchProblem).not.toMatch(/s3cret|sam/)
      const refusal = (await source.fetch('repo').catch((error: unknown) => error)) as Error
      expect(refusal.message).toContain(at)
      expect(refusal.message).not.toContain('s3cret')
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
