import { describe, expect, it } from 'vitest'
import { DIFF_MODE_KEY, diffModeMemory } from '../diffModeMemory'
import { memoryStorage, refusingStorage } from './storages'

describe('diffModeMemory', () => {
  it('remembers the view chosen across restarts', () => {
    const storage = memoryStorage()
    expect(diffModeMemory(storage).load()).toBe('git')
    diffModeMemory(storage).save('simple')
    expect(diffModeMemory(storage).load()).toBe('simple')
    diffModeMemory(storage).save('git')
    expect(diffModeMemory(storage).load()).toBe('git')
  })

  it('answers the git diff for a view it doesn’t know, with no storage, and when it refuses', () => {
    const storage = memoryStorage()
    storage.setItem(DIFF_MODE_KEY, 'three-way')
    expect(diffModeMemory(storage).load()).toBe('git')
    for (const broken of [null, refusingStorage]) {
      expect(() => diffModeMemory(broken).save('simple')).not.toThrow()
      expect(diffModeMemory(broken).load()).toBe('git')
    }
  })

  it('is kept in the browser’s localStorage unless it is given somewhere else', () => {
    diffModeMemory().save('simple')
    expect(localStorage.getItem(DIFF_MODE_KEY)).toBe('simple')
  })
})
