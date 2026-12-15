import { describe, expect, it } from 'vitest'
import type { Repository } from '@/types/git'
import {
  type ListRecord,
  NO_LIST_RECORD,
  arrange,
  isFinding,
  lastOpenedId,
  matching,
  parseListRecord,
  repositoryDetails,
  repositoryMessage,
  repositoryRowName,
  repositoryToOpen,
  withOpened,
  withPinToggled,
  withoutRepository,
} from '../repositoryList'

function repository(id: string, more: Partial<Repository> = {}): Repository {
  return { id, name: id, path: `C:\\dev\\${id}`, currentBranch: 'main', changedFileCount: 0, stashCount: 0, lastFetch: null, latestCommit: null, problem: null, ...more }
}

describe('parseListRecord', () => {
  it('reads back what was saved', () => {
    const record: ListRecord = { ...withOpened(withOpened(NO_LIST_RECORD, 'a', 100), 'b', 200), view: 'detailed', order: 'commit', pinned: ['b', 'a'] }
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
    ['an order it doesn’t know', '{"order":"size"}'],
    ['pins that aren’t a list', '{"pinned":"a"}'],
  ])('answers the defaults for %s', (_what, text) => {
    expect(parseListRecord(text)).toEqual(NO_LIST_RECORD)
  })

  it('keeps the times it can read when one of them is damaged', () => {
    expect(parseListRecord('{"openedAt":{"a":100,"b":"soon","c":null}}').openedAt).toEqual({ a: 100 })
    expect(parseListRecord('{"pinned":["a",5,null]}').pinned).toEqual(['a'])
  })
})

describe('pinning', () => {
  it('pins a repository, and unpins one that is pinned', () => {
    const pinned = withPinToggled(withPinToggled(NO_LIST_RECORD, 'a'), 'b')
    expect(pinned.pinned).toEqual(['a', 'b'])
    expect(withPinToggled(pinned, 'a').pinned).toEqual(['b'])
  })

  it('is forgotten with the repository', () => {
    expect(withoutRepository(withPinToggled(NO_LIST_RECORD, 'a'), 'a').pinned).toEqual([])
  })
})

describe('arrange', () => {
  const ids = (repositories: Repository[]) => repositories.map((repo) => repo.id)
  const named = (id: string, name: string, folder = 'dev') => repository(id, { name, path: `C:\\${folder}\\${name}` })
  const list = [named('1', 'web'), named('2', 'API-10'), named('3', 'api-2'), named('4', 'web', 'archive')]

  it('sorts by name, whatever the capitals, numbers by their size, and the same name by folder', () => {
    expect(ids(arrange(list, NO_LIST_RECORD))).toEqual(['3', '2', '4', '1'])
    expect(ids(list)).toEqual(['1', '2', '3', '4'])
  })

  // The times as git writes them, in other time zones: the order is by the moment, not the text.
  const committed = [
    repository('old', { latestCommit: '2026-03-01T10:00:00+01:00' }),
    repository('none', { latestCommit: null }),
    repository('new', { latestCommit: '2026-03-01T09:30:00Z' }),
    repository('also-none', { latestCommit: null }),
    repository('same', { latestCommit: '2026-03-01T10:30:00+01:00' }),
  ]

  it('sorts by the latest commit, newest first, then by name those with none, and the same time by name', () => {
    expect(ids(arrange(committed, { order: 'commit', pinned: [] }))).toEqual(['new', 'same', 'old', 'also-none', 'none'])
  })

  it('puts the pinned ones first, in the same order, and passes over one that isn’t listed', () => {
    expect(ids(arrange(list, { order: 'name', pinned: ['1', 'gone', '2'] }))).toEqual(['2', '1', '3', '4'])
    expect(ids(arrange(committed, { order: 'commit', pinned: ['none', 'old'] }))).toEqual(['old', 'none', 'new', 'same', 'also-none'])
  })
})

describe('matching', () => {
  const inFolder = (id: string, path: string) => repository(id, { path })
  const list = [
    inFolder('notes', 'C:\\git\\notes'),
    inFolder('Storefront-Web', 'C:\\work\\Storefront-Web'),
    inFolder('git-tools', 'C:\\work\\git-tools'),
    inFolder('store', 'C:\\git\\web\\store'),
  ]
  const found = (text: string) => matching(list, text).map((repo) => repo.name)

  it('finds every word in the name or the folder, whatever the capitals and the order', () => {
    expect(found('WEB front')).toEqual(['Storefront-Web'])
    expect(found('store web')).toEqual(['Storefront-Web', 'store'])
    expect(found(' work  tools ')).toEqual(['git-tools'])
    expect(found('nothing')).toEqual([])
  })

  it('puts those whose names match before those where only the folder does, each in the list’s order', () => {
    expect(found('git')).toEqual(['git-tools', 'notes', 'store'])
  })

  it('finds by a display name its folder doesn’t have', () => {
    expect(matching([repository('a', { name: 'Shop', path: 'C:\\dev\\a' })], 'shop dev')).toHaveLength(1)
  })

  it('looks for nothing when there are only spaces', () => {
    expect([isFinding(''), isFinding('  '), isFinding(' a ')]).toEqual([false, false, true])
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

  it('describes a row by its folder, its branch, and its changes, stashes and latest commit when it has any', () => {
    expect(repositoryDetails(changed)).toBe('C:\\dev\\web\nOn develop\n7 changed files, 1 stash')
    const at = new Date(2026, 11, 14, 6, 15).toISOString()
    expect(repositoryDetails(repository('api', { latestCommit: at }))).toBe('C:\\dev\\api\nOn main\nLast commit Dec 14, 2026, 06:15')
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
