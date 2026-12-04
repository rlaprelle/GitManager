import type { BranchStart, BranchLists } from '@/types/git'
import { localNameOf } from './checkout'
import { pluralize, shortHash } from './format'
import { splitRemoteBranch } from './refs'

/** One of git's rules for a branch name (`git check-ref-format --branch`), and how to say it's broken. */
interface NameRule {
  breaks: (name: string) => boolean
  reason: string
}

const NAME_RULES: NameRule[] = [
  { breaks: (name) => /[\u0000- \u007f]/.test(name), reason: 'no spaces or control characters' },
  { breaks: (name) => /[~^:?*[\\]/.test(name), reason: 'none of ~ ^ : ? * [ \\' },
  { breaks: (name) => name.startsWith('-'), reason: 'it can’t start with -' },
  { breaks: (name) => name === 'HEAD' || name === '@', reason: 'git keeps that name for itself' },
  { breaks: (name) => name.includes('..'), reason: 'no .. anywhere' },
  { breaks: (name) => name.includes('@{'), reason: 'no @{ anywhere' },
  { breaks: (name) => /^\/|\/$|\/\//.test(name), reason: 'no / at either end, or two in a row' },
  { breaks: (name) => /(^|\/)\./.test(name), reason: 'no part of it may start with .' },
  { breaks: (name) => /\.lock(\/|$)/.test(name), reason: 'no part of it may end with .lock' },
  { breaks: (name) => name.endsWith('.'), reason: 'it can’t end with .' },
]

/**
 * Branches are files on Windows, whose names ignore case: 'Feature' and 'feature' would be the same
 * branch there, so they count as the same name everywhere.
 */
function sameName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** Git keeps 'a/b' as file b in folder a, so a branch 'a' and a branch 'a/b' can't both exist. */
function nestsWith(name: string, existing: string): boolean {
  const [lower, other] = [name.toLowerCase(), existing.toLowerCase()]
  return lower.startsWith(`${other}/`) || other.startsWith(`${lower}/`)
}

/**
 * Why a new branch can't have this name, or null if it can. Both data sources check with this before
 * git runs, and the New branch dialog shows it as the user types. Besides git's own rules, a name is
 * refused when a local branch has it; when a remote branch has it whole ('origin/main'), since a local
 * branch of that name would be taken for the remote one (the branch list, labels, and merging an
 * upstream all go by name); and when a remote branch has it after its remote ('origin/feature/x' for
 * 'feature/x'): Push would publish a local twin that doesn't track the remote branch onto it (or be
 * refused), and Checkout on the remote branch is the way to work on it. A data source passes `remotes`,
 * the remotes' real names, since one may hold a slash ('team/sub'); the dialog, which is told only the
 * branches, leaves it out and takes the first segment, as elsewhere in the UI (`splitRemoteBranch`).
 */
export function branchNameProblem(name: string, branches: BranchLists, remotes?: string[]): string | null {
  if (name === '') return 'Enter a name for the branch'
  const broken = NAME_RULES.find((rule) => rule.breaks(name))
  if (broken) return `"${name}" can’t be a branch name: ${broken.reason}`
  const local = branches.local.find((branch) => sameName(branch.name, name))
  if (local) return `A local branch ${local.name} already exists`
  const shadowed = branches.remote.find((branch) => sameName(branch.name, name))
  if (shadowed) return `${shadowed.name} is a remote branch: a local branch of that name would be taken for it`
  const remote = branches.remote.find((branch) => sameName(nameOnRemote(branch.name, remotes) ?? '', name))
  if (remote) return `${remote.name} already exists: check it out to work on it`
  const nesting = branches.local.find((branch) => nestsWith(name, branch.name))
  if (nesting) return `${name} can’t exist alongside ${nesting.name}: git keeps branches as files, and one would be a folder`
  return null
}

/** A remote branch's name on its remote, or null when it has none (or, with `remotes` given, no remote has it). */
function nameOnRemote(remoteBranch: string, remotes: string[] | undefined): string | null {
  return remotes ? localNameOf(remoteBranch, remotes) : (splitRemoteBranch(remoteBranch)?.branch ?? null)
}

/** How the user knows a start: the branch's name, or the commit's short hash. */
export function startLabel(start: BranchStart): string {
  return start.kind === 'commit' ? shortHash(start.hash) : start.name
}

/** What creating a branch tells the user; both data sources word it the same way. */
export function createdBranchMessage(name: string, start: BranchStart, switched: boolean, changesCarried = 0): string {
  const from = startLabel(start)
  if (!switched) return `Created ${name} from ${from}`
  const created = `Switched to a new branch ${name}, from ${from}`
  if (changesCarried === 0) return created
  return `${created}; ${pluralize(changesCarried, 'uncommitted change', 'uncommitted changes')} came along`
}
