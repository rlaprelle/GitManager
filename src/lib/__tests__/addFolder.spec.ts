import { describe, expect, it } from 'vitest'
import { type FolderSearchProgress, addTickedLabel, repositoriesAddedMessage, searchSummary } from '../addFolder'

const found = (fresh: number, listed = 0) => [
  ...Array.from({ length: fresh }, () => ({ listed: false })),
  ...Array.from({ length: listed }, () => ({ listed: true })),
]
const summaryOf = (progress: Partial<FolderSearchProgress>) =>
  searchSummary({ found: found(3, 2), state: 'finished', unreadable: 0, ...progress })

describe('searchSummary', () => {
  it('counts what is found while it looks', () => {
    expect(summaryOf({ state: 'looking' })).toBe('Looking… 5 found')
  })

  it('says, once finished, how many are in the list already and how many folders couldn’t be read', () => {
    expect(summaryOf({})).toBe('5 found, 2 already in your list')
    expect(summaryOf({ found: found(1) })).toBe('1 found')
    expect(summaryOf({ unreadable: 3 })).toBe('5 found, 2 already in your list. 3 folders couldn’t be read')
    expect(summaryOf({ found: [], unreadable: 1 })).toBe('No repositories found. 1 folder couldn’t be read')
  })

  it('never takes a search that was stopped for a whole one', () => {
    expect(summaryOf({ state: 'stopped', found: found(5) })).toBe('Stopped before the end. 5 found')
    expect(summaryOf({ state: 'stopped', found: [] })).toBe('Stopped before the end. No repositories found')
  })
})

describe('the words for adding', () => {
  it('count what is ticked, and what was added', () => {
    expect([0, 1, 9].map(addTickedLabel)).toEqual(['Add repositories', 'Add 1 repository', 'Add 9 repositories'])
    expect([1, 9].map(repositoriesAddedMessage)).toEqual(['Added 1 repository', 'Added 9 repositories'])
  })
})
