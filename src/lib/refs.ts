/**
 * A remote branch's remote and branch ('origin/feature/x' → origin, feature/x), by the repository's
 * remotes. A remote's name may hold a slash ('team/sub'), so the longest remote the name starts with
 * owns it ('team/sub/feature' → team/sub, feature). Null when no listed remote owns the branch, or
 * nothing follows the remote.
 */
export function splitRemoteBranch(remoteBranch: string, remotes: string[]): { remote: string; branch: string } | null {
  const owner = remotes
    .filter((remote) => remoteBranch.startsWith(`${remote}/`) && remoteBranch.length > remote.length + 1)
    .sort((a, b) => b.length - a.length)[0]
  return owner === undefined ? null : { remote: owner, branch: remoteBranch.slice(owner.length + 1) }
}

/** The remotes the branches come from, each once, in the order the list shows them. */
export function remoteNamesOf(remoteBranches: { name: string }[], remotes: string[]): string[] {
  const owners = remoteBranches.map((branch) => splitRemoteBranch(branch.name, remotes)?.remote)
  return [...new Set(owners.filter((remote) => remote !== undefined))]
}

export type RefKind = 'head' | 'remote' | 'local'

/**
 * How a commit's branch label is shown. A label is remote when the branch list has it as a
 * remote branch: by name, since a local branch may contain a slash and a remote needn't be origin.
 */
export function refKind(label: string, currentBranch: string, remoteBranchNames: string[]): RefKind {
  if (label === currentBranch) return 'head'
  return remoteBranchNames.includes(label) ? 'remote' : 'local'
}
