// @vitest-environment node
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  SSH_WITH_TIMEOUTS,
  STALL_SETTINGS,
  askpassBeside,
  askpassFinder,
  hasOwnSshCommand,
  networkAccess,
  networkAccessOf,
} from '../network'
import { gitMessage, runGit } from '../runGit'
import { type Fixtures, createFixtures, createScratchRepository, gitInFixture, removeFixtures } from '../../__tests__/fixtures'

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

describe('networkAccess', () => {
  it('lets git and ssh ask through the sign-in window, even without a terminal', () => {
    const { env } = networkAccess('C:\\Git\\mingw64\\bin\\git-askpass.exe', false)
    expect(env).toMatchObject({
      GIT_ASKPASS: 'C:\\Git\\mingw64\\bin\\git-askpass.exe',
      SSH_ASKPASS: 'C:\\Git\\mingw64\\bin\\git-askpass.exe',
      SSH_ASKPASS_REQUIRE: 'force',
    })
  })

  it('never tells Git Credential Manager to stay hidden', () => {
    expect(networkAccess('askpass.exe', false).env).not.toHaveProperty('GCM_INTERACTIVE')
  })

  it('sets no prompt program when git has none', () => {
    const { env } = networkAccess(null, false)
    expect(env).not.toHaveProperty('GIT_ASKPASS')
    expect(env).not.toHaveProperty('SSH_ASKPASS')
    expect(env).not.toHaveProperty('SSH_ASKPASS_REQUIRE')
  })

  it('gives ssh timeouts, and HTTPS a stall limit', () => {
    const access = networkAccess('askpass.exe', false)
    expect(access.env.GIT_SSH_COMMAND).toBe(SSH_WITH_TIMEOUTS)
    expect(access.settings).toEqual(STALL_SETTINGS)
  })

  it('leaves the user’s own ssh command alone', () => {
    const access = networkAccess('askpass.exe', true)
    expect(access.env).not.toHaveProperty('GIT_SSH_COMMAND')
    expect(access.settings).toEqual(STALL_SETTINGS)
  })
})

describe('hasOwnSshCommand', () => {
  it('is false when nothing names an ssh command', () => {
    expect(hasOwnSshCommand({}, '')).toBe(false)
    expect(hasOwnSshCommand({ GIT_SSH: ' ', GIT_SSH_COMMAND: '' }, '\n')).toBe(false)
  })

  it.each([
    [{ GIT_SSH: 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' }, ''],
    [{ GIT_SSH_COMMAND: 'ssh -i key' }, ''],
    [{}, 'C:/Windows/System32/OpenSSH/ssh.exe\n'],
  ])('is true for GIT_SSH, GIT_SSH_COMMAND or core.sshCommand (%o, %j)', (env, configured) => {
    expect(hasOwnSshCommand(env, configured)).toBe(true)
  })
})

describe('askpassBeside', () => {
  it('finds mingw64\\bin from git’s exec path', () => {
    expect(askpassBeside('C:/Program Files/Git/mingw64/libexec/git-core\n')).toBe(
      join('C:/Program Files/Git/mingw64/bin/git-askpass.exe'),
    )
  })
})

describe('askpassFinder', () => {
  /** A folder laid out like an installed Git for Windows, and one like a git that has no sign-in window. */
  let root: string
  let gitForWindows: { execPath: string; askpass: string }
  let plainGitExecPath: string

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'git-manager-askpass-'))
    const mingw = join(root, 'Git', 'mingw64')
    gitForWindows = { execPath: join(mingw, 'libexec', 'git-core'), askpass: join(mingw, 'bin', 'git-askpass.exe') }
    await mkdir(gitForWindows.execPath, { recursive: true })
    await mkdir(join(mingw, 'bin'))
    await writeFile(gitForWindows.askpass, '')
    plainGitExecPath = join(root, 'usr', 'lib', 'git-core')
    await mkdir(plainGitExecPath, { recursive: true })
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('finds the sign-in window beside the git that answered', async () => {
    const find = askpassFinder(async () => `${gitForWindows.execPath}\n`)
    expect(await find('C:\\dev\\api')).toBe(gitForWindows.askpass)
  })

  it('asks git once, whichever repository is asked about, and remembers the answer', async () => {
    const execPathOf = vi.fn(async () => gitForWindows.execPath)
    const find = askpassFinder(execPathOf)
    expect(await Promise.all([find('first'), find('second')])).toEqual([gitForWindows.askpass, gitForWindows.askpass])
    expect(await find('third')).toBe(gitForWindows.askpass)
    expect(execPathOf).toHaveBeenCalledTimes(1)
    expect(execPathOf).toHaveBeenCalledWith('first')
  })

  it('answers null, once and for all, for a git that has no sign-in window beside it', async () => {
    const execPathOf = vi.fn(async () => plainGitExecPath)
    const find = askpassFinder(execPathOf)
    expect(await find('repo')).toBeNull()
    expect(await find('repo')).toBeNull()
    expect(execPathOf).toHaveBeenCalledTimes(1)
  })

  it('doesn’t take a folder of that name for the sign-in window', async () => {
    const execPath = join(root, 'Odd', 'mingw64', 'libexec', 'git-core')
    await mkdir(execPath, { recursive: true })
    await mkdir(join(root, 'Odd', 'mingw64', 'bin', 'git-askpass.exe'), { recursive: true })
    expect(await askpassFinder(async () => execPath)('repo')).toBeNull()
  })

  it('asks each host’s own git where its sign-in window is, never another host’s', async () => {
    const execPathOn = (execPath: string) => vi.fn(async (_folder: string, args: string[]) => (args[0] === '--exec-path' ? execPath : ''))
    const windowsGit = execPathOn(gitForWindows.execPath)
    const otherGit = execPathOn(plainGitExecPath)
    // Asked first, the other host's git must not decide for this one, nor this one for it.
    expect((await networkAccessOf(otherGit)('/home/me/repo')).env).not.toHaveProperty('GIT_ASKPASS')
    expect((await networkAccessOf(windowsGit)('C:\\dev\\api')).env.GIT_ASKPASS).toBe(gitForWindows.askpass)
    expect(otherGit).toHaveBeenCalledWith('/home/me/repo', ['--exec-path'])
    expect(windowsGit).toHaveBeenCalledWith('C:\\dev\\api', ['--exec-path'])
  })

  it('answers null when git didn’t run, and asks again the next time', async () => {
    const execPathOf = vi
      .fn<(folder: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error('spawn git ENOENT'))
      .mockResolvedValue(gitForWindows.execPath)
    const find = askpassFinder(execPathOf)
    expect(await find('repo')).toBeNull()
    expect(await find('repo')).toBe(gitForWindows.askpass)
    expect(execPathOf).toHaveBeenCalledTimes(2)
  })
})

