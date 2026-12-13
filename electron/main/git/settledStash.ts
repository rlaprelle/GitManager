import { mergeTree } from './merge'
import { runGit } from './runGit'

/*
 * Bringing stashed changes back without git ever writing conflict markers into a file.
 *
 * `git stash apply` merges as it writes, and leaves the markers where the merge fails. So the merge is worked out
 * first, in memory, as a branch's is (`merge.ts`): the stash against what is in the index now. If it conflicts,
 * nothing has been touched. If it doesn't, the outcome is made into a stash of its own, whose starting point is what
 * is in the index now. Applying that one leaves git nothing to merge, so it can't conflict, whatever merge machinery
 * the installed git's `stash apply` uses. Everything else is still git's: checking for changes in the way, the
 * untracked files, line endings, what was staged.
 */

/** A stash worked out against a commit's files: the conflicts, or a stash that goes back on them as it is. */
export type SettledStash =
  /** The files it would conflict in; none when git finds a conflict that is in no one file. */
  { kind: 'conflicts'; files: string[] } | { kind: 'settled'; hash: string }

/** Whoever the user is, or isn't yet: nobody sees these commits, and git can't make one without a name. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Git Manager',
  GIT_AUTHOR_EMAIL: 'git-manager@localhost',
  GIT_COMMITTER_NAME: 'Git Manager',
  GIT_COMMITTER_EMAIL: 'git-manager@localhost',
}

/** Works out bringing the stash `hash` back onto what is in the index now. Changes no file, branch or stash. */
export async function settleStash(folder: string, hash: string): Promise<SettledStash> {
  return settleOnto(folder, hash, (await runGit(folder, ['write-tree'])).trim())
}

/**
 * The files the uncommitted changes would conflict in if they were stashed and brought back on `target` (a ref), or
 * null when they'd come back cleanly. Untracked files aren't looked at: they can be in the way, but can't conflict.
 * Null too when git can't stash them (a file added with --intent-to-add): stashing them fails then, and says why.
 */
export async function conflictsCarryingTo(folder: string, target: string): Promise<string[] | null> {
  // A stash of the changes as they are, on no list and with the changes left alone; empty when there are none.
  const stash = (await runGit(folder, ['stash', 'create']).catch(() => '')).trim()
  if (!stash) return null
  const settled = await settleOnto(folder, stash, `${target}^{tree}`)
  return settled.kind === 'conflicts' ? settled.files : null
}

/** `tree` is the files to bring the stash back onto. */
async function settleOnto(folder: string, hash: string, tree: string): Promise<SettledStash> {
  // Made a child of the commit the stash was made on, so that git finds that as what the two sides started from.
  const now = await commitOf(folder, tree, [`${hash}^1`])
  const merged = await mergeTree(folder, now, hash)
  if (!merged.clean) return { kind: 'conflicts', files: [...new Set(merged.stages.map((stage) => stage.path))] }
  const staged = await mergeTree(folder, now, `${hash}^2`)
  // What was staged may conflict though the whole doesn't: it then comes back, not staged.
  const index = await commitOf(folder, staged.clean ? staged.tree : tree, [now])
  const untracked = await runGit(folder, ['rev-parse', '--quiet', '--verify', `${hash}^3^{commit}`], { okExitCodes: [1] })
  return { kind: 'settled', hash: await commitOf(folder, merged.tree, [now, index, ...untracked.split('\n').filter(Boolean)]) }
}

/** A commit on no branch, which git clears away in time. */
async function commitOf(folder: string, tree: string, parents: string[]): Promise<string> {
  const args = ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', 'Stashed changes, worked out by Git Manager']
  return (await runGit(folder, args, { env: IDENTITY })).trim()
}
