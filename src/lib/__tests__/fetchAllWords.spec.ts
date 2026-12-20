import { describe, expect, it } from 'vitest'
import type { Repository } from '@/types/git'
import { fetchAllHeading, fetchAllOutcome, fetchAllSpoken, fetchStepLabel } from '../fetchAllWords'

const ended = (problems: Record<string, string | null>) =>
  Object.entries(problems).map(([name, fetchProblem]) => ({ id: name, name, fetchProblem }) as Repository)

describe('fetchAllOutcome', () => {
  it('is only commentary when everything was fetched', () => {
    expect(fetchAllOutcome({ cancelled: false, total: 2, ended: ended({ a: null, b: null }) })).toEqual({ level: 'info', text: 'Fetched 2 repositories' })
    expect(fetchAllOutcome({ cancelled: false, total: 0, ended: [] })).toEqual({ level: 'info', text: 'No repository here has a remote to fetch from' })
  })

  it('names what wasn’t fetched and why, those with one reason together, and counts the others', () => {
    const problems = { api: 'no such host', web: 'not signed in to example.com', fine: null, docs: 'not signed in to example.com', tools: 'not signed in to example.com' }
    expect(fetchAllOutcome({ cancelled: false, total: 5, ended: ended(problems) })).toEqual({
      level: 'failure',
      text: 'Couldn’t fetch api: no such host. Couldn’t fetch web, docs and tools: not signed in to example.com. The other one was fetched.',
    })
    expect(fetchAllOutcome({ cancelled: false, total: 3, ended: ended({ a: 'gone', b: null, c: null }) }).text).toBe(
      'Couldn’t fetch a: gone. The other 2 were fetched.',
    )
    expect(fetchAllOutcome({ cancelled: false, total: 2, ended: ended({ a: 'gone', b: 'gone' }) }).text).toBe('Couldn’t fetch a and b: gone.')
  })

  it('never calls a cancel a failure, and still names what failed before it', () => {
    expect(fetchAllOutcome({ cancelled: true, total: 7, ended: ended({ a: null, b: null }) })).toEqual({
      level: 'info',
      text: 'Fetching was cancelled. 2 of 7 were fetched before that.',
    })
    expect(fetchAllOutcome({ cancelled: true, total: 7, ended: ended({ a: null, b: 'gone' }) })).toEqual({
      level: 'warn',
      text: 'Fetching was cancelled. 1 of 7 was fetched before that. Couldn’t fetch b: gone.',
    })
  })
})

describe('the words while it runs', () => {
  it('says where a row is until its fetch is over', () => {
    expect(fetchStepLabel(undefined)).toBeNull()
    expect(fetchStepLabel({ kind: 'waiting', repoId: 'a' })).toBe('waiting')
    expect(fetchStepLabel({ kind: 'fetching', repoId: 'a' })).toBe('fetching')
    expect(fetchStepLabel({ kind: 'signing-in', repoId: 'a' })).toBe('signing in')
    expect(fetchStepLabel({ kind: 'ended', repository: ended({ a: null })[0]! })).toBeNull()
  })

  it('counts in the heading, and says what it counts to a screen reader', () => {
    expect(fetchAllHeading({ done: 2, total: 7 })).toBe('2 of 7')
    expect(fetchAllSpoken({ done: 2, total: 7 })).toBe('Fetching every repository: 2 of 7 done')
  })
})
