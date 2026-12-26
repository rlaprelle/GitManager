import { describe, expect, it } from 'vitest'
import { checkoutHeldRefusal, deleteHeldRefusal, heldSentence, repositoryIdOf } from '../worktrees'

describe('a branch another folder has checked out', () => {
  it('is said to be there, by its row and by the refusals to check it out and to delete it', () => {
    expect(heldSentence('C:\\dev\\app-hotfix')).toBe('Checked out in C:\\dev\\app-hotfix')
    expect(checkoutHeldRefusal('hotfix', '/dev/app-hotfix')).toBe(
      'hotfix is checked out in /dev/app-hotfix, and a branch can be checked out in only one folder at a time',
    )
    expect(deleteHeldRefusal('hotfix', '/dev/app-hotfix')).toBe(
      'hotfix is checked out in /dev/app-hotfix: check out another branch there to delete it',
    )
  })
})

describe('the repository a row belongs to', () => {
  it('is itself, or the one it is a worktree of', () => {
    expect(repositoryIdOf({ id: 'app', worktreeOf: null })).toBe('app')
    expect(repositoryIdOf({ id: 'hotfix', worktreeOf: 'app' })).toBe('app')
  })
})
