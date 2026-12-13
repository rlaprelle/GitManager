import { describe, expect, it } from 'vitest'
import { isBlockingUnfinished, unfinishedReason } from '../unfinished'

describe('isBlockingUnfinished', () => {
  it('holds for an operation git is in the middle of, not for the conflicts one left or for nothing', () => {
    expect((['merge', 'rebase', 'cherry-pick', 'revert'] as const).every(isBlockingUnfinished)).toBe(true)
    expect(isBlockingUnfinished('conflicts')).toBe(false)
    expect(isBlockingUnfinished(null)).toBe(false)
  })
})

describe('unfinishedReason', () => {
  it('names the operation, and where to end it', () => {
    expect(unfinishedReason('cherry-pick')).toBe(
      'A cherry-pick is in progress here, started outside Git Manager: finish or abort it in a terminal first',
    )
  })
})
