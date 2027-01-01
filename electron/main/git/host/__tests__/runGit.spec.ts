// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { StoppableProcess } from '../processTree'
import { GitDidntStop, GitError, GitOutputTooLarge, type Stopping, runGit, runGitBytes } from '../runGit'

// `git hash-object --stdin` waits for its input to end, which never comes: a command that runs until stopped.
const WAITS_FOREVER = ['hash-object', '--stdin']

describe('runGit stopping a command', () => {
  it('stops git when its signal is aborted while it runs', async () => {
    const stop = new AbortController()
    const running = runGit(tmpdir(), WAITS_FOREVER, { signal: stop.signal })
    setTimeout(() => stop.abort(), 200)
    await expect(running).rejects.toThrow()
  }, 20_000)

  it('stops git straight away when its signal was aborted before it started', async () => {
    const stop = new AbortController()
    stop.abort()
    await expect(runGit(tmpdir(), WAITS_FOREVER, { signal: stop.signal })).rejects.toThrow()
  }, 20_000)

  describe('when something git started outlives it, holding its output', () => {
    // A background sleep inherits git's output and outlives git: what a process that escaped
    // taskkill /T does. Killing git alone makes that happen on every platform.
    const STILL_RUNNING = ['-c', 'alias.hold=!(sleep 30 &); sleep 30', 'hold']
    const FINISHES_LEAVING_OUTPUT_HELD = ['-c', 'alias.leave=!(sleep 30 &)', 'leave']
    const FAILS_LEAVING_OUTPUT_HELD = ['-c', 'alias.fail=!(sleep 30 &); echo "fatal: it went wrong" >&2; exit 3', 'fail']
    const stopGitOnly: Stopping = { stop: (child) => void child.kill(), exitWaitMs: 5_000 }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    // Git exits in milliseconds, but a busy machine can take seconds to tear down Git for Windows' sh and git.
    const EXIT_WAIT_MS = 20_000

    /**
     * Starts git, and aborts once git itself has exited (no fixed wait is long enough on a busy machine),
     * failing if it hasn't within EXIT_WAIT_MS.
     * Says whether git had exited when the stop came, since the test means nothing if it hadn't.
     */
    async function abortOnceFinished(args: string[]): Promise<{ running: Promise<string>; hadExited: boolean; aborted: number }> {
      const stop = new AbortController()
      let hadExited = false
      let exited: Promise<unknown> = Promise.resolve()
      const stopping: Stopping = {
        stop: (child) => void (hadExited = child.exitCode !== null || child.signalCode !== null),
        exitWaitMs: 300,
        started: (child) => (exited = new Promise((resolve) => child.once('exit', resolve))),
      }
      const running = runGit(tmpdir(), args, { signal: stop.signal }, stopping)
      running.catch(() => {})
      let giveUp: ReturnType<typeof setTimeout> | undefined
      const outOfTime = new Promise<'out of time'>((resolve) => (giveUp = setTimeout(() => resolve('out of time'), EXIT_WAIT_MS)))
      const first = await Promise.race([exited.then(() => 'exited' as const), outOfTime])
      clearTimeout(giveUp)
      expect(first, `git exited within ${EXIT_WAIT_MS} ms`).toBe('exited')
      const aborted = Date.now()
      stop.abort()
      return { running, hadExited, aborted }
    }

    async function abortAfter(args: string[], waitMs: number, stopping: Stopping): Promise<number> {
      const stop = new AbortController()
      const running = runGit(tmpdir(), args, { signal: stop.signal }, stopping)
      running.catch(() => {})
      await wait(waitMs)
      const aborted = Date.now()
      stop.abort()
      await expect(running).rejects.toThrow()
      return Date.now() - aborted
    }

    it('settles once git has exited, without waiting for it', async () => {
      expect(await abortAfter(STILL_RUNNING, 500, stopGitOnly)).toBeLessThan(10_000)
    }, 60_000)

    // Cancel pressed just as git finished: what git did stands (a clone that is whole isn't thrown away).
    it('settles with git’s own result when aborted after git had finished, letting go of its output once the wait is over', async () => {
      const { running, hadExited, aborted } = await abortOnceFinished(FINISHES_LEAVING_OUTPUT_HELD)
      expect(hadExited, 'git had exited before the abort').toBe(true)
      await expect(running).resolves.toBe('')
      expect(Date.now() - aborted).toBeLessThan(5_000)
    }, 60_000)

    it('rejects with git’s own failure when aborted after git had failed by itself', async () => {
      const { running, hadExited } = await abortOnceFinished(FAILS_LEAVING_OUTPUT_HELD)
      expect(hadExited, 'git had exited before the abort').toBe(true)
      await expect(running).rejects.toThrow('it went wrong')
    }, 60_000)
  })

  it('gives up on a git that doesn’t stop, once the wait is over', async () => {
    let stray: StoppableProcess | undefined
    const stop = new AbortController()
    const running = runGit(tmpdir(), WAITS_FOREVER, { signal: stop.signal }, { stop: (child) => void (stray = child), exitWaitMs: 300 })
    running.catch(() => {})
    try {
      await new Promise((resolve) => setTimeout(resolve, 200))
      const aborted = Date.now()
      stop.abort()
      await expect(running).rejects.toThrow('Git didn’t stop when asked')
      await expect(running).rejects.toBeInstanceOf(GitDidntStop)
      expect(Date.now() - aborted).toBeLessThan(5_000)
    } finally {
      // Never left running, whatever failed above: aborting is what hands this test git.
      if (!stop.signal.aborted) stop.abort()
      stray?.kill()
    }
  }, 60_000)

  it('lets go of its signal once git has finished: aborting it later stops nothing', async () => {
    const stop = new AbortController()
    const stopping: Stopping = { stop: vi.fn(), exitWaitMs: 5_000 }
    await runGit(tmpdir(), ['--version'], { signal: stop.signal }, stopping)
    stop.abort()
    expect(stopping.stop).not.toHaveBeenCalled()
  }, 20_000)

  it('passes stderr on as it arrives', async () => {
    const heard: string[] = []
    await expect(runGit(tmpdir(), ['no-such-command'], { onStderr: (chunk) => heard.push(chunk) })).rejects.toThrow()
    expect(heard.join('')).toContain('no-such-command')
  }, 20_000)
})

