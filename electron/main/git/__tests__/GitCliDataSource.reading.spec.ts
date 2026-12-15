// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdir, readdir, rm, rmdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CLONE_CANCELLED, cloneCancelledLeavingFiles, isCloneCancelled } from '../../../../src/lib/clone'
import { DIFF_TOO_LARGE } from '../../../../src/lib/largeDiff'
import { nothingToStage, nothingToUnstage } from '../../../../src/lib/staging'
import type { ChangeHalf, FileStatus, FoundRepository, StagingGroup } from '../../../../src/types/git'
import { FOLDER_FILES_SHOWN } from '../workingTree'
import { GitCliDataSource } from '../GitCliDataSource'
import {
  commitInFixture,
  createLongRepository,
  createMergeRepository,
  createScratchRepository,
  createUncommittedRepository,
  createWorkingTreeRepository,
  fixtureGit,
  gitInFixture,
} from './fixtures'
import {
  allFixtures,
  cancellingAHangingClone,
  checkoutRepository,
  choosing,
  cloneSetup,
  fixtures,
  memoryCatalog,
  renamed,
  sourceFor,
  trashItem,
  useRealGit,
  working,
} from './realGit'

// GitCliDataSource on real git: reading repositories: the fixtures, commits, uncommitted changes, cloning and
// adding. Its other areas are in the GitCliDataSource.*.spec.ts beside it.
useRealGit()

