import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { latestLoad } from '../latestLoad'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('latestLoad', () => {
  it('holds the empty value and reports loading until the load settles', async () => {
    const area = latestLoad<string[]>([])
    const pending = deferred<string[]>()
    const run = area.run(() => pending.promise, () => {})

    expect(area.loading.value).toBe(true)
    expect(area.value.value).toEqual([])
    pending.resolve(['a'])
    expect(await run).toBe(true)
    expect(area.loading.value).toBe(false)
    expect(area.value.value).toEqual(['a'])
  })

  it('drops a response that arrives after a newer load started', async () => {
    const area = latestLoad<string>('')
    const older = deferred<string>()
    const newer = deferred<string>()
    const olderRun = area.run(() => older.promise, () => {})
    const newerRun = area.run(() => newer.promise, () => {})

    newer.resolve('newer')
    older.resolve('older')
    expect(await newerRun).toBe(true)
    expect(await olderRun).toBe(false)
    expect(area.value.value).toBe('newer')
    expect(area.loading.value).toBe(false)
  })

  it('keeps loading while a newer load is still pending', async () => {
    const area = latestLoad<string>('')
    const older = deferred<string>()
    const olderRun = area.run(() => older.promise, () => {})
    area.run(() => new Promise<string>(() => {}), () => {})

    older.resolve('older')
    await olderRun
    expect(area.loading.value).toBe(true)
    expect(area.value.value).toBe('')
  })

  it('on failure, empties the value and reports the error once', async () => {
    const area = latestLoad<string>('empty')
    await area.run(async () => 'loaded', () => {})
    const errors: unknown[] = []

    const succeeded = await area.run(() => Promise.reject(new Error('boom')), (error) => errors.push(error))
    expect(succeeded).toBe(false)
    expect(area.value.value).toBe('empty')
    expect(area.loading.value).toBe(false)
    expect(errors).toEqual([new Error('boom')])
  })

  it('ignores the failure of a load that was overtaken', async () => {
    const area = latestLoad<string>('')
    const older = deferred<string>()
    const errors: unknown[] = []
    const olderRun = area.run(() => older.promise, (error) => errors.push(error))
    await area.run(async () => 'newer', () => {})

    older.reject(new Error('stale'))
    await olderRun
    expect(errors).toEqual([])
    expect(area.value.value).toBe('newer')
  })

  it('remembers that the latest load failed until another starts or the area is cleared', async () => {
    const area = latestLoad<string>('')
    await area.run(() => Promise.reject(new Error('boom')), () => {})
    expect(area.failed.value).toBe(true)

    const pending = deferred<string>()
    const run = area.run(() => pending.promise, () => {})
    expect(area.failed.value).toBe(false)
    pending.resolve('ok')
    await run

    await area.run(() => Promise.reject(new Error('again')), () => {})
    area.clear()
    expect(area.failed.value).toBe(false)
  })

  it('refresh keeps showing the current value, without loading, until the new one arrives', async () => {
    const area = latestLoad<string>('')
    await area.run(async () => 'old', () => {})
    const pending = deferred<string>()
    const refreshed = area.refresh(() => pending.promise, () => {})

    expect(area.value.value).toBe('old')
    expect(area.loading.value).toBe(false)
    pending.resolve('new')
    expect(await refreshed).toBe(true)
    expect(area.value.value).toBe('new')
  })

  it('refresh gives way to a newer load, and reports its own failure like a load', async () => {
    const area = latestLoad<string>('')
    await area.run(async () => 'old', () => {})
    const pending = deferred<string>()
    const refreshed = area.refresh(() => pending.promise, () => {})
    await area.run(async () => 'selected', () => {})
    pending.resolve('stale')
    expect(await refreshed).toBe(false)
    expect(area.value.value).toBe('selected')

    const errors: unknown[] = []
    await area.refresh(() => Promise.reject(new Error('gone')), (error) => errors.push(error))
    expect(area.value.value).toBe('')
    expect(area.failed.value).toBe(true)
    expect(errors).toEqual([new Error('gone')])
  })

  it('clear abandons a pending load and empties the value', async () => {
    const area = latestLoad<string>('')
    const pending = deferred<string>()
    const run = area.run(() => pending.promise, () => {})

    area.clear()
    pending.resolve('late')
    expect(await run).toBe(false)
    expect(area.value.value).toBe('')
    expect(area.loading.value).toBe(false)
  })
})

