import { describe, expect, it } from 'vitest'
import type { Branches, LocalBranch, TrackedBranch } from '@/types/git'
import {
  BEING_FETCHED,
  NO_BRANCH_CHECKED_OUT,
  NO_USUAL_REMOTE,
  REMOTE_BUTTONS_UNKNOWN,
  divergedPushNote,
  divergedPushRefusal,
  remoteButtonsFor,
  upstreamDeletedReason,
  whyNoFetch,
  whileBeingFetched,
  whyNoPull,
} from '../remoteButtons'
import { NO_REMOTE } from '../tracking'

const onRemote = (name: string, gone = false): TrackedBranch => ({ name, kind: 'remote', gone })
const local = (name: string, upstream: TrackedBranch | null): LocalBranch => ({ name, ahead: 0, behind: 0, tipHash: 'a1', upstream })

/** A repository with one local branch, these remote branches and these remotes. */
function repository(branch: LocalBranch, remoteBranches: string[], remotes: string[]): Branches {
  return { local: [branch], remote: remoteBranches.map((name) => ({ name, tipHash: 'b2' })), remotes }
}

const available = { available: true, note: null }
const unavailable = (note: string) => ({ available: false, note })

describe('divergedPushRefusal', () => {
  it('says what Push’s note foretold, and pulls only for commits of the upstream’s own', () => {
    expect(divergedPushRefusal('main', 'team/main')).toBe(
      'main and team/main have diverged, so the push was refused. If that is from amending a pushed commit, the push needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal; otherwise pull team/main’s commits first, then push again.',
    )
  })
})

describe('remoteButtonsFor', () => {
  it('keeps Push available for a branch that has diverged from its upstream, saying a plain push will be refused and why', () => {
    const diverged = { ...local('main', onRemote('origin/main')), ahead: 1, behind: 1 }
    const buttons = remoteButtonsFor(repository(diverged, ['origin/main'], ['origin']), 'main')
    expect(buttons.push).toEqual({ available: true, note: divergedPushNote('main', 'origin/main') })
    expect(buttons.push.note).toBe(
      'main and origin/main have diverged, so a plain push will be refused. If that is from amending a pushed commit, the push needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal',
    )
    const elsewhere = { ...local('main', onRemote('team/main')), ahead: 2, behind: 3 }
    expect(remoteButtonsFor(repository(elsewhere, ['team/main'], ['origin', 'team']), 'main').push.note).toBe(divergedPushNote('main', 'team/main'))
    // Only ahead, or only behind, is not diverged: nothing to add.
    for (const counts of [{ ahead: 1, behind: 0 }, { ahead: 0, behind: 1 }]) {
      expect(remoteButtonsFor(repository({ ...diverged, ...counts }, ['origin/main'], ['origin']), 'main').push).toEqual(available)
    }
  })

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

  it('says the same of a branch whose upstream was a local branch: Push makes that again too', () => {
    const stacked = repository(local('stacked', { name: 'base', kind: 'local', gone: true }), ['origin/main'], ['origin'])
    expect(remoteButtonsFor(stacked, 'stacked')).toEqual({
      fetch: available,
      pull: unavailable('base was deleted'),
      push: { available: true, note: 'Push will create base again' },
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
    // Other branches are listed: this one may track one of them, for all the lists say.
    const behindTheLists: Branches = { local: [local('main', null)], remote: [], remotes: [] }
    expect(remoteButtonsFor(behindTheLists, 'topic')).toEqual({
      fetch: unavailable('This repository has no remote'),
      pull: available,
      push: available,
    })
  })

  it('holds all three back in a new repository with no remote, before its first commit', () => {
    const noRemote = unavailable('This repository has no remote')
    const created: Branches = { local: [], remote: [], remotes: [] }
    expect(remoteButtonsFor(created, 'main')).toEqual({ fetch: noRemote, pull: noRemote, push: noRemote })
  })

  it('offers all three, saying nothing, while the branches aren’t known', () => {
    expect(REMOTE_BUTTONS_UNKNOWN).toEqual({ fetch: available, pull: available, push: available })
  })
})

describe('while the repository is fetched with all the others', () => {
  it('holds back every button that could be used, and leaves the others their own reasons', () => {
    const held = { available: false, note: BEING_FETCHED }
    expect(whileBeingFetched(REMOTE_BUTTONS_UNKNOWN)).toEqual({ fetch: held, pull: held, push: held })
    const detached = remoteButtonsFor(repository(local('main', onRemote('origin/main')), ['origin/main'], ['origin']), null)
    expect(whileBeingFetched(detached)).toEqual({ ...detached, fetch: held })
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
})
