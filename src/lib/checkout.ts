import type { BlockedChanges, Branches, CheckoutTarget } from '@/types/git'
import { pluralize } from './format'
import { fileList } from './overwrite'
import { splitRemoteBranch } from './refs'

/** The remote branch a checkout's new local branch tracks. */
export interface NewTracking {
  remoteBranch: string
  /**
   * Its remote's Fetch didn't update it, so the checkout added it to what Fetch updates (real git only: a
   * clone that fetches only some branches, #166). It may be out of date until the next fetch.
   */
  addedToFetch: boolean
}

/** What a successful checkout tells the user; both data sources word it the same way. */
export function switchedMessage(branch: string, changesCarried: number, tracking?: NewTracking): string {
  const switched = tracking ? `Switched to a new branch ${branch}, tracking ${trackingNote(tracking)}` : `Switched to ${branch}`
  if (changesCarried === 0) return switched
  const changes = pluralize(changesCarried, 'uncommitted change', 'uncommitted changes')
  return `${switched}; ${changes} came along`
}

/** In brackets, so that whatever follows the message (changes carried, a stash brought back) still reads. */
function trackingNote({ remoteBranch, addedToFetch }: NewTracking): string {
  return addedToFetch ? `${remoteBranch} (now added to what Fetch updates, so it may be out of date until you fetch)` : remoteBranch
}

/** The message of the stash the app makes to let something go ahead, so that it is known in the list afterwards. */
export function autoStashMessage(action: 'switching' | 'pulling' | 'merging', target: string): string {
  if (action === 'switching') return `Auto-stash before switching to ${target}`
  if (action === 'pulling') return `Auto-stash before pulling ${target}`
  return `Auto-stash before merging ${target}`
}

/** A pull couldn't go ahead because of these files, and the user has opened another repository since. */
export function blockedElsewhereMessage(repoName: string, { changed, untracked }: BlockedChanges): string {
  const inTheWay = [
    ...(changed.length > 0 ? [`your changes to ${fileList(changed)}`] : []),
    ...(untracked.length > 0 ? [`your untracked ${fileList(untracked)}`] : []),
  ].join(' and ')
  return `Pull didn’t go ahead: it would overwrite ${inTheWay}. Open ${repoName} and press Pull again to stash them.`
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
