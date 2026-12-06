// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { describeGitDataSourceContract } from '../../../../src/services/__tests__/gitDataSourceContract'
import { mkdir, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DIFF_TOO_LARGE } from '../../../../src/lib/largeDiff'
import { FOLDER_FILES_SHOWN } from '../workingTree'
import { GitCliDataSource, type RepositoryCatalog, type StoredRepository } from '../GitCliDataSource'
import { deleteBranch as deleteWithContext } from '../deleteBranch'
import {
  type Fixtures,
  commitInFixture,
  createFixtures,
  cloneOriginInFixture,
  createMergeRepository,
  createRepositoryWithRemote,
  createLongRepository,
  createScratchRepository,
  createUncommittedRepository,
  createWorkingTreeRepository,
  fixtureGit,
  gitInFixture,
  originOf,
  removeFixtures,
  renameInFixture,
} from './fixtures'

// Every call starts a git process; on Windows that adds up across the contract's loops.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

let fixtures: Fixtures
/** A repository whose last two commits are a pure rename and a rename with an edit. */
let renamed: string

const NOTES = Array.from({ length: 10 }, (_, i) => `note ${i + 1}`)

beforeAll(async () => {
  fixtures = await createFixtures()
  // The app runs git with the user's own config; tests use an empty one so the developer's
  // settings (hooks, aliases, checkout defaults) can't change what they see.
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(fixtures.root, 'empty.gitconfig'))
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  // Likewise the shell's ssh settings: GIT_SSH_COMMAND would win over a test's stand-in core.sshCommand,
  // and a Linux desktop's own SSH_ASKPASS(_REQUIRE) would reach the stand-in ssh as if the app had set it.
  vi.stubEnv('GIT_SSH_COMMAND', undefined)
  vi.stubEnv('SSH_ASKPASS', undefined)
  vi.stubEnv('SSH_ASKPASS_REQUIRE', undefined)
  renamed = await createScratchRepository(fixtures, 'renamed')
  await commitInFixture(fixtures, renamed, 'GUIDE.md', '# Guide\n\nHow to use it.\n', 'Write the guide')
  await commitInFixture(fixtures, renamed, 'notes.txt', NOTES.join('\n') + '\n', 'Take notes')
  await renameInFixture(fixtures, renamed, 'GUIDE.md', 'docs/guide.md', 'Move the guide into docs')
  const edited = NOTES.map((line, i) => (i === 4 ? 'note five, edited' : line))
  await renameInFixture(fixtures, renamed, 'notes.txt', 'docs/notes.md', 'Rename and edit the notes', edited.join('\n') + '\n')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  if (fixtures) await removeFixtures(fixtures)
})

let checkoutRepositories = 0

/** A fresh repository with a remote (see createRepositoryWithRemote), for a test that changes it. */
async function checkoutRepository(): Promise<{ source: GitCliDataSource; folder: string; name: string }> {
  const name = `checkout-${++checkoutRepositories}`
  const folder = await createRepositoryWithRemote(fixtures, name)
  return { source: sourceFor({ id: 'repo', path: folder }), folder, name }
}

/**
 * Gives a repository a post-checkout hook that runs `lines` and then fails. Git's switch then exits with
 * the hook's status, although the switch was made.
 */
async function failingPostCheckoutHook(folder: string, ...lines: string[]): Promise<void> {
  const hooks = join(folder, '.git', 'hooks')
  await mkdir(hooks, { recursive: true })
  await writeFile(join(hooks, 'post-checkout'), ['#!/bin/sh', ...lines, 'exit 1', ''].join('\n'), { mode: 0o755 })
}

/** The repository list in memory, behaving like RepositoryStore (which has its own tests). */
function memoryCatalog(initial: StoredRepository[]): RepositoryCatalog {
  let repositories = [...initial]
  return {
    list: async () => repositories,
    add: async (path) => {
      const existing = repositories.find((repo) => repo.path.toLowerCase() === path.toLowerCase())
      if (existing) return { repository: existing, added: false }
      const repository = { id: `added-${repositories.length}`, path }
      repositories = [...repositories, repository]
      return { repository, added: true }
    },
    remove: async (id) => {
      repositories = repositories.filter((repo) => repo.id !== id)
    },
  }
}

