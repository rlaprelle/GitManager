import type { Branches, LocalBranch, Tracking } from '@/types/git'
import { NO_REMOTE, type Untracked, trackingOf, usualRemoteOf } from './tracking'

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

/** Two operations never use the network in one repository at once: while it is fetched with all the others, these wait. */
export const BEING_FETCHED = 'This repository is being fetched with the others'

export const NO_BRANCH_CHECKED_OUT = 'No branch is checked out'
/** A branch that tracks nothing goes to origin, or to the only remote: with several and no origin, there is no telling which. */
export const NO_USUAL_REMOTE = 'No remote is called origin, so there is nowhere to push it'

/** How a branch whose remote branch has a commit it no longer has gets there: Git Manager can't force push until #76. */
export const FORCE_PUSH_IN_TERMINAL = 'a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal'

/**
 * Push's note for a branch that has diverged from its upstream: the upstream refuses a plain push. After amending a
 * commit it already had, that is expected, and the way on is a force push.
 */
export function divergedPushNote(branch: string, upstream: string): string {
  return `${branch} and ${upstream} have diverged, so a plain push will be refused. If that is from amending a pushed commit, the push needs ${FORCE_PUSH_IN_TERMINAL}`
}

/**
 * Why pushing a branch that had diverged from its upstream failed: what the note above foretold. Pulling is the way
 * on only when the upstream has commits of its own: after an amend it would merge the replaced commit back in.
 */
export function divergedPushRefusal(branch: string, upstream: string): string {
  return `${branch} and ${upstream} have diverged, so the push was refused. If that is from amending a pushed commit, the push needs ${FORCE_PUSH_IN_TERMINAL}; otherwise pull ${upstream}’s commits first, then push again.`
}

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

/**
 * Push for a branch. It is unavailable only when a branch that tracks nothing has no remote to go to;
 * otherwise its note is what the push will do beyond sending commits (make a branch on the remote, or
 * start tracking one), or why a plain push will be refused (the branch has diverged), and there is none
 * for an ordinary push to the branch it tracks.
 */
function pushButton(local: LocalBranch, tracking: Tracking, remotes: string[]): ButtonState {
  const branch = local.name
  switch (tracking.kind) {
    case 'no-remote':
      return unavailable(NO_REMOTE)
    case 'local-only': {
      const remote = usualRemoteOf(remotes)
      return remote === null ? unavailable(NO_USUAL_REMOTE) : availableTo(`Push will create ${remote}/${branch} and track it`)
    }
    case 'not-tracking':
      return availableTo(`Push will send ${branch} to ${tracking.candidate} and track it`)
    case 'deleted':
      return availableTo(`Push will create ${tracking.upstream} again`)
    case 'usual':
    case 'other':
      return local.ahead > 0 && local.behind > 0 ? availableTo(divergedPushNote(branch, tracking.upstream)) : AVAILABLE
  }
}

/**
 * The three buttons for a repository with these branches and remotes, and this branch checked out
 * (null for a detached HEAD).
 */
export function remoteButtonsFor(branches: Branches, currentBranch: string | null): RemoteButtons {
  const fetch = unless(whyNoFetch(branches.remotes))
  if (currentBranch === null) {
    return { fetch, pull: unavailable(NO_BRANCH_CHECKED_OUT), push: unavailable(NO_BRANCH_CHECKED_OUT) }
  }
  const local = branches.local.find((candidate) => candidate.name === currentBranch)
  if (!local) return { fetch, ...forUnlistedBranch(branches) }
  const tracking = trackingOf(local, branches)
  return {
    fetch,
    pull: unless(whyNoPull(local.name, tracking)),
    push: pushButton(local, tracking, branches.remotes),
  }
}

/** The three buttons of a repository being fetched with all the others; one that can't work anyway keeps its own reason. */
export function whileBeingFetched({ fetch, pull, push }: RemoteButtons): RemoteButtons {
  const held = (button: ButtonState) => (button.available ? unavailable(BEING_FETCHED) : button)
  return { fetch: held(fetch), pull: held(pull), push: held(push) }
}

/**
 * Pull and Push for a checked-out branch the lists don't have: one with no commits yet, or one the lists
 * haven't caught up with. Nothing is known of what it tracks, so nothing is said, and the data source
 * answers as it always did. The exception is a repository with no remote and no branch listed at all (a
 * new one, before its first commit): there is nothing it could be pulled from or pushed to, a local
 * branch included, so both say what Fetch says.
 */
function forUnlistedBranch(branches: Branches): Pick<RemoteButtons, 'pull' | 'push'> {
  const nowhereToGo = branches.remotes.length === 0 && branches.local.length === 0
  const state = nowhereToGo ? unavailable(NO_REMOTE) : AVAILABLE
  return { pull: state, push: state }
}

/** Available unless there is a reason not to be. */
function unless(reason: string | null): ButtonState {
  return reason === null ? AVAILABLE : unavailable(reason)
}

function unavailable(reason: string): ButtonState {
  return { available: false, note: reason }
}

/** Available, and pressing it does more than the usual: `effect` says what. */
function availableTo(effect: string): ButtonState {
  return { available: true, note: effect }
}
