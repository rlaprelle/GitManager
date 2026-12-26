// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, join, sep } from 'node:path'
import { notSignedIn } from '../../../../src/lib/fetchAll'
import { BEING_FETCHED } from '../../../../src/lib/remoteButtons'
import type { FetchAllStep, Repository } from '../../../../src/types/git'
import { type RepositoryCatalog, RepositoryLibrary, type StoredRepository } from '../../library/RepositoryLibrary'
import { GitCliDataSource } from '../GitCliDataSource'
import { gitParts } from '../gitParts'
import { cloneOriginInFixture, commitInFixture, createScratchRepository, gitInFixture, originOf } from './fixtures'
import type { GitHost } from '../host/GitHost'
import { GitRemotes } from '../parts/GitRemotes'
import { checkoutRepository, fixtures, holdFetching, memoryCatalog, onThisComputer, sourceFor, useRealGit } from './realGit'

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
    const worktree = join(fixtures.root, `${name}-halfway`)
    await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', '--track', '-b', 'halfway', worktree, 'origin/main')
    const release = await holdFetching(folder, 'slow')
    try {
      const source = sourceFor({ id: 'repo', path: folder })
      const run = source.fetchAll(() => {})
      // Origin is fetched first: its new commit is here before the other remote answers.
      await expect.poll(async () => (await source.listRepositories())[0]!.sync, { timeout: 20_000 }).toMatchObject({ behind: 1 })
      await source.cancelFetchAll()
      const result = await run
      expect(result).toMatchObject({ cancelled: true, total: 1, ended: [] })
      expect(result.partlyFetched).toEqual(await source.listRepositories())
      expect(result.partlyFetched).toMatchObject(Array(2).fill({ sync: { behind: 1 }, fetchProblem: null }))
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
})

