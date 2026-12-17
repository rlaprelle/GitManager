import { NOTHING_IN_QUESTION } from '../../../src/lib/stash'
import type { ConflictFile, MergeResolution, StashReturn } from '../../../src/types/git'
import { conflictFiles, sortConflicts, treeWithFilesFrom, treeWithResolutions } from './conflicts'
import { type MergedTree, mergeTree } from './merge'
import { unsurePlacesIn, untrackedLeftBehind } from './unsurePlaces'
import { type GitFolder, runGitIn } from './host/GitHost'

/*
 * Bringing stashed changes back without git ever writing conflict markers into a file.
 *
 * `git stash apply` merges as it writes, and leaves the markers where the merge fails. So the merge is worked out
 * first, in memory, as a branch's is (`merge.ts`): the stash against what is in the index now. Where it conflicts the
 * user settles the text in the app, with nothing touched meanwhile. The outcome is then made into a stash of its own,
 * whose starting point is what is in the index now. Applying that one leaves git nothing to merge, so it can't
 * conflict, whatever merge machinery the installed git's `stash apply` uses. Everything else is still git's: checking
 * for changes in the way, the untracked files, line endings, what was staged.
 */

/** A stash merged onto a commit's files, in memory. */
export interface StashPlan {
  /** Those files' tree, and the commit that stands for it: a child of the one the stash was made on. */
  onto: string
  now: string
  merged: MergedTree
  comesTo: StashReturn
}

/** Whoever the user is, or isn't yet: nobody sees these commits, and git can't make one without a name. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Git Manager',
  GIT_AUTHOR_EMAIL: 'git-manager@localhost',
  GIT_COMMITTER_NAME: 'Git Manager',
  GIT_COMMITTER_EMAIL: 'git-manager@localhost',
}

/** A stash that goes back as it is. */
export interface SettledStash {
  hash: string
  /**
   * Nothing of it is to be staged, so the index goes back to what it was: git stages the files a stash adds even when
   * it isn't asked to bring back what was staged.
   */
  nothingStaged: boolean
}

/**
 * Works out bringing the stash `hash`, with these `untracked` files, back onto what is in the index now. Changes no
 * file, branch or stash.
 */
export async function planStash(folder: GitFolder, hash: string, untracked: string[]): Promise<StashPlan> {
  return planOnto(folder, hash, (await runGitIn(folder, ['write-tree'])).trim(), untracked)
}

/** The three versions of each file of the plan that the user can resolve. */
export async function stashConflictFiles(folder: GitFolder, { merged, comesTo }: StashPlan): Promise<ConflictFile[]> {
  return conflictFiles(folder, merged.stages, comesTo.conflicts)
}

/**
 * The planned stash as one that goes back as it is, with the user's text where it conflicted: rejects unless there is
 * exactly one resolution per conflict. Changes no file, branch or stash.
 */
export async function settleStash(folder: GitFolder, hash: string, plan: StashPlan, resolutions: MergeResolution[]): Promise<SettledStash> {
  const { onto, now, merged, comesTo } = plan
  const tree = await treeWithResolutions(folder, merged.tree, merged.stages, comesTo.conflicts, resolutions)
  const staged = await stagedTree(folder, hash, plan)
  const index = await commitOf(folder, staged ?? onto, [now])
  const untracked = await runGitIn(folder, ['rev-parse', '--quiet', '--verify', `${hash}^3^{commit}`], { okExitCodes: [1] })
  return { hash: await commitOf(folder, tree, [now, index, ...untracked.split('\n').filter(Boolean)]), nothingStaged: staged === null }
}

/**
 * What of the stash comes back staged: all that was, except the files that conflict, which come back with nothing of
 * theirs staged. What the user settled on may be neither side, so staging it is theirs to do. When such a file was
 * moved by the stash, leaving it out would stage half a move, so nothing is staged then: null.
 */
async function stagedTree(folder: GitFolder, hash: string, { onto, now, comesTo }: StashPlan): Promise<string | null> {
  const staged = await mergeTree(folder, now, `${hash}^2`)
  const { conflicts, unresolvable } = await sortConflicts(folder, staged)
  const left = [...new Set([...comesTo.conflicts, ...conflicts, ...unresolvable])]
  return treeWithFilesFrom(folder, staged.tree, onto, left)
}

/**
 * What the uncommitted changes would come to if they were stashed and brought back on `target` (a ref). Untracked
 * files can't conflict, and whether they are in the way isn't looked at. Nothing is in question when git can't stash
 * them (a file added with --intent-to-add): stashing them fails then, and says why.
 */
export async function carryingTo(folder: GitFolder, target: string): Promise<StashReturn> {
  // A stash of the changes as they are, on no list and with the changes left alone; empty when there are none.
  const stash = (await runGitIn(folder, ['stash', 'create']).catch(() => '')).trim()
  if (!stash) return NOTHING_IN_QUESTION
  const untracked = await runGitIn(folder, ['ls-files', '--others', '--exclude-standard', '-z'])
  return (await planOnto(folder, stash, `${target}^{tree}`, untracked.split('\0').filter(Boolean))).comesTo
}

/** Merges the stash onto these files, in memory. Its untracked files are no part of that: they go back where they were. */
async function planOnto(folder: GitFolder, hash: string, tree: string, untracked: string[]): Promise<StashPlan> {
  // Made a child of the commit the stash was made on, so that git finds that as what the two sides started from.
  const now = await commitOf(folder, tree, [`${hash}^1`])
  const merged = await mergeTree(folder, now, hash)
  const [sorted, unsurePlaces, leftBehind] = await Promise.all([
    sortConflicts(folder, merged),
    unsurePlacesIn(folder, merged),
    untrackedLeftBehind(folder, `${hash}^1`, tree, untracked),
  ])
  return { onto: tree, now, merged, comesTo: { ...sorted, unsurePlaces: [...unsurePlaces, ...leftBehind] } }
}

/** A commit on no branch, which git clears away in time. */
async function commitOf(folder: GitFolder, tree: string, parents: string[]): Promise<string> {
  const args = ['commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', 'Stashed changes, worked out by Git Manager']
  return (await runGitIn(folder, args, { env: IDENTITY })).trim()
}
