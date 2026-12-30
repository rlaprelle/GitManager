// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { folderKey } from '../../folders'
import { commitInFixture, createScratchRepository, createStagingRepository, gitInFixture } from './fixtures'
import { GitRemotes } from '../parts/GitRemotes'
import { choosing, fixtures, folderAt, placed, sourceFor, useMadeUpHost, useRealGit, working } from './realGit'

// What only holds where repositories are on more than one host: the repositories named away-… (and what is in them) are
// a made-up second host's (madeUpHost.ts), the rest this computer's. The contract's rules on two hosts are GitCliDataSource.elsewhere*.
useRealGit()
useMadeUpHost((path) => /[\\/]away-/.test(path))

describe('GitCliDataSource with repositories on two hosts', () => {
  it('adds a repository of the other host’s by a folder inside it, under the path the app knows it by', async () => {
    const away = await createScratchRepository(fixtures, 'away-added')
    await commitInFixture(fixtures, away, 'docs/guide.md', '# Guide\n', 'Write the guide')
    const result = await choosing(join(away, 'docs')).addRepository()
    expect(placed(away)).not.toBe(away)
    expect(result.repository).toMatchObject({ name: 'away-added', path: placed(away), currentBranch: 'main', problem: null })
  })

  it('gives a repository’s turn at the network the path the app knows it by, so two hosts’ never share one', async () => {
    const away = await createScratchRepository(fixtures, 'away-turn')
    const here = await createScratchRepository(fixtures, 'here-turn')
    const remotes = new GitRemotes()
    expect(await remotes.turnOf(folderAt(away), null)).toBe(folderKey(join(placed(away), '.git')))
    expect(await remotes.turnOf(folderAt(here), null)).toBe(folderKey(join(here, '.git')))
  })

  it('says which folder of the other host’s has a branch checked out, by the path the app knows it by', async () => {
    const away = await createScratchRepository(fixtures, 'away-held')
    const worktree = join(fixtures.root, 'away-held-worktree')
    await gitInFixture(fixtures, away, 'worktree', 'add', '--quiet', '-b', 'topic', worktree)
    const { local } = await sourceFor({ id: 'repo', path: away }).getBranches('repo')
    expect(local.find((branch) => branch.name === 'topic')?.checkedOutIn).toBe(placed(worktree))
  })

  it('compares a file of a repository on one host with a file of a repository on the other, either way round', async () => {
    const away = await createScratchRepository(fixtures, 'away-compared')
    const here = await createScratchRepository(fixtures, 'here-compared')
    await writeFile(join(away, 'notes.txt'), 'one\ntwo\n')
    await writeFile(join(here, 'notes.txt'), 'one\nthree\n')
    const source = sourceFor({ id: 'away', path: away }, { id: 'here', path: here })

    const there = await source.compareFiles(working('away', 'notes.txt'), working('here', 'notes.txt'))
    const back = await source.compareFiles(working('here', 'notes.txt'), working('away', 'notes.txt'))
    expect(there.flatMap((hunk) => hunk.lines)).toEqual([' one', '-two', '+three'])
    expect(back.flatMap((hunk) => hunk.lines)).toEqual([' one', '-three', '+two'])
  })

  it('names the hook that refused a commit on the other host, with what it said', async () => {
    const away = await createStagingRepository(fixtures, 'away-hooked', { identity: true })
    const hooks = join(away, '.git', 'hooks')
    await mkdir(hooks, { recursive: true })
    await writeFile(join(hooks, 'pre-commit'), '#!/bin/sh\necho "lint failed"\nexit 1\n', { mode: 0o755 })

    const commit = sourceFor({ id: 'repo', path: away }).commit('repo', { message: 'Refused', branch: 'main' })
    await expect(commit).rejects.toThrow(/pre-commit[\s\S]*lint failed/)
  })
})
