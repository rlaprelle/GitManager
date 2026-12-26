// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GitCliDataSource } from '../GitCliDataSource'
import { gitParts } from '../gitParts'
import { cloneOriginInFixture, commitInFixture, fixtureGit, gitInFixture, originOf } from './fixtures'
import { checkoutRepository, failingPostCheckoutHook, fixtures, onThisComputer, sourceFor, useRealGit } from './realGit'
import { checkoutHeldRefusal, deleteHeldRefusal } from '../../../../src/lib/worktrees'
import { deleteBranch as deleteWithContext } from '../deleteBranch'

// GitCliDataSource on real git: checking out, creating and deleting branches. Its other areas are in the
// GitCliDataSource.*.spec.ts beside it.
useRealGit()

/** Adds a worktree beside the repository with `branch` checked out in it, and answers its folder. */
async function worktreeHolding(folder: string, branch: string): Promise<string> {
  const worktree = `${folder}-worktree`
  await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', worktree, branch)
  return worktree
}

/**
 * Leaves a worktree in the middle of rebasing `branch`, on a detached HEAD: git goes on refusing the branch elsewhere,
 * but its list of branches says no folder has it.
 */
async function worktreeRebasing(folder: string, branch: string): Promise<void> {
  const worktree = await worktreeHolding(folder, branch)
  const stopped = gitInFixture(fixtures, worktree, 'rebase', '--quiet', '--exec', 'exit 1', 'HEAD~1')
  await expect(stopped).rejects.toThrow()
  expect((await fixtureGit(worktree, 'branch', '--show-current')).trim()).toBe('')
}

describe('GitCliDataSource listing branches that worktrees have checked out', () => {
  const heldIn = async (source: GitCliDataSource, repoId = 'repo') =>
    Object.fromEntries((await source.getBranches(repoId)).local.map((branch) => [branch.name, branch.checkedOutIn]))

  it('says where the other’s branch is, and not its own, from the repository and from the worktree', async () => {
    const { folder } = await checkoutRepository()
    const worktree = await worktreeHolding(folder, 'feature/local')
    const source = sourceFor({ id: 'repo', path: folder }, { id: 'worktree', path: worktree })
    expect(await heldIn(source)).toEqual({ main: undefined, 'feature/local': worktree })
    expect(await heldIn(source, 'worktree')).toEqual({ main: folder, 'feature/local': undefined })
  })

  it('still says so of a worktree whose folder was deleted, as git still keeps the branch for it', async () => {
    const { source, folder } = await checkoutRepository()
    const worktree = await worktreeHolding(folder, 'feature/local')
    await rm(worktree, { recursive: true })
    expect(await heldIn(source)).toEqual({ main: undefined, 'feature/local': worktree })
    await expect(source.checkout('repo', { local: 'feature/local' })).rejects.toThrow(checkoutHeldRefusal('feature/local', worktree))
  })

  // Git names a bare repository's folder for the branch its HEAD names, but lets a worktree check it out.
  it('doesn’t count a bare repository, which has no files, as having its branch checked out', async () => {
    const { folder, name } = await checkoutRepository()
    const bare = originOf(fixtures, name)
    const [first, second] = [`${folder}-first`, `${folder}-second`]
    await gitInFixture(fixtures, bare, 'worktree', 'add', '--quiet', first, 'feature/local')
    await gitInFixture(fixtures, bare, 'worktree', 'add', '--quiet', second, 'feature/remote')
    const source = sourceFor({ id: 'repo', path: first })
    expect(await heldIn(source)).toEqual({ main: undefined, 'feature/local': undefined, 'feature/remote': second })
    expect(await source.checkout('repo', { local: 'main' })).toMatchObject({ kind: 'switched', branch: 'main' })
  })

  it('looks for a bare repository only where who has a branch checked out matters', async () => {
    const { folder } = await checkoutRepository()
    await worktreeHolding(folder, 'feature/local')
    const { host } = onThisComputer(folder)
    const commands: string[] = []
    const heard = { path: folder, host: { ...host, run: (...asked: Parameters<typeof host.run>) => (commands.push(asked[1].slice(0, 2).join(' ')), host.run(...asked)) } }
    const lookedDuring = async (work: (git: ReturnType<typeof gitParts>) => Promise<unknown>) => {
      commands.length = 0
      await work(gitParts())
      expect(commands.some((command) => command.startsWith('for-each-ref'))).toBe(true)
      return commands.includes('worktree list')
    }
    const remote = { kind: 'remote', name: 'origin/feature/remote' } as const
    expect(await lookedDuring((git) => git.branches.getBranches(heard))).toBe(true)
    expect(await lookedDuring((git) => git.branches.previewDelete(heard, remote))).toBe(true)
    expect(await lookedDuring((git) => git.history.getHistory(heard, 10))).toBe(false)
    expect(await lookedDuring((git) => git.merging.previewMerge(heard, 'feature/local'))).toBe(false)
    expect(await lookedDuring((git) => git.compare.listBranchFiles(heard, 'main'))).toBe(false)
    expect(await lookedDuring((git) => git.remotes.fetch(heard))).toBe(false)
    const newBranch = { name: 'new', start: { kind: 'local', name: 'main' }, checkout: false } as const
    expect(await lookedDuring((git) => git.branches.createBranch(heard, newBranch))).toBe(false)
  })
})