describe('GitCliDataSource comparing files from anywhere', () => {
  it('compares a file picked anywhere on disk with one in a repository', async () => {
    const outside = join(fixtures.root, 'picked-outside.yml')
    await writeFile(outside, ['  name: left', '  size: 2', '  mode: fast', ''].join('\n'))
    const source = new GitCliDataSource(memoryCatalog([{ id: 'sample', path: fixtures.sample }]), async () => null, trashItem, async () => outside)
    const picked = await source.chooseCompareFile()
    expect(picked!.path).toBe(outside)
    const hunks = await source.compareFiles({ kind: 'file', fileId: picked!.fileId }, working('sample', 'config/left.yml'))
    expect(hunks.flatMap((hunk) => hunk.lines)).toEqual(expect.arrayContaining(['-  size: 2', '+  size: 1']))
  })

  it('answers null when the file picker is cancelled', async () => {
    expect(await sourceFor().chooseCompareFile()).toBeNull()
  })

  it('copies a branch’s version out byte for byte, so a file that isn’t UTF-8 matches itself', async () => {
    // Latin-1 'café': git diffs it as text (no NUL), and reading it as UTF-8 would change its bytes.
    const folder = await createScratchRepository(fixtures, 'latin1')
    await writeFile(join(folder, 'menu.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]))
    await gitInFixture(fixtures, folder, 'add', 'menu.txt')
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Menu')
    const source = sourceFor({ id: 'latin1', path: folder })
    const onMain = { kind: 'repository' as const, repoId: 'latin1', branch: 'main', path: 'menu.txt' }
    expect(await source.compareFiles(onMain, working('latin1', 'menu.txt'))).toEqual([])
  })

  it('compares files on branches of two different repositories', async () => {
    const other = await createScratchRepository(fixtures, 'compare-other')
    await commitInFixture(fixtures, other, 'README.md', '# Other\n', 'Describe the other')
    const source = sourceFor({ id: 'sample', path: fixtures.sample }, { id: 'other', path: other })
    const hunks = await source.compareFiles(
      { kind: 'repository', repoId: 'sample', branch: 'origin/main', path: 'README.md' },
      { kind: 'repository', repoId: 'other', branch: 'main', path: 'README.md' },
    )
    expect(hunks.flatMap((hunk) => hunk.lines)).toEqual(expect.arrayContaining(['-# Sample', '+# Other']))
  })
})

describe('GitCliDataSource cloning', () => {
  it('clones into an empty folder that is already there', async () => {
    const { parent, url } = await cloneSetup()
    await mkdir(join(parent, 'ready'))
    const source = choosing(parent)
    await source.chooseCloneFolder()
    const { repository } = await source.cloneRepository({ url, name: 'ready' })
    expect(repository!.currentBranch).toBe('main')
    expect(await readdir(join(parent, 'ready'))).toContain('.git')
  })

  it('says why git couldn’t clone, not "Cloning into…"', async () => {
    const { parent } = await cloneSetup()
    const source = choosing(parent)
    await source.chooseCloneFolder()
    const missing = pathToFileURL(join(fixtures.root, 'no-such-origin.git')).href
    await expect(source.cloneRepository({ url: missing, name: 'gone' })).rejects.toThrow(/does not appear to be a git repository|not found/)
    expect(await readdir(parent)).toEqual([])
  })

  it('cancelling stops git and removes the folder the clone made', async () => {
    await cancellingAHangingClone(async ({ clone, parent }) => {
      await expect(clone).rejects.toThrow('Clone cancelled')
      expect(await readdir(parent)).toEqual([])
    })
  })

  // Windows only: there, stopProcessTree ends the whole tree with taskkill /T, and an ssh it misses (its
  // snapshot can miss a process started meanwhile) ends when git's end of its input closes, as a real
  // ssh does. That second way means this also passes with git alone killed: it proves the user's ssh
  // stops, not that /T is needed (processTree.spec checks taskkill's arguments on each platform).
  it.skipIf(process.platform !== 'win32')('cancelling on Windows stops the ssh git started too', async () => {
    await cancellingAHangingClone(async ({ clone, beat }) => {
      await expect(clone).rejects.toThrow('Clone cancelled')
      await vi.waitFor(
        async () => {
          const before = await beat()
          await new Promise((resolve) => setTimeout(resolve, 500))
          expect(await beat()).toBe(before)
        },
        { timeout: 10_000, interval: 200 },
      )
    })
  })

  // What a process that escaped the stop and doesn't end with its input would do: hold git's output, and
  // perhaps a file. On Windows taskkill usually wins the race, so this passes against a runGit that waits
  // for git's output to close as well (runGit.spec proves the call settles on git's exit); it proves that
  // the whole clone path settles, and says so when it couldn't remove what it made.
  it('cancelling finishes even when something git started ignores everything and holds its output', async () => {
    await cancellingAHangingClone(
      async ({ clone, parent }) => {
        const cancelledAt = Date.now()
        const settled = await clone.then(
          () => '',
          (error: Error) => error.message,
        )
        expect(Date.now() - cancelledAt).toBeLessThan(20_000)
        expect(isCloneCancelled(settled), settled).toBe(true)
        if (settled !== CLONE_CANCELLED) expect(settled).toBe(cloneCancelledLeavingFiles(join(parent, 'hanging')))
        else expect(await readdir(parent)).toEqual([])
      },
      { ignoresInput: true },
    )
  })

  it('asks the folder picker with its own title, and keeps the last folder picked', async () => {
    const titles: string[] = []
    const source = new GitCliDataSource(memoryCatalog([]), async (title) => (titles.push(title), title === 'x' ? null : fixtures.root), trashItem)
    expect(await source.chooseCloneFolder()).toBe(fixtures.root)
    expect(titles).toEqual(['Choose the folder to clone into'])
  })

  it('still clones into the folder picked before when the picker is cancelled the next time', async () => {
    const { parent, url } = await cloneSetup()
    const picks: (string | null)[] = [parent, null]
    const source = new GitCliDataSource(memoryCatalog([]), async () => picks.shift() ?? null, trashItem)
    expect(await source.chooseCloneFolder()).toBe(parent)
    expect(await source.chooseCloneFolder()).toBeNull()

    expect((await source.cloneRepository({ url, name: 'kept' })).message).toBe(`Cloned kept, in ${join(parent, 'kept')}`)
    expect(await readdir(parent)).toEqual(['kept'])
  })

  it('runs one clone at a time, and can start another once the first has ended', async () => {
    const { parent, url } = await cloneSetup()
    const source = choosing(parent)
    await source.chooseCloneFolder()
    const first = source.cloneRepository({ url, name: 'first' })
    await expect(source.cloneRepository({ url, name: 'second' })).rejects.toThrow('A clone is already running')
    await first

    expect((await source.cloneRepository({ url, name: 'second' })).message).toBe(`Cloned second, in ${join(parent, 'second')}`)
    expect((await readdir(parent)).sort()).toEqual(['first', 'second'])
  })
})

describe('GitCliDataSource reading the fixture repositories', () => {
  const sample = () => sourceFor(...allFixtures())
  const hashOf = async (revision: string) => (await fixtureGit(fixtures.sample, 'rev-parse', revision)).trim()

  it('summarizes each repository: folder name, branch, uncommitted changes and last fetch', async () => {
    const [main, empty, detached] = await sample().listRepositories()
    expect(main).toMatchObject({ id: 'sample', name: 'sample', path: fixtures.sample, currentBranch: 'main', changedFileCount: 1 })
    expect(Date.parse(main!.lastFetch!)).not.toBeNaN()
    expect(empty).toMatchObject({ name: 'empty', currentBranch: 'main', changedFileCount: 0, lastFetch: null, latestCommit: null })
    expect(detached!.currentBranch).toBeNull()
  })

  it('dates a repository by the newest commit on a local branch or a detached HEAD, never a remote branch', async () => {
    // Commits 1 to 3 on main, a minute apart from 2026-01-01T00:00Z.
    const repo = await createLongRepository(fixtures, 'latest', 3)
    const source = sourceFor({ id: 'latest', path: repo })
    const latest = async () => Date.parse((await source.listRepositories())[0]!.latestCommit!)
    const minutes = (n: number) => Date.UTC(2026, 0, 1, 0, n)
    const third = (await gitInFixture(fixtures, repo, 'rev-parse', 'main')).trim()
    await gitInFixture(fixtures, repo, 'branch', 'side')
    await gitInFixture(fixtures, repo, 'reset', '--quiet', '--hard', 'main~2')
    expect(await latest()).toBe(minutes(3))

    await gitInFixture(fixtures, repo, 'update-ref', 'refs/remotes/origin/side', third)
    await gitInFixture(fixtures, repo, 'branch', '-D', 'side')
    expect(await latest()).toBe(minutes(1))
    // A file of HEAD's name can't be taken for it.
    await writeFile(join(repo, 'HEAD'), 'not a revision\n')
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--detach', third)
    expect(await latest()).toBe(minutes(3))
    await gitInFixture(fixtures, repo, 'switch', '--quiet', '--orphan', 'fresh')
    expect(await latest()).toBe(minutes(1))
  })

  it('lists branches with what each tracks and how far it is from that, the remotes, and remote branches without origin/HEAD', async () => {
    const { local, remote, remotes } = await sample().getBranches('sample')
    expect(local).toEqual([
      // origin has a branch of this name, but nothing made this one track it.
      { name: 'feature/search', ahead: 0, behind: 0, tipHash: await hashOf('feature/search'), upstream: null },
      { name: 'main', ahead: 1, behind: 0, tipHash: await hashOf('main'), upstream: { name: 'origin/main', kind: 'remote', gone: false } },
    ])
    expect(remote.map((branch) => branch.name)).toEqual(['origin/feature/search', 'origin/main'])
    expect(remotes).toEqual(['origin'])
  })

  it('returns full hashes, ISO dates and branch labels, newest first', async () => {
    const { commits, hasMore } = await sample().getHistory('sample', 200)
    expect(commits.map((commit) => commit.message)).toEqual([
      'Describe the sample',
      "Merge branch 'feature/search'",
      'Remove notes, add logo',
      'Add search',
      'Configure port and timeout',
      'Initial commit',
    ])
    expect(hasMore).toBe(false)
    expect(commits[0]).toMatchObject({ hash: await hashOf('main'), author: 'Ada Lovelace', refs: ['main'] })
    expect(commits[0]!.hash).toMatch(/^[0-9a-f]{40}$/)
    expect(commits[1]!.refs).toEqual(['origin/main'])
    expect(commits[3]!.refs).toEqual(['feature/search', 'origin/feature/search'])
  })

  it('lays the merged branch out in its own lane and joins it at the merge', async () => {
    const { commits } = await sample().getHistory('sample', 200)
    expect(commits.map((commit) => commit.graph.lane)).toEqual([0, 0, 0, 1, 0, 0])
    expect(commits[1]!.graph.curvesOut).toEqual([1])
  })

  it('caps the page and says there is more', async () => {
    const page = await sample().getHistory('sample', 2)
    expect(page.commits).toHaveLength(2)
    expect(page.hasMore).toBe(true)
  })

  it('has no history yet in a new repository', async () => {
    expect(await sample().getHistory('empty', 200)).toEqual({ commits: [], hasMore: false })
  })

  it('shows the commits around a detached HEAD', async () => {
    const { commits } = await sample().getHistory('detached', 200)
    expect(commits.map((commit) => commit.message)).toEqual(['Second', 'First'])
  })

  it('shows what a merge brought into its first parent', async () => {
    const files = await sample().getCommitFiles('sample', await hashOf('main~1'))
    expect(files).toEqual([{ path: 'src/search.ts', status: 'A' }])
  })

  it('lists added, deleted, binary and accented paths with their status', async () => {
    const source = sample()
    expect(await source.getCommitFiles('sample', await hashOf('main~2'))).toEqual([
      { path: 'logo.png', status: 'A' },
      { path: 'no-newline.txt', status: 'A' },
      { path: 'notes.txt', status: 'D' },
    ])
    expect(await source.getCommitFiles('sample', await hashOf('main~2^'))).toContainEqual({
      path: 'docs/read me é.md',
      status: 'A',
    })
  })

  it('lists every file of the root commit as added', async () => {
    const files = await sample().getCommitFiles('sample', await hashOf('main~4'))
    expect(files.every((file) => file.status === 'A')).toBe(true)
    expect(files.map((file) => file.path)).toContain('README.md')
  })

  it('diffs a modified file with git’s hunk header numbers', async () => {
    const hunks = await sample().getFileDiff('sample', await hashOf('main^{/Configure}'), 'app.yml')
    expect(hunks).toEqual([
      {
        oldStart: 1,
        newStart: 1,
        context: '',
        lines: ['-port: 8080', '+port: 9090', ' host: localhost', ' debug: false', '+timeout: 30s'],
      },
    ])
  })

  it('has no hunks for a binary file, and keeps the no-newline note', async () => {
    const source = sample()
    const commit = await hashOf('main~2')
    expect(await source.getFileDiff('sample', commit, 'logo.png')).toEqual([])
    expect((await source.getFileDiff('sample', commit, 'no-newline.txt'))[0]!.lines).toEqual([
      '+last line',
      '\\ No newline at end of file',
    ])
  })

  it('diffs a path with a space and an accent', async () => {
    const hunks = await sample().getFileDiff('sample', await hashOf('main~2^'), 'docs/read me é.md')
    expect(hunks[0]!.lines).toEqual(['+Accented and spaced'])
  })

  it('compares two files in the working tree', async () => {
    const hunks = await sample().compareFiles(working('sample', 'config/left.yml'), working('sample', 'config/right.yml'))
    expect(hunks.flatMap((hunk) => hunk.lines)).toEqual([
      '-  name: left',
      '+  name: right',
      '   size: 1',
      '-  mode: fast',
      '+  mode: slow',
    ])
  })

  it('refuses to compare a path in the repository that isn’t a file: one that isn’t there, or a folder', async () => {
    const source = sample()
    const left = working('sample', 'config/left.yml')
    // The message names the whole path on disk, whose form differs by platform; its end is what the user typed.
    await expect(source.compareFiles(working('sample', 'config/no-such-file.yml'), left)).rejects.toThrow(/no-such-file\.yml isn’t a file$/)
    await expect(source.compareFiles(left, working('sample', 'config/no-such-file.yml'))).rejects.toThrow(/no-such-file\.yml isn’t a file$/)
    await expect(source.compareFiles(working('sample', 'config'), left)).rejects.toThrow(/config isn’t a file$/)
  })

  it('refuses arguments that could reach git as options or leave the repository', async () => {
    const source = sample()
    await expect(source.getCommitFiles('sample', '--output=C:/evil.txt')).rejects.toThrow('Not a commit hash')
    const left = working('sample', 'config/left.yml')
    await expect(source.compareFiles(working('sample', '../outside.txt'), left)).rejects.toThrow('outside the repository')
    await expect(source.compareFiles(working('sample', join(fixtures.root, 'outside.txt')), left)).rejects.toThrow('outside the repository')
    await expect(source.compareFiles(working('sample', '.'), left)).rejects.toThrow('outside the repository')
  })

  // Windows only: elsewhere 'C:' is an ordinary folder name, so 'C:/Windows/win.ini' is a path inside the repository.
  it.skipIf(process.platform !== 'win32')('refuses a path with a drive letter on Windows', async () => {
    const left = working('sample', 'config/left.yml')
    await expect(sample().compareFiles(working('sample', 'C:/Windows/win.ini'), left)).rejects.toThrow('outside the repository')
  })

  it('refuses a path that is empty, or holds a NUL, before git sees it', async () => {
    const source = sample()
    const left = working('sample', 'config/left.yml')
    const [newest] = (await source.getHistory('sample', 1)).commits
    for (const notAPath of ['', '   ', 'config/\0left.yml']) {
      await expect(source.compareFiles(working('sample', notAPath), left), JSON.stringify(notAPath)).rejects.toThrow('Not a file path')
    }
    await expect(source.getFileDiff('sample', newest!.hash, '')).rejects.toThrow('Not a file path')
  })

  it('takes a file path literally, never as git pathspec magic', async () => {
    const folder = await createScratchRepository(fixtures, 'magic')
    await commitInFixture(fixtures, folder, 'a.txt', 'a\n', 'Add a.txt')
    await commitInFixture(fixtures, folder, 'b.txt', 'b\n', 'Add b.txt')
    const source = sourceFor({ id: 'magic', path: folder })
    const { commits } = await source.getHistory('magic', 10)
    // To git, ':!a.txt' means "everything but a.txt", which would be b.txt's diff; here it names no file.
    await expect(source.getFileDiff('magic', commits[0]!.hash, ':!a.txt')).rejects.toThrow('is not changed')
  })

  it('compares files whose names start with two dots', async () => {
    const folder = await createScratchRepository(fixtures, 'dotted')
    await commitInFixture(fixtures, folder, '..left.txt', 'a\n', 'Add left')
    await commitInFixture(fixtures, folder, '..right.txt', 'b\n', 'Add right')
    const hunks = await sourceFor({ id: 'dotted', path: folder }).compareFiles(working('dotted', '..left.txt'), working('dotted', '..right.txt'))
    expect(hunks.flatMap((hunk) => hunk.lines)).toEqual(['-a', '+b'])
  })

  it('shows the diff of a file whose name looks like a wildcard', async () => {
    const folder = await createScratchRepository(fixtures, 'bracketed')
    await commitInFixture(fixtures, folder, '[id].txt', 'one\n', 'Add the bracketed file')
    // As a wildcard, '[id].txt' also matches i.txt, which the same commit adds.
    await writeFile(join(folder, '[id].txt'), 'two\n')
    await writeFile(join(folder, 'i.txt'), 'i\n')
    await gitInFixture(fixtures, folder, 'add', '--all')
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Edit the bracketed file and add i.txt')
    const source = sourceFor({ id: 'bracketed', path: folder })
    const { commits } = await source.getHistory('bracketed', 10)
    const hunks = await source.getFileDiff('bracketed', commits[0]!.hash, '[id].txt')
    expect(hunks.flatMap((hunk) => hunk.lines)).toEqual(['-one', '+two'])
  })

  it('reads labels and blank lines the same whatever the repository’s log.decorate and diff.suppressBlankEmpty say', async () => {
    const folder = await createScratchRepository(fixtures, 'configured')
    await gitInFixture(fixtures, folder, 'config', 'log.decorate', 'full')
    await gitInFixture(fixtures, folder, 'config', 'diff.suppressBlankEmpty', 'true')
    await commitInFixture(fixtures, folder, 'text.txt', 'first\n\nmiddle\n\nlast\n', 'Add text')
    await commitInFixture(fixtures, folder, 'text.txt', 'first\n\nchanged\n\nlast\n', 'Edit text')
    const source = sourceFor({ id: 'configured', path: folder })

    const { commits } = await source.getHistory('configured', 10)
    expect(commits[0]!.refs).toEqual(['main'])
    const hunks = await source.getFileDiff('configured', commits[0]!.hash, 'text.txt')
    expect(hunks[0]!.lines).toEqual([' first', ' ', '-middle', '+changed', ' ', ' last'])
  })

  it('says a diff is too large to show when git’s output for it is over the limit', async () => {
    // A limit of a kilobyte and a file of two: the same refusal as at the real 64 MB, without writing 64 MB.
    const folder = await createScratchRepository(fixtures, 'huge')
    await commitInFixture(fixtures, folder, 'huge.txt', `${'x'.repeat(99)}\n`.repeat(20), 'Add a huge file')
    await writeFile(join(folder, 'small.txt'), 'small\n')
    const source = new GitCliDataSource(memoryCatalog([{ id: 'huge', path: folder }]), async () => null, trashItem, async () => null, 1024)
    const { commits } = await source.getHistory('huge', 10)

    await expect(source.getFileDiff('huge', commits[0]!.hash, 'huge.txt')).rejects.toThrow(DIFF_TOO_LARGE)
    // Two files on disk, diffed by git...
    await expect(source.compareFiles(working('huge', 'small.txt'), working('huge', 'huge.txt'))).rejects.toThrow(DIFF_TOO_LARGE)
    // ...and a branch's version, which is read out of git before it is diffed.
    const onMain = { kind: 'repository' as const, repoId: 'huge', branch: 'main', path: 'huge.txt' }
    await expect(source.compareFiles(working('huge', 'small.txt'), onMain)).rejects.toThrow(DIFF_TOO_LARGE)
    // Without a limit of its own, the source reads the same diffs whole.
    const unlimited = sourceFor({ id: 'huge', path: folder })
    expect(await unlimited.getFileDiff('huge', commits[0]!.hash, 'huge.txt')).toHaveLength(1)
    expect(await unlimited.compareFiles(working('huge', 'small.txt'), onMain)).toHaveLength(1)
  })

  /** The labels on main's tip, in a fresh repository with origin, after `configure` has run in it. */
  async function labelsOfNewest(configure: (folder: string) => Promise<unknown>): Promise<string[]> {
    const { source, folder } = await checkoutRepository()
    await configure(folder)
    const { commits } = await source.getHistory('repo', 10)
    const main = await fixtureGit(folder, 'rev-parse', 'main')
    return commits.find((commit) => commit.hash === main.trim())!.refs
  }

  it('labels remote branches even when the repository’s log.excludeDecoration hides them', async () => {
    const refs = await labelsOfNewest((folder) => gitInFixture(fixtures, folder, 'config', 'log.excludeDecoration', 'refs/remotes/'))
    expect(refs).toEqual(['main', 'origin/main'])
  })

  it('labels commits with branches only, even when log.initialDecorationSet shows every ref', async () => {
    const refs = await labelsOfNewest(async (folder) => {
      await gitInFixture(fixtures, folder, 'config', 'log.initialDecorationSet', 'all')
      // git maintenance's prefetch refs sit on the same commits as the remote branches.
      await gitInFixture(fixtures, folder, 'update-ref', 'refs/prefetch/remotes/origin/main', 'main')
      await gitInFixture(fixtures, folder, 'update-ref', 'refs/notes/review', 'main')
    })
    expect(refs).toEqual(['main', 'origin/main'])
  })

  it('says which folder is missing when a repository was moved or deleted', async () => {
    const source = sourceFor({ id: 'gone', path: `${fixtures.root}/no-such-folder` })
    await expect(source.getBranches('gone')).rejects.toThrow('Folder not found')
  })

  it('still lists a repository whose folder is gone, with the problem, instead of failing the whole list', async () => {
    const source = sourceFor({ id: 'sample', path: fixtures.sample }, { id: 'gone', path: join(fixtures.root, 'gone') })
    const [readable, gone] = await source.listRepositories()
    expect(readable!.problem).toBeNull()
    expect(gone).toEqual({
      id: 'gone',
      name: 'gone',
      path: join(fixtures.root, 'gone'),
      currentBranch: null,
      changedFileCount: 0,
      stashCount: 0,
      lastFetch: null,
      latestCommit: null,
      problem: 'Folder not found',
    })
  })
})

describe('GitCliDataSource and renamed files', () => {
  const source = () => sourceFor({ id: 'renamed', path: renamed })
  const hashOf = async (revision: string) => (await fixtureGit(renamed, 'rev-parse', revision)).trim()

  it('lists a moved file once, as R with the path it came from, and no change inside it', async () => {
    const moved = await hashOf('HEAD~1')
    expect(await source().getCommitFiles('renamed', moved)).toEqual([{ path: 'docs/guide.md', status: 'R', oldPath: 'GUIDE.md' }])
    expect(await source().getFileDiff('renamed', moved, 'docs/guide.md')).toEqual([])
  })

  it('diffs a renamed and edited file against its old self, not as a whole new file', async () => {
    const edited = await hashOf('HEAD')
    expect(await source().getCommitFiles('renamed', edited)).toEqual([{ path: 'docs/notes.md', status: 'R', oldPath: 'notes.txt' }])
    const hunks = await source().getFileDiff('renamed', edited, 'docs/notes.md')
    expect(hunks.flatMap((hunk) => hunk.lines).filter((line) => line[0] !== ' ')).toEqual(['-note 5', '+note five, edited'])
  })
})

describe('GitCliDataSource reading a commit’s details', () => {
  const hashIn = async (repo: string, revision: string) => (await fixtureGit(repo, 'rev-parse', revision)).trim()
  let folder: string
  const source = () => sourceFor({ id: 'details', path: folder })
  const hashOf = async (revision: string) => (await fixtureGit(folder, 'rev-parse', revision)).trim()

  beforeAll(async () => {
    folder = await createScratchRepository(fixtures, 'details')
  })

  it('gives the subject on one line and the body as written, indentation and blank lines kept', async () => {
    // Git's own clean-up keeps one blank line of several, so the body has one.
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '--allow-empty', '-m', 'Explain the change\nin two lines', '-m', 'Why:\n  - it was slow\n\nRefs: 12')
    const details = await source().getCommitDetails('details', await hashOf('HEAD'))
    expect(details).toMatchObject({ subject: 'Explain the change in two lines', body: 'Why:\n  - it was slow\n\nRefs: 12' })
    expect(details.hash).toBe(await hashOf('HEAD'))
    expect(details.parents).toEqual([await hashOf('HEAD~1')])
  })

  it('gives an empty body for a one-line message, and no parents for the first commit', async () => {
    const root = await hashOf('HEAD~1')
    expect(await source().getCommitDetails('details', root)).toMatchObject({ subject: 'Start', body: '', parents: [] })
  })

  it('names the committer and the author apart, with their own addresses and times', async () => {
    await fixtureGit(
      folder,
      ...['-c', 'user.name=Linus Committer', '-c', 'user.email=linus@example.com'],
      ...['commit', '--quiet', '--allow-empty', '--author=Ada Lovelace <ada@example.com>', '--date=2026-01-02T03:04:05Z', '-m', 'Applied'],
    )
    const { author, committer } = await source().getCommitDetails('details', await hashOf('HEAD'))
    expect(author).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com', date: expect.stringMatching(/^2026-01-02T03:04:05/) })
    expect(committer).toMatchObject({ name: 'Linus Committer', email: 'linus@example.com' })
    expect(Date.parse(committer.date)).toBeGreaterThan(Date.parse(author.date))
  })

  it('gives a merge’s parents in order, the branch it was made on first', async () => {
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'side')
    await commitInFixture(fixtures, folder, 'side.txt', 'side\n', 'On the side')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
    await commitInFixture(fixtures, folder, 'main.txt', 'main\n', 'On main')
    const [onMain, onSide] = [await hashOf('main'), await hashOf('side')]
    await gitInFixture(fixtures, folder, 'merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side')
    expect((await source().getCommitDetails('details', await hashOf('HEAD'))).parents).toEqual([onMain, onSide])
  })

  it('reads the message as UTF-8 whatever log output encoding the repository asks for', async () => {
    await gitInFixture(fixtures, folder, 'commit', '--quiet', '--allow-empty', '-m', 'Café crème')
    await gitInFixture(fixtures, folder, 'config', 'i18n.logOutputEncoding', 'ISO-8859-1')
    try {
      expect((await source().getCommitDetails('details', await hashOf('HEAD'))).subject).toBe('Café crème')
    } finally {
      await gitInFixture(fixtures, folder, 'config', '--unset', 'i18n.logOutputEncoding')
    }
  })

  it('refuses, before git reads it, anything that isn’t a hash, and a hash it doesn’t have', async () => {
    for (const hash of ['--all', 'HEAD', 'main~1', `${'a'.repeat(7)}..HEAD`]) {
      await expect(source().getCommitDetails('details', hash)).rejects.toThrow(`Not a commit hash: ${hash}`)
      await expect(source().locateCommit('details', hash, null)).rejects.toThrow(`Not a commit hash: ${hash}`)
    }
    await expect(source().getCommitDetails('details', 'f00dfeed')).rejects.toThrow('Unknown commit: f00dfeed')
  })

  it('locates a merge’s parent as far back as the history goes, looking through as many commits as it is told', async () => {
    const long = await createLongRepository(fixtures, 'located', 30, { mergingTheFirst: true })
    const located = sourceFor({ id: 'long', path: long })
    const [, oldest] = (await located.getCommitDetails('long', await hashIn(long, 'HEAD'))).parents
    expect(oldest).toBe(await hashIn(long, 'HEAD~30'))
    expect(await located.locateCommit('long', oldest!, 30)).toEqual({ kind: 'further' })
    expect(await located.locateCommit('long', oldest!, 31)).toEqual({ kind: 'found', index: 30 })
    expect(await located.locateCommit('long', oldest!.toUpperCase(), null)).toEqual({ kind: 'found', index: 30 })
  })
})

