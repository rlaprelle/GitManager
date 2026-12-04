import type { BranchLists, CheckoutTarget } from '@/types/git'
import { pluralize } from './format'
import { splitRemoteBranch } from './refs'

/** What a successful checkout tells the user; both data sources word it the same way. */
export function switchedMessage(branch: string, changesCarried: number, tracking?: string): string {
  const switched = tracking ? `Switched to a new branch ${branch}, tracking ${tracking}` : `Switched to ${branch}`
  if (changesCarried === 0) return switched
  const changes = pluralize(changesCarried, 'uncommitted change', 'uncommitted changes')
  return `${switched}; ${changes} came along`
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
 * ('origin/feature/x' → 'feature/x'). Remote names may contain '/', so the longest match wins.
 * Null when no listed remote owns the branch.
 */
export function localNameOf(remoteBranch: string, remotes: string[]): string | null {
  const owner = remotes
    .filter((remote) => remoteBranch.startsWith(`${remote}/`) && remoteBranch.length > remote.length + 1)
    .sort((a, b) => b.length - a.length)[0]
  return owner === undefined ? null : remoteBranch.slice(owner.length + 1)
}

/** The branch a checkout ends on, by the same first-segment rule as remotesToCheckOut. */
export function destinationOf(target: CheckoutTarget): string {
  return 'local' in target ? target.local : (withoutRemote(target.remote) ?? target.remote)
}

/**
 * The remote branches the sidebar offers to check out: those with no local branch of their
 * name. This only decides which buttons show, and the data source checks the target properly.
 */
export function remotesToCheckOut({ local, remote }: BranchLists): string[] {
  const localNames = new Set(local.map((branch) => branch.name))
  return remote
    .map((branch) => branch.name)
    .filter((name) => {
      const localName = withoutRemote(name)
      return localName !== null && !localNames.has(localName)
    })
}

function withoutRemote(remoteBranch: string): string | null {
  return splitRemoteBranch(remoteBranch)?.branch ?? null
}
