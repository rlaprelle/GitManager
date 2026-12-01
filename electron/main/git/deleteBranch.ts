import { localNameOf } from '../../../src/lib/checkout'
import {
  checkedOutRefusal,
  defaultBranchRefusal,
  deletedMessage,
  movedOnRemote,
  movedSincePreview,
} from '../../../src/lib/deleteBranch'
import type { Branches, DeleteBranchRequest, DeletePreview, ListedBranch, LocalCopy, OperationResult } from '../../../src/types/git'
import { networkAccessFor } from './network'
import { LOCAL_BRANCH_PREFIX, PUSH_FLAG, REMOTE_BRANCH_PREFIX, localBranchRef, parsePushPorcelain } from './parse'
import { GitError, runGit } from './runGit'

/*
 * Deleting a branch, in two steps: a preview that changes nothing, and a delete of exactly the tip the
 * preview saw. A remote branch is only known here as of the last fetch, so its delete carries that tip as
 * a lease (`push --force-with-lease`): the server refuses it if anyone has pushed since, and commits
 * nobody here has seen are never deleted.
 */

/** What the app needs to know about the repository; GitCliDataSource reads it once per call. */
export interface DeleteContext {
  folder: string
  branches: Branches
  /** The checked-out branch, or null when HEAD is detached. */
  currentBranch: string | null
  /** False for a HEAD with no commits (a new or orphan branch): it keeps nothing. */
  headHasCommits: boolean
}

export async function previewDelete(context: DeleteContext, { kind, name }: ListedBranch): Promise<DeletePreview> {
  const branch = { kind, name }
  const tipHash = deletableTip(context, branch)
  const [commitsLost, localCopy] = await Promise.all([
    commitsOnlyOn(context, [branch]),
    kind === 'remote' ? localCopyOf(context, branch) : null,
  ])
  return { branch, tipHash, commitsLost, localCopy }
}

export async function deleteBranch(context: DeleteContext, { branch, tipHash }: DeleteBranchRequest): Promise<OperationResult> {
  if (deletableTip(context, branch) !== tipHash) throw new GitError(movedSincePreview(branch.name))
  if (branch.kind === 'local') await deleteLocal(context, branch.name)
  else await deleteRemote(context, branch.name, tipHash)
  return { message: deletedMessage(branch.name, tipHash) }
}

/**
 * The tip of a branch that may be deleted: one git listed, so its name can't be read as an option, that
 * isn't checked out or known to be its remote's default.
 */
function deletableTip({ branches, currentBranch }: DeleteContext, { kind, name }: ListedBranch): string {
  const listed = kind === 'local' ? branches.local : branches.remote
  const found = listed.find((candidate) => candidate.name === name)
  if (!found) throw new GitError(`Unknown branch: ${name}`)
  if (kind === 'local' && name === currentBranch) throw new GitError(checkedOutRefusal(name))
  if ('isDefault' in found) throw new GitError(defaultBranchRefusal(name))
  return found.tipHash
}

/** Commits that only `deleted` reach: not HEAD, a tag, or any other local or remote branch. */
async function commitsOnlyOn({ folder, headHasCommits }: DeleteContext, deleted: ListedBranch[]): Promise<number> {
  // --exclude applies to the next --branches or --remotes, and names refs without their prefix.
  const excluding = (kind: ListedBranch['kind']) =>
    deleted.filter((branch) => branch.kind === kind).map((branch) => `--exclude=${branch.name}`)
  const kept = [...excluding('local'), '--branches', ...excluding('remote'), '--remotes', '--tags', ...(headHasCommits ? ['HEAD'] : [])]
  const count = await runGit(folder, ['rev-list', '--count', ...deleted.map(refOf), '--not', ...kept])
  return Number(count.trim())
}

function refOf({ kind, name }: ListedBranch): string {
  return kind === 'local' ? localBranchRef(name) : `${REMOTE_BRANCH_PREFIX}${name}`
}

