// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { syncOf } from '../../../../src/lib/tracking'
import type { BranchSync } from '../../../../src/types/git'
import { GitCliDataSource } from '../GitCliDataSource'
import type { GitHost } from '../host/GitHost'
import { GitRepositories } from '../parts/GitRepositories'
import { cloneOriginInFixture, commitInFixture, createScratchRepository, fixtureGit, gitInFixture, originOf } from './fixtures'
import { allFixtures, checkoutRepository, fixtures, onThisComputer, sourceFor, useRealGit } from './realGit'

// GitCliDataSource on real git: what branches track, and fetch, pull and push. Its other areas are in the
// GitCliDataSource.*.spec.ts beside it.
useRealGit()

describe('GitCliDataSource saying what each branch tracks', () => {
  const upstreamOf = async (source: GitCliDataSource, branch: string) =>
    (await source.getBranches('repo')).local.find((candidate) => candidate.name === branch)!.upstream

  it('has no remotes, and no branch that tracks anything, in a repository without a remote', async () => {
    const folder = await createScratchRepository(fixtures, 'tracking-no-remote')
    const { local, remotes } = await sourceFor({ id: 'repo', path: folder }).getBranches('repo')
    expect(remotes).toEqual([])
    expect(local.map((branch) => branch.upstream)).toEqual([null])
  })

  it('lists every remote, whatever it is called', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'remote', 'add', 'team/sub', originOf(fixtures, name))
    await gitInFixture(fixtures, folder, 'remote', 'add', 'backup', originOf(fixtures, name))
    expect((await source.getBranches('repo')).remotes.sort()).toEqual(['backup', 'origin', 'team/sub'])
  })

  it('says a branch tracks nothing, although a remote has a branch of its name', async () => {
    const { source } = await checkoutRepository()
    expect((await source.getBranches('repo')).remote.map((branch) => branch.name)).toContain('origin/feature/local')
    expect(await upstreamOf(source, 'feature/local')).toBeNull()
  })

  it('names the remote branch a branch tracks, when that isn’t the one of its own name', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '--set-upstream-to=origin/main', 'feature/local')
    expect(await upstreamOf(source, 'feature/local')).toEqual({ name: 'origin/main', kind: 'remote', gone: false })
    const local = (await source.getBranches('repo')).local.find((branch) => branch.name === 'feature/local')
    // The counts are against what it tracks: its one commit isn't on origin/main.
    expect(local).toMatchObject({ ahead: 1, behind: 0 })
  })

  it('names a branch on another remote', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'remote', 'add', 'team/sub', originOf(fixtures, name))
    await gitInFixture(fixtures, folder, 'fetch', '--quiet', 'team/sub')
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '--set-upstream-to=team/sub/feature/local', 'feature/local')
    expect(await upstreamOf(source, 'feature/local')).toEqual({ name: 'team/sub/feature/local', kind: 'remote', gone: false })
  })

  it('goes on naming a remote branch that a fetch found deleted, as gone', async () => {
    const { source, name } = await checkoutRepository()
    await source.checkout('repo', { remote: 'origin/feature/remote' })
    const colleague = await cloneOriginInFixture(fixtures, name)
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')
    expect(await upstreamOf(source, 'feature/remote')).toEqual({ name: 'origin/feature/remote', kind: 'remote', gone: false })

    await source.fetch('repo')
    expect(await upstreamOf(source, 'feature/remote')).toEqual({ name: 'origin/feature/remote', kind: 'remote', gone: true })
    const local = (await source.getBranches('repo')).local.find((branch) => branch.name === 'feature/remote')
    expect(local).toMatchObject({ ahead: 0, behind: 0 })
  })

  it('names a local branch that a branch tracks, and says when that has gone', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'branch', '--quiet', 'stacked', 'feature/local')
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '--set-upstream-to=feature/local', 'stacked')
    expect(await upstreamOf(source, 'stacked')).toEqual({ name: 'feature/local', kind: 'local', gone: false })

    await gitInFixture(fixtures, folder, 'branch', '--quiet', '-D', 'feature/local')
    expect(await upstreamOf(source, 'stacked')).toEqual({ name: 'feature/local', kind: 'local', gone: true })
  })
})

