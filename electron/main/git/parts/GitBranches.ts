import { type NewTracking, autoStashMessage, switchedMessage, withHookFailure } from '../../../../src/lib/checkout'
import { pluralize } from '../../../../src/lib/format'
import { splitRemoteBranch } from '../../../../src/lib/refs'
import { branchNameProblem, createdBranchMessage } from '../../../../src/lib/newBranch'
import type { OverwrittenFiles } from '../../../../src/lib/overwrite'
import { keptStashResult, withStashedChanges } from '../../../../src/lib/stash'
import { checkoutHeldRefusal } from '../../../../src/lib/worktrees'
import type { BranchStart, BranchLists, Branches, CheckoutOptions, CheckoutResult, CheckoutTarget, CreateBranchRequest, DeleteBranchRequest, DeletePreview, ListedBranch, OperationResult } from '../../../../src/types/git'
import { type DeleteContext, deleteBranch, previewDelete } from '../deleteBranch'
import { type BranchToFetch, isFetchedInto, whileFetching } from '../fetchRefspecs'
import { carryingTo } from '../settledStash'
import { withChangesStashed } from '../stash'
import { readWorkingTree } from '../workingTree'
import { REMOTE_BRANCH_PREFIX, checkoutRefusal, localBranchRef, overwrittenFiles } from '../parse'
import { GitError, gitMessage } from '../host/runGit'
import { branchesAt, branchesWithHolders, checkedOutBranch, git, hasBranchNamed, hasCommits, remotesOf } from '../refs'
import { checkedHash, explainRefusal, whenGitFails } from '../checks'
import { type GitFolder } from '../host/GitHost'

/** The Branches part on real git: listing, checking out, creating and deleting branches. */
export class GitBranches {
  async getBranches(folder: GitFolder): Promise<Branches> {
    const [lists, remotes] = await Promise.all([branchesWithHolders(folder), remotesOf(folder)])
    return { ...lists, remotes }
  }

  /**
   * `git switch`, after checking the target is one of the repository's branches: the name never
   * reaches git unless git listed it, so it can't be read as an option. Uncommitted changes come
   * along as git allows; when git refuses because they would be overwritten, returns `blocked`
   * unless `options.stash` says to stash them first (`carry` pops them back; `keep` leaves them stashed).
   */
  async checkout(folder: GitFolder, target: CheckoutTarget, options: CheckoutOptions = {}): Promise<CheckoutResult> {
    const plan = await switchPlan(folder, await branchesWithHolders(folder), target)
    if (!options.leaveCommits) {
      const commitsLeft = await commitsOnlyOnDetachedHead(folder)
      if (commitsLeft > 0) return { kind: 'confirm', commitsLeft }
    }
    const switched = (done: string, hookComplaint: string | null) => ({
      kind: 'switched' as const,
      branch: plan.branch,
      message: withHookFailure(done, hookComplaint),
    })
    const withChangesAlong = async () => switchedMessage(plan.branch, (await readWorkingTree(folder)).length, plan.tracking)
    const withTargetFetched = <T extends SwitchAttempt>(attempt: () => Promise<T>) =>
      whileFetching(folder, plan.toFetch, attempt, (outcome) => outcome.kind === 'switched')
    if (!options.stash) {
      const outcome = await withTargetFetched(() => switchTo(folder, plan.args, plan.branch, true))
      if (outcome.kind === 'blocked') return { ...outcome, onReturn: await carryingTo(folder, plan.ref) }
      return switched(await withChangesAlong(), outcome.hookComplaint)
    }
    const { moved, stashed } = await withChangesStashed(folder, autoStashMessage('switching', plan.branch), options.stash, () =>
      withTargetFetched(() => switchTo(folder, plan.args, plan.branch)),
    )
    if (stashed === null) return switched(await withChangesAlong(), moved.hookComplaint)
    const done = withStashedChanges(switchedMessage(plan.branch, 0, plan.tracking), stashed)
    return { ...switched(done, moved.hookComplaint), ...keptStashResult(stashed) }
  }

