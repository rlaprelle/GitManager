import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useAnnouncement } from '../useAnnouncement'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('useAnnouncement', () => {
  it('says a fast-changing text at most once a second, and always its last words', async () => {
    const text = ref('1 found')
    const announced = effectScope().run(() => useAnnouncement(() => text.value))!
    expect(announced.value).toBe('1 found')
    for (const count of [2, 3, 4]) {
      text.value = `${count} found`
      await nextTick()
      vi.advanceTimersByTime(300)
      expect(announced.value).toBe('1 found')
    }
    vi.advanceTimersByTime(100)
    expect(announced.value).toBe('4 found')

    text.value = 'finished'
    await nextTick()
    vi.advanceTimersByTime(1000)
    expect(announced.value).toBe('finished')
  })

  it('has nothing left to say once its component has gone', async () => {
    const scope = effectScope()
    const text = ref('1 found')
    scope.run(() => useAnnouncement(() => text.value))
    text.value = '2 found'
    await nextTick()
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