describe('gitMessage', () => {
  it('skips git’s advice and the fatal: prefix', () => {
    expect(gitMessage('hint: Diverging branches can’t be fast-forwarded\nhint:\nfatal: Not possible to fast-forward, aborting.\n')).toBe(
      'Not possible to fast-forward, aborting.',
    )
  })
})

describe('running git for the network', () => {
  let fixtures: Fixtures
  let repo: string

  beforeAll(async () => {
    fixtures = await createFixtures()
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(fixtures.root, 'empty.gitconfig'))
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    vi.stubEnv('GIT_SSH', '')
    vi.stubEnv('GIT_SSH_COMMAND', '')
    // As in a shell (or a parent app) that tells Git Credential Manager to stay hidden: the app
    // starts with it when run from there, and must not pass it on to fetch, pull or push.
    vi.stubEnv('GCM_INTERACTIVE', 'never')
    // A Linux desktop may export its own sign-in window (ksshaskpass, gnome-ssh-askpass); git passes
    // what it inherits on, so these must be unset for what git sees to be the app's doing alone.
    vi.stubEnv('SSH_ASKPASS', undefined)
    vi.stubEnv('SSH_ASKPASS_REQUIRE', undefined)
    repo = await createScratchRepository(fixtures, 'network')
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    if (fixtures) await removeFixtures(fixtures)
  })

  const networkAccessFor = networkAccessOf(runGit)

  /** The environment git itself sees, printed by a shell alias. */
  const environmentSeenByGit = async (options: Parameters<typeof runGit>[2]) => {
    const printed = await runGit(repo, ['-c', 'alias.printenv=!env', 'printenv'], options)
    return Object.fromEntries(printed.split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
  }

  // Windows only: git-askpass.exe ships with Git for Windows; other gits have no sign-in window beside them.
  it.skipIf(process.platform !== 'win32')('finds Git for Windows’ sign-in window beside the installed git, and has ssh use it', async () => {
    const network = await networkAccessFor(repo)
    expect(network.env.SSH_ASKPASS).toMatch(/git-askpass\.exe$/)
    expect((await stat(network.env.SSH_ASKPASS!)).isFile()).toBe(true)
    expect((await environmentSeenByGit({ network })).SSH_ASKPASS_REQUIRE).toBe('force')
  })

  it.skipIf(process.platform === 'win32')('sets no sign-in window off Windows, where git has none beside it', async () => {
    const network = await networkAccessFor(repo)
    const seen = await environmentSeenByGit({ network })
    expect(seen).not.toHaveProperty('SSH_ASKPASS')
    expect(seen).not.toHaveProperty('SSH_ASKPASS_REQUIRE')
  })

  it('hands git the stall limit, and keeps terminal prompts off', async () => {
    const network = await networkAccessFor(repo)
    const seen = await environmentSeenByGit({ network })
    expect(seen.GIT_SSH_COMMAND).toBe(SSH_WITH_TIMEOUTS)
    expect(seen.GIT_TERMINAL_PROMPT).toBe('0')
    expect(seen).not.toHaveProperty('GCM_INTERACTIVE')
    expect((await runGit(repo, ['config', '--get', 'http.lowSpeedTime'], { network })).trim()).toBe('60')
  })

  it('keeps every other command from signing in', async () => {
    const seen = await environmentSeenByGit({})
    expect(seen.GCM_INTERACTIVE).toBe('never')
    expect(seen).not.toHaveProperty('SSH_ASKPASS')
  })

  it('respects a core.sshCommand in the repository’s config', async () => {
    await gitInFixture(fixtures, repo, 'config', 'core.sshCommand', 'ssh -i my-key')
    try {
      expect((await networkAccessFor(repo)).env).not.toHaveProperty('GIT_SSH_COMMAND')
    } finally {
      await gitInFixture(fixtures, repo, 'config', '--unset', 'core.sshCommand')
    }
  })
})