describe('fetching every repository with real git: worktrees', () => {
  /** A repository a commit behind its remote, with worktrees on branches that track the same one. */
  async function behindWithWorktrees(count: number) {
    const { folder, name } = await repositoryBehind()
    const worktrees = Array.from({ length: count }, (_, i) => join(fixtures.root, `${name}-beside-${i + 1}`))
    for (const worktree of worktrees) {
      await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', '--track', '-b', basename(worktree), worktree, 'origin/main')
    }
    return { folder, worktrees }
  }

  type RunThrough = (args: string[], start: () => Promise<string>) => Promise<string>

  /** A source whose git runs through `run`, for what it starts and when. */
  function sourceThrough(run: RunThrough, ...saved: StoredRepository[]) {
    return sourceOver(memoryCatalog(saved), run)
  }

  function sourceOver(catalog: RepositoryCatalog, run: RunThrough) {
    const { host } = onThisComputer(fixtures.root)
    const watched: GitHost = { ...host, run: (path, args, options) => run(args, () => host.run(path, args, options)) }
    const library = new RepositoryLibrary(catalog, { chooseFolder: async () => null }, () => watched)
    return new GitCliDataSource(library, gitParts())
  }

  it('doesn’t touch a worktree of a repository while the repository is being fetched, though both were added', async () => {
    const { folder, worktrees: [worktree] } = await behindWithWorktrees(1)
    const source = sourceFor({ id: 'worktree', path: worktree! }, { id: 'repo', path: folder })
    const release = await holdFetching(folder)
    const begun: string[] = []
    let whileHeld: Promise<string[]> | undefined
    // Nothing has been listed yet: which folders are one repository's is found out first.
    const result = await source.fetchAll((step) => {
      if (step.kind !== 'fetching') return
      begun.push(step.repoId)
      whileHeld ??= expect(source.fetch('worktree')).rejects.toThrow(BEING_FETCHED).then(() => [...begun]).finally(release)
    })
    expect(await whileHeld).toEqual(['repo'])
    expect(begun).toEqual(['repo'])
    expect(result.total).toBe(1)
    expect(result.ended).toMatchObject([{ id: 'repo', worktreeOf: null, fetchProblem: null, sync: { behind: 1 } }])
    expect(result.worktrees).toMatchObject([{ id: 'worktree', worktreeOf: 'repo', fetchProblem: null, sync: { behind: 1 } }])
  })

  it('waits for a fetch begun in a worktree before anything had been listed', async () => {
    const { folder, worktrees: [worktree] } = await behindWithWorktrees(1)
    let begun = () => {}
    const fetchBegun = new Promise<void>((resolve) => (begun = resolve))
    const source = sourceThrough(
      (args, start) => {
        if (args[0] === 'fetch') begun()
        return start()
      },
      { id: 'worktree', path: worktree! },
      { id: 'repo', path: folder },
    )
    const release = await holdFetching(folder)
    const events: string[] = []
    const alone = source.fetch('worktree')
    await Promise.race([fetchBegun, alone])
    const run = source.fetchAll((step) => {
      events.push(step.kind)
      // Long enough for a fetch that didn't wait to begin.
      if (step.kind === 'waiting') setTimeout(() => (events.push('released'), void release()), 500)
    })
    await Promise.all([alone, run])
    expect(events).toEqual(['waiting', 'released', 'fetching', 'ended'])
  })

  it('goes on with the others when one is removed just as its fetch ends', async () => {
    const [{ folder: lost }, { folder: other }] = [await repositoryBehind(), await repositoryBehind()]
    await gitInFixture(fixtures, lost, 'remote', 'rename', 'origin', 'of-the-lost')
    const catalog = memoryCatalog([{ id: 'lost', path: lost }, { id: 'other', path: other }])
    let ending = false
    let removed = () => {}
    const whenRemoved = new Promise<void>((resolve) => (removed = resolve))
    // The first time the list is read after that fetch, the repository is still there; then no more.
    const losing: RepositoryCatalog = {
      ...catalog,
      list: async () => {
        const listed = await catalog.list()
        if (!ending) return listed
        ending = false
        await catalog.remove(['lost'])
        removed()
        return listed
      },
    }
    const source = sourceOver(losing, async (args, start) => {
      if (args[0] !== 'fetch') return start()
      if (args.at(-1) !== 'of-the-lost') await whenRemoved
      const answer = await start()
      ending = args.at(-1) === 'of-the-lost'
      return answer
    })
    const { cancelled, ended } = await source.fetchAll(() => {})
    expect(cancelled).toBe(false)
    expect(ended.find(({ id }) => id === 'other')).toMatchObject({ fetchProblem: null, sync: { behind: 1 } })
    expect((await source.listRepositories()).map(({ id }) => id)).toEqual(['other'])
  })

  it('cancelled while it finds out which folders there are, asks about no more of them', async () => {
    const { folder } = await repositoryBehind()
    let asked = 0
    const source = sourceThrough(
      (_args, start) => {
        asked++
        void source.cancelFetchAll()
        return start()
      },
      ...Array.from({ length: 30 }, (_, i) => ({ id: `repo-${i}`, path: folder })),
    )
    expect(await source.fetchAll(() => {})).toMatchObject({ cancelled: true, total: 0 })
    // Those that were being asked about already.
    expect(asked).toBeLessThanOrEqual(8)
    expect(await source.listRepositories()).toHaveLength(30)
  })

  it('gives a repository one turn at the network from any of its folders, however its git folder is written', async () => {
    const { folder, worktrees: [worktree] } = await behindWithWorktrees(1)
    const remotes = new GitRemotes()
    const turn = await remotes.turnOf(onThisComputer(folder), null)
    const commonDir = join(folder, '.git')
    expect(await remotes.turnOf(onThisComputer(worktree!), null)).toBe(turn)
    for (const written of [commonDir, commonDir.toUpperCase(), `${commonDir.replaceAll(sep, '/')}/`]) {
      expect(await remotes.turnOf(onThisComputer(folder), written), written).toBe(turn)
    }
    const other = await createScratchRepository(fixtures, 'another-turn')
    expect(await remotes.turnOf(onThisComputer(other), null)).not.toBe(turn)
  })

  it('fetches a listed repository without worktrees with no process more than its remotes and its row take', async () => {
    const { folder } = await repositoryBehind()
    const started: string[] = []
    const source = sourceThrough((args, start) => (started.push(args[0]!), start()), { id: 'repo', path: folder })
    await source.listRepositories()
    started.length = 0
    expect(await source.fetchAll(() => {})).toMatchObject({ total: 1, worktrees: [] })
    // What there is to fetch, the fetch (and where it is recorded), and the row: its status, its remotes and its latest commit.
    expect(started.sort()).toEqual(['config', 'fetch', 'log', 'remote', 'remote', 'rev-parse', 'status'])
  })

  it('reads no more than eight rows at once after it, whichever repositories they are of', async () => {
    const [one, two] = [await behindWithWorktrees(6), await behindWithWorktrees(6)]
    let toFetch = 2
    let bothFetched = () => {}
    const whenBothFetched = new Promise<void>((resolve) => (bothFetched = resolve))
    let reading = 0
    let most = 0
    const source = sourceThrough(
      async (args, start) => {
        if (args[0] === 'fetch') {
          const answer = await start()
          if (--toFetch === 0) bothFetched()
          await whenBothFetched
          return answer
        }
        // One for each row that is read. They last long enough for all that may be read at once to begin.
        if (args[0] !== 'status') return start()
        most = Math.max(most, ++reading)
        await new Promise((resolve) => setTimeout(resolve, 200))
        return start().finally(() => reading--)
      },
      { id: 'one', path: one.folder },
      { id: 'two', path: two.folder },
    )
    const { worktrees } = await source.fetchAll(() => {})
    expect(worktrees).toHaveLength(12)
    expect(most).toBe(8)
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
