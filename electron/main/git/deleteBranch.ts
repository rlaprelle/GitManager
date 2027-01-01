import { localNameOf } from '../../../src/lib/checkout'
import { splitRemoteBranch } from '../../../src/lib/refs'
import {
  checkedOutRefusal,
  defaultBranchRefusal,
  deletedAfterMoveMessage,
  deletedMessage,
  movedOnRemote,
  movedSincePreview,
} from '../../../src/lib/deleteBranch'
import { deleteHeldRefusal } from '../../../src/lib/worktrees'
import type { BranchLists, DeleteBranchRequest, DeletePreview, ListedBranch, LocalBranch, LocalCopy, OperationResult, RemoteBranch } from '../../../src/types/git'
import { LOCAL_BRANCH_PREFIX, PUSH_FLAG, REMOTE_BRANCH_PREFIX, deletedTipIn, localBranchRef, parsePushPorcelain } from './parse'
import { GitError } from './host/runGit'
import { type GitFolder, runGitIn } from './host/GitHost'

/*
 * Deleting a branch, in two steps: a preview that changes nothing, and a delete of exactly the tip the
 * preview saw. A remote branch is only known here as of the last fetch, so its delete carries that tip as
 * a lease (`push --force-with-lease`): the server refuses it if anyone has pushed since, and commits
 * nobody here has seen are never deleted. A local branch has no such lease (`git branch -D` takes whatever
 * it finds), so the tip git reports deleting is checked afterwards, and named when it isn't the one expected.
 */

/** What the app needs to know about the repository; `GitBranches` reads it once per call. */
export interface DeleteContext {
  folder: GitFolder
  branches: BranchLists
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
  if (branch.kind === 'remote') {
    await deleteRemote(context, branch.name, tipHash)
    return { message: deletedMessage(branch.name, tipHash) }
  }
  const deletedTip = await deleteLocal(context, branch.name)
  const moved = deletedTip !== null && !tipHash.startsWith(deletedTip)
  return { message: moved ? deletedAfterMoveMessage(branch.name, deletedTip, tipHash) : deletedMessage(branch.name, tipHash) }
}

/**
 * The tip of a branch that may be deleted: one git listed, so its name can't be read as an option, that
 * isn't checked out, here or in another worktree. Whether a remote branch is its remote's default is the
 * server's to say (deleteRemote asks it): what this repository has recorded may be years old, and would
 * refuse a branch that no longer is.
 */
function deletableTip({ branches, currentBranch }: DeleteContext, { kind, name }: ListedBranch): string {
  const listed: (LocalBranch | RemoteBranch)[] = kind === 'local' ? branches.local : branches.remote
  const found = listed.find((candidate) => candidate.name === name)
  if (!found) throw new GitError(`Unknown branch: ${name}`)
  if (kind === 'local' && name === currentBranch) throw new GitError(checkedOutRefusal(name))
  if ('checkedOutIn' in found && found.checkedOutIn !== undefined) throw new GitError(deleteHeldRefusal(name, found.checkedOutIn))
  return found.tipHash
}

/** Commits that only `deleted` reach: not HEAD, a tag, or any other local or remote branch. */
async function commitsOnlyOn({ folder, headHasCommits }: DeleteContext, deleted: ListedBranch[]): Promise<number> {
  // --exclude applies to the next --branches or --remotes, and names refs without their prefix.
  const excluding = (kind: ListedBranch['kind']) =>
    deleted.filter((branch) => branch.kind === kind).map((branch) => `--exclude=${branch.name}`)
  const kept = [...excluding('local'), '--branches', ...excluding('remote'), '--remotes', '--tags', ...(headHasCommits ? ['HEAD'] : [])]
  const count = await runGitIn(folder, ['rev-list', '--count', ...deleted.map(refOf), '--not', ...kept])
  return Number(count.trim())
}

function refOf({ kind, name }: ListedBranch): string {
  return kind === 'local' ? localBranchRef(name) : `${REMOTE_BRANCH_PREFIX}${name}`
}

async function localCopyOf(context: DeleteContext, remote: ListedBranch): Promise<LocalCopy | null> {
  const name = copyAmong(await trackersOf(context.folder, remote), localNameOf(remote.name, await remotesOf(context.folder)))
  const local = context.branches.local.find((candidate) => candidate.name === name)
  if (!local) return null
  const checkedOut = local.name === context.currentBranch || local.checkedOutIn !== undefined
  // A branch checked out here or in another worktree can't be deleted, so it keeps its commits.
  const commitsLost = checkedOut ? 0 : await commitsOnlyOn(context, [remote, { kind: 'local', name: local.name }])
  return { name: local.name, tipHash: local.tipHash, checkedOut, commitsLost }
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
async function trackersOf(folder: GitFolder, remote: ListedBranch): Promise<string[]> {
  const output = await runGitIn(folder, ['for-each-ref', '--format=%(refname)%00%(upstream)', LOCAL_BRANCH_PREFIX])
  return output
    .split('\n')
    .map((line) => line.split('\0'))
    .filter(([, upstream]) => upstream === refOf(remote))
    .map(([refname = '']) => refname.slice(LOCAL_BRANCH_PREFIX.length))
}

async function remotesOf(folder: GitFolder): Promise<string[]> {
  return (await runGitIn(folder, ['remote'])).split('\n').map((line) => line.trim()).filter(Boolean)
}

/**
 * `git branch -D`, not `update-ref -d`: it refuses a branch another worktree has checked out, or is rebasing.
 * Answers the tip git says it deleted, abbreviated, or null if it didn't say.
 */
async function deleteLocal({ folder }: DeleteContext, name: string): Promise<string | null> {
  return deletedTipIn(await runGitIn(folder, ['branch', '-D', '--', name]))
}

/**
 * Asks the server for its default branch every time: this repository may not know it (a remote added by
 * hand), or may know an old one (a fetch doesn't update it when the server's is renamed).
 */
async function deleteRemote({ folder }: DeleteContext, remoteBranch: string, tipHash: string): Promise<void> {
  const { remote, branch } = await ownerOf(folder, remoteBranch)
  const network = await folder.host.networkAccess(folder.path)
  const git = (args: string[]) => runGitIn(folder, args, { network })
  const answer = await git(['ls-remote', '--symref', '--', remote, 'HEAD'])
  if (defaultBranchIn(answer) === branch) throw new GitError(defaultBranchRefusal(remoteBranch))
  const ref = localBranchRef(branch)
  await git(['push', '--porcelain', `--force-with-lease=${ref}:${tipHash}`, '--', remote, `:${ref}`]).catch((error: unknown) => {
    throw deleteRefusal(error, remoteBranch)
  })
}

/** The remote a remote branch is on, and its name there. */
async function ownerOf(folder: GitFolder, remoteBranch: string): Promise<{ remote: string; branch: string }> {
  const owner = splitRemoteBranch(remoteBranch, await remotesOf(folder))
  if (owner === null) throw new GitError(`${remoteBranch} belongs to no remote`)
  return owner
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
  const reason = /^\[remote rejected\] \((.*)\)$/.exec(report.summary)?.[1] ?? report.summary
  return new GitError(`the remote refused to delete ${remoteBranch}: ${reason}`, error.stderr, error.stdout)
}
