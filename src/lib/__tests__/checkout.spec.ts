import { describe, expect, it } from 'vitest'
import {
  autoStashMessage,
  blockedElsewhereMessage,
  destinationOf,
  localNameOf,
  pulledCarryingStashMessage,
  pulledKeepingStashMessage,
  pulledStashConflictMessage,
  remotesToCheckOut,
  switchedCarryingStashMessage,
  switchedKeepingStashMessage,
  switchedMessage,
  switchedStashConflictMessage,
  withHookFailure,
} from '../checkout'

describe('switchedMessage', () => {
  it('names the branch', () => {
    expect(switchedMessage('main', 0)).toBe('Switched to main')
  })

  it('says how many uncommitted changes came along', () => {
    expect(switchedMessage('main', 1)).toBe('Switched to main; 1 uncommitted change came along')
    expect(switchedMessage('main', 3)).toBe('Switched to main; 3 uncommitted changes came along')
  })

  it('names the remote branch a new branch tracks', () => {
    expect(switchedMessage('feature/x', 2, 'origin/feature/x')).toBe(
      'Switched to a new branch feature/x, tracking origin/feature/x; 2 uncommitted changes came along',
    )
  })
})

describe('stash-before-switch, pull, and merge wording', () => {
  it('builds auto-stash messages and outcome messages for carry, keep, and conflict', () => {
    expect(autoStashMessage('switching', 'main')).toBe('Auto-stash before switching to main')
    expect(autoStashMessage('pulling', 'origin/main')).toBe('Auto-stash before pulling origin/main')
    expect(autoStashMessage('merging', 'feature/x')).toBe('Auto-stash before merging feature/x')

    expect(switchedKeepingStashMessage('main')).toBe('Switched to main; your changes were left in a stash')
    expect(switchedCarryingStashMessage('feature/x', 'origin/feature/x')).toBe(
      'Switched to a new branch feature/x, tracking origin/feature/x and brought your stashed changes back',
    )
    expect(switchedStashConflictMessage('main', ['a.ts', 'b.ts'])).toBe(
      'Switched to main, but bringing your stashed changes back had conflicts in a.ts and b.ts. The stash was kept.',
    )

    expect(pulledKeepingStashMessage(2, 'origin/main')).toBe('Pulled 2 commits from origin/main; your changes were left in a stash')
    expect(pulledCarryingStashMessage(1, 'origin/main')).toBe('Pulled 1 commit from origin/main and brought your stashed changes back')
    expect(pulledStashConflictMessage(1, 'origin/main', ['notes.txt'])).toBe(
      'Pulled 1 commit from origin/main, but bringing your stashed changes back had conflicts in notes.txt. The stash was kept.',
    )
    expect(blockedElsewhereMessage('storefront-web', 'Uncommitted changes would be overwritten by pulling origin/develop')).toBe(
      'Uncommitted changes would be overwritten by pulling origin/develop. Open storefront-web and press Pull again to stash them.',
    )
  })
})

describe('withHookFailure', () => {
  it('leaves the message alone when no hook failed', () => {
    expect(withHookFailure('Switched to main', null)).toBe('Switched to main')
  })

  it('adds what the failed hook said', () => {
    expect(withHookFailure('Switched to main', 'lint: command not found')).toBe(
      'Switched to main; the repository’s post-checkout hook failed: lint: command not found',
    )
  })

  it('says only that it failed when the hook said nothing', () => {
    expect(withHookFailure('Switched to main', '')).toBe('Switched to main; the repository’s post-checkout hook failed')
  })
})

describe('localNameOf', () => {
  it('drops the remote’s name', () => {
    expect(localNameOf('origin/feature/x', ['origin'])).toBe('feature/x')
  })

  it('picks the longest remote that owns the branch, since remote names may contain a slash', () => {
    expect(localNameOf('team/a/topic', ['team', 'team/a'])).toBe('topic')
  })

  it('is null when no remote owns the branch, or the name is only the remote', () => {
    expect(localNameOf('upstream/main', ['origin'])).toBeNull()
    expect(localNameOf('origin/', ['origin'])).toBeNull()
    expect(localNameOf('originals/main', ['origin'])).toBeNull()
  })
})

describe('remotesToCheckOut', () => {
  const local = (name: string) => ({ name, ahead: 0, behind: 0, tipHash: 'a1', upstream: null })
  const remote = (name: string) => ({ name, tipHash: 'b2' })

  it('offers the remote branches that have no local branch of their name', () => {
    const branches = {
      local: [local('main'), local('feature/x')],
      remote: [remote('origin/main'), remote('origin/feature/x'), remote('origin/feature/y'), remote('origin/release/2.4')],
      remotes: ['origin'],
    }
    expect(remotesToCheckOut(branches)).toEqual(['origin/feature/y', 'origin/release/2.4'])
  })

  it('goes by the remotes’ real names: team/sub/feature checks out as feature, not sub/feature', () => {
    const remoteBranches = [remote('team/sub/feature'), remote('team/sub/topic')]
    const branches = { local: [local('feature'), local('sub/topic')], remote: remoteBranches, remotes: ['team/sub'] }
    expect(remotesToCheckOut(branches)).toEqual(['team/sub/topic'])
  })

  it('offers nothing for a name with no branch after the remote, or that no listed remote owns', () => {
    const remoteBranches = [remote('origin'), remote('origin/'), remote('gone/main')]
    expect(remotesToCheckOut({ local: [], remote: remoteBranches, remotes: ['origin'] })).toEqual([])
  })
})

describe('destinationOf', () => {
  it('is the local branch, or the remote branch without its remote', () => {
    expect(destinationOf({ local: 'main' }, ['origin'])).toBe('main')
    expect(destinationOf({ remote: 'origin/feature/x' }, ['origin'])).toBe('feature/x')
  })

  it('drops a remote whose name has a slash in it whole', () => {
    expect(destinationOf({ remote: 'team/sub/feature' }, ['origin', 'team/sub'])).toBe('feature')
  })

  it('is the remote branch’s whole name when no listed remote owns it', () => {
    expect(destinationOf({ remote: 'main' }, ['origin'])).toBe('main')
    expect(destinationOf({ remote: 'origin/' }, ['origin'])).toBe('origin/')
    expect(destinationOf({ remote: 'gone/main' }, ['origin'])).toBe('gone/main')
  })
})
