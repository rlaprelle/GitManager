// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mapAtMost } from '../atMost'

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