/** A source over these repositories; `chosenFolder` is what the folder picker answers (null = cancelled). */
function sourceFor(...repositories: StoredRepository[]): GitCliDataSource {
  return choosing(null, ...repositories)
}

function choosing(chosenFolder: string | null, ...repositories: StoredRepository[]): GitCliDataSource {
  return new GitCliDataSource(memoryCatalog(repositories), async () => chosenFolder)
}

/** A working-tree file of a listed repository, as one side of a comparison. */
const working = (repoId: string, path: string) => ({ kind: 'repository' as const, repoId, branch: null, path })

const allFixtures = (): StoredRepository[] => [
  { id: 'sample', path: fixtures.sample },
  { id: 'empty', path: fixtures.empty },
  { id: 'detached', path: fixtures.detached },
  { id: 'renamed', path: renamed },
]

describeGitDataSourceContract(
  'GitCliDataSource',
  async () => ({
    source: sourceFor(...allFixtures()),
    comparePaths: { left: 'config/left.yml', right: 'config/right.yml' },
    // main has one commit origin/main lacks, which edits the README.
    compareBranches: { left: 'main', right: 'origin/main', path: 'README.md' },
  }),
  async () => {
    const { source } = await checkoutRepository()
    return { source, repoId: 'repo', otherLocal: 'feature/local', remoteOnly: 'origin/feature/remote', remoteDefault: 'origin/main' }
  },
  async () => {
    const { parent, url } = await cloneSetup()
    await mkdir(join(parent, 'taken'))
    await writeFile(join(parent, 'taken', 'notes.txt'), 'mine\n')
    return { source: choosing(parent), url, takenName: 'taken' }
  },
  async () => {
    const folder = await createMergeRepository(fixtures, `merge-contract-${++mergeRepositories}`)
    return {
      source: sourceFor({ id: 'repo', path: folder }),
      repoId: 'repo',
      conflicting: 'feature/login',
      clean: 'feature/apart',
      upToDate: 'feature/old',
      fastForward: async () => 'feature/ahead',
    }
  },
)

let mergeRepositories = 0

let cloneSetups = 0

/** A bare origin to clone over file:// (the smart transport, so git reports progress) and an empty folder to clone into. */
async function cloneSetup(): Promise<{ parent: string; url: string }> {
  const name = `clone-source-${++cloneSetups}`
  await createRepositoryWithRemote(fixtures, name)
  const parent = join(fixtures.root, `clone-into-${cloneSetups}`)
  await mkdir(parent)
  return { parent, url: pathToFileURL(originOf(fixtures, name)).href }
}

let hangingClones = 0

interface HangingClone {
  clone: Promise<unknown>
  parent: string
  /** The stand-in ssh's latest heartbeat: it changes for as long as the ssh runs. */
  beat: () => Promise<string>
}

/**
 * Starts a clone over a stand-in ssh that hangs as a slow server would, cancels it once ssh is running,
 * and hands the clone to `check`. The stand-in stops by itself afterwards, wherever cancelling left it running:
 * it beats only while its keep-running file exists, which goes when this returns or when the fixtures are
 * removed, so it can't outlive the test run even if afterAll deletes the folder before its next beat.
 */
