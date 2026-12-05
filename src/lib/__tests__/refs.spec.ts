import { describe, expect, it } from 'vitest'
import { refKind, remoteNamesOf, splitRemoteBranch } from '../refs'

describe('splitRemoteBranch', () => {
  it('splits off the remote that owns the branch', () => {
    expect(splitRemoteBranch('origin/feature/x', ['origin'])).toEqual({ remote: 'origin', branch: 'feature/x' })
  })

  it('goes by the remotes’ real names, so a remote called team/sub owns team/sub/feature', () => {
    expect(splitRemoteBranch('team/sub/feature', ['origin', 'team/sub'])).toEqual({ remote: 'team/sub', branch: 'feature' })
  })

  it('gives the branch to the longest remote its name starts with', () => {
    expect(splitRemoteBranch('team/sub/feature', ['team', 'team/sub'])).toEqual({ remote: 'team/sub', branch: 'feature' })
  })

  it.each(['origin', 'origin/', '/main', 'upstream/main', 'originals/main'])(
    'is null for %s, which no listed remote owns with a branch after it',
    (name) => {
      expect(splitRemoteBranch(name, ['origin'])).toBeNull()
    },
  )
})

describe('remoteNamesOf', () => {
  it('names each remote once, in the order its branches are listed', () => {
    const names = ['origin/main', 'upstream/main', 'origin/release/2.4'].map((name) => ({ name }))
    expect(remoteNamesOf(names, ['origin', 'upstream'])).toEqual(['origin', 'upstream'])
  })

  it('names a remote whose name has a slash in it whole', () => {
    const names = ['team/sub/feature', 'origin/main'].map((name) => ({ name }))
    expect(remoteNamesOf(names, ['origin', 'team/sub'])).toEqual(['team/sub', 'origin'])
  })

  it('leaves out a remote with no branch listed, and a branch no remote owns', () => {
    const names = ['origin/main', 'gone/main'].map((name) => ({ name }))
    expect(remoteNamesOf(names, ['origin', 'upstream'])).toEqual(['origin'])
  })
})

describe('refKind', () => {
  const remoteBranches = ['origin/main', 'upstream/main']

  it('marks the checked-out branch as HEAD', () => {
    expect(refKind('main', 'main', remoteBranches)).toBe('head')
  })

  it('knows a remote branch by the branch list, whatever its remote is called', () => {
    expect(refKind('upstream/main', 'main', remoteBranches)).toBe('remote')
    expect(refKind('origin/main', 'main', remoteBranches)).toBe('remote')
  })

  it('treats any other name as a local branch, even one with a slash', () => {
    expect(refKind('feature/x', 'main', remoteBranches)).toBe('local')
  })
})
