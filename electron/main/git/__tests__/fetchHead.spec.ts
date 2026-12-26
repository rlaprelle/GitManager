// @vitest-environment node
import { mkdir, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { lastFetchIn, preservingFetchHead } from '../fetchHead'
import { type Fixtures, createFixtures, createScratchRepository, removeFixtures } from './fixtures'
import { onThisComputer } from './realGit'

// What a fetch that really reaches a remote does to FETCH_HEAD is covered in GitCliDataSource.remote.spec,
// with a remote to fetch from. These are the cases where git never gets as far as writing it.

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

let fixtures: Fixtures
let repo: string

beforeAll(async () => {
  fixtures = await createFixtures()
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(fixtures.root, 'empty.gitconfig'))
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
  repo = await createScratchRepository(fixtures, 'never-fetched')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  if (fixtures) await removeFixtures(fixtures)
})

describe('preservingFetchHead', () => {
  it('passes on a fetch’s failure, and leaves a repository that never fetched without a last fetch', async () => {
    const offline = new Error('Could not resolve host: example.invalid')
    await expect(
      preservingFetchHead(onThisComputer(repo), async () => {
        throw offline
      }),
    ).rejects.toBe(offline)
    expect(await lastFetchIn(onThisComputer(repo).host.files, join(repo, '.git'))).toBeNull()
    await expect(stat(join(repo, '.git', 'FETCH_HEAD'))).rejects.toThrow()
  })
})

describe('lastFetchIn', () => {
  it('is the newest fetch made in any of the repository’s folders', async () => {
    const commonDir = join(fixtures.root, 'fetched-in-several')
    const { files } = onThisComputer(commonDir).host
    const fetchedAt = async (gitDir: string, time: string) => {
      await mkdir(gitDir, { recursive: true })
      await writeFile(join(gitDir, 'FETCH_HEAD'), '')
      await utimes(join(gitDir, 'FETCH_HEAD'), new Date(time), new Date(time))
    }
    await fetchedAt(commonDir, '2026-03-02T10:00:00.000Z')
    expect(await lastFetchIn(files, commonDir)).toBe('2026-03-02T10:00:00.000Z')
    await mkdir(join(commonDir, 'worktrees', 'never-fetched'), { recursive: true })
    await fetchedAt(join(commonDir, 'worktrees', 'older'), '2026-03-01T10:00:00.000Z')
    expect(await lastFetchIn(files, commonDir)).toBe('2026-03-02T10:00:00.000Z')
    await fetchedAt(join(commonDir, 'worktrees', 'newer'), '2026-03-03T10:00:00.000Z')
    expect(await lastFetchIn(files, commonDir)).toBe('2026-03-03T10:00:00.000Z')
  })
})