async function cancellingAHangingClone(check: (hanging: HangingClone) => Promise<void>): Promise<void> {
  const { parent } = await cloneSetup()
  const id = ++hangingClones
  const heartbeat = join(fixtures.root, `hanging-ssh-${id}-heartbeat`).replaceAll('\\', '/')
  const keepRunning = join(fixtures.root, `hanging-ssh-${id}-keep-running`).replaceAll('\\', '/')
  const hangingSsh = join(fixtures.root, `hanging-ssh-${id}.sh`).replaceAll('\\', '/')
  await writeFile(keepRunning, '')
  await writeFile(hangingSsh, `#!/bin/sh\ni=0\nwhile [ -e '${keepRunning}' ]; do i=$((i+1)); echo $i > '${heartbeat}'; sleep 0.1; done\n`)
  const beat = () => readFile(heartbeat, 'utf8').catch(() => '')
  const previous = process.env['GIT_SSH_COMMAND']
  process.env['GIT_SSH_COMMAND'] = `sh '${hangingSsh}'`
  try {
    const source = choosing(parent)
    await source.chooseCloneFolder()
    const clone = source.cloneRepository({ url: 'ssh://git@example.invalid/team/repo.git', name: 'hanging' })
    clone.catch(() => {})
    await vi.waitFor(async () => expect(await beat()).not.toBe(''), { timeout: 30_000, interval: 100 })
    await source.cancelClone()
    await check({ clone, parent, beat })
  } finally {
    await rm(keepRunning, { force: true })
    if (previous === undefined) delete process.env['GIT_SSH_COMMAND']
    else process.env['GIT_SSH_COMMAND'] = previous
  }
}

describe('GitCliDataSource comparing files from anywhere', () => {
  it('compares a file picked anywhere on disk with one in a repository', async () => {
    const outside = join(fixtures.root, 'picked-outside.yml')
    await writeFile(outside, ['  name: left', '  size: 2', '  mode: fast', ''].join('\n'))
    const source = new GitCliDataSource(memoryCatalog([{ id: 'sample', path: fixtures.sample }]), async () => null, async () => outside)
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

  // Windows only: there, stopProcessTree ends the whole tree with taskkill /T. Elsewhere it kills git
  // alone (processTree.spec checks which it does on each platform), and the ssh git started beats on.
  it.skipIf(process.platform !== 'win32')('cancelling on Windows stops the ssh git started too', async () => {
    await cancellingAHangingClone(async ({ clone, beat }) => {
      await expect(clone).rejects.toThrow('Clone cancelled')
      // Killing git alone would leave its ssh beating on.
      const afterCancel = await beat()
      await new Promise((resolve) => setTimeout(resolve, 1000))
      expect(await beat()).toBe(afterCancel)
    })
  })

  it('asks the folder picker with its own title, and keeps the last folder picked', async () => {
    const titles: string[] = []
    const source = new GitCliDataSource(memoryCatalog([]), async (title) => (titles.push(title), title === 'x' ? null : fixtures.root))
    expect(await source.chooseCloneFolder()).toBe(fixtures.root)
    expect(titles).toEqual(['Choose the folder to clone into'])
  })

  it('still clones into the folder picked before when the picker is cancelled the next time', async () => {
    const { parent, url } = await cloneSetup()
    const picks: (string | null)[] = [parent, null]
    const source = new GitCliDataSource(memoryCatalog([]), async () => picks.shift() ?? null)
    expect(await source.chooseCloneFolder()).toBe(parent)
    expect(await source.chooseCloneFolder()).toBeNull()

    expect((await source.cloneRepository({ url, name: 'kept' })).message).toBe('Cloned kept')
    expect(await readdir(parent)).toEqual(['kept'])
  })

  it('runs one clone at a time, and can start another once the first has ended', async () => {
    const { parent, url } = await cloneSetup()
    const source = choosing(parent)
    await source.chooseCloneFolder()
    const first = source.cloneRepository({ url, name: 'first' })
    await expect(source.cloneRepository({ url, name: 'second' })).rejects.toThrow('A clone is already running')
    await first

    expect((await source.cloneRepository({ url, name: 'second' })).message).toBe('Cloned second')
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
    expect(empty).toMatchObject({ name: 'empty', currentBranch: 'main', changedFileCount: 0, lastFetch: null })
    expect(detached!.currentBranch).toBeNull()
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
    const source = new GitCliDataSource(memoryCatalog([{ id: 'huge', path: folder }]), async () => null, async () => null, 1024)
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
      lastFetch: null,
      problem: 'Folder not found',
    })
  })
})

