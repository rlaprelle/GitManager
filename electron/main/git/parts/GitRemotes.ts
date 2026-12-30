import { autoStashMessage } from '../../../../src/lib/checkout'
import { errorMessage } from '../../../../src/lib/errorMessage'
import type { RemoteFetched, RemoteToFetch } from '../../../../src/lib/fetchAll'
import { divergedMessage } from '../../../../src/lib/merge'
import { NO_BRANCH_CHECKED_OUT, NO_USUAL_REMOTE, nothingToPull, upstreamDeletedReason, whyNoFetch } from '../../../../src/lib/remoteButtons'
import { fetchedMessage, firstPushMessage, nowTrackingMessage, pulledMessage, pushedMessage, recreatedMessage, remoteChanges } from '../../../../src/lib/remoteOperations'
import { fetchFailureReason, needsSignIn, signInPlace, withoutCredentials } from '../../../../src/lib/signIn'
import { keptStashResult, withStashedChanges } from '../../../../src/lib/stash'
import { NO_REMOTE, untrackedOn, usualRemoteOf } from '../../../../src/lib/tracking'
import type { BlockedChanges, LocalBranch, OperationResult, PullOptions } from '../../../../src/types/git'
import { folderKey } from '../../folders'
import { preservingFetchHead } from '../fetchHead'
import { carryingTo } from '../settledStash'
import { withChangesStashed } from '../stash'
import { PUSH_FLAG, type PushedOnto, type PushedRef, REMOTE_BRANCH_PREFIX, type Upstream, localBranchRef, overwrittenFiles, parsePushPorcelain, pullRefusal, pushRefusal } from '../parse'
import { GitError } from '../host/runGit'
import { branchesAt, checkedOutBranch, commitCount, git, hasBranchNamed, remotesOf, upstreamOf } from '../refs'
import { explainRefusal, whenGitFails } from '../checks'
import { commonDirOf } from '../worktrees'
import { type GitFolder, runGitIn } from '../host/GitHost'

/** How one remote is fetched while every repository is. */
export interface FetchRemoteOptions {
  /** False: nothing may open a window, so a remote that wants a sign-in fails (`quietNetworkAccess`). */
  maySignIn: boolean
  /** Aborting it stops git, and what git started. */
  signal: AbortSignal
}

/** The Remotes part on real git: fetch, pull and push. */
export class GitRemotes {
  /**
   * What tells two repositories apart for the network: the git folder, which holds the remote branches and which a
   * repository shares with its worktrees, however it is written. Git is asked for it only when `commonDir` is null.
   */
  async turnOf(folder: GitFolder, commonDir: string | null): Promise<string> {
    return folderKey(commonDir ?? (await commonDirOf(folder)))
  }

  /** The remotes `git fetch --all` would fetch, and the host each one's user signs in to. */
  async remotesToFetch(folder: GitFolder): Promise<RemoteToFetch[]> {
    const [listed, skipped] = await Promise.all([
      runGitIn(folder, ['remote', '--verbose']),
      // Exit code 1: none is.
      git(folder, ['config', '--type=bool', '--get-regexp', String.raw`^remote\..*\.(skipfetchall|skipdefaultupdate)$`], [1]),
    ])
    // Both names set the same thing, and the last one git reads holds.
    const leftOut = new Map([...skipped.matchAll(/^remote\.(.*)\.\w+ (true|false)$/gm)].map(([, name, value]) => [name!, value === 'true']))
    const remotes = [...listed.matchAll(/^(\S+)\t(.*) \(fetch\)/gm)].map(([, name, url]) => ({ name: name!, signInAt: signInPlace(url!) }))
    return remotes.filter(({ name }) => !leftOut.get(name))
  }