describe('GitCliDataSource saying in the list how the checked-out branch stands with its remote', () => {
  /** The list's answer, which must be what the branch list says of the same branch. */
  async function syncIn(source: GitCliDataSource): Promise<BranchSync | null> {
    const { sync, currentBranch, problem } = (await source.listRepositories())[0]!
    expect(problem).toBeNull()
    expect(sync).toEqual(syncOf(currentBranch, await source.getBranches('repo')))
    return sync
  }
  const usual = { kind: 'usual', upstream: 'origin/main' }

  it('counts the commits on each side as of the last fetch, whatever the user’s status.aheadBehind says', async () => {
    const { source, folder, name } = await checkoutRepository()
    expect(await syncIn(source)).toEqual({ tracking: usual, ahead: 0, behind: 0 })
    const colleague = await cloneOriginInFixture(fixtures, name)
    await commitInFixture(fixtures, colleague, 'colleague.txt', 'hi\n', 'Colleague’s work')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    for (const file of ['a.txt', 'b.txt']) await commitInFixture(fixtures, folder, file, 'mine\n', `Add ${file}`)
    await gitInFixture(fixtures, folder, 'config', 'status.aheadBehind', 'false')
    expect(await syncIn(source)).toEqual({ tracking: usual, ahead: 2, behind: 0 })
    await source.fetch('repo')
    expect(await syncIn(source)).toEqual({ tracking: usual, ahead: 2, behind: 1 })
  })

  it('reads the branch and its upstream by their full names, when tags and a branch have those names too', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'tag', 'main')
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/tags/origin/main', 'HEAD')
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/heads/origin/main', 'HEAD')
    expect((await source.listRepositories())[0]!.currentBranch).toBe('main')
    expect(await syncIn(source)).toEqual({ tracking: usual, ahead: 0, behind: 0 })
  })

  it('tells a branch on no remote from one that isn’t tracking its namesake', async () => {
    const { source, folder } = await checkoutRepository()
    await source.checkout('repo', { local: 'feature/local' })
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'not-tracking', candidate: 'origin/feature/local' }, ahead: 0, behind: 0 })
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--no-track', '-c', 'feature/fresh')
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'local-only' }, ahead: 0, behind: 0 })
  })

  it('reads a repository on its usual upstream with four git processes, and any other with five', async () => {
    const { folder } = await checkoutRepository()
    // With this, a status not told to count would leave the counts out, and take a fifth process to find them.
    await gitInFixture(fixtures, folder, 'config', 'status.aheadBehind', 'false')
    const processesToRead = async () => {
      const { host, path } = onThisComputer(folder)
      let processes = 0
      const counting: GitHost = { ...host, run: (...args) => (processes++, host.run(...args)) }
      expect((await new GitRepositories().summarize({ host: counting, path })).problem).toBeNull()
      return processes
    }
    expect(await processesToRead()).toBe(4)
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Add mine')
    expect(await processesToRead()).toBe(4)
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--no-track', '-c', 'feature/fresh')
    expect(await processesToRead()).toBe(5)
  })

  it('names an unusual upstream, with the counts against it: another name, or a local branch', async () => {
    const { source, folder } = await checkoutRepository()
    await source.checkout('repo', { local: 'feature/local' })
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '--set-upstream-to=origin/main')
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'other', upstream: 'origin/main' }, ahead: 1, behind: 0 })
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '--set-upstream-to=main')
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'other', upstream: 'main' }, ahead: 1, behind: 0 })
  })

  it('follows a local branch in a repository with no remote, and says so once that branch is deleted', async () => {
    const folder = await createScratchRepository(fixtures, 'sync-local-upstream')
    const source = sourceFor({ id: 'repo', path: folder })
    await gitInFixture(fixtures, folder, 'branch', '--quiet', 'base')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--track', '-c', 'topic', 'base')
    await commitInFixture(fixtures, folder, 'topic.txt', 'topic\n', 'Start the topic')
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'other', upstream: 'base' }, ahead: 1, behind: 0 })
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '-D', 'base')
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'deleted', upstream: 'base', onRemote: false }, ahead: 0, behind: 0 })
  })

  it('counts no stashes in the old name of a renamed file', async () => {
    const folder = await createScratchRepository(fixtures, 'sync-header-names')
    await commitInFixture(fixtures, folder, '# stash 3', 'text\n', 'Add a file named like a header')
    await gitInFixture(fixtures, folder, 'mv', '# stash 3', 'moved.txt')
    const [listed] = await sourceFor({ id: 'repo', path: folder }).listRepositories()
    expect(listed).toMatchObject({ stashCount: 0, changedFileCount: 1, problem: null })
  })

  it('finds no usual remote among several when none is called origin', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'remote', 'rename', 'origin', 'team')
    await gitInFixture(fixtures, folder, 'remote', 'add', 'backup', originOf(fixtures, name))
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'other', upstream: 'team/main' }, ahead: 0, behind: 0 })
  })

  it('says the remote branch was deleted once a fetch has found that', async () => {
    const { source, name } = await checkoutRepository()
    await source.checkout('repo', { remote: 'origin/feature/remote' })
    const colleague = await cloneOriginInFixture(fixtures, name)
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')
    expect((await syncIn(source))!.tracking.kind).toBe('usual')
    await source.fetch('repo')
    expect(await syncIn(source)).toEqual({ tracking: { kind: 'deleted', upstream: 'origin/feature/remote', onRemote: true }, ahead: 0, behind: 0 })
  })

  it('says nothing of a detached HEAD or a branch with no commit, but that there is no remote whatever is checked out', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--orphan', 'unborn')
    expect(await syncIn(source)).toBeNull()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach', 'main')
    expect(await syncIn(source)).toBeNull()

    const noRemote = { tracking: { kind: 'no-remote' }, ahead: 0, behind: 0 }
    const alone = await createScratchRepository(fixtures, 'sync-no-remote')
    const aloneSource = sourceFor({ id: 'repo', path: alone })
    expect(await syncIn(aloneSource)).toEqual(noRemote)
    await gitInFixture(fixtures, alone, 'switch', '--quiet', '--detach')
    expect(await syncIn(aloneSource)).toEqual(noRemote)
    await gitInFixture(fixtures, alone, 'switch', '--quiet', '--orphan', 'unborn')
    expect(await syncIn(aloneSource)).toEqual(noRemote)
  })
})

