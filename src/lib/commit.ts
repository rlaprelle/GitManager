import type { CommitIdentity, UnfinishedOperation } from '@/types/git'
import { pluralize, shortHash } from './format'
import { FORCE_PUSH_IN_TERMINAL, NO_BRANCH_CHECKED_OUT, type ButtonState } from './remoteButtons'

// Committing what is staged: whether Commit can run and why not, the message, and what both data sources say,
// written once so the button, the mock and real git can't disagree.

/** Why Commit can't run with nothing staged. */
export const NOTHING_STAGED = 'Nothing is staged: stage the changes to commit first'

/** Why Commit can't run without a summary; also what both sources refuse a message with none in. */
export const EMPTY_SUMMARY = 'Write a summary of the commit first'

/** Why Amend can't run on a branch with no commit yet. */
export const NO_COMMIT_YET = 'There is no commit to amend yet'

/** What the diff area says in amend mode when nothing has changed since the last commit. */
export const NOTHING_CHANGED = 'Nothing has changed since the last commit'

/** What the message box says in amend mode with nothing staged: the amend is a reword. */
export const REWORD_ONLY = 'Nothing is staged, so amending changes only the message'

/** Git can't make a commit without knowing who makes it. */
export const IDENTITY_MISSING = 'Git needs your name and email before it can commit'

/** How many of a hook's last lines a refusal shows: its verdict is usually at the end. */
export const HOOK_OUTPUT_LINES = 20

const UNFINISHED_NAME: Record<UnfinishedOperation, string> = {
  merge: 'A merge',
  rebase: 'A rebase',
  'cherry-pick': 'A cherry-pick',
  revert: 'A revert',
  conflicts: 'Unresolved conflicts',
}

/**
 * Why Commit can't run while git is in the middle of something started outside the app: a commit then would
 * finish it, which is left to a terminal. Leftover conflicts are resolved by staging each file.
 */
export function unfinishedCommitReason(operation: UnfinishedOperation): string {
  if (operation === 'conflicts') return `${UNFINISHED_NAME.conflicts} are left from outside Git Manager: resolve and stage them first`
  return `${UNFINISHED_NAME[operation]} is in progress here, started outside Git Manager: finish or abort it in a terminal first`
}

/** The message git records: the summary on one line, then a blank line and the description, when there is one. */
export function commitMessageOf(summary: string, description: string): string {
  const body = description.replace(/\s+$/, '')
  const subject = summary.replace(/\s+/g, ' ').trim()
  return body.trim() ? `${subject}\n\n${body}` : subject
}

/** The message’s summary: its first line, which a message with only a description leaves blank. */
export function subjectOf(message: string): string {
  return message.split(/\r?\n/)[0]!.trim()
}

/** What the Commit button needs to know. */
export interface CommitState {
  /** The checked-out branch, or null when HEAD is detached. */
  branch: string | null
  /** How many rows the Staged group has. */
  stagedCount: number
  summary: string
  /** Something started outside the app that git is still in the middle of; null when there is none. */
  unfinished: UnfinishedOperation | null
  /** In amend mode: the full hash of the commit being amended. Absent (or null) for a new commit. */
  amending?: string | null
  /** The checked-out branch's last commit now: null before its first, undefined while the branches aren't known. */
  lastCommit?: string | null
}

export interface CommitButton {
  /** 'Commit 2 files to develop', or 'Amend a1b2c3d'. */
  label: string
  state: ButtonState
}

/** What the Commit button says, and whether it can be pressed; an unavailable one says why, most fundamental first. */
export function commitButtonFor(commit: CommitState): CommitButton {
  return { label: commitLabel(commit), state: commitAvailability(commit) }
}

function commitLabel({ branch, stagedCount, amending }: CommitState): string {
  if (amending) return `Amend ${shortHash(amending)}`
  const files = stagedCount > 0 ? ` ${pluralize(stagedCount, 'file', 'files')}` : ''
  return branch ? `Commit${files} to ${branch}` : `Commit${files}`
}

function commitAvailability(commit: CommitState): ButtonState {
  const reason = commit.amending ? whyNoAmending(commit, commit.amending) : whyNoCommit(commit)
  return reason ? { available: false, note: reason } : { available: true, note: null }
}

function whyNoCommit({ branch, stagedCount, summary, unfinished }: CommitState): string | null {
  if (!branch) return NO_BRANCH_CHECKED_OUT
  if (unfinished) return unfinishedCommitReason(unfinished)
  if (stagedCount === 0) return NOTHING_STAGED
  if (!summary.trim()) return EMPTY_SUMMARY
  return null
}