  /**
   * Fetches one remote as `fetch` does, for fetching every repository. One at a time rather than `--all`, so that a
   * failure says which remote it was and whether it only wanted a sign-in, and where. Never rejects.
   */
  async fetchRemote(folder: GitFolder, remote: string, { maySignIn, signal }: FetchRemoteOptions): Promise<RemoteFetched> {
    try {
      const network = await folder.host.networkAccess(folder.path, { quietly: !maySignIn })
      signal.throwIfAborted()
      const args = ['fetch', '--prune', '--quiet', '--', remote]
      // In English, whatever git's language is: a remote that wants a sign-in is recognised by git's words.
      await preservingFetchHead(folder, () => runGitIn(folder, args, { network, signal, env: { LC_ALL: 'C' } }))
      return { ok: true }
    } catch (error) {
      const stderr = error instanceof GitError ? error.stderr : ''
      return { ok: false, needsSignIn: needsSignIn(stderr), reason: stderr ? fetchFailureReason(stderr) : withoutCredentials(errorMessage(error)) }
    }
  }

  /**
   * `git fetch --all --prune`: every remote, dropping branches deleted there. The message comes
   * from comparing the remote branches before and after, not from git's (translated) output.
   */
  async fetch(folder: GitFolder): Promise<OperationResult> {
    const refusal = whyNoFetch(await remotesOf(folder))
    if (refusal !== null) throw new GitError(refusal)
    const before = (await branchesAt(folder)).remote
    await fetchKeepingLastFetch(folder, ['--all', '--prune', '--quiet'])
    const after = (await branchesAt(folder)).remote
    return { message: fetchedMessage(remoteChanges(before, after)) }
  }

  /**
   * Fast-forwards the checked-out branch to its upstream, after fetching the upstream's remote.
   * Never merges or rebases: when both sides have new commits it refuses, changing nothing but
   * the fetched remote branches. Done as fetch + `merge --ff-only` rather than `git pull`, so
   * the user's pull.rebase setting can't change what happens. When uncommitted changes are in
   * the way, returns `blocked` unless `options.stash` says to stash them first.
   */
  async pull(folder: GitFolder, branch: string, options: PullOptions = {}): Promise<OperationResult> {
    await assertCheckedOut(folder, branch)
    const upstream = await this.fetchedUpstreamOf(folder, branch)
    const { behind, ahead } = await divergenceFrom(folder, upstream.ref)
    if (behind === 0) return { message: pulledMessage(0, upstream.name) }
    if (ahead > 0) {
      await this.refuseShadowedUpstream(folder, branch, upstream)
      // Not a failure: the app offers to merge the upstream instead.
      return { message: divergedMessage(branch, upstream.name), mergeable: upstream.name }
    }
    if (!options.stash) {
      const blocked = await fastForward(folder, upstream, true)
      if (blocked) return { message: blocked.message, blocked: blocked.blocked }
      return { message: pulledMessage(behind, upstream.name) }
    }
    const { stashed } = await withChangesStashed(folder, autoStashMessage('pulling', upstream.name), options.stash, () =>
      fastForward(folder, upstream),
    )
    const pulled = pulledMessage(behind, upstream.name)
    if (stashed === null) return { message: pulled }
    return { message: withStashedChanges(pulled, stashed), ...keptStashResult(stashed) }
  }

  /**
   * Pushes a branch to its upstream, by explicit refspec so push.default can't send it anywhere
   * else; never forced. An upstream that was deleted is made again. A branch without an upstream
   * goes to origin (or the only remote) under its own name, and tracks that from then on.
   */
  async push(folder: GitFolder, branch: string): Promise<OperationResult> {
    const listed = (await branchesAt(folder)).local.find((local) => local.name === branch)
    if (!listed) throw new GitError(`Unknown branch: ${branch}`)
    const upstream = await upstreamOf(folder, branch)
    if (!upstream) return pushForTheFirstTime(folder, branch)

    const pushing = await commitsToPush(folder, branch, upstream)
    const refspec = `${localBranchRef(branch)}:${upstream.remoteRef}`
    const onto = pushedOnto(upstream, listed)
    const pushed = await pushRef(folder, { remote: upstream.remote, refspec, branch, upstreamName: upstream.name, onto })
    // The remote says whether the branch was made: one that had gone here may be back there since the last fetch.
    if (upstream.gone && pushed.flag === PUSH_FLAG.created) return { message: recreatedMessage(branch, upstream.name) }
    return { message: pushedMessage(pushed.flag === PUSH_FLAG.upToDate ? 0 : pushing, upstream.name) }
  }