describe('GitCliDataSource checking out branches', () => {
  const headOf = async (folder: string) => (await fixtureGit(folder, 'symbolic-ref', '--short', 'HEAD')).trim()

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
  })

  it('refuses a remote branch left behind by a remote the repository no longer has', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'update-ref', 'refs/remotes/elsewhere/topic', 'HEAD')
    expect((await source.getBranches('repo')).remote.map((branch) => branch.name)).toContain('elsewhere/topic')

    await expect(source.checkout('repo', { remote: 'elsewhere/topic' })).rejects.toThrow('elsewhere/topic belongs to no remote')
    expect(await headOf(folder)).toBe('main')
  })

  it('refuses, naming the files, when changes would be overwritten', async () => {
    const { source, folder } = await checkoutRepository()
    await commitInFixture(fixtures, folder, 'shared.txt', 'on main\n', 'Add shared on main')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', 'feature/local')
    await commitInFixture(fixtures, folder, 'shared.txt', 'on feature\n', 'Add shared on feature')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
    await writeFile(join(folder, 'shared.txt'), 'edited\n')

    await expect(source.checkout('repo', { local: 'feature/local' })).rejects.toThrow(
      'your changes to shared.txt would be overwritten by switching to feature/local. Commit or stash them first.',
    )
    expect(await headOf(folder)).toBe('main')
  })

  it('refuses, naming the file, when an untracked file would be overwritten', async () => {
    const { source, folder } = await checkoutRepository()
    await writeFile(join(folder, 'local.txt'), 'mine\n')
    await expect(source.checkout('repo', { local: 'feature/local' })).rejects.toThrow(
      'untracked file local.txt would be overwritten by switching to feature/local. Move or remove it first.',
    )
    expect(await headOf(folder)).toBe('main')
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

  it('passes on git’s refusal to check out a branch another worktree has', async () => {
    const { source, folder } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', `${folder}-worktree`, 'feature/local')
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

    it('isn’t a branch that only shares its name', async () => {
      const { source, folder } = await checkoutRepository()
      await gitInFixture(fixtures, folder, 'branch', '--no-track', 'feature/remote', 'main')
      expect(await copyOf(source)).toBeNull()
    })
  })

  it('refuses a branch another worktree has checked out, saying where', async () => {
    const { source, folder, name } = await checkoutRepository()
    await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', join(fixtures.root, `${name}-worktree`), 'feature/local')
    await expect(deleteAsPreviewed(source, local('feature/local'))).rejects.toThrow(/feature\/local.*-worktree/)
    expect(await refsIn(folder, 'refs/heads/feature/local')).toHaveLength(1)
  })

  it('names the tip it really deleted when the branch moved after the repository was read', async () => {
    const { source, folder } = await checkoutRepository()
    const { tipHash } = await source.previewDelete('repo', local('feature/local'))
    // What a delete reads first; then the branch moves (a commit from another window) before git deletes it.
    const branches = await source.getBranches('repo')
    await gitInFixture(fixtures, folder, 'branch', '--force', 'feature/local', 'main')
    const moved = await tipOf(folder, 'refs/heads/main')

    const context = { folder, branches, currentBranch: 'main', headHasCommits: true }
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
    expect(result.message).toBe('Added sample')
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

  it('refuses a folder that isn’t inside a git repository', async () => {
    const plainFolder = join(fixtures.root, 'not-a-repository')
    await mkdir(plainFolder, { recursive: true })
    await expect(choosing(plainFolder).addRepository()).rejects.toThrow(`${plainFolder} isn’t inside a git repository`)
  })
})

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

  it('refuses to pull, naming the file, when it would overwrite uncommitted changes', async () => {
    const { source, folder, colleague } = await withColleague()
    await commitInFixture(fixtures, colleague, 'README.md', '# Changed upstream\n', 'Edit the readme')
    await gitInFixture(fixtures, colleague, 'push', '--quiet', 'origin', 'main')
    await writeFile(join(folder, 'README.md'), 'edited here, not committed\n')

    await expect(source.pull('repo', 'main')).rejects.toThrow(
      'your changes to README.md would be overwritten by pulling origin/main. Commit or stash them first.',
    )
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

describe('GitCliDataSource reading uncommitted changes', () => {
  let folder: string
  const source = () => sourceFor({ id: 'tree', path: folder })
  const changed = (lines: string[]) => lines.filter((line) => line[0] !== ' ')
  const hunkLines = async (path: string) => {
    const diff = await source().getWorkingTreeDiff('tree', path)
    if (diff.kind !== 'hunks') throw new Error(`${path}: ${diff.kind}`)
    return changed(diff.hunks.flatMap((hunk) => hunk.lines))
  }

  beforeAll(async () => {
    folder = await createWorkingTreeRepository(fixtures, 'working-tree')
  })

  it('lists each changed path once, with how much of it is staged, and the count says as many', async () => {
    const files = await source().getWorkingTreeFiles('tree')
    const plain = { kind: 'file', untracked: false, staged: 'none', conflicted: false }
    expect(files).toEqual([
      { ...plain, path: 'changed.txt', status: 'M' },
      { ...plain, path: 'libs/core', status: 'M', kind: 'submodule' },
      { ...plain, path: 'moved.txt', status: 'R', oldPath: 'to-move.txt', staged: 'all' },
      { ...plain, path: 'partly.txt', status: 'M', staged: 'part' },
      { ...plain, path: 'removed.txt', status: 'D' },
      { ...plain, path: 'staged.txt', status: 'M', staged: 'all' },
      { ...plain, path: 'build/', status: 'A', kind: 'folder', untracked: true },
      { ...plain, path: 'new.txt', status: 'A', untracked: true },
    ])
    const [summary] = await source().listRepositories()
    expect(summary!.changedFileCount).toBe(files.length)
  })

  it('diffs each file against the last commit, staged and not staged together', async () => {
    expect(await hunkLines('changed.txt')).toEqual(['+changed'])
    expect(await hunkLines('staged.txt')).toEqual(['+staged'])
    expect(await hunkLines('partly.txt')).toEqual(['+staged', '+not staged'])
    expect(await hunkLines('removed.txt')).toEqual(['-removed.txt'])
    expect(await hunkLines('new.txt')).toEqual(['+new'])
  })

  it('diffs a moved file against its old self, which is no change at all', async () => {
    expect(await source().getWorkingTreeDiff('tree', 'moved.txt')).toEqual({ kind: 'hunks', hunks: [] })
  })

  it('lists an untracked folder’s files', async () => {
    expect(await source().getWorkingTreeDiff('tree', 'build/')).toEqual({ kind: 'folder', files: ['build/one.txt', 'build/two.txt'], more: 0 })
  })

  it('gives a submodule’s commit before and now, and whether it has changes of its own', async () => {
    const core = join(folder, 'libs', 'core')
    const [now, recorded] = [(await fixtureGit(core, 'rev-parse', 'HEAD')).trim(), (await fixtureGit(core, 'rev-parse', 'HEAD@{1}')).trim()]
    expect(await source().getWorkingTreeDiff('tree', 'libs/core')).toEqual({ kind: 'submodule', from: recorded, to: now, changesInside: true })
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
      expect(await source.getWorkingTreeDiff('tree', 'libs/core')).toEqual({ kind: 'submodule', from: recorded, to: recorded, changesInside: true })
    })

    it('staged at another commit, then checked out back', async () => {
      const { repo, core, recorded, source } = await atRecordedCommit('submodule-staged-elsewhere')
      await rm(join(core, 'scratch.txt'))
      await gitInFixture(fixtures, core, 'checkout', '--quiet', 'HEAD~1')
      await gitInFixture(fixtures, repo, 'add', 'libs/core')
      await gitInFixture(fixtures, core, 'checkout', '--quiet', recorded)
      expect(await source.getWorkingTreeDiff('tree', 'libs/core')).toEqual({ kind: 'submodule', from: recorded, to: recorded, changesInside: false })
    })
  })

  it('refuses a path that has no uncommitted changes, before it reaches git as anything', async () => {
    await expect(source().getWorkingTreeDiff('tree', 'README.md')).rejects.toThrow('README.md has no uncommitted changes')
    await expect(source().getWorkingTreeDiff('tree', '--output=x')).rejects.toThrow('has no uncommitted changes')
  })

  it('names a folder’s first files and counts the rest', async () => {
    const many = await createScratchRepository(fixtures, 'many-untracked')
    await mkdir(join(many, 'out'))
    const total = FOLDER_FILES_SHOWN + 3
    for (let i = 0; i < total; i++) await writeFile(join(many, 'out', `${String(i).padStart(5, '0')}.txt`), '')
    const diff = await sourceFor({ id: 'many', path: many }).getWorkingTreeDiff('many', 'out/')
    expect(diff).toMatchObject({ kind: 'folder', more: 3 })
    expect(diff.kind === 'folder' && diff.files.length).toBe(FOLDER_FILES_SHOWN)
  })

  it('says a diff over the limit is too large to show, for a known file and a new one', async () => {
    const huge = await createScratchRepository(fixtures, 'huge-uncommitted')
    await commitInFixture(fixtures, huge, 'big.txt', 'small\n', 'Small')
    await writeFile(join(huge, 'big.txt'), 'x'.repeat(4096))
    await writeFile(join(huge, 'new.txt'), 'y'.repeat(4096))
    const limited = new GitCliDataSource(memoryCatalog([{ id: 'huge', path: huge }]), async () => null, async () => null, 1024)
    await expect(limited.getWorkingTreeDiff('huge', 'big.txt')).rejects.toThrow(DIFF_TOO_LARGE)
    await expect(limited.getWorkingTreeDiff('huge', 'new.txt')).rejects.toThrow(DIFF_TOO_LARGE)
  })

  it('marks the files an unfinished merge left with conflicts, and diffs one with its conflict markers', async () => {
    const merging = await createMergeRepository(fixtures, 'merge-left-unfinished')
    await gitInFixture(fixtures, merging, 'merge', 'feature/login').catch(() => {})
    const source = sourceFor({ id: 'merging', path: merging })
    const files = await source.getWorkingTreeFiles('merging')
    expect(files).toEqual([
      { path: 'login.ts', status: 'A', kind: 'file', untracked: false, staged: 'all', conflicted: false },
      { path: 'session.ts', status: 'M', kind: 'file', untracked: false, staged: 'none', conflicted: true },
    ])
    const diff = await source.getWorkingTreeDiff('merging', 'session.ts')
    expect(diff.kind === 'hunks' && diff.hunks.flatMap((hunk) => hunk.lines)).toContain('+<<<<<<< HEAD')
  })

  it('diffs against nothing before the first commit', async () => {
    const fresh = await createUncommittedRepository(fixtures, 'no-commits-yet')
    const source = sourceFor({ id: 'fresh', path: fresh })
    expect((await source.getWorkingTreeFiles('fresh')).map(({ path, status, staged, untracked }) => [path, status, staged, untracked])).toEqual([
      ['staged.txt', 'A', 'all', false],
      ['loose.txt', 'A', 'none', true],
    ])
    expect(await source.getWorkingTreeDiff('fresh', 'staged.txt')).toMatchObject({ kind: 'hunks', hunks: [{ lines: ['+staged'] }] })
    expect(await source.getWorkingTreeDiff('fresh', 'loose.txt')).toMatchObject({ kind: 'hunks', hunks: [{ lines: ['+loose'] }] })
  })

  it('lists nothing for a clean working tree', async () => {
    const clean = await createScratchRepository(fixtures, 'clean-tree')
    expect(await sourceFor({ id: 'clean', path: clean }).getWorkingTreeFiles('clean')).toEqual([])
  })
})
