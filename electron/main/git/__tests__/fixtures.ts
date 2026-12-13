import { execFile, spawn } from 'node:child_process'
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, relative } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export interface Fixtures {
  root: string
  /** Merge, deletion, binary file, no trailing newline, a path with a space and accent, a remote one commit behind, one uncommitted change. */
  sample: string
  /** `git init` and nothing else. */
  empty: string
  /** Two commits with the older one checked out directly (detached HEAD). */
  detached: string
}

/**
 * Builds throwaway repositories with git. Commands run with an empty global config so the
 * user's own settings (signing, hooks, autocrlf, default branch) can't change the fixtures.
 */
export async function createFixtures(): Promise<Fixtures> {
  // The long form of the path: TEMP can be an 8.3 short path (C:\Users\RUNNER~1 on GitHub's Windows
  // runners), while git reports folders long, so a fixture path wouldn't equal what git says it is.
  const root = await realpath(await mkdtemp(join(tmpdir(), 'git-manager-fixtures-')))
  const emptyConfig = join(root, 'empty.gitconfig')
  await writeFile(emptyConfig, '')
  let clock = Date.UTC(2026, 10, 1, 9, 0) / 1000

  const git = async (cwd: string, ...args: string[]) => {
    clock += 3600
    const date = `${clock} +0000`
    const { stdout } = await run('git', args, {
      cwd,
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Ada Lovelace',
        GIT_AUTHOR_EMAIL: 'ada@example.com',
        GIT_COMMITTER_NAME: 'Ada Lovelace',
        GIT_COMMITTER_EMAIL: 'ada@example.com',
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
    })
    return stdout
  }
  const write = async (repo: string, path: string, content: string | Buffer) => {
    await mkdir(join(repo, path, '..'), { recursive: true })
    await writeFile(join(repo, path), content)
  }
  const commit = async (repo: string, message: string) => {
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '--quiet', '-m', message)
  }

  const sample = join(root, 'sample')
  await mkdir(sample)
  await git(sample, 'init', '--quiet', '-b', 'main')
  await write(sample, 'README.md', '# Sample\n')
  await write(sample, 'app.yml', ['port: 8080', 'host: localhost', 'debug: false', ''].join('\n'))
  await write(sample, 'notes.txt', 'to be deleted\n')
  await write(sample, 'config/left.yml', ['  name: left', '  size: 1', '  mode: fast', ''].join('\n'))
  await write(sample, 'config/right.yml', ['  name: right', '  size: 1', '  mode: slow', ''].join('\n'))
  await commit(sample, 'Initial commit')

  await write(sample, 'app.yml', ['port: 9090', 'host: localhost', 'debug: false', 'timeout: 30s', ''].join('\n'))
  await write(sample, 'docs/read me é.md', 'Accented and spaced\n')
  await commit(sample, 'Configure port and timeout')

  await git(sample, 'checkout', '--quiet', '-b', 'feature/search')
  await write(sample, 'src/search.ts', 'export const search = () => []\n')
  await commit(sample, 'Add search')

  await git(sample, 'checkout', '--quiet', 'main')
  await git(sample, 'rm', '--quiet', 'notes.txt')
  await write(sample, 'logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02, 0x00]))
  await write(sample, 'no-newline.txt', 'last line')
  await commit(sample, 'Remove notes, add logo')

  await git(sample, 'merge', '--quiet', '--no-ff', '-m', "Merge branch 'feature/search'", 'feature/search')

  const origin = join(root, 'origin.git')
  await git(root, 'clone', '--quiet', '--bare', sample, origin)
  await git(sample, 'remote', 'add', 'origin', origin)
  await git(sample, 'fetch', '--quiet', 'origin')
  await git(sample, 'branch', '--quiet', '--set-upstream-to=origin/main', 'main')

  await write(sample, 'README.md', '# Sample\n\nAhead of origin.\n')
  await commit(sample, 'Describe the sample')
  await write(sample, 'README.md', '# Sample\n\nUncommitted.\n')

  const empty = join(root, 'empty')
  await mkdir(empty)
  await git(empty, 'init', '--quiet', '-b', 'main')

  const detached = join(root, 'detached')
  await mkdir(detached)
  await git(detached, 'init', '--quiet', '-b', 'main')
  await write(detached, 'a.txt', 'a\n')
  await commit(detached, 'First')
  await write(detached, 'a.txt', 'b\n')
  await commit(detached, 'Second')
  await git(detached, 'checkout', '--quiet', '--detach', 'HEAD~1')

  return { root, sample, empty, detached }
}

