import type { BranchLists, BranchSync } from '../../../src/types/git'
import { ownNameOnUsualRemote, syncOf } from '../../../src/lib/tracking'
import { BRANCH_FORMAT, BRANCH_REFS, REMOTE_BRANCH_PREFIX, UPSTREAM_FORMAT, type Upstream, branchNamedBy, localBranchRef, parseBranches, parseUpstream } from './parse'
import { type GitFolder, runGitIn } from './host/GitHost'
import type { SummaryStatus } from './workingTree'

// What several parts read of a repository's refs: its branches, remotes and upstreams, and counts of commits.

export function git(folder: GitFolder, args: string[], okExitCodes?: number[]): Promise<string> {
  return runGitIn(folder, args, { okExitCodes })
}

/** The checked-out branch, or null when HEAD is detached (a commit is checked out directly). */
export async function checkedOutBranch(folder: GitFolder): Promise<string | null> {
  return branchNamedBy(await git(folder, ['symbolic-ref', '--quiet', 'HEAD'], [1]))
}

export async function hasCommits(folder: GitFolder): Promise<boolean> {
  const head = await git(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], [1])
  return head.trim() !== ''
}

export async function remotesOf(folder: GitFolder): Promise<string[]> {
  return (await git(folder, ['remote'])).split('\n').map((line) => line.trim()).filter(Boolean)
}

/** The upstream of a branch git listed (so its name is safe in a ref pattern). */
export async function upstreamOf(folder: GitFolder, branch: string): Promise<Upstream | null> {
  return parseUpstream(await git(folder, ['for-each-ref', `--format=${UPSTREAM_FORMAT}`, localBranchRef(branch)]), branch)
}

/** How many commits `rev-list --count` finds in `range`, leaving out those `exclude` reaches. */
export async function commitCount(folder: GitFolder, range: string, ...exclude: string[]): Promise<number> {
  const args = exclude.length > 0 ? [range, '--not', ...exclude] : [range]
  return Number((await git(folder, ['rev-list', '--count', ...args])).trim())
}

export function hasBranchNamed(branches: { name: string }[], name: string): boolean {
  return branches.some((branch) => branch.name === name)
}

/** The repository's local and remote branches, as `for-each-ref` lists them. */
export async function branchesAt(folder: GitFolder): Promise<BranchLists> {
  return parseBranches(await git(folder, ['for-each-ref', `--format=${BRANCH_FORMAT}`, ...BRANCH_REFS]))
}

/**
 * How the checked-out branch stands with the remotes, as the branch list would say it (`syncOf`). A branch on its usual
 * upstream, as most are, is told from `status` alone; any other takes a look at the refs, the same way the branch list is
 * read, at two branches instead of all of them.
 */
export async function checkedOutSync(folder: GitFolder, status: SummaryStatus, remotes: string[]): Promise<BranchSync | null> {
  const { branch, hasCommit, upstream, counts } = status
  const nothingTracked = upstream === null && remotes.length === 0
  if (branch === null || !hasCommit || nothingTracked) return syncOf(null, { local: [], remote: [], remotes })
  const ownName = ownNameOnUsualRemote(branch, remotes)
  // Wrong only for a branch that tracks a *local* branch called 'origin/<its name>', until the repository is opened.
  if (counts && upstream !== null && upstream === ownName) return { tracking: { kind: 'usual', upstream }, ...counts }
  const refs = [localBranchRef(branch), ...(ownName === null ? [] : [`${REMOTE_BRANCH_PREFIX}${ownName}`])]
  const listed = parseBranches(await git(folder, ['for-each-ref', `--format=${BRANCH_FORMAT}`, ...refs]))
  return syncOf(branch, { ...listed, remotes })
}
