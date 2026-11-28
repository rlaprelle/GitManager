// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GitError, runGit, runGitBytes } from '../runGit'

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
  })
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
