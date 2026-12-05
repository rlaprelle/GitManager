// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitError, GitOutputTooLarge, runGit, runGitBytes } from '../runGit'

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
