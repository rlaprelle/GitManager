import { join } from 'node:path'
import {
  IDENTITY_MISSING,
  amendedMessage,
  commitRefusal,
  committedMessage,
  hookRefusal,
  identityProblem,
  identitySavedMessage,
  subjectOf,
  whyNoAmend,
} from '../../../src/lib/commit'
import type { AmendPreview, CommitIdentity, CommitRequest, IdentityCheck, OperationResult } from '../../../src/types/git'
import { checkedOutBranch, unfinishedOperation } from './merge'
import { GitError } from './host/runGit'
import { readWorkingTree } from './workingTree'
import { type GitFolder, runGitIn } from './host/GitHost'

// Committing what is staged, and who git says commits. `git commit` itself makes the commit, so the repository's
// hooks run (never --no-verify) and it is signed as the user's config says: the app adds nothing to either.

/**
 * Commits the index on the checked-out branch, after refusing (with `commitRefusal`, as the button and the mock do)
 * whatever git would refuse less clearly or shouldn't be asked to do, then a commit git doesn't know who makes.
 */
export async function commitStaged(folder: GitFolder, { message, branch, amend }: CommitRequest): Promise<OperationResult> {
  const [checkedOut, unfinished, changes, last] = await Promise.all([
    checkedOutBranch(folder),
    unfinishedOperation(folder),
    readWorkingTree(folder),
    amend === undefined ? undefined : lastCommitOrNull(folder),
  ])
  const stagedCount = changes.filter((change) => change.stagedHalf).length
  const summary = subjectOf(message)
  const refusal = commitRefusal({ branch: checkedOut, expected: branch, unfinished, stagedCount, summary, amending: amend, lastCommit: last })
  if (refusal !== null) throw new GitError(refusal)
  if (!(await identityReady(folder))) throw new GitError(IDENTITY_MISSING)
  if (amend !== undefined) return amendLastCommit(folder, branch, amend, message)
  await commitWithHooksTraced(folder, message, [])
  return { message: committedMessage(await lastCommit(folder), branch, message) }
}

/**
 * `git commit --amend`: the branch's last commit made again with this message and whatever is staged (nothing, for a
 * reword). The commit the user saw is never handed to git: `commitRefusal` has compared it with what git says HEAD is.
 */
async function amendLastCommit(folder: GitFolder, branch: string, amending: string, message: string): Promise<OperationResult> {
  await commitWithHooksTraced(folder, message, ['--amend'])
  return { message: amendedMessage(amending, await lastCommit(folder), branch, message) }
}

/**
 * The commit Amend would make again: the checked-out branch's last, its whole message (`%B`, as written), and the
 * remote branches that have it already, in git's order (a symbolic ref such as origin/HEAD isn't a branch).
 */
export async function previewAmend(folder: GitFolder): Promise<AmendPreview> {
  const [branch, unfinished, hash] = await Promise.all([checkedOutBranch(folder), unfinishedOperation(folder), lastCommitOrNull(folder)])
  const refusal = whyNoAmend(branch, hash, unfinished)
  if (refusal !== null) throw new GitError(refusal)
  const [message, remotes] = await Promise.all([
    runGitIn(folder, ['show', '--no-patch', '--format=%B', hash!]),
    runGitIn(folder, ['for-each-ref', `--contains=${hash!}`, '--format=%(refname)%00%(symref)', 'refs/remotes/']),
  ])
  return { hash: hash!, message: message.replace(/\s+$/, ''), onRemote: remoteBranchesListed(remotes) }
}

/** `for-each-ref`'s lines of ref and symref: the branches, named as the branch list names them. */
function remoteBranchesListed(output: string): string[] {
  return output
    .split('\n')
    .map((line) => line.split('\0'))
    .filter(([ref, symref]) => ref && !symref)
    .map(([ref]) => ref!.slice('refs/remotes/'.length))
}

async function lastCommit(folder: GitFolder): Promise<string> {
  return (await runGitIn(folder, ['rev-parse', '--verify', 'HEAD'])).trim()
}

/** HEAD's commit, or null before the branch's first (git exits 1, saying nothing, with --quiet). */
async function lastCommitOrNull(folder: GitFolder): Promise<string | null> {
  const hash = (await runGitIn(folder, ['rev-parse', '--verify', '--quiet', 'HEAD'], { okExitCodes: [1] })).trim()
  return hash || null
}