  /**
   * `git branch --no-track`, or `git switch --no-track -c` to check it out. The name is checked by
   * branchNameProblem and the start is a branch git listed or a commit git knows, so nothing from the
   * renderer reaches git as an option. A switch from a detached HEAD is refused when it would leave
   * commits on no branch, unless the new branch starts where it keeps them.
   */
  async createBranch(folder: GitFolder, request: CreateBranchRequest): Promise<OperationResult> {
    const branches = await branchesAt(folder)
    const problem = branchNameProblem(request.name, branches, await remotesOf(folder))
    if (problem) throw new GitError(problem)
    const start = await startRefOf(folder, branches, request.start)
    if (!request.checkout) {
      await git(folder, ['branch', '--no-track', '--', request.name, start])
      return { message: createdBranchMessage(request.name, request.start, false) }
    }
    const commitsLeft = await commitsOnlyOnDetachedHead(folder, start)
    if (commitsLeft > 0) throw new GitError(leavesCommitsRefusal(request.name, commitsLeft))
    const { hookComplaint } = await switchTo(folder, ['--no-track', '-c', request.name, start], request.name)
    const changes = (await readWorkingTree(folder)).length
    return { message: withHookFailure(createdBranchMessage(request.name, request.start, true, changes), hookComplaint) }
  }

  /** See `deleteBranch.ts`: read from this repository alone, nothing changes. */
  async previewDelete(folder: GitFolder, branch: ListedBranch): Promise<DeletePreview> {
    return previewDelete(await this.deleteContext(folder), branch)
  }

  /** See `deleteBranch.ts`: a remote branch is deleted on its remote, so git may sign in. */
  async deleteBranch(folder: GitFolder, request: DeleteBranchRequest): Promise<OperationResult> {
    return deleteBranch(await this.deleteContext(folder), request)
  }

  private async deleteContext(folder: GitFolder): Promise<DeleteContext> {
    const [branches, currentBranch, headHasCommits] = await Promise.all([
      branchesWithHolders(folder),
      checkedOutBranch(folder),
      hasCommits(folder),
    ])
    return { folder, branches, currentBranch, headHasCommits }
  }
}

/** What `git switch` is given for a target, and the branch it ends on. */
interface SwitchPlan {
  args: string[]
  branch: string
  /** What the switch goes to, as a full ref. */
  ref: string
  /** The remote branch a new local branch tracks. */
  tracking?: NewTracking
  /** What its remote's Fetch must update for git to let the new branch track it (see `fetchRefspecs.ts`). */
  toFetch?: BranchToFetch
}

async function switchPlan(folder: GitFolder, branches: BranchLists, target: CheckoutTarget): Promise<SwitchPlan> {
  return 'local' in target ? localSwitchPlan(branches, target.local) : remoteSwitchPlan(folder, branches, target.remote)
}

function localSwitchPlan(branches: BranchLists, name: string): SwitchPlan {
  const listed = branches.local.find((branch) => branch.name === name)
  if (!listed) throw new GitError(`Unknown branch: ${name}`)
  if (listed.checkedOutIn !== undefined) throw new GitError(checkoutHeldRefusal(name, listed.checkedOutIn))
  // --no-guess: never create a branch from a remote one of the same name; only a remote target does that.
  return { args: ['--no-guess', name], branch: name, ref: localBranchRef(name) }
}

/**
 * A new local branch, named as the remote one without its remote, tracking it. When its remote's Fetch doesn't
 * update the remote branch, git won't track it, so the plan adds it to what Fetch updates.
 */
