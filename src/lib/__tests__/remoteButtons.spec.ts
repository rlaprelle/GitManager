import { describe, expect, it } from 'vitest'
import type { Branches, LocalBranch, TrackedBranch } from '@/types/git'
import {
  NO_BRANCH_CHECKED_OUT,
  NO_REMOTE,
  NO_USUAL_REMOTE,
  REMOTE_BUTTONS_UNKNOWN,
  pushNote,
  remoteButtonsFor,
  upstreamDeletedReason,
  whyNoFetch,
  whyNoPull,
  whyNoPush,
} from '../remoteButtons'

const onRemote = (name: string, gone = false): TrackedBranch => ({ name, kind: 'remote', gone })
const local = (name: string, upstream: TrackedBranch | null): LocalBranch => ({ name, ahead: 0, behind: 0, tipHash: 'a1', upstream })

/** A repository with one local branch, these remote branches and these remotes. */
function repository(branch: LocalBranch, remoteBranches: string[], remotes: string[]): Branches {
  return { local: [branch], remote: remoteBranches.map((name) => ({ name, tipHash: 'b2' })), remotes }
}

const available = { available: true, note: null }
const unavailable = (note: string) => ({ available: false, note })

describe('remoteButtonsFor', () => {
  it('leaves all three available, saying nothing, for a branch that tracks a branch on a remote', () => {
    const usual = repository(local('main', onRemote('origin/main')), ['origin/main'], ['origin'])
    expect(remoteButtonsFor(usual, 'main')).toEqual({ fetch: available, pull: available, push: available })
    const elsewhere = repository(local('main', onRemote('team/main')), ['team/main'], ['origin', 'team'])
    expect(remoteButtonsFor(elsewhere, 'main')).toEqual({ fetch: available, pull: available, push: available })
  })

  it('makes all three unavailable in a repository with no remote', () => {
    const none = repository(local('main', null), [], [])
    const reason = unavailable('This repository has no remote')
    expect(remoteButtonsFor(none, 'main')).toEqual({ fetch: reason, pull: reason, push: reason })
  })

  it('keeps Fetch but not Pull or Push when no branch is checked out', () => {
    const detached = repository(local('main', onRemote('origin/main')), ['origin/main'], ['origin'])
    const reason = unavailable('No branch is checked out')
    expect(remoteButtonsFor(detached, null)).toEqual({ fetch: available, pull: reason, push: reason })
  })

  it('has nothing to pull into a local-only branch, and says where Push will create it', () => {
    const fresh = repository(local('feature', null), ['origin/main'], ['origin'])
    expect(remoteButtonsFor(fresh, 'feature')).toEqual({
      fetch: available,
      pull: unavailable('feature is local only, so there is nothing to pull'),
      push: { available: true, note: 'Push will create origin/feature and track it' },
    })
    const onlyRemote = repository(local('feature', null), [], ['upstream'])
    expect(remoteButtonsFor(onlyRemote, 'feature').push.note).toBe('Push will create upstream/feature and track it')
  })

  it('has nowhere to push a local-only branch when there are several remotes and none is called origin', () => {
    const several = repository(local('feature', null), ['fork/main'], ['fork', 'team'])
    expect(remoteButtonsFor(several, 'feature')).toEqual({
      fetch: available,
      pull: unavailable('feature is local only, so there is nothing to pull'),
      push: unavailable('No remote is called origin, so there is nowhere to push it'),
    })
  })

  it('has nothing to pull into a branch whose remote branch was deleted, and says Push will create it again', () => {
    const deleted = repository(local('feature', onRemote('origin/feature', true)), ['origin/main'], ['origin'])
    expect(remoteButtonsFor(deleted, 'feature')).toEqual({
      fetch: available,
      pull: unavailable('origin/feature was deleted'),
      push: { available: true, note: 'Push will create origin/feature again' },
    })
  })

  it('says a branch isn’t tracking its remote namesake, which isn’t local only, and that Push will start to', () => {
    const untracked = repository(local('feature', null), ['origin/feature'], ['origin'])
    expect(remoteButtonsFor(untracked, 'feature')).toEqual({
      fetch: available,
      pull: unavailable('feature isn’t tracking origin/feature, so there is nothing to pull'),
      push: { available: true, note: 'Push will send feature to origin/feature and track it' },
    })
  })

  it('says nothing of a checked-out branch the lists don’t have, such as one with no commits yet', () => {
    const unborn: Branches = { local: [], remote: [], remotes: ['origin'] }
    expect(remoteButtonsFor(unborn, 'main')).toEqual({ fetch: available, pull: available, push: available })
    // Fetch still knows there is nowhere to fetch from.
    expect(remoteButtonsFor({ ...unborn, remotes: [] }, 'main').fetch).toEqual(unavailable('This repository has no remote'))
  })

  it('offers all three, saying nothing, while the branches aren’t known', () => {
    expect(REMOTE_BUTTONS_UNKNOWN).toEqual({ fetch: available, pull: available, push: available })
  })
})

