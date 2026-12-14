import { describe, expect, it } from 'vitest'
import type { Repository } from '@/types/git'
import { NO_LIST_RECORD, lastOpenedId, parseListRecord, repositoryToOpen, withOpened, withoutRepository } from '../repositoryList'

function repository(id: string, more: Partial<Repository> = {}): Repository {
  return { id, name: id, path: `C:\\dev\\${id}`, currentBranch: 'main', changedFileCount: 0, stashCount: 0, lastFetch: null, problem: null, ...more }
}

describe('parseListRecord', () => {
  it('reads back what was saved', () => {
    const record = withOpened(withOpened(NO_LIST_RECORD, 'a', 100), 'b', 200)
    expect(parseListRecord(JSON.stringify(record))).toEqual(record)
  })

  it.each([
    ['nothing saved', null],
    ['text that isn’t JSON', '{"openedAt":'],
    ['JSON of another shape', '[1, 2]'],
    ['null', 'null'],
    ['another version’s openedAt', '{"openedAt":"yesterday"}'],
    ['an openedAt that is a list', '{"openedAt":[5]}'],
  ])('answers the defaults for %s', (_what, text) => {
    expect(parseListRecord(text)).toEqual(NO_LIST_RECORD)
  })

  it('keeps the times it can read when one of them is damaged', () => {
    expect(parseListRecord('{"openedAt":{"a":100,"b":"soon","c":null}}').openedAt).toEqual({ a: 100 })
  })
})

describe('what was opened last', () => {
  it('is the repository opened most recently, and nothing before any has been', () => {
    expect(lastOpenedId(NO_LIST_RECORD)).toBeUndefined()
    const record = withOpened(withOpened(withOpened(NO_LIST_RECORD, 'a', 100), 'b', 200), 'a', 300)
    expect(lastOpenedId(record)).toBe('a')
  })

  it('is still the newer of two opened in the same millisecond, or after the clock went back', () => {
    const record = withOpened(withOpened(NO_LIST_RECORD, 'a', 100), 'b', 100)
    expect(lastOpenedId(record)).toBe('b')
    expect(lastOpenedId(withOpened(record, 'a', 50))).toBe('a')
  })

  it('is forgotten with the repository', () => {
    const record = withOpened(withOpened(NO_LIST_RECORD, 'a', 100), 'b', 200)
    expect(lastOpenedId(withoutRepository(record, 'b'))).toBe('a')
  })

  it('never changes the record it is given', () => {
    const record = withOpened(NO_LIST_RECORD, 'a', 100)
    withOpened(record, 'b', 200)
    withoutRepository(record, 'a')
    expect(record.openedAt).toEqual({ a: 100 })
    expect(NO_LIST_RECORD.openedAt).toEqual({})
  })
})

describe('repositoryToOpen', () => {
  const a = repository('a')
  const b = repository('b')
  const gone = repository('gone', { problem: 'Folder not found' })

  it('is the one wanted', () => {
    expect(repositoryToOpen([a, b], 'b')).toBe(b)
  })

  it('is the first one shown when the one wanted isn’t listed, or none is wanted', () => {
    expect(repositoryToOpen([a, b], 'removed')).toBe(a)
    expect(repositoryToOpen([a, b], undefined)).toBe(a)
  })

  it('is the first one shown that can be read when the one wanted can’t be', () => {
    expect(repositoryToOpen([gone, a, b], 'gone')).toBe(a)
  })

  it('is the first one shown when none can be read, and nothing when there are none', () => {
    const alsoGone = repository('also-gone', { problem: 'Folder not found' })
    expect(repositoryToOpen([alsoGone, gone], 'gone')).toBe(alsoGone)
    expect(repositoryToOpen([], 'a')).toBeUndefined()
  })
})
