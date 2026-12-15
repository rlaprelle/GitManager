import { describe, expect, it } from 'vitest'
import { hasEveryWord, isFinding, matchingBranches } from '../find'

describe('what a find box looks for', () => {
  it('looks for nothing when there are only spaces', () => {
    expect([isFinding(''), isFinding('  '), isFinding(' a ')]).toEqual([false, false, true])
  })

  it('finds a text with every word somewhere in it, whatever the capitals', () => {
    expect(hasEveryWord('feature/Stock-Reservations', 'stock FEAT')).toBe(true)
    expect(hasEveryWord('main', 'main x')).toBe(false)
  })
})

describe('finding a branch', () => {
  const branches = {
    local: [{ name: 'main' }, { name: 'feature/stock' }],
    remote: [{ name: 'origin/main' }, { name: 'origin/feature/stock' }],
  }

  it('keeps the local and the remote branches that match, each in its order', () => {
    expect(matchingBranches(branches, 'stock')).toEqual({ local: [{ name: 'feature/stock' }], remote: [{ name: 'origin/feature/stock' }] })
  })

  it('matches a remote branch by its remote’s name too', () => {
    expect(matchingBranches(branches, 'origin main')).toEqual({ local: [], remote: [{ name: 'origin/main' }] })
  })

  it('keeps every branch when nothing is looked for', () => {
    expect(matchingBranches(branches, '   ')).toEqual(branches)
  })
})
