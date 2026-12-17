import { type GitFolder } from './host/GitHost'
import { git } from './refs'

// What a remote's fetch refspecs (`remote.<name>.fetch`) say Fetch updates. Git tracks a remote branch only
// when one of them leads to its remote-tracking ref: a clone made with --single-branch or --depth, or one
// whose list of branches was narrowed (`git remote set-branches`), has `refs/remotes/<remote>/x` for a branch
// fetched once some other way, and `git switch --track` then refuses it as "not a branch" (#166).

/** A branch to add to what its remote's Fetch updates, so that a local branch can track it. */
export interface BranchToFetch {
  remote: string
  branch: string
}

/** The line `git remote set-branches --add` adds for a branch: its remote branch, into its remote-tracking ref. */
export function fetchLineOf({ remote, branch }: BranchToFetch): string {
  return `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`
}

/**
 * Whether a fetch refspec leads to `ref`, as git judges it before tracking: its destination is `ref`, or a
 * pattern whose one `*` stands for any text, slashes included. A negative refspec (`^…`) and one with no
 * destination lead nowhere.
 */
export function refspecLeadsTo(refspec: string, ref: string): boolean {
  const colon = refspec.indexOf(':')
  if (refspec.startsWith('^') || colon === -1) return false
  const destination = refspec.slice(colon + 1)
  const star = destination.indexOf('*')
  if (star === -1) return destination === ref
  const before = destination.slice(0, star)
  const after = destination.slice(star + 1)
  return ref.length >= before.length + after.length && ref.startsWith(before) && ref.endsWith(after)
}

/** Whether any remote's fetch refspecs lead to `ref`: git looks at every remote's, not only its own remote's. */
export async function isFetchedInto(folder: GitFolder, remotes: string[], ref: string): Promise<boolean> {
  const refspecs = await Promise.all(remotes.map((remote) => fetchRefspecsOf(folder, remote)))
  return refspecs.flat().some((refspec) => refspecLeadsTo(refspec, ref))
}

/** A remote's `remote.<name>.fetch` lines; none (git exits 1) for a remote that has none. */
async function fetchRefspecsOf(folder: GitFolder, remote: string): Promise<string[]> {
  const listed = await git(folder, ['config', '--null', '--get-all', `remote.${remote}.fetch`], [1])
  return listed.split('\0').filter(Boolean)
}

/**
 * Runs `attempt` with the branch added to what its remote's Fetch updates, and takes the line out again unless
 * the attempt says it was made: a checkout that is refused, fails or is blocked leaves the config as it was.
 * `toFetch` undefined runs it alone.
 */
export async function whileFetching<T>(
  folder: GitFolder,
  toFetch: BranchToFetch | undefined,
  attempt: () => Promise<T>,
  made: (outcome: T) => boolean,
): Promise<T> {
  if (toFetch === undefined) return attempt()
  const key = `remote.${toFetch.remote}.fetch`
  const line = fetchLineOf(toFetch)
  await git(folder, ['config', '--add', key, line])
  const takeOut = () => git(folder, ['config', '--fixed-value', '--unset', key, line])
  let outcome: T
  try {
    outcome = await attempt()
  } catch (error) {
    await takeOut()
    throw error
  }
  if (!made(outcome)) await takeOut()
  return outcome
}