export async function removeFixtures(fixtures: Fixtures): Promise<void> {
  await rm(fixtures.root, { recursive: true, force: true, maxRetries: 5 })
}

/** Runs git in a fixture, for tests that look up what it holds (hashes, for instance). */
export async function fixtureGit(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, { cwd })
  return stdout
}

/**
 * Runs git the way the user would outside the app, at the current time, but with the fixtures'
 * empty global config so their own settings can't interfere.
 */
async function userGit(fixtures: Fixtures, cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: join(fixtures.root, 'empty.gitconfig'),
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Grace Hopper',
      GIT_AUTHOR_EMAIL: 'grace@example.com',
      GIT_COMMITTER_NAME: 'Grace Hopper',
      GIT_COMMITTER_EMAIL: 'grace@example.com',
    },
  })
  return stdout
}

/** A small repository of a test's own (one commit on main), which it may change freely. */
export async function createScratchRepository(fixtures: Fixtures, name: string): Promise<string> {
  const repo = join(fixtures.root, name)
  await mkdir(repo)
  await userGit(fixtures, repo, 'init', '--quiet', '-b', 'main')
  await commitInFixture(fixtures, repo, 'README.md', `# ${name}\n`, 'Start')
  return repo
}

/** Writes a file and commits it, as the user would in their own terminal. */
export async function commitInFixture(fixtures: Fixtures, repo: string, path: string, content: string, message: string) {
  await mkdir(join(repo, path, '..'), { recursive: true })
  await writeFile(join(repo, path), content)
  await userGit(fixtures, repo, 'add', '--all')
  await userGit(fixtures, repo, 'commit', '--quiet', '-m', message)
}

/**
 * A repository with `count` commits in a line on main ('Commit 1' … 'Commit <count>'), made in
 * one `git fast-import` run: a few hundred commits one by one would take a minute on Windows.
 * `mergingTheFirst` adds a last commit, 'Merge the first commit', whose second parent is Commit 1: a
 * parent as far back as the history goes.
 */
export async function createLongRepository(
  fixtures: Fixtures,
  name: string,
  count: number,
  { mergingTheFirst = false } = {},
): Promise<string> {
  const repo = join(fixtures.root, name)
  await mkdir(repo)
  await userGit(fixtures, repo, 'init', '--quiet', '-b', 'main')
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`
  const start = Math.floor(Date.UTC(2026, 0, 1) / 1000)
  let stream = ''
  for (let n = 1; n <= count; n++) {
    stream += 'commit refs/heads/main\n'
    stream += `mark :${n}\n`
    stream += `committer Ada Lovelace <ada@example.com> ${start + n * 60} +0000\n`
    stream += data(`Commit ${n}`)
    if (n > 1) stream += `from :${n - 1}\n`
    stream += `M 644 inline counter.txt\n${data(String(n))}\n`
  }
  if (mergingTheFirst) {
    stream += `commit refs/heads/main\ncommitter Ada Lovelace <ada@example.com> ${start + (count + 1) * 60} +0000\n`
    stream += `${data('Merge the first commit')}from :${count}\nmerge :1\n\n`
  }
  await new Promise<void>((resolve, reject) => {
    const child = spawn('git', ['fast-import', '--quiet'], { cwd: repo })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git fast-import exited ${code}`))))
    child.stdin.end(stream)
  })
  await userGit(fixtures, repo, 'reset', '--quiet', '--hard')
  return repo
}

/**
 * Commits these files (path → content) on main in one `git fast-import` run, then checks them out:
 * thousands written and added one by one take most of a minute on GitHub's Windows runners.
 */