describe('GitCliDataSource checking out branches', () => {
  const headOf = async (folder: string) => (await fixtureGit(folder, 'symbolic-ref', '--short', 'HEAD')).trim()
  const fetchLinesOf = async (folder: string) => (await fixtureGit(folder, 'config', '--get-all', 'remote.origin.fetch')).trim().split('\n')

  it('switches, and says how many uncommitted changes came along', async () => {
    const { source, folder } = await checkoutRepository()
    await writeFile(join(folder, 'README.md'), 'edited, not committed\n')
    await writeFile(join(folder, 'scratch.txt'), 'untracked\n')
    const result = await source.checkout('repo', { local: 'feature/local' })
    expect(result).toEqual({
      kind: 'switched',
      branch: 'feature/local',
      message: 'Switched to feature/local; 2 uncommitted changes came along',
    })
    expect(await headOf(folder)).toBe('feature/local')
  })

  it('makes a remote branch’s local branch track it', async () => {
    const { source, folder } = await checkoutRepository()
    const result = await source.checkout('repo', { remote: 'origin/feature/remote' })
    expect(result).toEqual({
      kind: 'switched',
      branch: 'feature/remote',
      message: 'Switched to a new branch feature/remote, tracking origin/feature/remote',
    })
    expect((await fixtureGit(folder, 'rev-parse', '--abbrev-ref', 'feature/remote@{upstream}')).trim()).toBe('origin/feature/remote')
    expect(await fetchLinesOf(folder)).toEqual(['+refs/heads/*:refs/remotes/origin/*'])
  })

  // #166: a clone that fetches only some branches (--single-branch, --depth, `git remote set-branches`) can have
  // a remote branch fetched once some other way, which git refuses to track as "not a branch".
  describe('a remote branch its remote’s Fetch doesn’t update', () => {
    const MAIN_ONLY = '+refs/heads/main:refs/remotes/origin/main'
    const FEATURE_REMOTE = '+refs/heads/feature/remote:refs/remotes/origin/feature/remote'
    const fetchingMainOnly = async () => {
      const repository = await checkoutRepository()
      await gitInFixture(fixtures, repository.folder, 'config', '--replace-all', 'remote.origin.fetch', MAIN_ONLY)
      return repository
    }

    it('is added to what Fetch updates, and tracked', async () => {
      const { source, folder } = await fetchingMainOnly()
      expect(await source.checkout('repo', { remote: 'origin/feature/remote' })).toEqual({
        kind: 'switched',
        branch: 'feature/remote',
        message:
          'Switched to a new branch feature/remote, tracking origin/feature/remote (now added to what Fetch updates, so it may be out of date until you fetch)',
      })
      expect(await fetchLinesOf(folder)).toEqual([MAIN_ONLY, FEATURE_REMOTE])
      expect((await source.getBranches('repo')).local.find((branch) => branch.name === 'feature/remote')?.upstream).toMatchObject({
        name: 'origin/feature/remote',
        gone: false,
      })
    })

    it('stays out of it when changes in the way block the switch', async () => {
      const { source, folder } = await fetchingMainOnly()
      await writeFile(join(folder, 'remote.txt'), 'mine\n')
      expect(await source.checkout('repo', { remote: 'origin/feature/remote' })).toMatchObject({ kind: 'blocked', untracked: ['remote.txt'] })
      expect(await fetchLinesOf(folder)).toEqual([MAIN_ONLY])
    })

    it('stays out of it when git refuses the switch', async () => {
      const { source, folder } = await fetchingMainOnly()
      // Another git at work: this one refuses before it writes anything.
      await writeFile(join(folder, '.git', 'index.lock'), '')
      await expect(source.checkout('repo', { remote: 'origin/feature/remote' })).rejects.toThrow(/index\.lock/)
      expect(await headOf(folder)).toBe('main')
      expect(await fetchLinesOf(folder)).toEqual([MAIN_ONLY])
    })

    it('is added and tracked with the changes in the way stashed and brought back', async () => {
      const { source, folder } = await fetchingMainOnly()
      await writeFile(join(folder, 'README.md'), 'mine\n')
      expect(await source.checkout('repo', { remote: 'origin/feature/remote' }, { stash: 'carry' })).toMatchObject({
        kind: 'switched',
        message:
          'Switched to a new branch feature/remote, tracking origin/feature/remote (now added to what Fetch updates, so it may be out of date until you fetch) and brought your stashed changes back',
      })
      expect(await fetchLinesOf(folder)).toEqual([MAIN_ONLY, FEATURE_REMOTE])
      expect(await readFile(join(folder, 'README.md'), 'utf8')).toBe('mine\n')
    })

    it('is left alone when another of the remote’s lines already leads to it', async () => {
      const { source, folder } = await fetchingMainOnly()
      await gitInFixture(fixtures, folder, 'config', '--add', 'remote.origin.fetch', '+refs/heads/feature/*:refs/remotes/origin/feature/*')
      expect(await source.checkout('repo', { remote: 'origin/feature/remote' })).toMatchObject({
        kind: 'switched',
        message: 'Switched to a new branch feature/remote, tracking origin/feature/remote',
      })
      expect(await fetchLinesOf(folder)).toEqual([MAIN_ONLY, '+refs/heads/feature/*:refs/remotes/origin/feature/*'])
    })
  })

  it('refuses a remote branch left behind by a remote the repository no longer has', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/elsewhere/topic', 'HEAD')
    expect((await source.getBranches('repo')).remote.map((branch) => branch.name)).toContain('elsewhere/topic')

    await expect(source.checkout('repo', { remote: 'elsewhere/topic' })).rejects.toThrow('elsewhere/topic belongs to no remote')
    expect(await headOf(folder)).toBe('main')
  })

  // What is in the way, and what becomes of it with a stash, are the contract's rules; these are real git's own cases.
  it('puts the changes back when the switch they were stashed for fails', async () => {
    const { source, folder } = await checkoutRepository()
    await writeFile(join(folder, 'local.txt'), 'mine\n')
    // Git won't check out a branch that another worktree is rebasing, which only the switch itself finds out.
    await worktreeRebasing(folder, 'feature/local')
    await expect(source.checkout('repo', { local: 'feature/local' }, { stash: 'carry' })).rejects.toThrow(/feature\/local' is already/)
    expect(await headOf(folder)).toBe('main')
    expect((await source.getWorkingTreeFiles('repo')).map((change) => change.path)).toEqual(['local.txt'])
    expect(await source.getStashes('repo')).toEqual([])
  })

  it('brings stashed changes to a new branch from a remote one, whose post-checkout hook’s complaint is passed on', async () => {
    const { source, folder } = await checkoutRepository()
    await writeFile(join(folder, 'local.txt'), 'mine\n')
    await failingPostCheckoutHook(folder, 'echo "run npm install" >&2')
    expect(await source.checkout('repo', { remote: 'origin/feature/remote' }, { stash: 'carry' })).toEqual({
      kind: 'switched',
      branch: 'feature/remote',
      message:
        'Switched to a new branch feature/remote, tracking origin/feature/remote and brought your stashed changes back; the repository’s post-checkout hook failed: run npm install',
    })
  })

  it('asks before leaving commits that no branch contains, and switches once told to', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach', 'main')
    await commitInFixture(fixtures, folder, 'a.txt', 'a\n', 'Detached one')
    await commitInFixture(fixtures, folder, 'b.txt', 'b\n', 'Detached two')
    const detachedHead = (await fixtureGit(folder, 'rev-parse', 'HEAD')).trim()

    expect(await source.checkout('repo', { local: 'main' })).toEqual({ kind: 'confirm', commitsLeft: 2 })
    expect((await fixtureGit(folder, 'rev-parse', 'HEAD')).trim()).toBe(detachedHead)

    const result = await source.checkout('repo', { local: 'main' }, { leaveCommits: true })
    expect(result).toMatchObject({ kind: 'switched', branch: 'main' })
    expect(await headOf(folder)).toBe('main')
  })

  it('switches from a detached HEAD without asking when a branch has its commits', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach', 'feature/local')
    expect(await source.checkout('repo', { local: 'main' })).toMatchObject({ kind: 'switched', branch: 'main' })
  })

  it('refuses a branch another worktree has checked out, saying where, before stashing anything for it', async () => {
    const { source, folder } = await checkoutRepository()
    await writeFile(join(folder, 'local.txt'), 'mine\n')
    const worktree = await worktreeHolding(folder, 'feature/local')
    const refusal = `feature/local is checked out in ${worktree}, and a branch can be checked out in only one folder at a time`
    await expect(source.checkout('repo', { local: 'feature/local' })).rejects.toThrow(refusal)
    await expect(source.checkout('repo', { local: 'feature/local' }, { stash: 'keep' })).rejects.toThrow(refusal)
    expect(await headOf(folder)).toBe('main')
    expect(await readFile(join(folder, 'local.txt'), 'utf8')).toBe('mine\n')
    expect(await source.getStashes('repo')).toEqual([])
  })

  it('passes on git’s refusal to check out a branch another worktree is rebasing, which no folder has checked out', async () => {
    const { source, folder } = await checkoutRepository()
    await worktreeRebasing(folder, 'feature/local')
    await expect(source.checkout('repo', { local: 'feature/local' })).rejects.toThrow(/feature\/local' is already (used|checked out)/)
    expect(await headOf(folder)).toBe('main')
  })

  it('counts the switch as made when only the repository’s post-checkout hook failed, and passes on what it said', async () => {
    const { source, folder } = await checkoutRepository()
    await failingPostCheckoutHook(folder, 'echo "lint: command not found" >&2')
    expect(await source.checkout('repo', { local: 'feature/local' })).toEqual({
      kind: 'switched',
      branch: 'feature/local',
      message: 'Switched to feature/local; the repository’s post-checkout hook failed: lint: command not found',
    })
    expect(await headOf(folder)).toBe('feature/local')
  })

  // Git doesn't name the file here, only the folder, under a heading of its own.
  it('says an untracked file is in the way when the branch has a file where its folder is, and can stash it and switch', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'docs-file')
    await commitInFixture(fixtures, folder, 'docs', 'a file now\n', 'Make docs a file')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
    await mkdir(join(folder, 'docs'))
    await writeFile(join(folder, 'docs', 'draft.txt'), 'mine\n')

    expect(await source.checkout('repo', { local: 'docs-file' })).toMatchObject({ kind: 'blocked', changed: [], untracked: ['docs/'] })
    expect(await source.checkout('repo', { local: 'docs-file' }, { stash: 'keep' })).toMatchObject({ kind: 'switched' })
    expect(await readFile(join(folder, 'docs'), 'utf8')).toBe('a file now\n')
    expect(await fixtureGit(folder, 'show', 'stash@{0}^3:docs/draft.txt')).toBe('mine\n')
  })
})