  /**
   * A merge names its branch as the branch list does, and there a local branch someone named
   * 'origin/main' has the same name as the remote one: offering to merge the upstream by that name
   * would merge the local branch instead. (Git itself then calls the upstream 'remotes/origin/main',
   * a name the list doesn't have.) Rare enough to leave to a terminal, too wrong to let happen.
   */
  private async refuseShadowedUpstream(folder: GitFolder, branch: string, upstream: Upstream): Promise<void> {
    if (!upstream.ref.startsWith(REMOTE_BRANCH_PREFIX)) return
    const listedAs = upstream.ref.slice(REMOTE_BRANCH_PREFIX.length)
    if (!hasBranchNamed((await branchesAt(folder)).local, listedAs)) return
    throw new GitError(
      `can’t fast-forward: ${branch} and ${listedAs} both have new commits, and a local branch is also named ${listedAs}, so it can’t be merged here. Rename or delete that local branch and pull again, or merge or rebase them in a terminal.`,
    )
  }

  /**
   * The branch's upstream after fetching its remote (an upstream in this repository needs no fetch).
   * Refuses, in the words the Pull button has for it, a branch with nothing to pull from.
   */
  private async fetchedUpstreamOf(folder: GitFolder, branch: string): Promise<Upstream> {
    const upstream = await upstreamOf(folder, branch)
    if (!upstream) throw new GitError(await this.whyNothingToPull(folder, branch))
    if (upstream.remote !== THIS_REPOSITORY) await fetchKeepingLastFetch(folder, ['--prune', '--quiet', '--', upstream.remote])
    const fetched = await upstreamOf(folder, branch)
    if (!fetched || fetched.gone) throw new GitError(upstreamDeletedReason(upstream.name))
    return fetched
  }

  /** Why a branch git names no upstream for can't be pulled: it is local only, or isn't tracking the branch of its name. */
  private async whyNothingToPull(folder: GitFolder, branch: string): Promise<string> {
    const [{ local, remote }, remotes] = await Promise.all([branchesAt(folder), remotesOf(folder)])
    // Git says nothing of what a branch with no commits tracks, so nothing is claimed of it.
    if (!hasBranchNamed(local, branch)) return `${branch} has no commits yet: Pull can only move a branch forward, not start one`
    return nothingToPull(branch, untrackedOn(branch, { remote, remotes }))
  }
}

/** What git gives as the remote of an upstream branch in the same repository. */
const THIS_REPOSITORY = '.'

/** Runs a command that talks to a remote: git may show its sign-in windows, and stalls fail. */
async function networkGit(folder: GitFolder, args: string[]): Promise<string> {
  return runGitIn(folder, args, { network: await folder.host.networkAccess(folder.path) })
}

/** `git fetch` with `args`; a failed fetch leaves the last fetch's time and record as they were. */
async function fetchKeepingLastFetch(folder: GitFolder, args: string[]): Promise<void> {
  await preservingFetchHead(folder, () => networkGit(folder, ['fetch', ...args]))
}

/**
 * Pushes a branch that tracks nothing to origin, or to the only remote, under its own name, and makes it
 * track that. Refused, in the words the Push button has for it, when there is no such remote.
 */
async function pushForTheFirstTime(folder: GitFolder, branch: string): Promise<OperationResult> {
  const remotes = await remotesOf(folder)
  if (remotes.length === 0) throw new GitError(NO_REMOTE)
  const remote = usualRemoteOf(remotes)
  if (remote === null) throw new GitError(NO_USUAL_REMOTE)
  const refspec = `${localBranchRef(branch)}:${localBranchRef(branch)}`
  const upstreamName = `${remote}/${branch}`
  const pushed = await pushRef(folder, { remote, refspec, branch, upstreamName, onto: 'untracked' })
  // The remote says whether it made the branch: it may have had one of this name all along.
  const created = pushed.flag === PUSH_FLAG.created
  return { message: created ? firstPushMessage(branch, remote) : nowTrackingMessage(branch, upstreamName) }
}

