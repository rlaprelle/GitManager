import { describe, expect, it } from 'vitest'
import {
  autoStashMessage,
  blockedElsewhereMessage,
  destinationOf,
  localNameOf,
  remotesToCheckOut,
  switchedMessage,
  withHookFailure,
} from '../checkout'
import { NOTHING_IN_QUESTION } from '../stash'

describe('switchedMessage', () => {
  it('names the branch', () => {
    expect(switchedMessage('main', 0)).toBe('Switched to main')
  })

  it('says how many uncommitted changes came along', () => {
    expect(switchedMessage('main', 1)).toBe('Switched to main; 1 uncommitted change came along')
    expect(switchedMessage('main', 3)).toBe('Switched to main; 3 uncommitted changes came along')
  })

  it('names the remote branch a new branch tracks', () => {
    expect(switchedMessage('feature/x', 2, { remoteBranch: 'origin/feature/x', addedToFetch: false })).toBe(
      'Switched to a new branch feature/x, tracking origin/feature/x; 2 uncommitted changes came along',
    )
  })

  it('says when the remote branch was added to what Fetch updates, in brackets so what follows still reads', () => {
    expect(switchedMessage('feature/x', 2, { remoteBranch: 'origin/feature/x', addedToFetch: true })).toBe(
      'Switched to a new branch feature/x, tracking origin/feature/x (now added to what Fetch updates, so it may be out of date until you fetch); 2 uncommitted changes came along',
    )
  })
})

describe('autoStashMessage', () => {
  it('says what the changes were set aside for', () => {
    expect(autoStashMessage('switching', 'main')).toBe('Auto-stash before switching to main')
    expect(autoStashMessage('pulling', 'origin/main')).toBe('Auto-stash before pulling origin/main')
    expect(autoStashMessage('merging', 'feature/x')).toBe('Auto-stash before merging feature/x')
  })
})

describe('blockedElsewhereMessage', () => {
  it('says what was in the way, and where to go on from', () => {
    expect(blockedElsewhereMessage('storefront-web', { changed: ['a.ts'], untracked: [], onReturn: NOTHING_IN_QUESTION })).toBe(
      'Pull didn’t go ahead: it would overwrite your changes to a.ts. Open storefront-web and press Pull again to stash them.',
    )
    expect(blockedElsewhereMessage('storefront-web', { changed: [], untracked: ['a.ts', 'b.ts'], onReturn: NOTHING_IN_QUESTION })).toBe(
      'Pull didn’t go ahead: it would overwrite your untracked a.ts and b.ts. Open storefront-web and press Pull again to stash them.',
    )
    expect(blockedElsewhereMessage('storefront-web', { changed: ['a.ts'], untracked: ['b.ts'], onReturn: NOTHING_IN_QUESTION })).toBe(
      'Pull didn’t go ahead: it would overwrite your changes to a.ts and your untracked b.ts. Open storefront-web and press Pull again to stash them.',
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
