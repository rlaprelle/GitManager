import { describe, expect, it } from 'vitest'
import { NO_LIST_RECORD, lastOpenedId } from '@/lib/repositoryList'
import { REPOSITORY_LIST_KEY, repositoryListMemory } from '../repositoryListMemory'
import { memoryStorage, refusingStorage } from './storages'

describe('repositoryListMemory', () => {
  it('remembers across restarts what was opened last, and forgets a repository that was removed', () => {
    const storage = memoryStorage()
    const first = repositoryListMemory(storage)
    first.opened('a')
    first.opened('b')
    expect(lastOpenedId(first.record.value)).toBe('b')

    const restarted = repositoryListMemory(storage)
    expect(lastOpenedId(restarted.record.value)).toBe('b')
    restarted.forget('b')
    expect(lastOpenedId(repositoryListMemory(storage).record.value)).toBe('a')
  })

  it('remembers the view, apart from what was opened', () => {
    const storage = memoryStorage()
    const first = repositoryListMemory(storage)
    expect(first.record.value.view).toBe('compact')
    first.opened('a')
    first.setView('detailed')
    const { record } = repositoryListMemory(storage)
    expect(record.value.view).toBe('detailed')
    expect(lastOpenedId(record.value)).toBe('a')
  })

  it('starts with the defaults when what was saved is damaged, and saves over it', () => {
    const storage = memoryStorage()
    storage.setItem(REPOSITORY_LIST_KEY, 'not JSON')
    const memory = repositoryListMemory(storage)
    expect(memory.record.value).toEqual(NO_LIST_RECORD)
    memory.opened('a')
    expect(lastOpenedId(repositoryListMemory(storage).record.value)).toBe('a')
  })

  it('works until the app closes where there is no storage, or it refuses', () => {
    for (const storage of [null, refusingStorage]) {
      const memory = repositoryListMemory(storage)
      expect(memory.record.value).toEqual(NO_LIST_RECORD)
      memory.opened('a')
      expect(lastOpenedId(memory.record.value)).toBe('a')
    }
  })

  it('keeps the record in the browser’s localStorage unless it is given somewhere else', () => {
    repositoryListMemory().opened('a')
    expect(JSON.parse(localStorage.getItem(REPOSITORY_LIST_KEY)!).openedAt).toHaveProperty('a')
  })
})