async function localCopyOf(context: DeleteContext, remote: ListedBranch): Promise<LocalCopy | null> {
  const name = copyAmong(await trackersOf(context.folder, remote), localNameOf(remote.name, await remotesOf(context.folder)))
  const local = context.branches.local.find((candidate) => candidate.name === name)
  if (!local) return null
  const commitsLost = await commitsOnlyOn(context, [remote, { kind: 'local', name: local.name }])
  return { name: local.name, tipHash: local.tipHash, checkedOut: local.name === context.currentBranch, commitsLost }
}

/**
 * Which tracking branch is the remote one's copy: the one of its name, else the only one. Several others
 * are more likely other work that started there (`git checkout -b x origin/dev` makes x track origin/dev).
 */
function copyAmong(trackers: string[], sameName: string | null): string | undefined {
  const named = trackers.find((tracker) => tracker === sameName)
  return named ?? (trackers.length === 1 ? trackers[0] : undefined)
}

/** The local branches whose upstream is `remote`. */
async function trackersOf(folder: string, remote: ListedBranch): Promise<string[]> {
  const output = await runGit(folder, ['for-each-ref', '--format=%(refname)%00%(upstream)', LOCAL_BRANCH_PREFIX])
  return output
    .split('\n')
    .map((line) => line.split('\0'))
    .filter(([, upstream]) => upstream === refOf(remote))
    .map(([refname = '']) => refname.slice(LOCAL_BRANCH_PREFIX.length))
}

async function remotesOf(folder: string): Promise<string[]> {
  return (await runGit(folder, ['remote'])).split('\n').map((line) => line.trim()).filter(Boolean)
}

/** `git branch -D`, not `update-ref -d`: it refuses a branch another worktree has checked out, or is rebasing. */
async function deleteLocal({ folder }: DeleteContext, name: string): Promise<void> {
  await runGit(folder, ['branch', '--quiet', '-D', '--', name])
}

async function deleteRemote(context: DeleteContext, remoteBranch: string, tipHash: string): Promise<void> {
  const { remote, branch } = await ownerOf(context.folder, remoteBranch)
  const network = await networkAccessFor(context.folder)
  const git = (args: string[]) => runGit(context.folder, args, { network })
  if (!knowsDefaultOf(context.branches, remote)) {
    const answer = await git(['ls-remote', '--symref', '--', remote, 'HEAD'])
    if (defaultBranchIn(answer) === branch) throw new GitError(defaultBranchRefusal(remoteBranch))
  }
  const ref = localBranchRef(branch)
  await git(['push', '--porcelain', `--force-with-lease=${ref}:${tipHash}`, '--', remote, `:${ref}`]).catch((error: unknown) => {
    throw deleteRefusal(error, remoteBranch)
  })
}

/** The remote a remote branch is on, and its name there. */
async function ownerOf(folder: string, remoteBranch: string): Promise<{ remote: string; branch: string }> {
  const branch = localNameOf(remoteBranch, await remotesOf(folder))
  if (branch === null) throw new GitError(`${remoteBranch} belongs to no remote`)
  return { remote: remoteBranch.slice(0, -(branch.length + 1)), branch }
}

/** Whether this repository has the remote's HEAD; without it (a remote added by hand), only the server can say. */
function knowsDefaultOf({ remote: listed }: Branches, remote: string): boolean {
  return listed.some((branch) => branch.isDefault && branch.name.startsWith(`${remote}/`))
}

/** The branch HEAD points at in `ls-remote --symref` output ('ref: refs/heads/main\tHEAD'), or null when it points at none. */
function defaultBranchIn(output: string): string | null {
  return /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(output)?.[1] ?? null
}

/** Why the remote refused, as one line that follows "Failed: "; any other failure is passed on as it is. */
function deleteRefusal(error: unknown, remoteBranch: string): unknown {
  if (!(error instanceof GitError)) return error
  const [report] = parsePushPorcelain(error.stdout)
  if (report?.flag !== PUSH_FLAG.rejected) return error
  // The lease failed: the branch has moved, or someone else has already deleted it.
  if (report.summary.startsWith('[rejected]')) return new GitError(movedOnRemote(remoteBranch), error.stderr, error.stdout)
  const reason = /\((.*)\)$/.exec(report.summary)?.[1] ?? report.summary
  return new GitError(`the remote refused to delete ${remoteBranch}: ${reason}`, error.stderr, error.stdout)
}
