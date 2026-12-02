import { describe, expect, it } from 'vitest'
import {
  checkedOutRefusal,
  defaultBranchRefusal,
  deletedAfterMoveMessage,
  deletedMessage,
  halfDeleted,
  movedOnRemote,
  movedSincePreview,
} from '../deleteBranch'

describe('deleting a branch, in words', () => {
  it('names the old tip by its short hash', () => {
    expect(deletedMessage('feature/x', '0003aa057132e48e0382ed7e75d534a6d77f04da')).toBe('Deleted feature/x (was 0003aa0)')
  })

  it('names the tip that really went, and the one asked about, when the branch moved at the last moment', () => {
    expect(deletedAfterMoveMessage('feature/x', 'bcd3e34', '0003aa057132e48e0382ed7e75d534a6d77f04da')).toBe(
      'Deleted feature/x (was bcd3e34); it had moved from 0003aa0 since you asked',
    )
  })

  it('says what stands in the way, and what to do about it', () => {
    expect(checkedOutRefusal('main')).toBe('main is checked out: check out another branch to delete it')
    expect(defaultBranchRefusal('origin/main')).toBe('origin/main is its remote’s default branch, which can’t be deleted here')
    expect(movedSincePreview('x')).toBe('x has moved since you asked to delete it. Try again.')
    expect(movedOnRemote('origin/x')).toBe('origin/x has changed on the remote since the last fetch. Fetch, then try again.')
  })

  it('says what is already gone when only one of two could be deleted', () => {
    expect(halfDeleted('x', 'it is checked out elsewhere', 'Deleted origin/x (was 0003aa0)')).toBe(
      'couldn’t delete x: it is checked out elsewhere. Already done: Deleted origin/x (was 0003aa0)',
    )
    expect(halfDeleted('x', 'Try again.', 'Deleted y (was 0003aa0)')).toBe(
      'couldn’t delete x: Try again. Already done: Deleted y (was 0003aa0)',
    )
  })
})