/**
 * How the branch stood with its upstream before the push, as the branch list read it. A branch ahead and behind had
 * diverged as of the last fetch, as amending a pushed commit leaves it: the remote will refuse a plain push.
 */
function pushedOnto(upstream: Upstream, listed: LocalBranch): PushedOnto {
  if (upstream.gone) return 'thought-deleted'
  return listed.ahead > 0 && listed.behind > 0 ? 'diverged' : 'tracked'
}

/** Commits the push will send. A deleted upstream is pushed again, so count what the remote has on no branch. */
async function commitsToPush(folder: GitFolder, branch: string, upstream: Upstream): Promise<number> {
  return upstream.gone
    ? commitCount(folder, localBranchRef(branch), `--remotes=${upstream.remote}`)
    : commitCount(folder, `${upstream.ref}..${localBranchRef(branch)}`)
}

/** One refspec to push, and what a refusal of it names. */
interface PushRequest {
  remote: string
  refspec: string
  branch: string
  /** The remote branch as the status bar names it: origin/main. */
  upstreamName: string
  /** How the branch stood with it before the push. One that tracked nothing is made to track it. */
  onto: PushedOnto
}

/**
 * `git push --porcelain` of one refspec, answering git's report for it. A refusal (the remote
 * has commits the branch lacks, or a hook declined) becomes one line naming the branch.
 */
async function pushRef(folder: GitFolder, { remote, refspec, branch, upstreamName, onto }: PushRequest): Promise<PushedRef> {
  const options = onto === 'untracked' ? ['--set-upstream'] : []
  const stdout = await networkGit(folder, ['push', '--porcelain', ...options, '--', remote, refspec]).catch(
    explainRefusal((error) => {
      const [report] = parsePushPorcelain(error.stdout)
      return report?.flag === PUSH_FLAG.rejected ? pushRefusal(report.summary, { branch, upstream: upstreamName, onto }) : null
    }),
  )
  const [report] = parsePushPorcelain(stdout)
  if (!report) throw new GitError(`git didn’t say whether ${branch} was pushed`)
  return report
}

/** Fails unless `branch` is the one checked out: a pull merges into the working folder. */
async function assertCheckedOut(folder: GitFolder, branch: string): Promise<void> {
  const current = await checkedOutBranch(folder)
  if (current === null) throw new GitError(NO_BRANCH_CHECKED_OUT)
  if (current !== branch) throw new GitError(`${branch} isn’t checked out; ${current} is`)
}

/** Commits `ref` has that HEAD lacks (behind), and the other way round (ahead). */
async function divergenceFrom(folder: GitFolder, ref: string): Promise<{ behind: number; ahead: number }> {
  const [behind, ahead] = await Promise.all([commitCount(folder, `HEAD..${ref}`), commitCount(folder, `${ref}..HEAD`)])
  return { behind, ahead }
}

async function fastForward(
  folder: GitFolder,
  upstream: Upstream,
  offerStash = false,
): Promise<{ message: string; blocked: BlockedChanges } | null> {
  // Set to stash by itself (merge.autoStash), git would leave conflict markers in the files and call the pull done.
  return git(folder, ['merge', '--ff-only', '--no-autostash', '--quiet', upstream.ref]).then(
    () => null,
    whenGitFails(async (error) => {
      const refusal = pullRefusal(error.stderr, upstream.name)
      if (offerStash && refusal) {
        const blocked = overwrittenFiles(error.stderr, 'merge')
        if (blocked) return { message: refusal, blocked: { ...blocked, onReturn: await carryingTo(folder, upstream.ref) } }
      }
      throw refusal === null ? error : new GitError(refusal, error.stderr, error.stdout)
    }),
  )
}