describe('GitCliDataSource talking to a remote', () => {
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const branchesOf = (source: GitCliDataSource) => source.getBranches('repo')

  /** A repository with a remote, and a colleague's clone of the same origin. */
  async function withColleague() {
    const repository = await checkoutRepository()
    return { ...repository, colleague: await cloneOriginInFixture(fixtures, repository.name) }
  }

  it('fetches every remote: new commits and branches come in, deleted branches go', async () => {
    const { source, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'colleague.txt', 'hi\n', 'Colleague’s work')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main:refs/heads/feature/new')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')

    expect(await source.fetch('repo')).toEqual({ message: 'Fetched: 1 branch updated, 1 new, 1 removed' })
    const { local, remote } = await branchesOf(source)
    expect(remote.map((branch) => branch.name).sort()).toEqual(['origin/feature/local', 'origin/feature/new', 'origin/main'])
    expect(local.find((branch) => branch.name === 'main')).toMatchObject({ ahead: 0, behind: 1 })
    expect(await source.fetch('repo')).toEqual({ message: 'Fetched: everything was up to date' })
  })

  it('records the fetch as the repository’s last fetch', async () => {
    const { source, folder } = await checkoutRepository()
    await rm(join(folder, '.git', 'FETCH_HEAD'))
    expect((await source.listRepositories())[0]!.lastFetch).toBeNull()
    await source.fetch('repo')
    expect((await source.listRepositories())[0]!.lastFetch).not.toBeNull()
  })

  it('keeps the last fetch time, and what that fetch brought, when a fetch fails', async () => {
    const { source, folder } = await checkoutRepository()
    const fetchHead = join(folder, '.git', 'FETCH_HEAD')
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000)
    await utimes(fetchHead, yesterday, yesterday)
    const fetched = await readFile(fetchHead, 'utf8')
    await gitInFixture(fixtures, folder, 'remote', 'set-url', 'origin', join(fixtures.root, 'no-such-origin.git'))

    await expect(source.fetch('repo')).rejects.toThrow()
    await expect(source.pull('repo', 'main')).rejects.toThrow()
    expect((await source.listRepositories())[0]!.lastFetch).toBe(yesterday.toISOString())
    expect(await readFile(fetchHead, 'utf8')).toBe(fetched)
  })

  it('counts a fetch that reached some remotes, and says which failed', async () => {
    const { source, folder } = await checkoutRepository()
    const fetchHead = join(folder, '.git', 'FETCH_HEAD')
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000)
    await utimes(fetchHead, yesterday, yesterday)
    await gitInFixture(fixtures, folder, 'remote', 'add', 'broken', join(fixtures.root, 'no-such-origin.git'))

    await expect(source.fetch('repo')).rejects.toThrow()
    const { lastFetch } = (await source.listRepositories())[0]!
    expect(Date.parse(lastFetch!)).toBeGreaterThan(yesterday.getTime() + 3600 * 1000)
  })

  it('still has never fetched after a first fetch fails', async () => {
    const { source, folder } = await checkoutRepository()
    await rm(join(folder, '.git', 'FETCH_HEAD'))
    await gitInFixture(fixtures, folder, 'remote', 'set-url', 'origin', join(fixtures.root, 'no-such-origin.git'))
    await expect(source.fetch('repo')).rejects.toThrow()
    expect((await source.listRepositories())[0]!.lastFetch).toBeNull()
  })

  it('says when there is no remote to fetch from', async () => {
    const folder = await createScratchRepository(fixtures, 'no-remote')
    await expect(sourceFor({ id: 'repo', path: folder }).fetch('repo')).rejects.toThrow('This repository has no remote')
  })

  it('pulls by fast-forwarding the checked-out branch to what the remote has now', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'one.txt', '1\n', 'One')
    await commitInFixture(fixtures, colleague, 'two.txt', '2\n', 'Two')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')

    expect(await source.pull('repo', 'main')).toEqual({ message: 'Pulled 2 commits from origin/main' })
    expect(await tipOf(folder, 'main')).toBe(await tipOf(colleague, 'main'))
    expect(await source.pull('repo', 'main')).toEqual({ message: 'Already up to date with origin/main' })
  })

  it('doesn’t move the branch when both sides have new commits, and offers the upstream to merge instead', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Theirs')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    const before = await tipOf(folder, 'main')

    expect(await source.pull('repo', 'main')).toEqual({
      message: 'main and origin/main both have new commits, so Pull can’t just move main forward',
      mergeable: 'origin/main',
    })
    expect(await tipOf(folder, 'main')).toBe(before)
    // What was fetched stays fetched, so the branch list can show it.
    expect(await tipOf(folder, 'origin/main')).toBe(await tipOf(colleague, 'main'))
  })

  it('won’t offer to merge an upstream whose name a local branch shares: the name would mean that branch', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Theirs')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    await gitInFixture(fixtures, folder, 'branch', 'origin/main')
    const before = await tipOf(folder, 'main')

    await expect(source.pull('repo', 'main')).rejects.toThrow(
      'can’t fast-forward: main and origin/main both have new commits, and a local branch is also named origin/main, so it can’t be merged here. Rename or delete that local branch and pull again, or merge or rebase them in a terminal.',
    )
    expect(await tipOf(folder, 'main')).toBe(before)
  })

  it('names the files in the way of a pull, in words that follow “Failed: ”', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'README.md', '# Changed upstream\n', 'Edit the readme')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await writeFile(join(folder, 'README.md'), 'edited here, not committed\n')

    expect(await source.pull('repo', 'main')).toEqual({
      message: 'your changes to README.md would be overwritten by pulling origin/main. Commit or stash them first.',
      blocked: { changed: ['README.md'], untracked: [], onReturn: { conflicts: ['README.md'], unresolvable: [], unsurePlaces: [] } },
    })
  })

  it('stops a pull for changes in its way though git is set to stash them itself, which could leave conflict markers', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'README.md', 'theirs\n', 'Change the README')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await gitInFixture(fixtures, folder, 'config', 'merge.autoStash', 'true')
    await writeFile(join(folder, 'README.md'), 'mine\n')

    expect(await source.pull('repo', 'main')).toMatchObject({ blocked: { changed: ['README.md'] } })
    expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe('mine\n')
    expect(await source.getStashes('repo')).toEqual([])
  })

  it('gives git’s own words for a pull that failed for another reason, offering no stash', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'README.md', '# Changed upstream\n', 'Edit the readme')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    const before = await tipOf(folder, 'main')
    await writeFile(join(folder, '.git', 'index.lock'), '')
    await expect(source.pull('repo', 'main')).rejects.toThrow('index.lock')
    expect(await tipOf(folder, 'main')).toBe(before)
  })

  it('pulls only into a branch that is checked out, never onto a detached HEAD', async () => {
    const source = sourceFor(...allFixtures())
    await expect(source.pull('detached', 'main')).rejects.toThrow('No branch is checked out')
    const { source: onMain } = await checkoutRepository()
    await expect(onMain.pull('repo', 'feature/local')).rejects.toThrow('feature/local isn’t checked out; main is')
  })

  it('pulls from an upstream that is another branch of the same repository, with no remote to fetch from', async () => {
    const folder = await createScratchRepository(fixtures, 'local-upstream')
    const source = sourceFor({ id: 'repo', path: folder })
    const commitOn = async (branch: string, file: string) => {
      await gitInFixture(fixtures, folder, 'switch', '--quiet', branch)
      await commitInFixture(fixtures, folder, file, `${file}\n`, `Add ${file}`)
    }
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '--track', 'topic', 'main')
    await commitOn('main', 'on-main.txt')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', 'topic')

    expect(await source.pull('repo', 'topic')).toEqual({ message: 'Pulled 1 commit from main' })
    expect(await tipOf(folder, 'topic')).toBe(await tipOf(folder, 'main'))

    await commitOn('main', 'more-on-main.txt')
    await commitOn('topic', 'on-topic.txt')
    expect(await source.pull('repo', 'topic')).toEqual({
      message: 'topic and main both have new commits, so Pull can’t just move topic forward',
      mergeable: 'main',
    })
    // Nothing was fetched: the repository has still never fetched.
    expect((await source.listRepositories())[0]!.lastFetch).toBeNull()
  })

  it('refuses to pull a branch that tracks nothing, in its Pull button’s words', async () => {
    const { source, folder } = await checkoutRepository()
    // Origin has a branch of this name, which the local one was never set to track.
    await source.checkout('repo', { local: 'feature/local' })
    await expect(source.pull('repo', 'feature/local')).rejects.toThrow(
      'feature/local isn’t tracking origin/feature/local, so there is nothing to pull',
    )
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'feature/fresh')
    await expect(source.pull('repo', 'feature/fresh')).rejects.toThrow('feature/fresh is local only, so there is nothing to pull')

    const alone = await createScratchRepository(fixtures, 'nowhere-to-pull-from')
    await expect(sourceFor({ id: 'alone', path: alone }).pull('alone', 'main')).rejects.toThrow('This repository has no remote')
  })

  it('claims nothing of what a branch with no commits tracks: git doesn’t say, and Pull can’t start a branch', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--orphan', 'unborn')
    await expect(source.pull('repo', 'unborn')).rejects.toThrow(
      'unborn has no commits yet: Pull can only move a branch forward, not start one',
    )
  })

  it('says a local branch that another tracks was deleted, naming no remote', async () => {
    const folder = await createScratchRepository(fixtures, 'local-upstream-deleted')
    await gitInFixture(fixtures, folder, 'branch', '--quiet', 'base')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--track', '-c', 'stacked', 'base')
    await gitInFixture(fixtures, folder, 'branch', '--quiet', '-D', 'base')
    await expect(sourceFor({ id: 'repo', path: folder }).pull('repo', 'stacked')).rejects.toThrow(/^base was deleted$/)
  })

  it('says when the upstream branch was deleted on the remote, and pushes it back when asked', async () => {
    const { source, folder, name, colleague } = await withColleague()
    await source.checkout('repo', { remote: 'origin/feature/remote' })
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', '--delete', 'feature/remote')

    await expect(source.pull('repo', 'feature/remote')).rejects.toThrow('origin/feature/remote was deleted')
    expect(await source.push('repo', 'feature/remote')).toEqual({ message: 'Pushed feature/remote, creating origin/feature/remote again' })
    expect(await tipOf(originOf(fixtures, name), 'feature/remote')).toBe(await tipOf(folder, 'feature/remote'))
  })

  it('says only that it pushed when the branch it thought deleted is on the remote after all', async () => {
    const { source, folder, name } = await checkoutRepository()
    await source.checkout('repo', { remote: 'origin/feature/remote' })
    await commitInFixture(fixtures, folder, 'more.txt', 'more\n', 'More')
    // Gone here, as after a fetch that found it deleted; a colleague has pushed it back since.
    await gitInFixture(fixtures, folder, 'update-ref', '-d', 'refs/remotes/origin/feature/remote')
    expect((await branchesOf(source)).local.find((branch) => branch.name === 'feature/remote')?.upstream?.gone).toBe(true)

    expect((await source.push('repo', 'feature/remote')).message).toMatch(/^Pushed \d+ commits? to origin\/feature\/remote$/)
    expect(await tipOf(originOf(fixtures, name), 'feature/remote')).toBe(await tipOf(folder, 'feature/remote'))
  })

  /** A colleague commits to a branch of origin's and pushes it, so that origin has commits the repository lacks. */
  async function colleagueAddsTo(colleague: string, branch: string): Promise<void> {
    await gitInFixture(fixtures, colleague, 'switch', '--quiet', branch)
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Theirs')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', branch)
  }

  it('sends a refused push of a branch it thought deleted to Fetch first: there is nothing to pull from until then', async () => {
    const { source, folder, name, colleague } = await withColleague()
    await source.checkout('repo', { remote: 'origin/feature/remote' })
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    await gitInFixture(fixtures, folder, 'update-ref', '-d', 'refs/remotes/origin/feature/remote')
    await colleagueAddsTo(colleague, 'feature/remote')

    await expect(source.push('repo', 'feature/remote')).rejects.toThrow(
      'origin/feature/remote is on the remote again, with commits that feature/remote doesn’t have. Fetch, pull them, then push again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'feature/remote')).toBe(await tipOf(colleague, 'feature/remote'))
  })

  it('sends a refused first push to Fetch and Merge, since a branch that tracks nothing can’t be pulled', async () => {
    const { source, folder, name, colleague } = await withColleague()
    await source.checkout('repo', { local: 'feature/local' })
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    await colleagueAddsTo(colleague, 'feature/local')

    await expect(source.push('repo', 'feature/local')).rejects.toThrow(
      'origin/feature/local has commits that feature/local doesn’t have, and feature/local doesn’t track it yet. Fetch, merge origin/feature/local into feature/local, then push again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'feature/local')).toBe(await tipOf(colleague, 'feature/local'))
    // The refused push left it tracking nothing, as it was.
    expect((await branchesOf(source)).local.find((branch) => branch.name === 'feature/local')?.upstream).toBeNull()
  })

  it('pushes the branch’s new commits to its upstream', async () => {
    const { source, folder, name } = await checkoutRepository()
    await commitInFixture(fixtures, folder, 'a.txt', 'a\n', 'A')
    await commitInFixture(fixtures, folder, 'b.txt', 'b\n', 'B')

    expect(await source.push('repo', 'main')).toEqual({ message: 'Pushed 2 commits to origin/main' })
    expect(await tipOf(originOf(fixtures, name), 'main')).toBe(await tipOf(folder, 'main'))
    expect((await branchesOf(source)).local.find((branch) => branch.name === 'main')).toMatchObject({ ahead: 0 })
    expect(await source.push('repo', 'main')).toEqual({ message: 'Nothing to push; origin/main is up to date' })
  })

  it('trusts the remote, not an out-of-date remote branch here, about whether there was anything to push', async () => {
    const { source, folder, name } = await checkoutRepository()
    const before = await tipOf(folder, 'origin/main')
    await commitInFixture(fixtures, folder, 'a.txt', 'a\n', 'A')
    await gitInFixture(fixtures, folder, 'push', '--quiet', originOf(fixtures, name), 'main:main')
    // Whether a push by path moves origin/main here depends on the git version (2.56 does, 2.46 doesn't),
    // so put it back: origin has the commit, and this repository's idea of origin/main is out of date.
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/origin/main', before)
    expect((await branchesOf(source)).local.find((branch) => branch.name === 'main')).toMatchObject({ ahead: 1 })

    expect(await source.push('repo', 'main')).toEqual({ message: 'Nothing to push; origin/main is up to date' })
  })

  it('pushes to the upstream it tracks, even under another name', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'mine', '--track', 'origin/feature/remote')
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')

    expect(await source.push('repo', 'mine')).toEqual({ message: 'Pushed 1 commit to origin/feature/remote' })
    expect(await tipOf(originOf(fixtures, name), 'feature/remote')).toBe(await tipOf(folder, 'mine'))
    await expect(fixtureGit(originOf(fixtures, name), 'rev-parse', '--verify', '--quiet', 'refs/heads/mine')).rejects.toThrow()
  })

  it('refuses a push the remote is ahead of, and changes nothing there', async () => {
    const { source, folder, name, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Theirs')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')

    await expect(source.push('repo', 'main')).rejects.toThrow(
      'origin/main has commits that main doesn’t have. Pull them first, then push again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'main')).toBe(await tipOf(colleague, 'main'))
  })

  it('passes on the remote’s reason when a hook there refuses the push', async () => {
    const { source, folder, name } = await checkoutRepository()
    // Executable, or git off Windows skips the hook (with only a hint) and the push goes through.
    await writeFile(join(originOf(fixtures, name), 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    await commitInFixture(fixtures, folder, 'mine.txt', 'mine\n', 'Mine')
    await expect(source.push('repo', 'main')).rejects.toThrow('the remote refused the push: pre-receive hook declined')
  })

  const upstreamNameOf = async (folder: string, branch: string) =>
    (await fixtureGit(folder, 'rev-parse', '--abbrev-ref', `${branch}@{upstream}`)).trim()

  it('pushes a branch that tracks nothing to origin as a new branch, and it tracks that from then on', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'feature/fresh')
    await commitInFixture(fixtures, folder, 'fresh.txt', 'fresh\n', 'Fresh work')
    expect(await source.push('repo', 'feature/fresh')).toEqual({
      message: 'Pushed feature/fresh to origin as a new branch; it now tracks origin/feature/fresh',
    })
    expect(await tipOf(originOf(fixtures, name), 'feature/fresh')).toBe(await tipOf(folder, 'feature/fresh'))
    expect(await upstreamNameOf(folder, 'feature/fresh')).toBe('origin/feature/fresh')
  })

  it('pushes a branch that isn’t tracking origin’s branch of its name onto that branch, and says it tracks it now', async () => {
    const { source, folder, name } = await checkoutRepository()
    await source.checkout('repo', { local: 'feature/local' })
    await commitInFixture(fixtures, folder, 'more.txt', 'more\n', 'More work')
    expect(await source.push('repo', 'feature/local')).toEqual({
      message: 'Pushed feature/local to origin/feature/local, which it now tracks',
    })
    expect(await tipOf(originOf(fixtures, name), 'feature/local')).toBe(await tipOf(folder, 'feature/local'))
    expect(await upstreamNameOf(folder, 'feature/local')).toBe('origin/feature/local')
  })

  it('makes a first push to the only remote when it isn’t called origin, and has nowhere to push with several', async () => {
    const { source, folder, name } = await checkoutRepository()
    const pushNew = async (branch: string) => {
      await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', branch, 'main')
      await commitInFixture(fixtures, folder, `${branch}.txt`, `${branch}\n`, `Work on ${branch}`)
      return source.push('repo', branch)
    }
    await gitInFixture(fixtures, folder, 'remote', 'rename', 'origin', 'upstream')
    expect(await pushNew('first')).toEqual({ message: 'Pushed first to upstream as a new branch; it now tracks upstream/first' })
    expect(await tipOf(originOf(fixtures, name), 'first')).toBe(await tipOf(folder, 'first'))

    await gitInFixture(fixtures, folder, 'remote', 'add', 'backup', originOf(fixtures, name))
    await expect(pushNew('second')).rejects.toThrow('No remote is called origin, so there is nowhere to push it')
    await expect(fixtureGit(originOf(fixtures, name), 'rev-parse', '--verify', '--quiet', 'second')).rejects.toThrow()
  })

  /**
   * Runs fetch, pull and push against a stand-in ssh, then a read, and answers what ssh was started with
   * each time ("require=<SSH_ASKPASS_REQUIRE> gcm=<GCM_INTERACTIVE>").
   */
  async function sshEnvironmentsDuringNetworkOperations(): Promise<string[]> {
    const { source, folder } = await checkoutRepository()
    // A stand-in ssh that records what it was started with, then fails as an unreachable server would.
    const record = join(folder, '..', `${basename(folder)}-ssh.log`).replaceAll('\\', '/')
    const fakeSsh = join(folder, '..', `${basename(folder)}-ssh.sh`).replaceAll('\\', '/')
    await writeFile(fakeSsh, `#!/bin/sh\necho "require=$SSH_ASKPASS_REQUIRE gcm=$GCM_INTERACTIVE" >> '${record}'\nexit 255\n`)
    await gitInFixture(fixtures, folder, 'config', 'core.sshCommand', `sh '${fakeSsh}'`)
    await gitInFixture(fixtures, folder, 'remote', 'set-url', 'origin', 'ssh://git@example.invalid/repo.git')
    await commitInFixture(fixtures, folder, 'a.txt', 'a\n', 'A')

    const sshStarts = async () => (await readFile(record, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean)
    // Git may start ssh more than once per command; each operation must start it at least once.
    let started = 0
    for (const operation of [() => source.fetch('repo'), () => source.pull('repo', 'main'), () => source.push('repo', 'main')]) {
      await expect(operation()).rejects.toThrow()
      expect((await sshStarts()).length).toBeGreaterThan(started)
      started = (await sshStarts()).length
    }
    await source.getBranches('repo')
    expect(await sshStarts()).toHaveLength(started)
    return sshStarts()
  }

  // Windows only: Git for Windows has a sign-in window (git-askpass.exe) beside it, which ssh is told to use.
  it.skipIf(process.platform !== 'win32')('lets ssh ask for sign-in during fetch, pull and push, and nothing else', async () => {
    const started = await sshEnvironmentsDuringNetworkOperations()
    expect(started).toEqual(Array(started.length).fill('require=force gcm='))
  })

  // Off Windows git has no sign-in window beside it; forcing SSH_ASKPASS there would leave ssh nothing to ask with.
  it.skipIf(process.platform === 'win32')('lets fetch, pull and push sign in off Windows, without forcing a sign-in window on ssh', async () => {
    const started = await sshEnvironmentsDuringNetworkOperations()
    expect(started).toEqual(Array(started.length).fill('require= gcm='))
  })

  it('says when there is no remote to push to', async () => {
    const folder = await createScratchRepository(fixtures, 'nowhere-to-push')
    await expect(sourceFor({ id: 'repo', path: folder }).push('repo', 'main')).rejects.toThrow('This repository has no remote')
  })
})
