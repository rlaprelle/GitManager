import { describe, expect, it } from 'vitest'
import { repositoryIdOf } from '../worktrees'

describe('the repository a row belongs to', () => {
  it('is itself, or the one it is a worktree of', () => {
    expect(repositoryIdOf({ id: 'app', worktreeOf: null })).toBe('app')
    expect(repositoryIdOf({ id: 'hotfix', worktreeOf: 'app' })).toBe('app')
  })
})
