import { shortHash } from './format'

// Wording for deleting a branch, shared by both data sources, so the browser and the desktop app say the same.

/** Names the old tip, as git does: the commits can be found again by it, from the command line. */
export function deletedMessage(branch: string, tipHash: string): string {
  return `Deleted ${branch} (was ${shortHash(tipHash)})`
}

/**
 * The branch moved between being read and being deleted, so the tip that went isn't the one the user was
 * asked about: both are named, the real one first, since it is the one the commits can be found by.
 */
export function deletedAfterMoveMessage(branch: string, deletedTip: string, previewedTip: string): string {
  return `${deletedMessage(branch, deletedTip)}; it had moved from ${shortHash(previewedTip)} since you asked`
}

export function checkedOutRefusal(branch: string): string {
  return `${branch} is checked out: check out another branch to delete it`
}

export function defaultBranchRefusal(remoteBranch: string): string {
  return `${remoteBranch} is its remote’s default branch, which can’t be deleted here`
}

/** The branch isn't where the preview saw it, so what the user agreed to no longer holds. */
export function movedSincePreview(branch: string): string {
  return `${branch} has moved since you asked to delete it. Try again.`
}

/** The server's branch isn't where the last fetch saw it: it may have commits nobody here has looked at. */
export function movedOnRemote(remoteBranch: string): string {
  return `${remoteBranch} has changed on the remote since the last fetch. Fetch, then try again.`
}

/** A branch that should have gone with one that has: what is done can't be undone, so it is said too. */
export function halfDeleted(branch: string, reason: string, done: string): string {
  return `couldn’t delete ${branch}: ${reason.replace(/[.]$/, '')}. Already done: ${done}`
}