/** An amend needs no staged changes (it may only reword), but the commit it was opened on must still be the last. */
function whyNoAmending({ branch, summary, unfinished, lastCommit }: CommitState, amending: string): string | null {
  if (!branch) return NO_BRANCH_CHECKED_OUT
  if (unfinished) return unfinishedCommitReason(unfinished)
  if (lastCommit !== undefined && lastCommit !== amending) return lastCommitMoved(branch, amending)
  if (!summary.trim()) return EMPTY_SUMMARY
  return null
}

/** What deciding whether amend mode can be turned on needs to know. */
export interface AmendState {
  branch: string | null
  /** The checked-out branch's last commit: null before its first, undefined while the branches aren't known. */
  lastCommit: string | null | undefined
  unfinished: UnfinishedOperation | null
}

/**
 * Whether the last commit can be amended, and why not. Until the branches are known nothing is held back: the
 * data source refuses in the same words.
 */
export function amendAvailability({ branch, lastCommit, unfinished }: AmendState): ButtonState {
  const reason = whyNoAmend(branch, lastCommit, unfinished)
  return reason ? { available: false, note: reason } : { available: true, note: null }
}

/** Why the last commit can't be amended, most fundamental first; null when it can. Both data sources refuse with these. */
export function whyNoAmend(branch: string | null, lastCommit: string | null | undefined, unfinished: UnfinishedOperation | null): string | null {
  if (!branch) return NO_BRANCH_CHECKED_OUT
  if (unfinished) return unfinishedCommitReason(unfinished)
  if (lastCommit === null) return NO_COMMIT_YET
  return null
}

/** The branch has a new last commit since amend mode was turned on (a commit made in a terminal, say). */
export function lastCommitMoved(branch: string, amending: string): string {
  return `${branch} has moved on from ${shortHash(amending)}: turn Amend last commit off and on again to amend its new last commit`
}

/** A commit's message as the message box shows it: the first line as the summary, the rest as the description. */
export function draftOfMessage(message: string): { summary: string; description: string } {
  const [summary = '', ...rest] = message.replace(/\s+$/, '').split(/\r?\n/)
  return { summary: summary.trim(), description: rest.join('\n').replace(/^(\s*\n)+/, '') }
}

/**
 * The warning amend mode shows when a remote branch already has the commit: it names one (the branch's upstream
 * when that is one of them), and says that the push afterwards needs a force push.
 */
export function pushedAmendWarning(hash: string, branch: string, onRemote: string[], upstream: string | null): string {
  const named = upstream !== null && onRemote.includes(upstream) ? upstream : onRemote[0]!
  const others = onRemote.length > 1 ? ` (and ${pluralize(onRemote.length - 1, 'other remote branch', 'other remote branches')})` : ''
  return `${named}${others} already has ${shortHash(hash)}. Once it is amended, pushing ${branch} needs ${FORCE_PUSH_IN_TERMINAL}`
}

/** What an amend says: 'Amended a1b2c3d on develop, now e4f5a6b: Show the empty cart'. */
export function amendedMessage(before: string, after: string, branch: string, message: string): string {
  return `Amended ${shortHash(before)} on ${branch}, now ${shortHash(after)}: ${subjectOf(message)}`
}

/** What a commit made says: 'Committed a1b2c3d to develop: Show the empty cart'. */
export function committedMessage(hash: string, branch: string, message: string): string {
  return `Committed ${shortHash(hash)} to ${branch}: ${subjectOf(message)}`
}

/** The branch checked out now isn't the one the user saw when they pressed Commit. */
export function branchChangedSince(expected: string, checkedOut: string | null): string {
  return `${checkedOut ?? 'A detached HEAD'} is checked out now, not ${expected}: nothing was committed`
}

/** A hook that refused the commit, with the end of what it said. */
export function hookRefusal(hook: string, output: string): string {
  const lines = output.replace(/\s+$/, '').split(/\r?\n/).slice(-HOOK_OUTPUT_LINES)
  const said = lines.join('\n').trim()
  return said ? `The ${hook} hook refused the commit:\n${said}` : `The ${hook} hook refused the commit, and said nothing`
}

/** What git won't take as a name or email, or null when both will do. */
export function identityProblem({ name, email }: CommitIdentity): string | null {
  if (!name.trim()) return 'Enter your name'
  if (!email.trim()) return 'Enter your email'
  if (/[<>\r\n]/.test(name + email)) return 'A name or email can’t contain <, > or a line break'
  return null
}

export function identitySavedMessage({ name, email }: CommitIdentity): string {
  return `Saved ${name.trim()} <${email.trim()}> in your global git config, for every repository`
}
