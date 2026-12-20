import { describe, expect, it } from 'vitest'
import { FetchProblems } from '../fetchProblems'

describe('FetchProblems', () => {
  it('keeps a repository’s problem until it has been fetched since', () => {
    const problems = new FetchProblems()
    problems.note({ id: 'a', lastFetch: null }, 'no such host')
    expect(problems.of({ id: 'a', lastFetch: null })).toBe('no such host')
    expect(problems.of({ id: 'a', lastFetch: '2026-12-19T10:00:00.000Z' })).toBeNull()
    expect(problems.of({ id: 'b', lastFetch: null })).toBeNull()
  })

  it('forgets it when the repository is fetched with the others after all', () => {
    const problems = new FetchProblems()
    problems.note({ id: 'a', lastFetch: 'then' }, 'no such host')
    problems.note({ id: 'a', lastFetch: 'then' }, null)
    expect(problems.of({ id: 'a', lastFetch: 'then' })).toBeNull()
  })
})