describe('GitCliDataSource where a tag has the checked-out branch’s name', () => {
  /** There `git symbolic-ref --short HEAD` answers 'heads/main', to tell the branch from the tag. */
  async function repositoryWithTagNamedMain() {
    const repository = await checkoutRepository()
    await gitInFixture(fixtures, repository.folder, 'tag', 'main')
    return repository
  }

  it('names the checked-out branch as the branch list does', async () => {
    const { source } = await repositoryWithTagNamedMain()
    expect((await source.listRepositories())[0]?.currentBranch).toBe('main')
  })

  it('still knows it is checked out: it can’t be deleted, and it can be pulled', async () => {
    const { source } = await repositoryWithTagNamedMain()
    await expect(source.previewDelete('repo', { kind: 'local', name: 'main' })).rejects.toThrow(
      'main is checked out: check out another branch to delete it',
    )
    expect((await source.pull('repo', 'main')).message).toBe('Already up to date with origin/main')
  })
})

describe('GitCliDataSource creating branches', () => {
  const headOf = async (folder: string) => (await fixtureGit(folder, 'rev-parse', '--abbrev-ref', 'HEAD')).trim()
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const localNames = async (source: GitCliDataSource) => (await source.getBranches('repo')).local.map((branch) => branch.name)
  const upstreamOf = (folder: string, branch: string) =>
    fixtureGit(folder, 'rev-parse', '--abbrev-ref', `${branch}@{upstream}`).then(
      (upstream) => upstream.trim(),
      () => null,
    )

  it('makes a branch from a remote branch track nothing, even when the user’s git would set it up to', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'config', 'branch.autoSetupMerge', 'always')
    await source.createBranch('repo', { name: 'quiet', start: { kind: 'remote', name: 'origin/feature/remote' }, checkout: false })
    await source.createBranch('repo', { name: 'switched', start: { kind: 'remote', name: 'origin/feature/remote' }, checkout: true })
    expect(await upstreamOf(folder, 'quiet')).toBeNull()
    expect(await upstreamOf(folder, 'switched')).toBeNull()
    expect(await headOf(folder)).toBe('switched')
  })

  it('switches, and says how many uncommitted changes came along', async () => {
    const { source, folder } = await checkoutRepository()
    await writeFile(join(folder, 'README.md'), 'edited, not committed\n')
    await writeFile(join(folder, 'scratch.txt'), 'untracked\n')
    const result = await source.createBranch('repo', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true })
    expect(result.message).toBe('Switched to a new branch topic, from main; 2 uncommitted changes came along')
    expect(await headOf(folder)).toBe('topic')
  })

  it('refuses, creating nothing, when the switch would overwrite uncommitted changes', async () => {
    const { source, folder } = await checkoutRepository()
    await commitInFixture(fixtures, folder, 'shared.txt', 'on main\n', 'Add shared on main')
    await writeFile(join(folder, 'shared.txt'), 'edited\n')
    const start = { kind: 'local', name: 'feature/local' } as const

    await expect(source.createBranch('repo', { name: 'topic', start, checkout: true })).rejects.toThrow(
      'your changes to shared.txt would be overwritten by switching to topic. Commit or stash them first.',
    )
    expect(await localNames(source)).not.toContain('topic')
    expect(await headOf(folder)).toBe('main')
  })

  it('starts from the branch the user picked, when a local branch is named like a remote one', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/heads/origin/feature/remote', 'main')
    await source.createBranch('repo', { name: 'from-local', start: { kind: 'local', name: 'origin/feature/remote' }, checkout: false })
    await source.createBranch('repo', { name: 'from-remote', start: { kind: 'remote', name: 'origin/feature/remote' }, checkout: false })
    expect(await tipOf(folder, 'refs/heads/from-local')).toBe(await tipOf(folder, 'refs/heads/main'))
    expect(await tipOf(folder, 'refs/heads/from-remote')).toBe(await tipOf(folder, 'refs/remotes/origin/feature/remote'))
  })

  it('counts the branch as created and checked out when only the post-checkout hook failed, saying nothing itself', async () => {
    const { source, folder } = await checkoutRepository()
    await failingPostCheckoutHook(folder)
    const result = await source.createBranch('repo', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true })
    expect(result.message).toBe('Switched to a new branch topic, from main; the repository’s post-checkout hook failed')
    expect(await headOf(folder)).toBe('topic')
  })

  it('tells a remote branch’s name from its remote’s by git’s own list of remotes, since a remote’s name may hold a slash', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'config', 'remote.team/sub.url', originOf(fixtures, name))
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/team/sub/release', 'main')
    const start = { kind: 'local', name: 'main' } as const

    await expect(source.createBranch('repo', { name: 'release', start, checkout: false })).rejects.toThrow(
      'team/sub/release already exists: check it out to work on it',
    )
    await source.createBranch('repo', { name: 'sub/release', start, checkout: false })
    expect(await localNames(source)).toContain('sub/release')
  })

  it('takes a commit by its short hash', async () => {
    const { source, folder } = await checkoutRepository()
    const first = (await fixtureGit(folder, 'rev-list', '--max-parents=0', 'HEAD')).trim()
    await source.createBranch('repo', { name: 'old', start: { kind: 'commit', hash: first.slice(0, 7) }, checkout: false })
    expect(await tipOf(folder, 'refs/heads/old')).toBe(first)
  })

  describe('from a detached HEAD whose commits are on no branch', () => {
    async function detachedRepository() {
      const repository = await checkoutRepository()
      await gitInFixture(fixtures, repository.folder, 'switch', '--quiet', '--detach', 'main')
      await commitInFixture(fixtures, repository.folder, 'a.txt', 'a\n', 'Detached one')
      await commitInFixture(fixtures, repository.folder, 'b.txt', 'b\n', 'Detached two')
      return { ...repository, head: await tipOf(repository.folder, 'HEAD') }
    }

    it('refuses to switch to a branch elsewhere, which would leave them behind', async () => {
      const { source, folder, head } = await detachedRepository()
      await expect(
        source.createBranch('repo', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true }),
      ).rejects.toThrow(
        'switching to topic would leave 2 commits on no branch: start it at HEAD’s commit to keep them, or create it without checking it out',
      )
      expect(await localNames(source)).not.toContain('topic')
      expect(await tipOf(folder, 'HEAD')).toBe(head)
    })

    it('keeps them on a branch started at HEAD’s commit, and switches to it', async () => {
      const { source, folder, head } = await detachedRepository()
      await source.createBranch('repo', { name: 'rescued', start: { kind: 'commit', hash: head }, checkout: true })
      expect(await headOf(folder)).toBe('rescued')
      expect(await tipOf(folder, 'refs/heads/rescued')).toBe(head)
    })

    it('creates a branch elsewhere without switching, leaving HEAD where it is', async () => {
      const { source, folder, head } = await detachedRepository()
      await source.createBranch('repo', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: false })
      expect(await localNames(source)).toContain('topic')
      expect(await tipOf(folder, 'HEAD')).toBe(head)
    })
  })
})

