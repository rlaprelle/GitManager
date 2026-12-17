import type { BranchLists } from '../../../src/types/git'
import { BRANCH_FORMAT, BRANCH_REFS, UPSTREAM_FORMAT, type Upstream, branchNamedBy, localBranchRef, parseBranches, parseUpstream } from './parse'
import { type GitFolder, runGitIn } from './host/GitHost'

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
