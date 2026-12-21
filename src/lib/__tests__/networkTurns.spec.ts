import { describe, expect, it } from 'vitest'
import { NetworkTurns } from '../networkTurns'

const never = new AbortController().signal

describe('NetworkTurns', () => {
  it('gives a repository’s turn to one at a time, and another’s beside it', () => {
    const turns = new NetworkTurns()
    const end = turns.take('tools')!
    expect(turns.take('tools')).toBeNull()
    expect(turns.isTaken('tools')).toBe(true)
    expect(turns.take('other')).not.toBeNull()
    end()
    expect(turns.isTaken('tools')).toBe(false)
    expect(turns.take('tools')).not.toBeNull()
  })

  it('wakes everyone waiting when a turn ends', async () => {
    const turns = new NetworkTurns()
    const end = turns.take('tools')!
    const woken: string[] = []
    const waiting = Promise.all(['first', 'second'].map(async (who) => turns.whenOneEnds(never).then(() => woken.push(who))))
    await Promise.resolve()
    expect(woken).toEqual([])
    end()
    await waiting
    expect(woken).toEqual(['first', 'second'])
  })

  it('stops waiting when the wait is aborted, before it or during it', async () => {
    const turns = new NetworkTurns()
    turns.take('tools')
    const stop = new AbortController()
    const waiting = turns.whenOneEnds(stop.signal)
    stop.abort()
    await waiting
    await turns.whenOneEnds(stop.signal)
    expect(turns.isTaken('tools')).toBe(true)
  })
})