describe('GitCliDataSource deleting branches', () => {
  const tipOf = async (folder: string, ref: string) => (await fixtureGit(folder, 'rev-parse', ref)).trim()
  const refsIn = async (folder: string, prefix: string) =>
    (await fixtureGit(folder, 'for-each-ref', '--format=%(refname)', prefix)).split('\n').filter(Boolean)
  const remoteBranch = { kind: 'remote', name: 'origin/feature/remote' } as const
  const local = (name: string) => ({ kind: 'local', name }) as const

  /** Previews and deletes, as the app does when nothing needs asking. */
  async function deleteAsPreviewed(source: GitCliDataSource, branch: { kind: 'local' | 'remote'; name: string }) {
    const { tipHash } = await source.previewDelete('repo', branch)
    return source.deleteBranch('repo', { branch, tipHash })
  }

  /** feature/local has two commits that were never pushed. */
  async function withUnpushedCommits() {
    const repository = await checkoutRepository()
    await gitInFixture(fixtures, repository.folder, 'switch', '--quiet', 'feature/local')
    await commitInFixture(fixtures, repository.folder, 'one.txt', '1\n', 'Unpushed one')
    await commitInFixture(fixtures, repository.folder, 'two.txt', '2\n', 'Unpushed two')
    return repository
  }

  describe('counting the commits that would be lost', () => {
    it('counts those on no other branch, and none once another branch, a tag or a detached HEAD keeps them', async () => {
      const { source, folder } = await withUnpushedCommits()
      const lost = async () => (await source.previewDelete('repo', local('feature/local'))).commitsLost
      await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach', 'feature/local')
      expect(await lost()).toBe(0)
      await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
      expect(await lost()).toBe(2)
      await gitInFixture(fixtures, folder, 'tag', 'kept', 'feature/local')
      expect(await lost()).toBe(0)
      await gitInFixture(fixtures, folder, 'tag', '-d', 'kept')
      await gitInFixture(fixtures, folder, 'branch', 'twin', 'feature/local')
      expect(await lost()).toBe(0)
    })

    it('counts a remote branch’s own commits, and those of both when its local copy goes too', async () => {
      const { source, folder } = await checkoutRepository()
      expect((await source.previewDelete('repo', remoteBranch)).commitsLost).toBe(1)
      await source.checkout('repo', { remote: remoteBranch.name })
      await commitInFixture(fixtures, folder, 'more.txt', 'more\n', 'Unpushed')
      const tip = await tipOf(folder, 'HEAD')
      await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
      expect(await source.previewDelete('repo', remoteBranch)).toEqual({
        branch: remoteBranch,
        tipHash: await tipOf(folder, 'refs/remotes/origin/feature/remote'),
        commitsLost: 0,
        localCopy: { name: 'feature/remote', tipHash: tip, checkedOut: false, commitsLost: 2 },
      })
    })

    it('works where HEAD has no commits yet, so keeps none', async () => {
      const { source, folder } = await withUnpushedCommits()
      await gitInFixture(fixtures, folder, 'switch', '--quiet', '--orphan', 'fresh')
      expect((await source.previewDelete('repo', local('feature/local'))).commitsLost).toBe(2)
    })

    it('keeps a local branch and a remote one of the same name apart', async () => {
      const { source, folder } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'update-ref', 'refs/heads/origin/feature/remote', 'feature/local')
      const tips = await Promise.all(['refs/heads/', 'refs/remotes/'].map((prefix) => tipOf(folder, `${prefix}origin/feature/remote`)))
      const previews = await Promise.all([source.previewDelete('repo', local('origin/feature/remote')), source.previewDelete('repo', remoteBranch)])
      expect(previews.map((preview) => preview.tipHash)).toEqual(tips)
      expect(previews.map((preview) => preview.commitsLost)).toEqual([0, 1])
      await deleteAsPreviewed(source, local('origin/feature/remote'))
      expect(await refsIn(folder, 'refs/heads/origin')).toEqual([])
      expect(await refsIn(folder, 'refs/remotes/origin/feature/remote')).toHaveLength(1)
    })
  })

  describe('finding a remote branch’s local copy', () => {
    const copyOf = async (source: GitCliDataSource) => (await source.previewDelete('repo', remoteBranch)).localCopy?.name ?? null

    it('is the only branch that tracks it, whatever its name', async () => {
      const { source, folder } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'branch', '--track', 'mine', 'origin/feature/remote')
      expect(await copyOf(source)).toBe('mine')
    })

    it('is the one of its name among several, and none of them without it', async () => {
      const { source, folder } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'branch', '--track', 'a-task', 'origin/feature/remote')
      await gitInFixture(fixtures, folder, 'branch', '--track', 'b-task', 'origin/feature/remote')
      expect(await copyOf(source)).toBeNull()
      await gitInFixture(fixtures, folder, 'branch', '--track', 'feature/remote', 'origin/feature/remote')
      expect(await copyOf(source)).toBe('feature/remote')
    })

    // Its own unpushed commit is only on it, and stays with it.
    it('stays, losing nothing, while another worktree has it checked out', async () => {
      const { source, folder } = await withUnpushedCommits()
      await gitInFixture(fixtures, folder, 'push', '--quiet', '--set-upstream', 'origin', 'feature/local')
      await commitInFixture(fixtures, folder, 'three.txt', '3\n', 'Unpushed three')
      await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
      const remoteCopied = { kind: 'remote', name: 'origin/feature/local' } as const
      expect((await source.previewDelete('repo', remoteCopied)).localCopy).toMatchObject({ checkedOut: false, commitsLost: 4 })
      await worktreeHolding(folder, 'feature/local')
      expect((await source.previewDelete('repo', remoteCopied)).localCopy).toEqual({
        name: 'feature/local',
        tipHash: await tipOf(folder, 'refs/heads/feature/local'),
        checkedOut: true,
        commitsLost: 0,
      })
    })

    it('isn’t a branch that only shares its name', async () => {
      const { source, folder } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'branch', '--no-track', 'feature/remote', 'main')
      expect(await copyOf(source)).toBeNull()
    })
  })

  it('refuses a branch another worktree has checked out, saying where', async () => {
    const { source, folder } = await checkoutRepository()
    const { tipHash } = await source.previewDelete('repo', local('feature/local'))
    const worktree = await worktreeHolding(folder, 'feature/local')
    const refusal = `feature/local is checked out in ${worktree}: check out another branch there to delete it, or run “git worktree prune” if that folder has gone`
    expect(deleteHeldRefusal('feature/local', worktree)).toBe(refusal)
    await expect(source.previewDelete('repo', local('feature/local'))).rejects.toThrow(refusal)
    await expect(source.deleteBranch('repo', { branch: local('feature/local'), tipHash })).rejects.toThrow(refusal)
    // Git keeps it for a worktree whose folder has gone too, until that is pruned.
    await rm(worktree, { recursive: true, maxRetries: 5 })
    await expect(source.previewDelete('repo', local('feature/local'))).rejects.toThrow(refusal)
    expect(await refsIn(folder, 'refs/heads/feature/local')).toHaveLength(1)
  })

  it('passes on git’s refusal to delete a branch another worktree is rebasing, which no folder has checked out', async () => {
    const { source, folder } = await checkoutRepository()
    await worktreeRebasing(folder, 'feature/local')
    await expect(deleteAsPreviewed(source, local('feature/local'))).rejects.toThrow(/feature\/local' (used by worktree|checked out) at/)
    expect(await refsIn(folder, 'refs/heads/feature/local')).toHaveLength(1)
  })

  it('names the tip it really deleted when the branch moved after the repository was read', async () => {
    const { source, folder } = await checkoutRepository()
    const { tipHash } = await source.previewDelete('repo', local('feature/local'))
    // What a delete reads first; then the branch moves (a commit from another window) before git deletes it.
    const branches = await source.getBranches('repo')
    await gitInFixture(fixtures, folder, 'branch', '--force', 'feature/local', 'main')
    const moved = await tipOf(folder, 'refs/heads/main')

    const context = { folder: onThisComputer(folder), branches, currentBranch: 'main', headHasCommits: true }
    const result = await deleteWithContext(context, { branch: local('feature/local'), tipHash })
    expect(result.message).toBe(`Deleted feature/local (was ${moved.slice(0, 7)}); it had moved from ${tipHash.slice(0, 7)} since you asked`)
    expect(await refsIn(folder, 'refs/heads/feature/local')).toEqual([])
  })

  it('deletes a remote branch on the remote', async () => {
    const { source, folder, name } = await checkoutRepository()
    await deleteAsPreviewed(source, remoteBranch)
    expect(await refsIn(originOf(fixtures, name), 'refs/heads/feature/remote')).toEqual([])
    expect(await refsIn(folder, 'refs/remotes/origin/feature/remote')).toEqual([])
  })

  // Each connection is a chance to be asked to sign in, which is why the question warns of two.
  it('connects to the remote twice for one delete: to ask for its default branch, then to push the delete', async () => {
    const { source, folder, name } = await checkoutRepository()
    const record = join(fixtures.root, `${name}-connections.log`).replaceAll('\\', '/')
    // Stand-ins for the programs git starts on the remote's side, each noting that it was started.
    const noting = async (program: string) => {
      const script = join(fixtures.root, `${name}-${program}.sh`).replaceAll('\\', '/')
      await writeFile(script, `#!/bin/sh\necho ${program} >> '${record}'\nexec git ${program} "$@"\n`, { mode: 0o755 })
      return `sh '${script}'`
    }
    await gitInFixture(fixtures, folder, 'config', 'remote.origin.uploadpack', await noting('upload-pack'))
    await gitInFixture(fixtures, folder, 'config', 'remote.origin.receivepack', await noting('receive-pack'))

    await deleteAsPreviewed(source, remoteBranch)
    expect((await readFile(record, 'utf8')).trim().split('\n')).toEqual(['upload-pack', 'receive-pack'])
    expect(await refsIn(originOf(fixtures, name), 'refs/heads/feature/remote')).toEqual([])
  })

  it('refuses a remote branch a colleague has pushed to since the last fetch, until it is fetched', async () => {
    const { source, name } = await checkoutRepository()
    const colleague = await cloneOriginInFixture(fixtures, name)
    await gitInFixture(fixtures, colleague, 'switch', '--quiet', 'feature/remote')
    await commitInFixture(fixtures, colleague, 'theirs.txt', 'theirs\n', 'Colleague’s work')
    await gitInFixture(fixtures, colleague, 'push', '--quiet')

    await expect(deleteAsPreviewed(source, remoteBranch)).rejects.toThrow(
      'origin/feature/remote has changed on the remote since the last fetch. Fetch, then try again.',
    )
    expect(await tipOf(originOf(fixtures, name), 'refs/heads/feature/remote')).toBe(await tipOf(colleague, 'HEAD'))
    await source.fetch('repo')
    expect((await source.previewDelete('repo', remoteBranch)).commitsLost).toBe(2)
    await deleteAsPreviewed(source, remoteBranch)
    expect(await refsIn(originOf(fixtures, name), 'refs/heads/feature/remote')).toEqual([])
  })

  it('says so when someone else has already deleted it', async () => {
    const { source, name } = await checkoutRepository()
    await gitInFixture(fixtures, originOf(fixtures, name), 'branch', '-D', 'feature/remote')
    await expect(deleteAsPreviewed(source, remoteBranch)).rejects.toThrow('has changed on the remote since the last fetch')
  })

  describe('of a remote’s default branch', () => {
    const refusal = 'origin/main is its remote’s default branch, which can’t be deleted here'
    const originMain = { kind: 'remote', name: 'origin/main' } as const

    it('previews it, although the repository has it as the default, and refuses it once the server says so', async () => {
      const { source, folder, name } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'remote', 'set-head', 'origin', 'main')
      expect((await source.getBranches('repo')).remote.find((branch) => branch.name === 'origin/main')?.isDefault).toBe(true)
      expect((await source.previewDelete('repo', originMain)).branch).toEqual(originMain)
      await expect(deleteAsPreviewed(source, originMain)).rejects.toThrow(refusal)
      expect(await refsIn(originOf(fixtures, name), 'refs/heads/main')).toHaveLength(1)
      // Others on the same remote can still go.
      await deleteAsPreviewed(source, remoteBranch)
    })

    it('asks the server where the repository doesn’t, rather than leave it to the server’s own rules', async () => {
      const { source, folder, name } = await checkoutRepository()
      await gitInFixture(fixtures, originOf(fixtures, name), 'config', 'receive.denyDeleteCurrent', 'ignore')
      // The fixture's origin was added by hand, so it has no HEAD here; newer git sets one on fetch.
      await gitInFixture(fixtures, folder, 'remote', 'set-head', 'origin', '--delete').catch(() => {})
      await expect(deleteAsPreviewed(source, originMain)).rejects.toThrow(refusal)
      expect(await refsIn(originOf(fixtures, name), 'refs/heads/main')).toHaveLength(1)
    })
  })

  describe('whose remote’s default branch isn’t the one known here', () => {
    /** origin would take its default branch's deletion, so only the app stands in the way. */
    async function withLenientOrigin() {
      const repository = await checkoutRepository()
      const origin = originOf(fixtures, repository.name)
      await gitInFixture(fixtures, origin, 'config', 'receive.denyDeleteCurrent', 'ignore')
      return { ...repository, origin }
    }

    it('refuses the one it was renamed to on the server, which a fetch doesn’t tell', async () => {
      const { source, folder, origin } = await withLenientOrigin()
      await gitInFixture(fixtures, folder, 'remote', 'set-head', 'origin', 'main')
      await gitInFixture(fixtures, origin, 'symbolic-ref', 'HEAD', 'refs/heads/feature/remote')
      await expect(deleteAsPreviewed(source, remoteBranch)).rejects.toThrow(
        'origin/feature/remote is its remote’s default branch, which can’t be deleted here',
      )
      expect(await refsIn(origin, 'refs/heads/feature/remote')).toHaveLength(1)
    })

    it('deletes one this repository still has as the default, now that the server’s default is another', async () => {
      const { source, folder, origin } = await withLenientOrigin()
      // What a clone made while feature/remote was the default still says; no fetch updates it.
      await gitInFixture(fixtures, folder, 'remote', 'set-head', 'origin', 'feature/remote')
      expect((await source.getBranches('repo')).remote.find((branch) => branch.name === remoteBranch.name)?.isDefault).toBe(true)
      await deleteAsPreviewed(source, remoteBranch)
      expect(await refsIn(origin, 'refs/heads/feature/remote')).toEqual([])
      expect(await refsIn(origin, 'refs/heads/main')).toHaveLength(1)
    })

    it('isn’t misled by another remote whose name starts the same', async () => {
      const { source, folder, origin } = await withLenientOrigin()
      // Set up by hand: newer git won't add a remote named inside another.
      await gitInFixture(fixtures, folder, 'config', 'remote.team.url', origin)
      await gitInFixture(fixtures, folder, 'config', 'remote.team/sub.url', origin)
      await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/team/main', 'refs/remotes/origin/main')
      await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/team/sub/main', 'refs/remotes/origin/main')
      await gitInFixture(fixtures, folder, 'symbolic-ref', 'refs/remotes/team/sub/HEAD', 'refs/remotes/team/sub/main')
      await expect(deleteAsPreviewed(source, { kind: 'remote', name: 'team/main' })).rejects.toThrow(
        'team/main is its remote’s default branch, which can’t be deleted here',
      )
      expect(await refsIn(origin, 'refs/heads/main')).toHaveLength(1)
    })
  })

  it('passes on the remote’s reason for refusing', async () => {
    const { source, name } = await checkoutRepository()
    await gitInFixture(fixtures, originOf(fixtures, name), 'config', 'receive.denyDeletes', 'true')
    await expect(deleteAsPreviewed(source, remoteBranch)).rejects.toThrow(
      'the remote refused to delete origin/feature/remote: deletion prohibited',
    )
  })

  it('passes on git’s own words when the remote can’t be reached', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'remote', 'set-head', 'origin', 'main')
    await gitInFixture(fixtures, folder, 'remote', 'set-url', 'origin', join(fixtures.root, 'no-such-remote.git'))
    await expect(deleteAsPreviewed(source, remoteBranch)).rejects.toThrow('no-such-remote.git')
  })

  it('refuses a remote branch whose remote is gone', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/elsewhere/topic', 'main')
    await expect(deleteAsPreviewed(source, { kind: 'remote', name: 'elsewhere/topic' })).rejects.toThrow('elsewhere/topic belongs to no remote')
  })
})