/**
 * `git commit -F -`, the message on its input, exactly as written. Git says only that a hook failed, not which:
 * its trace2 event stream does (`GIT_TRACE2_EVENT`, written to a file of this call's own), so a refusal names the
 * hook and ends with what it said.
 */
async function commitWithHooksTraced(folder: GitFolder, message: string, options: string[]): Promise<void> {
  const { host } = folder
  const traceFolder = await host.temporaryFolder('git-manager-commit-')
  const trace = join(traceFolder, 'trace.json')
  const env = { GIT_TRACE2_EVENT: host.toGitPath(trace) }
  try {
    // Git appends to it: made first, it is there to read even when git stopped before writing to it.
    await host.files.writeFile(trace, '')
    await runGitIn(folder, ['commit', '--quiet', ...options, '-F', '-'], { input: message, env }).catch(async (error: GitError) => {
      throw await withRefusingHook(error, await host.files.readText(trace))
    })
  } finally {
    await host.files.rm(traceFolder, { recursive: true, force: true })
  }
}

/** The failure, named as the hook's refusal when a hook refused; git's own message otherwise (a signing failure). */
async function withRefusingHook(error: GitError, trace: string): Promise<GitError> {
  const hook = refusingHook(trace)
  return hook === null ? error : new GitError(hookRefusal(hook, error.stderr + error.stdout), error.stderr, error.stdout)
}

/** The fields of a trace2 event that say a hook started or how it ended. */
interface TraceEvent {
  event?: string
  sid?: string
  child_id?: number
  child_class?: string
  hook_name?: string
  code?: number
}

/**
 * The hook that failed, from a trace2 event stream: a `child_start` of class `hook` and the `child_exit` with the
 * same `child_id` and a code other than 0. Only the events of git's own process count (the first event's `sid`):
 * a hook that runs git adds the events of a process of its own, whose children are nothing to do with the commit.
 */
export function refusingHook(trace: string): string | null {
  const events = trace.split('\n').flatMap(parsedEvent)
  const own = events[0]?.sid
  const hooks = new Map<number | undefined, string>()
  for (const event of events.filter(({ sid }) => sid === own)) {
    if (event.event === 'child_start' && event.child_class === 'hook' && event.hook_name) hooks.set(event.child_id, event.hook_name)
    const hook = hooks.get(event.child_id)
    if (event.event === 'child_exit' && event.code !== 0 && hook !== undefined) return hook
  }
  return null
}

/** One line of the stream: an event, or nothing for a line that isn't one (a blank one, or one cut short). */
function parsedEvent(line: string): TraceEvent[] {
  try {
    const event: unknown = JSON.parse(line)
    return typeof event === 'object' && event !== null ? [event as TraceEvent] : []
  } catch {
    return []
  }
}

/** Whether git knows who commits (`git var` fails as `git commit` would), and what its config has for the name and email. */
export async function commitIdentity(folder: GitFolder): Promise<IdentityCheck> {
  const [ready, name, email] = await Promise.all([identityReady(folder), configValue(folder, 'user.name'), configValue(folder, 'user.email')])
  return { ready, name, email }
}

/** Both identities git commits with, as it would make them: from the environment, the config, or what it guesses. */
async function identityReady(folder: GitFolder): Promise<boolean> {
  const known = (variable: string) =>
    runGitIn(folder, ['var', variable]).then(
      () => true,
      () => false,
    )
  const [author, committer] = await Promise.all([known('GIT_AUTHOR_IDENT'), known('GIT_COMMITTER_IDENT')])
  return author && committer
}

/** A config value, '' where none is set (git exits 1). */
async function configValue(folder: GitFolder, key: string): Promise<string> {
  return (await runGitIn(folder, ['config', '--get', key], { okExitCodes: [1] })).trim()
}

/** Saves the name and email in the user's global config. `--` before each, so a name like '-x' is a value, not an option. */
export async function saveCommitIdentity(folder: GitFolder, identity: CommitIdentity): Promise<OperationResult> {
  const problem = identityProblem(identity)
  if (problem !== null) throw new GitError(problem)
  await runGitIn(folder, ['config', '--global', '--', 'user.name', identity.name.trim()])
  await runGitIn(folder, ['config', '--global', '--', 'user.email', identity.email.trim()])
  return { message: identitySavedMessage(identity) }
}
