import { describe, expect, it } from 'vitest'
import type { Repository } from '@/types/git'
import { type Narrowing, foldedRows, narrowedRows } from '../repositoryRows'

function repository(id: string, more: Partial<Repository> = {}): Repository {
  return { id, worktreeOf: null, name: id, path: `C:\\dev\\${id}`, currentBranch: 'main', changedFileCount: 0, stashCount: 0, sync: null, lastFetch: null, latestCommit: null, problem: null, fetchProblem: null, ...more }
}

const api = repository('api', { changedFileCount: 1 })
const app = repository('app')
const fix = repository('fix', { worktreeOf: 'app', changedFileCount: 2 })
const old = repository('old', { worktreeOf: 'app', problem: 'Folder not found' })
const arranged = [api, app, fix, old]

describe('foldedRows', () => {
  const rowsOf = (unfolded: string[], openId?: string) => foldedRows(arranged, new Set(unfolded), openId)
  const shown = (...args: Parameters<typeof rowsOf>) => rowsOf(...args).map(({ repository: { id } }) => id)

  it('shows a repository without its worktrees, saying how many it has, until it is unfolded', () => {
    expect(rowsOf([])).toEqual([
      { repository: api, worktreeCount: 0, unfolded: false, matches: true },
      { repository: app, worktreeCount: 2, unfolded: false, matches: true },
    ])
    expect(rowsOf(['app'])).toEqual([
      { repository: api, worktreeCount: 0, unfolded: false, matches: true },
      { repository: app, worktreeCount: 2, unfolded: true, matches: true },
      { repository: fix, worktreeCount: 0, unfolded: false, matches: true },
      { repository: old, worktreeCount: 0, unfolded: false, matches: true },
    ])
  })

  it('keeps the row of the open worktree, and of no other, while they are folded away', () => {
    expect(shown([], 'fix')).toEqual(['api', 'app', 'fix'])
    expect(shown([], 'app')).toEqual(['api', 'app'])
    expect(shown(['app'], 'fix')).toEqual(['api', 'app', 'fix', 'old'])
    expect(rowsOf([], 'fix')[1]).toMatchObject({ worktreeCount: 2, unfolded: false })
  })

  it('shows a worktree whose repository isn’t listed', () => {
    expect(foldedRows([api, fix], new Set(), undefined).map(({ repository: { id }, worktreeCount }) => [id, worktreeCount])).toEqual([['api', 0], ['fix', 0]])
  })

  it('calls nothing unfolded that has no worktrees left', () => {
    expect(foldedRows([app], new Set(['app']), undefined)[0]).toMatchObject({ worktreeCount: 0, unfolded: false })
  })
})

describe('narrowedRows', () => {
  const rowsOf = (by: Partial<Narrowing>, list: readonly Repository[] = arranged) => narrowedRows(list, { text: '', filter: null, keptId: undefined, ...by })
  const shown = (...args: Parameters<typeof rowsOf>) => rowsOf(...args).map(({ repository: { id }, matches }) => (matches ? id : `(${id})`))

  it('shows a worktree the filter matches under its repository, which isn’t a match itself', () => {
    expect(rowsOf({ filter: 'changes' })).toEqual([
      { repository: api, worktreeCount: 0, unfolded: false, matches: true },
      { repository: app, worktreeCount: 0, unfolded: false, matches: false },
      { repository: fix, worktreeCount: 0, unfolded: false, matches: true },
    ])
  })

  it('shows the repository once, above all of its worktrees that match, itself a match or not', () => {
    expect(shown({ filter: 'any' })).toEqual(['api', '(app)', 'fix', 'old'])
    expect(shown({ filter: 'any' }, [{ ...app, changedFileCount: 1 }, fix, old])).toEqual(['app', 'fix', 'old'])
  })

  it('shows a worktree found by name under its repository, and by both the text and the filter', () => {
    expect(shown({ text: 'ix' })).toEqual(['(app)', 'fix'])
    expect(shown({ text: 'o', filter: 'changes' })).toEqual([])
    expect(shown({ text: 'o', filter: 'problem' })).toEqual(['(app)', 'old'])
  })

  it('keeps the open one that no longer matches, and its repository above it, unless the text hides it', () => {
    const committed = [api, app, { ...fix, changedFileCount: 0 }, old]
    expect(shown({ filter: 'changes', keptId: 'fix' }, committed)).toEqual(['api', '(app)', '(fix)'])
    expect(shown({ filter: 'changes', keptId: 'fix', text: 'api' }, committed)).toEqual(['api'])
  })

  it('shows a match whose repository isn’t listed by itself', () => {
    expect(shown({ filter: 'changes' }, [api, fix])).toEqual(['api', 'fix'])
  })
})
