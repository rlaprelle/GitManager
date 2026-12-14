import { describe, expect, it } from 'vitest'
import type { Repository } from '@/types/git'
import {
  type ListRecord,
  NO_LIST_RECORD,
  lastOpenedId,
  parseListRecord,
  repositoryDetails,
  repositoryMessage,
  repositoryRowName,
  repositoryToOpen,
  withOpened,
  withoutRepository,
} from '../repositoryList'

function repository(id: string, more: Partial<Repository> = {}): Repository {
  return { id, name: id, path: `C:\\dev\\${id}`, currentBranch: 'main', changedFileCount: 0, stashCount: 0, lastFetch: null, problem: null, ...more }
}

describe('parseListRecord', () => {
  it('reads back what was saved', () => {
    const record: ListRecord = { ...withOpened(withOpened(NO_LIST_RECORD, 'a', 100), 'b', 200), view: 'detailed' }
    expect(parseListRecord(JSON.stringify(record))).toEqual(record)
  })

  it.each([
    ['nothing saved', null],
    ['text that isn’t JSON', '{"openedAt":'],
    ['JSON of another shape', '[1, 2]'],
    ['null', 'null'],
    ['another version’s openedAt', '{"openedAt":"yesterday"}'],
    ['an openedAt that is a list', '{"openedAt":[5]}'],
    ['a view it doesn’t know', '{"view":"tiles"}'],
  ])('answers the defaults for %s', (_what, text) => {
    expect(parseListRecord(text)).toEqual(NO_LIST_RECORD)
  })

  it('keeps the times it can read when one of them is damaged', () => {
    expect(parseListRecord('{"openedAt":{"a":100,"b":"soon","c":null}}').openedAt).toEqual({ a: 100 })
  })
})

describe('a repository in words', () => {
  const changed = repository('web', { currentBranch: 'develop', changedFileCount: 7, stashCount: 1 })
  const gone = repository('old', { currentBranch: null, problem: 'Folder not found' })

  it('names a row by its repository, its branch and how many files have changed', () => {
    expect(repositoryRowName(changed)).toBe('web on develop, 7 changed')
    expect(repositoryRowName(repository('api'))).toBe('api on main')
    expect(repositoryRowName(repository('api', { currentBranch: null }))).toBe('api on detached HEAD')
    expect(repositoryRowName(gone)).toBe('old Folder not found')
  })

  it('describes a row by its folder, its branch, and its changes and stashes when it has any', () => {
    expect(repositoryDetails(changed)).toBe('C:\\dev\\web\nOn develop\n7 changed files, 1 stash')
    expect(repositoryDetails(repository('api', { changedFileCount: 1 }))).toBe('C:\\dev\\api\nOn main\n1 changed file')
    expect(repositoryDetails(repository('api', { stashCount: 2 }))).toBe('C:\\dev\\api\nOn main\n2 stashes')
    expect(repositoryDetails(gone)).toBe('C:\\dev\\old\nFolder not found')
  })

  it('says what was done with a repository, and where it is', () => {
    expect(repositoryMessage('Opened', changed)).toBe('Opened web, in C:\\dev\\web')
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
