// @vitest-environment node
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MINIMUM_GIT_VERSION, checkGit, compareVersions, gitStatusFrom, parseGitVersion } from '../gitVersion'
import { thisComputer } from '../host/thisComputer'

describe('parseGitVersion', () => {
  it('reads the version from Git for Windows and plain git output', () => {
    expect(parseGitVersion('git version 2.46.1.windows.1\n')).toBe('2.46.1')
    expect(parseGitVersion('git version 2.30.0')).toBe('2.30.0')
  })

  it('returns null for output it does not recognise', () => {
    expect(parseGitVersion('command not found')).toBeNull()
  })
})

describe('gitStatusFrom', () => {
  it('is ready for the minimum version, which has merge-tree --write-tree, and anything newer', () => {
    expect(MINIMUM_GIT_VERSION).toBe('2.38')
    expect(gitStatusFrom('git version 2.38.0.windows.1')).toEqual({ state: 'ready', version: '2.38.0' })
    expect(gitStatusFrom('git version 2.46.1')).toEqual({ state: 'ready', version: '2.46.1' })
    expect(gitStatusFrom('git version 3.0.1')).toEqual({ state: 'ready', version: '3.0.1' })
  })

  it('is too old below the minimum, comparing numerically', () => {
    expect(gitStatusFrom('git version 2.37.9')).toEqual({ state: 'too-old', version: '2.37.9', minimum: '2.38' })
    expect(gitStatusFrom('git version 2.30.0')).toEqual({ state: 'too-old', version: '2.30.0', minimum: '2.38' })
    expect(gitStatusFrom('git version 2.9.5')).toEqual({ state: 'too-old', version: '2.9.5', minimum: '2.38' })
  })

  it('is missing when git did not run or said something unexpected', () => {
    expect(gitStatusFrom(null)).toEqual({ state: 'missing', minimum: '2.38' })
    expect(gitStatusFrom('unexpected')).toEqual({ state: 'missing', minimum: '2.38' })
  })
})

describe('compareVersions', () => {
  it('compares part by part as numbers, so 2.9 is older than 2.38', () => {
    expect(compareVersions('2.9', '2.38')).toBeLessThan(0)
    expect(compareVersions('2.38', '2.9')).toBeGreaterThan(0)
    expect(compareVersions('3.0', '2.99')).toBeGreaterThan(0)
    expect(compareVersions('2.38.1', '2.38.1')).toBe(0)
  })

  it('counts a part that isn’t given as 0, on either side', () => {
    expect(compareVersions('2.38', '2.38.0')).toBe(0)
    expect(compareVersions('2.38.0', '2.38')).toBe(0)
    expect(compareVersions('2.38', '2.38.1')).toBeLessThan(0)
    expect(compareVersions('2.38.1', '2.38')).toBeGreaterThan(0)
  })
})

describe('checkGit', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('finds the git this machine has, which the app’s own tests need to be new enough', async () => {
    const status = await checkGit(thisComputer({ trashItem: async () => {} }))
    expect(status.state).toBe('ready')
    expect(status).toHaveProperty('version', expect.stringMatching(/^\d+\.\d+/))
  })

  it('says git is missing when none is on the PATH', async () => {
    vi.stubEnv('PATH', join(tmpdir(), 'no-git-here'))
    expect(await checkGit(thisComputer({ trashItem: async () => {} }))).toEqual({ state: 'missing', minimum: MINIMUM_GIT_VERSION })
  })
})