describe('GitCliDataSource adding repositories', () => {
  it('adds the repository a chosen folder is in, by its top folder', async () => {
    const result = await choosing(join(fixtures.sample, 'config')).addRepository()
    expect(result.message).toBe(`Added sample, in ${fixtures.sample}`)
    expect(result.repository).toMatchObject({ name: 'sample', path: fixtures.sample, currentBranch: 'main', problem: null })
  })

  it('returns the listed repository when its folder is added again', async () => {
    const source = choosing(fixtures.sample, { id: 'sample', path: fixtures.sample })
    const result = await source.addRepository()
    expect(result.message).toBe('sample is already in the list')
    expect(result.repository?.id).toBe('sample')
    expect(await source.listRepositories()).toHaveLength(1)
  })

  it('adds nothing, and says nothing, when the user cancels the folder picker', async () => {
    expect(await choosing(null).addRepository()).toEqual({ repository: null, message: '' })
  })

  it('answers a folder in no repository as one to search, by its own name even when reached through a link', async () => {
    const plainFolder = join(fixtures.root, 'not-a-repository')
    await mkdir(plainFolder, { recursive: true })
    const link = join(fixtures.root, 'link-to-it')
    await symlink(plainFolder, link, 'junction')
    for (const chosen of [plainFolder, link]) {
      expect(await choosing(chosen).addRepository()).toEqual({ repository: null, message: '', folderToSearch: plainFolder })
    }
  })

  it('says what is wrong with a damaged or bare repository, rather than searching it', async () => {
    const damaged = join(fixtures.root, 'damaged')
    await mkdir(join(damaged, '.git'), { recursive: true })
    await expect(choosing(damaged).addRepository()).rejects.toThrow(
      `${damaged} has a .git folder, but git can’t read it as a repository`,
    )
    const bare = join(fixtures.root, 'chosen-bare.git')
    await gitInFixture(fixtures, fixtures.root, 'init', '--quiet', '--bare', bare)
    await expect(choosing(bare).addRepository()).rejects.toThrow(`Git can’t open ${bare}: this operation must be run in a work tree`)
  })

  it('says so when the folder to search can’t be read', async () => {
    const goneSince = join(fixtures.root, 'gone-since')
    await mkdir(goneSince)
    const source = choosing(goneSince)
    await source.addRepository()
    await rmdir(goneSince)
    await expect(source.findRepositories(() => {})).rejects.toThrow(`${goneSince} isn’t there any more`)
  })

  it('ends a search still running when another starts', async () => {
    const source = choosing(fixtures.root)
    await source.addRepository()
    const heardByFirst: FoundRepository[] = []
    const first = source.findRepositories((found) => heardByFirst.push(...found))
    const heardBySecond: FoundRepository[] = []
    await source.findRepositories((found) => heardBySecond.push(...found))
    await first
    expect(heardByFirst).toEqual([])
    expect(heardBySecond.map((repo) => repo.path)).toContain(fixtures.sample)
  })
})

