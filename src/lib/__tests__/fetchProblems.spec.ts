import { describe, expect, it } from 'vitest'
import { FetchProblems } from '../fetchProblems'

const READABLE = { problem: null, worktreeOf: null }

describe('FetchProblems', () => {
  it('keeps a repository’s problem until it has been fetched since', () => {
    const problems = new FetchProblems()
    problems.note({ id: 'a', lastFetch: null }, 'no such host')
    expect(problems.of({ id: 'a', lastFetch: null, ...READABLE })).toBe('no such host')
    expect(problems.of({ id: 'a', lastFetch: '2026-12-19T10:00:00.000Z', ...READABLE })).toBeNull()
    expect(problems.of({ id: 'b', lastFetch: null, ...READABLE })).toBeNull()
  })

  it('forgets it when the repository is fetched with the others after all', () => {
    const problems = new FetchProblems()
    problems.note({ id: 'a', lastFetch: 'then' }, 'no such host')
    problems.note({ id: 'a', lastFetch: 'then' }, null)
    expect(problems.of({ id: 'a', lastFetch: 'then', ...READABLE })).toBeNull()
  })

  it('says nothing of one that can’t be read: its row says that, which comes first', () => {
    const problems = new FetchProblems()
    problems.note({ id: 'a', lastFetch: null }, 'no such host')
    expect(problems.of({ id: 'a', lastFetch: null, worktreeOf: null, problem: 'Folder not found' })).toBeNull()
  })

  it('says nothing of a worktree, though it was fetched by itself before its repository was listed', () => {
    const problems = new FetchProblems()
    problems.note({ id: 'a', lastFetch: null }, 'no such host')
    expect(problems.of({ id: 'a', lastFetch: null, problem: null, worktreeOf: 'repo' })).toBeNull()
  })
})
