// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { AtMost, mapAtMost } from '../atMost'

const tick = () => new Promise((resolve) => setTimeout(resolve, 1))

describe('mapAtMost', () => {
  it('never has more than the limit under way, and starts another as soon as one ends', async () => {
    let running = 0
    let most = 0
    const answers = await mapAtMost(3, [1, 2, 3, 4, 5, 6, 7], async (item) => {
      most = Math.max(most, ++running)
      for (let wait = 0; wait < item; wait++) await tick()
      running--
      return item * 10
    })
    expect(most).toBe(3)
    expect(answers).toEqual([10, 20, 30, 40, 50, 60, 70])
  })

  it('answers in the items’ order, whichever ends first', async () => {
    const answers = await mapAtMost(2, ['slow', 'quick'], async (item) => {
      if (item === 'slow') for (let wait = 0; wait < 5; wait++) await tick()
      return item
    })
    expect(answers).toEqual(['slow', 'quick'])
  })

  it('does nothing for no items, and fails as soon as one does, starting no more', async () => {
    expect(await mapAtMost(8, [], async () => 'never')).toEqual([])
    const started: number[] = []
    const failing = mapAtMost(1, [1, 2, 3], async (item) => {
      started.push(item)
      throw new Error(`no ${item}`)
    })
    await expect(failing).rejects.toThrow('no 1')
    await tick()
    expect(started).toEqual([1])
  })

  it('starts no more after a failure, though others were under way', async () => {
    const started: number[] = []
    const failing = mapAtMost(2, [1, 2, 3], async (item) => {
      started.push(item)
      if (item === 1) throw new Error('no 1')
      await tick()
    })
    await expect(failing).rejects.toThrow('no 1')
    for (let wait = 0; wait < 3; wait++) await tick()
    expect(started).toEqual([1, 2])
  })
})

describe('AtMost', () => {
  it('keeps one limit for all the lists given to it at the same time, answering each in its own order', async () => {
    const reading = new AtMost(3)
    let running = 0
    let most = 0
    const work = async (item: number) => {
      most = Math.max(most, ++running)
      for (let wait = 0; wait < item; wait++) await tick()
      running--
      return item * 10
    }
    expect(await Promise.all([reading.map([4, 1, 2, 3], work), reading.map([1, 3, 1], work)])).toEqual([[40, 10, 20, 30], [10, 30, 10]])
    expect(most).toBe(3)
  })

  it('gives the place of one that failed to the next', async () => {
    const reading = new AtMost(1)
    const failing = reading.map([1], async () => Promise.reject(new Error('no 1')))
    const next = reading.map([2], async (item) => item)
    await expect(failing).rejects.toThrow('no 1')
    expect(await next).toEqual([2])
    expect(await reading.map([3], async (item) => item)).toEqual([3])
  })
})
