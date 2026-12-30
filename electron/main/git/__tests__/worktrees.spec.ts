// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseWorktreeList } from '../worktrees'

// What reads a repository's folders with git is in GitCliDataSource.worktrees.spec, on real repositories.

describe('parseWorktreeList', () => {
  it('reads each folder, whatever else git says of it', () => {
    const printed = 'worktree C:/r\0HEAD a1\0branch refs/heads/main\0\0worktree C:/r two\0HEAD b2\0detached\0prunable gone\0\0'
    expect(parseWorktreeList(printed)).toEqual([
      { path: 'C:/r', bare: false },
      { path: 'C:/r two', bare: false },
    ])
  })

  it('says which entry is a bare repository', () => {
    expect(parseWorktreeList('worktree C:/r.git\0bare\0\0')).toEqual([{ path: 'C:/r.git', bare: true }])
  })
})