export async function commitManyInFixture(fixtures: Fixtures, repo: string, files: ReadonlyMap<string, string>, message: string) {
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`
  let stream = 'commit refs/heads/main\n'
  stream += `committer Grace Hopper <grace@example.com> ${Math.floor(Date.now() / 1000)} +0000\n`
  stream += data(message)
  stream += 'from refs/heads/main^0\n'
  for (const [path, content] of files) stream += `M 644 inline ${path}\n${data(content)}`
  stream += '\n'
  await new Promise<void>((resolve, reject) => {
    const child = spawn('git', ['fast-import', '--quiet'], { cwd: repo })
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`git fast-import exited ${code}`))))
    child.stdin.end(stream)
  })
  await userGit(fixtures, repo, 'reset', '--quiet', '--hard')
}

/** Moves a file with `git mv` (optionally rewriting it) and commits, as the user would. */
export async function renameInFixture(
  fixtures: Fixtures,
  repo: string,
  from: string,
  to: string,
  message: string,
  newContent?: string,
): Promise<void> {
  await mkdir(join(repo, to, '..'), { recursive: true })
  await userGit(fixtures, repo, 'mv', from, to)
  if (newContent !== undefined) await writeFile(join(repo, to), newContent)
  await userGit(fixtures, repo, 'add', '--all')
  await userGit(fixtures, repo, 'commit', '--quiet', '-m', message)
}

/**
 * A repository of a test's own with a remote, 'origin' (a bare repository beside it), and
 * main checked out tracking origin/main. It has a second local branch, feature/local, and
 * origin has a branch with no local twin, origin/feature/remote.
 */
export async function createRepositoryWithRemote(fixtures: Fixtures, name: string): Promise<string> {
  const template = await templateOf(fixtures, 'with-remote', buildRepositoryWithRemote)
  const repo = await copyTemplate(fixtures, template, name)
  const origin = originOf(fixtures, name)
  await cp(originOf(fixtures, template), origin, { recursive: true })
  // The copy's origin is its own: the template's names the template's origin.
  await userGit(fixtures, repo, 'remote', 'set-url', 'origin', origin)
  return repo
}

async function buildRepositoryWithRemote(fixtures: Fixtures, name: string): Promise<string> {
  const repo = await createScratchRepository(fixtures, name)
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/local')
  await commitInFixture(fixtures, repo, 'local.txt', 'local\n', 'Work locally')
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/remote', 'main')
  await commitInFixture(fixtures, repo, 'remote.txt', 'remote\n', 'Work someone pushed')
  await userGit(fixtures, repo, 'switch', '--quiet', 'main')

  const origin = originOf(fixtures, name)
  await userGit(fixtures, fixtures.root, 'clone', '--quiet', '--bare', repo, origin)
  await userGit(fixtures, repo, 'remote', 'add', 'origin', origin)
  await userGit(fixtures, repo, 'fetch', '--quiet', 'origin')
  await userGit(fixtures, repo, 'branch', '--quiet', '--set-upstream-to=origin/main', 'main')
  await userGit(fixtures, repo, 'branch', '--quiet', '-D', 'feature/remote')
  return repo
}

/**
 * The templates each Fixtures has built so far, by kind. A repository a test may change is a copy of its
 * kind's template: building one takes a dozen or more git processes (most of a second on Windows), and
 * copying a folder a few hundredths of that. The template's name begins with a dot, so no test's name
 * can be the same.
 */
const templates = new WeakMap<Fixtures, Map<string, Promise<string>>>()

/** The name of the template of this kind, built the first time it is asked for. */
function templateOf(fixtures: Fixtures, kind: string, build: (fixtures: Fixtures, name: string) => Promise<string>): Promise<string> {
  const built = templates.get(fixtures) ?? new Map<string, Promise<string>>()
  templates.set(fixtures, built)
  const name = `.template-${kind}`
  if (!built.has(kind)) built.set(kind, build(fixtures, name).then(() => name))
  return built.get(kind)!
}

/**
 * A copy of a template under the test's name. The copy's files are newer than its index says, so git is
 * told to look at them again: a command that trusts the index without looking (diff-index) would
 * otherwise see every file as changed.
 */
async function copyTemplate(fixtures: Fixtures, template: string, name: string): Promise<string> {
  const repo = join(fixtures.root, name)
  await cp(join(fixtures.root, template), repo, { recursive: true, errorOnExist: true, force: false })
  await userGit(fixtures, repo, 'update-index', '-q', '--refresh')
  return repo
}

/** The bare repository `createRepositoryWithRemote(fixtures, name)` made as origin. */
export function originOf(fixtures: Fixtures, name: string): string {
  return join(fixtures.root, `${name}-origin.git`)
}

/**
 * Another clone of `createRepositoryWithRemote`'s origin, for a colleague who pushes to it:
 * the changes a fetch or pull should bring in, or that a push should be refused over.
 */
export async function cloneOriginInFixture(fixtures: Fixtures, name: string): Promise<string> {
  const colleague = join(fixtures.root, `${name}-colleague`)
  await userGit(fixtures, fixtures.root, 'clone', '--quiet', originOf(fixtures, name), colleague)
  return colleague
}

/** Runs git in a test's own repository, as the user would in their own terminal. */
export async function gitInFixture(fixtures: Fixtures, repo: string, ...args: string[]): Promise<string> {
  return userGit(fixtures, repo, ...args)
}

/** The text of `session.ts` on each branch of `createMergeRepository`. */
export const MERGE_TEXT = {
  base: ['import { clock } from "./clock"', 'const TTL = 15', 'export const ttl = () => TTL', ''].join('\n'),
  main: ['import { clock } from "./clock"', 'const TTL = 30', 'export const ttl = () => TTL', ''].join('\n'),
  feature: ['import { clock } from "./clock"', 'const TTL = 480', 'const IDLE = 30', 'export const ttl = () => TTL', ''].join('\n'),
}

/**
 * A repository for merging, main checked out, with a branch for each kind of merge:
 * - feature/login: changes session.ts's TTL line, as main does too (a conflict), and adds login.ts;
 * - feature/ahead: one commit on top of main (a fast-forward);
 * - feature/apart: from before main's last commit, adds apart.txt only (a clean merge commit);
 * - feature/kept: changes gone.txt, which main deletes (a conflict the app can't resolve);
 * - feature/old: main's first commit (nothing to merge).
 * It has its own user.name and user.email, as a user's repository would: the app's merge commits need them.
 */
export async function createMergeRepository(fixtures: Fixtures, name: string): Promise<string> {
  return copyTemplate(fixtures, await templateOf(fixtures, 'merge', buildMergeRepository), name)
}

async function buildMergeRepository(fixtures: Fixtures, name: string): Promise<string> {
  const repo = await createScratchRepository(fixtures, name)
  await userGit(fixtures, repo, 'config', 'user.name', 'Grace Hopper')
  await userGit(fixtures, repo, 'config', 'user.email', 'grace@example.com')
  await userGit(fixtures, repo, 'branch', 'feature/old')
  await writeFile(join(repo, 'gone.txt'), 'soon gone\n')
  await commitInFixture(fixtures, repo, 'session.ts', MERGE_TEXT.base, 'Add the session')

  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/login')
  await writeFile(join(repo, 'login.ts'), 'export const login = () => true\n')
  await commitInFixture(fixtures, repo, 'session.ts', MERGE_TEXT.feature, 'Remember logins for 8 hours')
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/kept', 'main')
  await commitInFixture(fixtures, repo, 'gone.txt', 'kept and changed\n', 'Keep the file')
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/apart', 'main')
  await commitInFixture(fixtures, repo, 'apart.txt', 'apart\n', 'Work apart')

  await userGit(fixtures, repo, 'switch', '--quiet', 'main')
  await userGit(fixtures, repo, 'rm', '--quiet', 'gone.txt')
  await commitInFixture(fixtures, repo, 'session.ts', MERGE_TEXT.main, 'Sessions last 30 minutes')
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/ahead')
  await commitInFixture(fixtures, repo, 'ahead.txt', 'ahead\n', 'Get ahead')
  await userGit(fixtures, repo, 'switch', '--quiet', 'main')
  return repo
}

/**
 * Moves two folders on main, the checked-out branch, after `feature/money` has started adding to them: `utils` becomes
 * `lib`, where its new utils/money.ts should follow; `tools` is split evenly between `dates` and `strings`, so nothing
 * says where its new tools/tax.ts belongs.
 */
export async function moveFoldersInFixture(fixtures: Fixtures, repo: string): Promise<void> {
  const files = ['utils/round.ts', 'utils/sum.ts', 'tools/day.ts', 'tools/month.ts', 'tools/trim.ts', 'tools/join.ts']
  for (const path of files) {
    await mkdir(join(repo, path, '..'), { recursive: true })
    await writeFile(join(repo, path), `export const name = '${path}'\n`)
  }
  await userGit(fixtures, repo, 'add', '--all')
  await userGit(fixtures, repo, 'commit', '--quiet', '-m', 'Add utils and tools')
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', 'feature/money')
  await writeFile(join(repo, 'utils/money.ts'), 'export const money = 1\n')
  await commitInFixture(fixtures, repo, 'tools/tax.ts', 'export const tax = 2\n', 'Add money and tax')
  await userGit(fixtures, repo, 'switch', '--quiet', 'main')
  for (const folder of ['dates', 'strings']) await mkdir(join(repo, folder))
  await userGit(fixtures, repo, 'mv', 'utils', 'lib')
  await userGit(fixtures, repo, 'mv', 'tools/day.ts', 'tools/month.ts', 'dates')
  await userGit(fixtures, repo, 'mv', 'tools/trim.ts', 'tools/join.ts', 'strings')
  await userGit(fixtures, repo, 'commit', '--quiet', '-m', 'Sort the helpers into folders')
}

/** Creates and checks out a branch, as the user would. */
export async function switchToNewBranchInFixture(fixtures: Fixtures, repo: string, branch: string): Promise<void> {
  await userGit(fixtures, repo, 'switch', '--quiet', '-c', branch)
}

/**
 * A repository with one uncommitted change of each kind, made as the user would make them outside the app:
 * - changed.txt: changed, nothing staged;
 * - staged.txt: changed and staged;
 * - partly.txt: changed and staged, then changed again;
 * - moved.txt: renamed from to-move.txt with `git mv` (a staged rename);
 * - removed.txt: deleted, not staged;
 * - new.txt: untracked;
 * - build/: an untracked folder of two files, one.txt and two.txt;
 * - libs/core: a submodule checked out at its first commit rather than its second, with an untracked file inside.
 */
export async function createWorkingTreeRepository(fixtures: Fixtures, name: string): Promise<string> {
  const core = await createScratchRepository(fixtures, `${name}-core`)
  await commitInFixture(fixtures, core, 'core.txt', 'core\n', 'Core')
  const repo = await createScratchRepository(fixtures, name)
  for (const path of ['changed.txt', 'staged.txt', 'partly.txt', 'removed.txt']) await writeFile(join(repo, path), `${path}\n`)
  await writeFile(join(repo, 'to-move.txt'), ['one', 'two', 'three', ''].join('\n'))
  await userGit(fixtures, repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', core, 'libs/core')
  await commitInFixture(fixtures, repo, 'changed.txt', 'changed.txt\n', 'Add the files')

  await writeFile(join(repo, 'changed.txt'), 'changed.txt\nchanged\n')
  await writeFile(join(repo, 'staged.txt'), 'staged.txt\nstaged\n')
  await writeFile(join(repo, 'partly.txt'), 'partly.txt\nstaged\n')
  await userGit(fixtures, repo, 'add', 'staged.txt', 'partly.txt')
  await writeFile(join(repo, 'partly.txt'), 'partly.txt\nstaged\nnot staged\n')
  await userGit(fixtures, repo, 'mv', 'to-move.txt', 'moved.txt')
  await rm(join(repo, 'removed.txt'))
  await writeFile(join(repo, 'new.txt'), 'new\n')
  await mkdir(join(repo, 'build'))
  await writeFile(join(repo, 'build', 'one.txt'), '1\n')
  await writeFile(join(repo, 'build', 'two.txt'), '2\n')
  await userGit(fixtures, join(repo, 'libs', 'core'), 'checkout', '--quiet', 'HEAD~1')
  await writeFile(join(repo, 'libs', 'core', 'scratch.txt'), 'scratch\n')
  return repo
}

/** A repository with no commits yet: staged.txt staged, loose.txt untracked. */
export async function createUncommittedRepository(fixtures: Fixtures, name: string): Promise<string> {
  const repo = join(fixtures.root, name)
  await mkdir(repo)
  await userGit(fixtures, repo, 'init', '--quiet', '-b', 'main')
  await writeFile(join(repo, 'staged.txt'), 'staged\n')
  await userGit(fixtures, repo, 'add', 'staged.txt')
  await writeFile(join(repo, 'loose.txt'), 'loose\n')
  return repo
}

/**
 * A repository for staging and committing, main checked out, with its own user.name and user.email (as a user's
 * would; or, without `identity`, none anywhere and `user.useConfigOnly`, so that git won't guess one):
 * - partly.txt: changed and staged, then changed again;
 * - staged.txt: changed and staged;
 * - changed.txt: changed, nothing staged;
 * - new.txt: untracked;
 * - build/: an untracked folder of two files, one.txt and two.txt.
 */
export async function createStagingRepository(fixtures: Fixtures, name: string, { identity }: { identity: boolean }): Promise<string> {
  const repo = await copyTemplate(fixtures, await templateOf(fixtures, 'staging', buildStagingRepository), name)
  if (identity) return repo
  await userGit(fixtures, repo, 'config', '--unset', 'user.name')
  await userGit(fixtures, repo, 'config', '--unset', 'user.email')
  await userGit(fixtures, repo, 'config', 'user.useConfigOnly', 'true')
  return repo
}

/**
 * Adds and commits a submodule, libs/core, then checks it out at its first commit rather than its second and leaves
 * a file it doesn't track inside it; nothing else the repository has staged or changed is touched.
 */
export async function addMovedSubmoduleInFixture(fixtures: Fixtures, repo: string): Promise<void> {
  const core = await createScratchRepository(fixtures, `${basename(repo)}-core`)
  await commitInFixture(fixtures, core, 'core.txt', 'core\n', 'Core')
  await userGit(fixtures, repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '--quiet', core, 'libs/core')
  await userGit(fixtures, repo, 'commit', '--quiet', '-m', 'Add core', '--', '.gitmodules', 'libs/core')
  await userGit(fixtures, join(repo, 'libs', 'core'), 'checkout', '--quiet', 'HEAD~1')
  await writeFile(join(repo, 'libs', 'core', 'scratch.txt'), 'scratch\n')
}

async function buildStagingRepository(fixtures: Fixtures, name: string): Promise<string> {
  const repo = await createScratchRepository(fixtures, name)
  await userGit(fixtures, repo, 'config', 'user.name', 'Grace Hopper')
  await userGit(fixtures, repo, 'config', 'user.email', 'grace@example.com')
  for (const path of ['partly.txt', 'staged.txt', 'changed.txt']) await writeFile(join(repo, path), `${path}\n`)
  await commitInFixture(fixtures, repo, 'changed.txt', 'changed.txt\n', 'Add the files')
  await writeFile(join(repo, 'partly.txt'), 'partly.txt\nstaged\n')
  await writeFile(join(repo, 'staged.txt'), 'staged.txt\nstaged\n')
  await userGit(fixtures, repo, 'add', 'partly.txt', 'staged.txt')
  await writeFile(join(repo, 'partly.txt'), 'partly.txt\nstaged\nnot staged\n')
  await writeFile(join(repo, 'changed.txt'), 'changed.txt\nchanged\n')
  await writeFile(join(repo, 'new.txt'), 'new\n')
  await mkdir(join(repo, 'build'))
  await writeFile(join(repo, 'build', 'one.txt'), '1\n')
  await writeFile(join(repo, 'build', 'two.txt'), '2\n')
  return repo
}

/** Stands in for Windows' Recycle Bin: what is moved to it leaves the disk, and `contents` has it by its path in `repo`. */
export function recycleBin(repo: string) {
  const contents: Record<string, string> = {}
  return {
    contents,
    async trashItem(fullPath: string): Promise<void> {
      const isFolder = (await lstat(fullPath)).isDirectory()
      contents[relative(repo, fullPath).replaceAll('\\', '/')] = isFolder ? 'folder' : await readFile(fullPath, 'utf8')
      await rm(fullPath, { recursive: true })
    },
  }
}
