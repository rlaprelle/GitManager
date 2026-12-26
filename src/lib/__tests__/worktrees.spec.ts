import { describe, expect, it } from 'vitest'
import type { Repository } from '@/types/git'
import { checkoutHeldRefusal, deleteHeldRefusal, heldSentence, nameAmong, repositoryIdOf, worktreesLabel } from '../worktrees'

describe('a branch another folder has checked out', () => {
  it('is said to be there, by its row and by the refusals to check it out and to delete it', () => {
    expect(heldSentence('C:\\dev\\app-hotfix')).toBe('Checked out in C:\\dev\\app-hotfix')
    expect(checkoutHeldRefusal('hotfix', '/dev/app-hotfix')).toBe(
      'hotfix is checked out in /dev/app-hotfix, and a branch can be checked out in only one folder at a time',
    )
    expect(deleteHeldRefusal('hotfix', '/dev/app-hotfix')).toBe(
      'hotfix is checked out in /dev/app-hotfix: check out another branch there to delete it, or run “git worktree prune” if that folder has gone',
    )
  })
})

describe('the repository a row belongs to', () => {
  it('is itself, or the one it is a worktree of', () => {
    expect(repositoryIdOf({ id: 'app', worktreeOf: null })).toBe('app')
    expect(repositoryIdOf({ id: 'hotfix', worktreeOf: 'app' })).toBe('app')
  })
})

describe('a worktree in words', () => {
  const app = { id: '1', name: 'storefront-web', worktreeOf: null } as Repository
  const hotfix = { id: '2', name: 'hotfix', worktreeOf: '1' } as Repository

  it('says whose it is where it stands apart from the list, unless that isn’t known', () => {
    expect(nameAmong(hotfix, [app, hotfix])).toBe('hotfix (storefront-web)')
    expect(nameAmong(app, [app, hotfix])).toBe('storefront-web')
    expect(nameAmong(hotfix, [hotfix])).toBe('hotfix')
  })

  it('is one of its repository’s, which fold away together', () => {
    expect(worktreesLabel('storefront-web')).toBe('Worktrees of storefront-web')
  })
})
