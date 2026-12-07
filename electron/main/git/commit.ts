import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  EMPTY_SUMMARY,
  IDENTITY_MISSING,
  NOTHING_STAGED,
  branchChangedSince,
  committedMessage,
  hookRefusal,
  identityProblem,
  identitySavedMessage,
  subjectOf,
  unfinishedCommitReason,
} from '../../../src/lib/commit'
import { NO_BRANCH_CHECKED_OUT } from '../../../src/lib/remoteButtons'
import type { CommitIdentity, CommitRequest, IdentityCheck, OperationResult } from '../../../src/types/git'
import { checkedOutBranch, unfinishedOperation } from './merge'
import { GitError, runGit } from './runGit'
import { readWorkingTree } from './workingTree'

// Committing what is staged, and who git says commits. `git commit` itself makes the commit, so the repository's
// hooks run (never --no-verify) and it is signed as the user's config says: the app adds nothing to either.

/**
 * Commits the index on the checked-out branch, after refusing, in the order the user can do something about,
 * whatever git would refuse less clearly or shouldn't be asked to do.
 */
export async function commitStaged(folder: string, { message, branch }: CommitRequest): Promise<OperationResult> {
  if (!subjectOf(message)) throw new GitError(EMPTY_SUMMARY)
  await refuseAnotherBranch(folder, branch)
  const unfinished = await unfinishedOperation(folder)
  if (unfinished !== null) throw new GitError(unfinishedCommitReason(unfinished))
  if (!(await readWorkingTree(folder)).some((change) => change.stagedHalf)) throw new GitError(NOTHING_STAGED)
  if (!(await identityReady(folder))) throw new GitError(IDENTITY_MISSING)
  await commitWithHooksTraced(folder, message)
  const hash = (await runGit(folder, ['rev-parse', '--verify', 'HEAD'])).trim()
  return { message: committedMessage(hash, branch, message) }
}

async function refuseAnotherBranch(folder: string, expected: string): Promise<void> {
  const checkedOut = await checkedOutBranch(folder)
  if (checkedOut === null) throw new GitError(NO_BRANCH_CHECKED_OUT)
  if (checkedOut !== expected) throw new GitError(branchChangedSince(expected, checkedOut))
}

/**
 * `git commit -F -`, the message on its input, exactly as written. Git says only that a hook failed, not which:
 * its trace2 event stream does (`GIT_TRACE2_EVENT`, written to a file of this call's own), so a refusal names the
 * hook and ends with what it said.
 */
async function commitWithHooksTraced(folder: string, message: string): Promise<void> {
  const traceFolder = await mkdtemp(join(tmpdir(), 'git-manager-commit-'))
  const trace = join(traceFolder, 'trace.json')
  try {
    await runGit(folder, ['commit', '--quiet', '-F', '-'], { input: message, env: { GIT_TRACE2_EVENT: trace } }).catch(
      async (error: GitError) => {
        throw await withRefusingHook(error, trace)
      },
    )
  } finally {
    await rm(traceFolder, { recursive: true, force: true })
  }
}

/** The failure, named as the hook's refusal when a hook refused; git's own message otherwise (a signing failure). */
async function withRefusingHook(error: GitError, trace: string): Promise<GitError> {
  // 'a+' creates the file when git never started to write it, rather than failing with the wrong error.
  const hook = refusingHook(await readFile(trace, { encoding: 'utf8', flag: 'a+' }))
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
export async function commitIdentity(folder: string): Promise<IdentityCheck> {
  const [ready, name, email] = await Promise.all([identityReady(folder), configValue(folder, 'user.name'), configValue(folder, 'user.email')])
  return { ready, name, email }
}

/** Both identities git commits with, as it would make them: from the environment, the config, or what it guesses. */
async function identityReady(folder: string): Promise<boolean> {
  const known = (variable: string) =>
    runGit(folder, ['var', variable]).then(
      () => true,
      () => false,
    )
  const [author, committer] = await Promise.all([known('GIT_AUTHOR_IDENT'), known('GIT_COMMITTER_IDENT')])
  return author && committer
}

/** A config value, '' where none is set (git exits 1). */
async function configValue(folder: string, key: string): Promise<string> {
  return (await runGit(folder, ['config', '--get', key], { okExitCodes: [1] })).trim()
}

/** Saves the name and email in the user's global config. `--` before each, so a name like '-x' is a value, not an option. */
export async function saveCommitIdentity(folder: string, identity: CommitIdentity): Promise<OperationResult> {
  const problem = identityProblem(identity)
  if (problem !== null) throw new GitError(problem)
  await runGit(folder, ['config', '--global', '--', 'user.name', identity.name.trim()])
  await runGit(folder, ['config', '--global', '--', 'user.email', identity.email.trim()])
  return { message: identitySavedMessage(identity) }
}