describe('GitCliDataSource reading uncommitted changes', () => {
  let folder: string
  const source = () => sourceFor({ id: 'tree', path: folder })
  const changed = (lines: string[]) => lines.filter((line) => line[0] !== ' ')
  const hunkLines = async (path: string, group: StagingGroup) => {
    const diff = await source().getWorkingTreeDiff('tree', path, group)
    if (diff.kind !== 'hunks') throw new Error(`${path}: ${diff.kind}`)
    return changed(diff.hunks.flatMap((hunk) => hunk.lines))
  }

  beforeAll(async () => {
    folder = await createWorkingTreeRepository(fixtures, 'working-tree')
  })

  it('lists each changed path once, with each of its halves and how much of it is staged, and the count says as many', async () => {
    const files = await source().getWorkingTreeFiles('tree')
    const plain = { kind: 'file', untracked: false, conflicted: false }
    const notStaged = (status: FileStatus) => ({ staged: 'none', stagedHalf: null, unstagedHalf: { status } })
    const staged = (half: ChangeHalf) => ({ staged: 'all', stagedHalf: half, unstagedHalf: null })
    expect(files).toEqual([
      { ...plain, ...notStaged('M'), path: 'changed.txt', status: 'M' },
      { ...plain, ...notStaged('M'), path: 'libs/core', status: 'M', kind: 'submodule' },
      { ...plain, ...staged({ status: 'R', oldPath: 'to-move.txt' }), path: 'moved.txt', status: 'R', oldPath: 'to-move.txt' },
      { ...plain, path: 'partly.txt', status: 'M', staged: 'part', stagedHalf: { status: 'M' }, unstagedHalf: { status: 'M' } },
      { ...plain, ...notStaged('D'), path: 'removed.txt', status: 'D' },
      { ...plain, ...staged({ status: 'M' }), path: 'staged.txt', status: 'M' },
      { ...plain, ...notStaged('A'), path: 'build/', status: 'A', kind: 'folder', untracked: true },
      { ...plain, ...notStaged('A'), path: 'new.txt', status: 'A', untracked: true },
    ])
    const [summary] = await source().listRepositories()
    expect(summary!.changedFileCount).toBe(files.length)
  })

  it('diffs what is staged against the last commit, and what isn’t against the index', async () => {
    expect(await hunkLines('changed.txt', 'unstaged')).toEqual(['+changed'])
    expect(await hunkLines('staged.txt', 'staged')).toEqual(['+staged'])
    expect(await hunkLines('partly.txt', 'staged')).toEqual(['+staged'])
    expect(await hunkLines('partly.txt', 'unstaged')).toEqual(['+not staged'])
    expect(await hunkLines('removed.txt', 'unstaged')).toEqual(['-removed.txt'])
    expect(await hunkLines('new.txt', 'unstaged')).toEqual(['+new'])
  })

  it('diffs a staged move against its old self, which is no change at all', async () => {
    expect(await source().getWorkingTreeDiff('tree', 'moved.txt', 'staged')).toEqual({ kind: 'hunks', hunks: [] })
  })

  it('lists an untracked folder’s files', async () => {
    expect(await source().getWorkingTreeDiff('tree', 'build/', 'unstaged')).toEqual({
      kind: 'folder',
      files: ['build/one.txt', 'build/two.txt'],
      more: 0,
    })
  })

  it('gives a submodule’s commit in the index and the one checked out, and whether it has changes of its own', async () => {
    const core = join(folder, 'libs', 'core')
    const [now, recorded] = [(await fixtureGit(core, 'rev-parse', 'HEAD')).trim(), (await fixtureGit(core, 'rev-parse', 'HEAD@{1}')).trim()]
    expect(await source().getWorkingTreeDiff('tree', 'libs/core', 'unstaged')).toEqual({ kind: 'submodule', from: recorded, to: now, changesInside: true })
  })

  it('refuses a half a change hasn’t, naming the path', async () => {
    await expect(source().getWorkingTreeDiff('tree', 'changed.txt', 'staged')).rejects.toThrow(nothingToUnstage('changed.txt'))
    await expect(source().getWorkingTreeDiff('tree', 'new.txt', 'staged')).rejects.toThrow(nothingToUnstage('new.txt'))
    await expect(source().getWorkingTreeDiff('tree', 'staged.txt', 'unstaged')).rejects.toThrow(nothingToStage('staged.txt'))
    await expect(source().getWorkingTreeDiff('tree', 'moved.txt', 'unstaged')).rejects.toThrow(nothingToStage('moved.txt'))
  })

  describe('a submodule at the last commit’s commit, which diff-index alone shows nothing for', () => {
    async function atRecordedCommit(name: string) {
      const repo = await createWorkingTreeRepository(fixtures, name)
      const core = join(repo, 'libs', 'core')
      const recorded = (await fixtureGit(repo, 'rev-parse', 'HEAD:libs/core')).trim()
      await gitInFixture(fixtures, core, 'checkout', '--quiet', recorded)
      return { repo, core, recorded, source: sourceFor({ id: 'tree', path: repo }) }
    }

    it('with only files it doesn’t track inside', async () => {
      const { recorded, source } = await atRecordedCommit('submodule-untracked-only')
      expect(await source.getWorkingTreeDiff('tree', 'libs/core', 'unstaged')).toEqual({
        kind: 'submodule',
        from: recorded,
        to: recorded,
        changesInside: true,
      })
    })

    it('staged at another commit, then checked out back: each half is a move between the two', async () => {
      const { repo, core, recorded, source } = await atRecordedCommit('submodule-staged-elsewhere')
      await rm(join(core, 'scratch.txt'))
      await gitInFixture(fixtures, core, 'checkout', '--quiet', 'HEAD~1')
      const older = (await fixtureGit(core, 'rev-parse', 'HEAD')).trim()
      await gitInFixture(fixtures, repo, 'add', 'libs/core')
      await gitInFixture(fixtures, core, 'checkout', '--quiet', recorded)
      expect(await source.getWorkingTreeDiff('tree', 'libs/core', 'staged')).toEqual({ kind: 'submodule', from: recorded, to: older, changesInside: false })
      expect(await source.getWorkingTreeDiff('tree', 'libs/core', 'unstaged')).toEqual({
        kind: 'submodule',
        from: older,
        to: recorded,
        changesInside: false,
      })
    })
  })

  it('refuses a path that has no uncommitted changes, before it reaches git as anything', async () => {
    for (const group of ['staged', 'unstaged'] as const) {
      await expect(source().getWorkingTreeDiff('tree', 'README.md', group)).rejects.toThrow('README.md has no uncommitted changes')
      await expect(source().getWorkingTreeDiff('tree', '--output=x', group)).rejects.toThrow('has no uncommitted changes')
    }
  })

  it('names a folder’s first files and counts the rest', async () => {
    const many = await createScratchRepository(fixtures, 'many-untracked')
    await mkdir(join(many, 'out'))
    const total = FOLDER_FILES_SHOWN + 3
    for (let i = 0; i < total; i++) await writeFile(join(many, 'out', `${String(i).padStart(5, '0')}.txt`), '')
    const diff = await sourceFor({ id: 'many', path: many }).getWorkingTreeDiff('many', 'out/', 'unstaged')
    expect(diff).toMatchObject({ kind: 'folder', more: 3 })
    expect(diff.kind === 'folder' && diff.files.length).toBe(FOLDER_FILES_SHOWN)
  })

  it('says a diff over the limit is too large to show, for a known file, a new one and a staged one', async () => {
    const huge = await createScratchRepository(fixtures, 'huge-uncommitted')
    await commitInFixture(fixtures, huge, 'big.txt', 'small\n', 'Small')
    await writeFile(join(huge, 'big.txt'), 'x'.repeat(4096))
    await writeFile(join(huge, 'new.txt'), 'y'.repeat(4096))
    await writeFile(join(huge, 'staged.txt'), 'z'.repeat(4096))
    await gitInFixture(fixtures, huge, 'add', 'staged.txt')
    const limited = new GitCliDataSource(memoryCatalog([{ id: 'huge', path: huge }]), async () => null, trashItem, async () => null, 1024)
    await expect(limited.getWorkingTreeDiff('huge', 'big.txt', 'unstaged')).rejects.toThrow(DIFF_TOO_LARGE)
    await expect(limited.getWorkingTreeDiff('huge', 'new.txt', 'unstaged')).rejects.toThrow(DIFF_TOO_LARGE)
    await expect(limited.getWorkingTreeDiff('huge', 'staged.txt', 'staged')).rejects.toThrow(DIFF_TOO_LARGE)
  })

  it('marks the files an unfinished merge left with conflicts, and diffs one with its conflict markers, all of it not staged', async () => {
    const merging = await createMergeRepository(fixtures, 'merge-left-unfinished')
    await gitInFixture(fixtures, merging, 'merge', 'feature/login').catch(() => {})
    const source = sourceFor({ id: 'merging', path: merging })
    const files = await source.getWorkingTreeFiles('merging')
    expect(files).toEqual([
      { path: 'login.ts', status: 'A', kind: 'file', untracked: false, staged: 'all', stagedHalf: { status: 'A' }, unstagedHalf: null, conflicted: false },
      { path: 'session.ts', status: 'M', kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: { status: 'M' }, conflicted: true },
    ])
    const diff = await source.getWorkingTreeDiff('merging', 'session.ts', 'unstaged')
    expect(diff.kind === 'hunks' && diff.hunks.flatMap((hunk) => hunk.lines)).toContain('+<<<<<<< HEAD')
    await expect(source.getWorkingTreeDiff('merging', 'session.ts', 'staged')).rejects.toThrow(nothingToUnstage('session.ts'))
  })

  it('diffs against nothing before the first commit', async () => {
    const fresh = await createUncommittedRepository(fixtures, 'no-commits-yet')
    const source = sourceFor({ id: 'fresh', path: fresh })
    expect((await source.getWorkingTreeFiles('fresh')).map(({ path, status, staged, untracked }) => [path, status, staged, untracked])).toEqual([
      ['staged.txt', 'A', 'all', false],
      ['loose.txt', 'A', 'none', true],
    ])
    expect(await source.getWorkingTreeDiff('fresh', 'staged.txt', 'staged')).toMatchObject({ kind: 'hunks', hunks: [{ lines: ['+staged'] }] })
    expect(await source.getWorkingTreeDiff('fresh', 'loose.txt', 'unstaged')).toMatchObject({ kind: 'hunks', hunks: [{ lines: ['+loose'] }] })
  })

  it('lists nothing for a clean working tree', async () => {
    const clean = await createScratchRepository(fixtures, 'clean-tree')
    expect(await sourceFor({ id: 'clean', path: clean }).getWorkingTreeFiles('clean')).toEqual([])
  })
})