describe('latestLoad.runAfter', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('empties the area and says it is loading at once, but starts the load only after the delay', async () => {
    const area = latestLoad<string[]>([])
    await area.run(async () => ['old'], () => {})
    let started = 0
    const run = area.runAfter(100, async () => (started++, ['new']), () => {})

    expect(area.value.value).toEqual([])
    expect(area.loading.value).toBe(true)
    await vi.advanceTimersByTimeAsync(99)
    expect(started).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(await run).toBe(true)
    expect(started).toBe(1)
    expect(area.value.value).toEqual(['new'])
    expect(area.loading.value).toBe(false)
  })

  it('never starts a load that a newer one replaced during the delay: only the last of a burst is read', async () => {
    const area = latestLoad<string>('')
    const started: string[] = []
    const reading = (row: string) => async () => (started.push(row), row)
    const first = area.runAfter(100, reading('first'), () => {})
    await vi.advanceTimersByTimeAsync(60)
    const second = area.runAfter(100, reading('second'), () => {})
    await vi.advanceTimersByTimeAsync(60)
    const third = area.runAfter(100, reading('third'), () => {})
    await vi.advanceTimersByTimeAsync(100)

    expect(await Promise.all([first, second, third])).toEqual([false, false, true])
    expect(started).toEqual(['third'])
    expect(area.value.value).toBe('third')
  })

  it('gives way to a load that starts at once, and to clear', async () => {
    const area = latestLoad<string>('')
    let started = 0
    const waiting = area.runAfter(100, async () => (started++, 'by keys'), () => {})
    expect(await area.run(async () => 'by click', () => {})).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    expect(await waiting).toBe(false)
    expect(area.value.value).toBe('by click')

    const cleared = area.runAfter(100, async () => (started++, 'by keys'), () => {})
    area.clear()
    await vi.advanceTimersByTimeAsync(100)
    expect(await cleared).toBe(false)
    expect(area.loading.value).toBe(false)
    expect(started).toBe(0)
  })

  it('ends a wait as soon as it is superseded, leaving no timer behind: a held key keeps one running', async () => {
    const area = latestLoad<string>('')
    let started = 0
    const reading = async () => (started++, 'read')
    const passed = [area.runAfter(100, reading, () => {}), area.runAfter(100, reading, () => {})]
    const stoppedOn = area.runAfter(100, reading, () => {})
    expect(vi.getTimerCount()).toBe(1)
    // No time has gone by, and the rows passed over already know they won't be read.
    expect(await Promise.all(passed)).toEqual([false, false])

    for (const takeOver of [() => area.clear(), () => void area.refresh(reading, () => {})]) {
      const waiting = area.runAfter(100, reading, () => {})
      takeOver()
      expect(vi.getTimerCount()).toBe(0)
      expect(await waiting).toBe(false)
    }
    expect(await stoppedOn).toBe(false)
    expect(started).toBe(1)
  })

  it('reports a failure of the load it did start, and forgets an earlier failure as soon as it is asked', async () => {
    const area = latestLoad<string>('')
    await area.run(async () => Promise.reject(new Error('first')), () => {})
    expect(area.failed.value).toBe(true)

    const errors: unknown[] = []
    const run = area.runAfter(100, async () => Promise.reject(new Error('boom')), (error) => errors.push(error))
    expect(area.failed.value).toBe(false)
    await vi.advanceTimersByTimeAsync(100)
    expect(await run).toBe(false)
    expect(errors).toEqual([new Error('boom')])
    expect(area.failed.value).toBe(true)
  })
})
