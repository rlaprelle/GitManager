import type { CommitIdentity, UnfinishedOperation } from '@/types/git'
import { pluralize, shortHash } from './format'
import { NO_BRANCH_CHECKED_OUT, type ButtonState } from './remoteButtons'

// Committing what is staged: whether Commit can run and why not, the message, and what both data sources say,
// written once so the button, the mock and real git can't disagree.

/** Why Commit can't run with nothing staged. */
export const NOTHING_STAGED = 'Nothing is staged: stage the changes to commit first'

/** Why Commit can't run without a summary; also what both sources refuse a message with none in. */
export const EMPTY_SUMMARY = 'Write a summary of the commit first'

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

/** What decides whether a commit can be made: what the Commit button knows, and what each source reads first. */
export interface CommitState {
  /** The checked-out branch, or null when HEAD is detached. */
  branch: string | null
  /**
   * The branch the user pressed Commit for, which a source checks is still the one checked out; the button leaves it
   * out, since the branch it shows is the checked-out one.
   */
  expected?: string
  /** How many paths have something staged: the Staged group's rows. */
  stagedCount: number
  /** The message's first line, which the commit is known by. */
  summary: string
  /** Something started outside the app that git is still in the middle of; null when there is none. */
  unfinished: UnfinishedOperation | null
}

export interface CommitButton {
  /** 'Commit 2 files to develop'. */
  label: string
  state: ButtonState
}

/** What the Commit button says, and whether it can be pressed; an unavailable one says why, most fundamental first. */
export function commitButtonFor(commit: CommitState): CommitButton {
  return { label: commitLabel(commit), state: commitAvailability(commit) }
}

function commitLabel({ branch, stagedCount }: CommitState): string {
  const files = stagedCount > 0 ? ` ${pluralize(stagedCount, 'file', 'files')}` : ''
  return branch ? `Commit${files} to ${branch}` : `Commit${files}`
}

function commitAvailability(commit: CommitState): ButtonState {
  const reason = commitRefusal(commit)
  return reason ? { available: false, note: reason } : { available: true, note: null }
}

/**
 * Why a commit can't be made, the most fundamental reason first; null when it can. The button and both sources
 * refuse with this, so all three give the same reason; a source then asks git who commits, last, since only git
 * knows (IDENTITY_MISSING).
 */
export function commitRefusal({ branch, expected, stagedCount, summary, unfinished }: CommitState): string | null {
  if (!branch) return NO_BRANCH_CHECKED_OUT
  if (expected !== undefined && expected !== branch) return branchChangedSince(expected, branch)
  if (unfinished) return unfinishedCommitReason(unfinished)
  if (stagedCount === 0) return NOTHING_STAGED
  if (!summary.trim()) return EMPTY_SUMMARY
  return null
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