describe('the reasons, which the data sources refuse with too', () => {
  it('are the buttons’ own words', () => {
    expect(NO_REMOTE).toBe('This repository has no remote')
    expect(NO_BRANCH_CHECKED_OUT).toBe('No branch is checked out')
    expect(NO_USUAL_REMOTE).toBe('No remote is called origin, so there is nowhere to push it')
    expect(upstreamDeletedReason('origin/feature')).toBe('origin/feature was deleted')
  })

  it('refuse a fetch only without a remote', () => {
    expect(whyNoFetch([])).toBe(NO_REMOTE)
    expect(whyNoFetch(['origin'])).toBeNull()
  })

  it('refuse a pull for every branch with no branch to pull from', () => {
    expect(whyNoPull('main', { kind: 'no-remote' })).toBe(NO_REMOTE)
    expect(whyNoPull('main', { kind: 'local-only' })).toBe('main is local only, so there is nothing to pull')
    expect(whyNoPull('main', { kind: 'not-tracking', candidate: 'origin/main' })).toBe(
      'main isn’t tracking origin/main, so there is nothing to pull',
    )
    expect(whyNoPull('main', { kind: 'deleted', upstream: 'origin/main', onRemote: true })).toBe('origin/main was deleted')
    expect(whyNoPull('main', { kind: 'usual', upstream: 'origin/main' })).toBeNull()
    expect(whyNoPull('main', { kind: 'other', upstream: 'team/main' })).toBeNull()
  })

  it('refuse a push only where a branch that tracks nothing has no remote to go to', () => {
    expect(whyNoPush({ kind: 'no-remote' }, [])).toBe(NO_REMOTE)
    expect(whyNoPush({ kind: 'local-only' }, ['fork', 'team'])).toBe(NO_USUAL_REMOTE)
    expect(whyNoPush({ kind: 'local-only' }, ['fork'])).toBeNull()
    expect(whyNoPush({ kind: 'not-tracking', candidate: 'origin/main' }, ['origin'])).toBeNull()
    expect(whyNoPush({ kind: 'deleted', upstream: 'origin/main', onRemote: true }, ['origin'])).toBeNull()
    expect(whyNoPush({ kind: 'usual', upstream: 'origin/main' }, ['origin'])).toBeNull()
    expect(whyNoPush({ kind: 'other', upstream: 'team/main' }, ['origin', 'team'])).toBeNull()
  })

  it('add a note to a push only when it does more than send commits', () => {
    expect(pushNote('main', { kind: 'usual', upstream: 'origin/main' }, ['origin'])).toBeNull()
    expect(pushNote('main', { kind: 'other', upstream: 'team/main' }, ['origin', 'team'])).toBeNull()
    expect(pushNote('main', { kind: 'no-remote' }, [])).toBeNull()
    // A deleted local upstream is made again in the same way.
    expect(pushNote('stacked', { kind: 'deleted', upstream: 'feature/local', onRemote: false }, ['origin'])).toBe(
      'Push will create feature/local again',
    )
  })
})
