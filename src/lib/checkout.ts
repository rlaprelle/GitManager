import type { Branches, CheckoutTarget } from '@/types/git'
import { pluralize } from './format'
import { pulledMessage } from './remoteOperations'
import { splitRemoteBranch } from './refs'
import { shortFileList } from './stash'

/** What a successful checkout tells the user; both data sources word it the same way. */
export function switchedMessage(branch: string, changesCarried: number, tracking?: string): string {
  const switched = switchLead(branch, tracking)
  if (changesCarried === 0) return switched
  const changes = pluralize(changesCarried, 'uncommitted change', 'uncommitted changes')
  return `${switched}; ${changes} came along`
}

function switchLead(branch: string, tracking?: string): string {
  return tracking ? `Switched to a new branch ${branch}, tracking ${tracking}` : `Switched to ${branch}`
}

export function autoStashMessage(action: 'switching' | 'pulling' | 'merging', target: string): string {
  if (action === 'switching') return `Auto-stash before switching to ${target}`
  if (action === 'pulling') return `Auto-stash before pulling ${target}`
  return `Auto-stash before merging ${target}`
}

export function switchedKeepingStashMessage(branch: string, tracking?: string): string {
  return `${switchLead(branch, tracking)}; your changes were left in a stash`
}

export function switchedCarryingStashMessage(branch: string, tracking?: string): string {
  return `${switchLead(branch, tracking)} and brought your stashed changes back`
}

export function switchedStashConflictMessage(branch: string, conflicts: string[], tracking?: string): string {
  return `${switchLead(branch, tracking)}, but bringing your stashed changes back had conflicts in ${shortFileList(conflicts)}. The stash was kept.`
}

export function pulledKeepingStashMessage(pulled: number, upstream: string): string {
  return `${pulledMessage(pulled, upstream)}; your changes were left in a stash`
}

export function pulledCarryingStashMessage(pulled: number, upstream: string): string {
  return `${pulledMessage(pulled, upstream)} and brought your stashed changes back`
}

export function pulledStashConflictMessage(pulled: number, upstream: string, conflicts: string[]): string {
  return `${pulledMessage(pulled, upstream)}, but bringing your stashed changes back had conflicts in ${shortFileList(conflicts)}. The stash was kept.`
}

/** Pull couldn't fast-forward because uncommitted changes are in the way, after the user opened another repository. */
export function blockedElsewhereMessage(repoName: string, blocked: string): string {
  return `${blocked}. Open ${repoName} and press Pull again to stash them.`
}

/**
 * A switch's message, with what the repository's post-checkout hook said when that hook failed. Git reports
 * such a switch as failed although it was made, so it is told as done, with the hook's complaint beside it.
 * `complaint` is null when no hook failed, and empty when one failed without a word.
 */
export function withHookFailure(message: string, complaint: string | null): string {
  if (complaint === null) return message
  const failed = `${message}; the repository’s post-checkout hook failed`
  return complaint === '' ? failed : `${failed}: ${complaint}`
}

/**
 * The local branch a remote branch checks out as: its name without the remote's
 * ('origin/feature/x' → 'feature/x'). Remote names may contain '/', so the longest match wins
 * (`splitRemoteBranch`). Null when no listed remote owns the branch.
 */
export function localNameOf(remoteBranch: string, remotes: string[]): string | null {
  return splitRemoteBranch(remoteBranch, remotes)?.branch ?? null
}

/**
 * The branch a checkout ends on: a local target's name, or the local branch a remote one checks out as.
 * A remote branch no listed remote owns keeps its whole name (the data source refuses it anyway).
 */
export function destinationOf(target: CheckoutTarget, remotes: string[]): string {
  return 'local' in target ? target.local : (localNameOf(target.remote, remotes) ?? target.remote)
}

/**
 * The remote branches the sidebar offers to check out: those with no local branch of the name they
 * would check out as. This only decides which buttons show, and the data source checks the target properly.
 */
export function remotesToCheckOut({ local, remote, remotes }: Branches): string[] {
  const localNames = new Set(local.map((branch) => branch.name))
  return remote
    .map((branch) => branch.name)
    .filter((name) => {
      const localName = localNameOf(name, remotes)
      return localName !== null && !localNames.has(localName)
    })
}
