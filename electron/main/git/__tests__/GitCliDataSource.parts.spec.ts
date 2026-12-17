// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { HistoryPage } from '../../../../src/types/git'
import { RepositoryLibrary } from '../../library/RepositoryLibrary'
import { GitCliDataSource } from '../GitCliDataSource'
import { type GitParts, gitParts } from '../gitParts'
import { thisComputer } from '../host/thisComputer'
import { fixtures, memoryCatalog, trashItem, useRealGit } from './realGit'

// GitCliDataSource hands each call to the part it belongs to (gitParts.ts), so one part can be replaced on its own.

useRealGit()

const PAGE: HistoryPage = { commits: [], hasMore: true }

function sourceWith(parts: Partial<GitParts>): GitCliDataSource {
  const host = thisComputer({ trashItem })
  const library = new RepositoryLibrary(memoryCatalog([{ id: 'sample', path: fixtures.sample }]), { chooseFolder: async () => null }, () => host)
  return new GitCliDataSource(library, { ...gitParts(), ...parts })
}

describe('GitCliDataSource made of parts', () => {
  it('hands a part’s calls to a part put in its place, with the folder the id names, and the rest to real git', async () => {
    const asked: [string, number][] = []
    const history: GitParts['history'] = {
      ...gitParts().history,
      getHistory: async (folder, limit) => {
        asked.push([folder.path, limit])
        return PAGE
      },
    }
    const source = sourceWith({ history })

    expect(await source.getHistory('sample', 5)).toBe(PAGE)
    expect(asked).toEqual([[fixtures.sample, 5]])
    // Branches is still real git's, reading the same repository.
    expect((await source.getBranches('sample')).local.map((branch) => branch.name)).toContain('main')
  })

  it('never reaches a part for a repository the library doesn’t know', async () => {
    const history: GitParts['history'] = {
      ...gitParts().history,
      getHistory: async () => {
        throw new Error('reached the part')
      },
    }
    await expect(sourceWith({ history }).getHistory('elsewhere', 5)).rejects.toThrow('Unknown repository: elsewhere')
  })
})