async function remoteSwitchPlan(folder: GitFolder, branches: BranchLists, remoteBranch: string): Promise<SwitchPlan> {
  if (!hasBranchNamed(branches.remote, remoteBranch)) throw new GitError(`Unknown branch: ${remoteBranch}`)
  const remotes = await remotesOf(folder)
  const owner = splitRemoteBranch(remoteBranch, remotes)
  if (owner === null) throw new GitError(`${remoteBranch} belongs to no remote`)
  const name = owner.branch
  if (hasBranchNamed(branches.local, name)) throw new GitError(`A local branch ${name} already exists`)
  const ref = `${REMOTE_BRANCH_PREFIX}${remoteBranch}`
  const toFetch = (await isFetchedInto(folder, remotes, ref)) ? undefined : { remote: owner.remote, branch: name }
  const tracking = { remoteBranch, addedToFetch: toFetch !== undefined }
  return { args: ['--track', remoteBranch], branch: name, ref, tracking, toFetch }
}

/**
 * Commits that switching away from a detached HEAD would leave on no branch, remote branch or tag;
 * `keptBy` (the start of a branch being created) keeps those it reaches.
 */
async function commitsOnlyOnDetachedHead(folder: GitFolder, ...keptBy: string[]): Promise<number> {
  if ((await checkedOutBranch(folder)) !== null || !(await hasCommits(folder))) return 0
  const count = await git(folder, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes', '--tags', ...keptBy])
  return Number(count.trim())
}

/** Why a new branch wasn't switched to from a detached HEAD; follows "Failed: ". */
function leavesCommitsRefusal(branch: string, commitsLeft: number): string {
  const commits = pluralize(commitsLeft, 'commit', 'commits')
  return `switching to ${branch} would leave ${commits} on no branch: start it at HEAD’s commit to keep them, or create it without checking it out`
}

/**
 * What git is given as a new branch's start: a listed branch by its full ref (a local branch may be
 * named like a remote one), or a commit's full hash.
 */
async function startRefOf(folder: GitFolder, branches: BranchLists, start: BranchStart): Promise<string> {
  if (start.kind === 'commit') return commitNamed(folder, start.hash)
  const listed = start.kind === 'local' ? branches.local : branches.remote
  if (!hasBranchNamed(listed, start.name)) throw new GitError(`Unknown branch: ${start.name}`)
  return start.kind === 'local' ? localBranchRef(start.name) : `${REMOTE_BRANCH_PREFIX}${start.name}`
}

/** The full hash of a commit the repository has; anything else is refused before git could read it as an option. */
async function commitNamed(folder: GitFolder, hash: string): Promise<string> {
  const found = await git(folder, ['rev-parse', '--quiet', '--verify', `${checkedHash(hash)}^{commit}`], [1])
  if (found.trim() === '') throw new GitError(`Unknown commit: ${hash}`)
  return found.trim()
}

type SwitchAttempt = { kind: 'switched'; hookComplaint: string | null } | ({ kind: 'blocked' } & OverwrittenFiles)

/**
 * `git switch`, answering what the repository's post-checkout hook complained of, or null when nothing
 * failed. Git exits with that hook's status, so a switch that "fails" with HEAD on `branch` was made and
 * only the hook failed: rejecting then would report a switch that happened as one that didn't. When
 * `offerStash` is true, uncommitted changes that would be overwritten return `{ kind: 'blocked' }` so
 * the UI can offer to stash them first. Any other failure is a refusal, worded as git explains it.
 */
async function switchTo(folder: GitFolder, args: string[], branch: string, offerStash: true): Promise<SwitchAttempt>
async function switchTo(
  folder: GitFolder,
  args: string[],
  branch: string,
  offerStash?: false,
): Promise<Extract<SwitchAttempt, { kind: 'switched' }>>
async function switchTo(folder: GitFolder, args: string[], branch: string, offerStash = false): Promise<SwitchAttempt> {
  return git(folder, ['switch', '--quiet', ...args]).then(
    () => ({ kind: 'switched', hookComplaint: null }),
    whenGitFails(async (error) => {
      if ((await checkedOutBranch(folder)) === branch) return { kind: 'switched', hookComplaint: gitMessage(error.stderr) }
      if (offerStash) {
        const blocked = overwrittenFiles(error.stderr, 'checkout')
        if (blocked) return { kind: 'blocked', ...blocked }
      }
      return explainRefusal((refused) => checkoutRefusal(refused.stderr, branch))(error)
    }),
  )
}
