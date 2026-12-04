import type { Branches } from '@/types/git'
import { type Tracking, type Untracked, trackingOf, usualRemoteOf } from './tracking'

// Whether Fetch, Pull and Push can work in a repository, and why not when one can't. The header's
// buttons say it before they are pressed, and both data sources refuse in the same words, so what a
// button says and what the operation would have answered can't differ.

/**
 * One of the header's buttons: whether it can be used, and what it says on hover and to a screen reader.
 * An unavailable button's note is why. An available one's is what pressing it will do that isn't the usual
 * thing ("Push will create origin/feature and track it"), or null when there is nothing to add.
 */
export type ButtonState = { available: true; note: string | null } | { available: false; note: string }

export interface RemoteButtons {
  fetch: ButtonState
  pull: ButtonState
  push: ButtonState
}

const AVAILABLE: ButtonState = { available: true, note: null }

/** What the buttons are before the branches are known: as usable as they ever were, saying nothing. */
export const REMOTE_BUTTONS_UNKNOWN: RemoteButtons = { fetch: AVAILABLE, pull: AVAILABLE, push: AVAILABLE }

export const NO_REMOTE = 'This repository has no remote'
export const NO_BRANCH_CHECKED_OUT = 'No branch is checked out'
/** A branch that tracks nothing goes to origin, or to the only remote: with several and no origin, there is no telling which. */
export const NO_USUAL_REMOTE = 'No remote is called origin, so there is nowhere to push it'

/** What is said of a branch whose upstream has gone, wherever Pull is refused for it. */
export function upstreamDeletedReason(upstream: string): string {
  return `${upstream} was deleted`
}

/** Why Fetch can't run, or null when it can. */
export function whyNoFetch(remotes: string[]): string | null {
  return remotes.length === 0 ? NO_REMOTE : null
}

/** Why the branch can't be pulled, or null when it can: there must be a branch for commits to come from. */
export function whyNoPull(branch: string, tracking: Tracking): string | null {
  switch (tracking.kind) {
    case 'usual':
    case 'other':
      return null
    case 'deleted':
      return upstreamDeletedReason(tracking.upstream)
    default:
      return nothingToPull(branch, tracking)
  }
}

/** Why a branch that tracks nothing can't be pulled. */
export function nothingToPull(branch: string, untracked: Untracked): string {
  switch (untracked.kind) {
    case 'no-remote':
      return NO_REMOTE
    case 'local-only':
      return `${branch} is local only, so there is nothing to pull`
    case 'not-tracking':
      return `${branch} isn’t tracking ${untracked.candidate}, so there is nothing to pull`
  }
}

/** Why the branch can't be pushed, or null when it can. A branch that tracks nothing needs a remote to go to. */
export function whyNoPush(tracking: Tracking, remotes: string[]): string | null {
  switch (tracking.kind) {
    case 'no-remote':
      return NO_REMOTE
    case 'local-only':
      return usualRemoteOf(remotes) === null ? NO_USUAL_REMOTE : null
    case 'not-tracking':
    case 'deleted':
    case 'usual':
    case 'other':
      return null
  }
}

/**
 * What a push that can run will do beyond sending commits: make a branch on the remote, or start
 * tracking one. Null for an ordinary push to the branch it tracks.
 */
export function pushNote(branch: string, tracking: Tracking, remotes: string[]): string | null {
  switch (tracking.kind) {
    case 'local-only':
      return `Push will create ${usualRemoteOf(remotes)}/${branch} and track it`
    case 'not-tracking':
      return `Push will send ${branch} to ${tracking.candidate} and track it`
    case 'deleted':
      return `Push will create ${tracking.upstream} again`
    case 'no-remote':
    case 'usual':
    case 'other':
      return null
  }
}

/**
 * The three buttons for a repository with these branches and remotes, and this branch checked out
 * (null for a detached HEAD).
 */
export function remoteButtonsFor(branches: Branches, currentBranch: string | null): RemoteButtons {
  const fetch = unless(whyNoFetch(branches.remotes))
  if (currentBranch === null) {
    return { fetch, pull: unless(NO_BRANCH_CHECKED_OUT), push: unless(NO_BRANCH_CHECKED_OUT) }
  }
  const local = branches.local.find((candidate) => candidate.name === currentBranch)
  // A branch with no commits yet isn't listed, and nor is one the lists haven't caught up with: nothing
  // is known of it, so nothing is said, and the data source answers as it always did.
  if (!local) return { fetch, pull: AVAILABLE, push: AVAILABLE }
  const tracking = trackingOf(local, branches)
  const pushRefusal = whyNoPush(tracking, branches.remotes)
  return {
    fetch,
    pull: unless(whyNoPull(local.name, tracking)),
    push: pushRefusal === null ? { available: true, note: pushNote(local.name, tracking, branches.remotes) } : unless(pushRefusal),
  }
}

/** Available unless there is a reason not to be. */
function unless(reason: string | null): ButtonState {
  return reason === null ? AVAILABLE : { available: false, note: reason }
}