describe('runGit when git can’t start', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('says git isn’t installed, or isn’t on the PATH', async () => {
    // The process's own PATH, not an override beside it: Windows spells the variable Path, and an
    // override named PATH would leave two keys for Node to choose between.
    vi.stubEnv('PATH', join(tmpdir(), 'no-git-here'))
    const failure = await runGit(tmpdir(), ['--version']).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(GitError)
    expect((failure as GitError).message).toBe('Git is not installed, or not on the PATH')
  })

  it('passes on why a command that reads bytes couldn’t start, when git itself said nothing', async () => {
    const missingFolder = join(tmpdir(), 'git-manager-no-such-folder')
    const failure = await runGitBytes(missingFolder, ['--version']).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(GitError)
    expect((failure as GitError).message).toMatch(/ENOENT/)
    expect((failure as GitError).stderr).toBe('')
  })
})

describe('runGit when git fails without a word', () => {
  const FAILS_SILENTLY = ['-c', 'alias.quiet=!exit 3', 'quiet']
  const messageOf = (running: Promise<unknown>) => running.then(() => 'it worked', (error: GitError) => error.message)

  it('says which command it was and git’s exit code', async () => {
    expect(await messageOf(runGit(tmpdir(), FAILS_SILENTLY))).toMatch(/^Command failed: git .* quiet \(exit code 3\)$/)
    expect(await messageOf(runGitBytes(tmpdir(), FAILS_SILENTLY))).toMatch(/^Command failed: git .* quiet \(exit code 3\)$/)
  }, 20_000)

  it('says what stopped it, when something did', async () => {
    const stopping: Stopping = { stop: () => {}, exitWaitMs: 5_000, started: (child) => void child.kill() }
    expect(await messageOf(runGit(tmpdir(), WAITS_FOREVER, {}, stopping))).toMatch(/^Command failed: git .* \(stopped by SIGTERM\)$/)
  }, 20_000)
})

describe('runGit when git says more than it may', () => {
  // A limit of a kilobyte and a file of two: the same refusal as at the real 64 MB, without writing 64 MB.
  const LIMIT = 1024
  let folder = ''

  beforeAll(async () => {
    // An empty file and one over the limit: `diff --no-index` prints the whole of the larger one.
    folder = await mkdtemp(join(tmpdir(), 'git-manager-large-output-'))
    await writeFile(join(folder, 'empty.txt'), '')
    await writeFile(join(folder, 'large.txt'), `${'x'.repeat(99)}\n`.repeat(20))
  })

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  })

  const LARGE_DIFF = ['diff', '--no-index', '--', 'empty.txt', 'large.txt']

  it('stops git and says its output was too large', async () => {
    const failure = await runGit(folder, LARGE_DIFF, { okExitCodes: [1], maxOutputBytes: LIMIT }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(GitOutputTooLarge)
  }, 20_000)

  it('says the same for a command that reads bytes', async () => {
    const failure = await runGitBytes(folder, LARGE_DIFF, { maxOutputBytes: LIMIT }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(GitOutputTooLarge)
  }, 20_000)

  it('reads the same output whole when no limit is given', async () => {
    const diff = await runGit(folder, LARGE_DIFF, { okExitCodes: [1] })
    expect(diff).toContain('+++ b/large.txt')
    expect(Buffer.byteLength(diff)).toBeGreaterThan(LIMIT)
  }, 20_000)
})

describe('runGit writing git’s input', () => {
  it('hands git its input and closes it, so a command reading to the end finishes', async () => {
    const hash = await runGit(tmpdir(), ['hash-object', '--stdin'], { input: 'hello\n' })
    expect(hash.trim()).toBe('ce013625030ba8dba906f756967f9e9ca394464a')
  }, 20_000)

  it('settles with git’s own result when git exits without reading its input', async () => {
    // Far more than a pipe holds, so the write is still going when git has gone.
    expect(await runGit(tmpdir(), ['--version'], { input: 'x'.repeat(16 * 1024 * 1024) })).toMatch(/^git version /)
  }, 20_000)
})
