// @vitest-environment node
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { lastFetchTime, preservingFetchHead } from '../fetchHead'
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
    expect(await lastFetchTime(onThisComputer(repo))).toBeNull()
    await expect(stat(join(repo, '.git', 'FETCH_HEAD'))).rejects.toThrow()
  })
})
