import type { StashEntry, UnfinishedOperation } from '@/types/git'
import type { BlockingUnfinished } from './discard'
import { pluralWord } from './format'

// Stashing uncommitted changes and bringing them back: rules, parsing and wording shared by the UI, the mock
// and real git, so both backends speak the same words.

export const NOTHING_TO_STASH = 'Nothing to stash: there are no uncommitted changes'
export const ONLY_UNTRACKED_TO_STASH = 'Only untracked files have changed: include untracked files to stash them'
export const NO_COMMIT_TO_STASH = 'There is no commit yet: make an initial commit before stashing'
export const STASH_LIST_CHANGED = 'The stash list has changed: refresh and try again'

const UNFINISHED_NAME: Record<UnfinishedOperation, string> = {
  merge: 'A merge',
  rebase: 'A rebase',
  'cherry-pick': 'A cherry-pick',
  revert: 'A revert',
  conflicts: 'Unresolved conflicts',
}

/** Why changes can't be stashed while a merge, rebase, cherry-pick or revert is unfinished outside the app. */
export function unfinishedStashReason(operation: BlockingUnfinished): string {
  return `${UNFINISHED_NAME[operation]} is in progress here, started outside Git Manager: finish or abort it in a terminal first`
}

/** Why a stash can't be applied or popped while git is in the middle of an operation or still has unresolved conflicts. */
export function unfinishedStashApplyReason(operation: UnfinishedOperation): string {
  if (operation === 'conflicts') return `${UNFINISHED_NAME.conflicts} are left from outside Git Manager: resolve or discard them first`
  return `${UNFINISHED_NAME[operation]} is in progress here, started outside Git Manager: finish or abort it in a terminal first`
}

/** Git's reflog name for a stash entry (`stash@{0}`). */
export function stashRefName(index: number): string {
  return `stash@{${index}}`
}

/**
 * Splits git's stash reflog subject (`WIP on main: 9f3a1c2 Subject`, `On feature/x: my message`, or
 * `On (no branch): my message`) into the branch it was made on (null when detached or unknown) and the message.
 */
export function parseStashSubject(raw: string): { branch: string | null; message: string } {
  const trimmed = raw.trim()
  const match = /^(?:WIP on|On) ([^:]+):(.*)$/.exec(trimmed)
  if (!match) return { branch: null, message: trimmed || 'Stashed changes' }
  const branchName = match[1]!.trim()
  const message = match[2]!.trim()
  return {
    branch: branchName === '(no branch)' ? null : branchName,
    message: message || trimmed,
  }
}

export function stashCreatedMessage(message: string, branch: string | null): string {
  const where = branch ? `on ${branch}` : 'on detached HEAD'
  const text = message.trim()
  return text ? `Stashed changes ${where}: ${text}` : `Stashed changes ${where}`
}

export function stashAppliedMessage(entry: Pick<StashEntry, 'index' | 'message'>): string {
  return `Applied ${stashRefName(entry.index)} (stash kept): ${entry.message}`
}

export function stashPoppedMessage(entry: Pick<StashEntry, 'index' | 'message'>): string {
  return `Applied and removed ${stashRefName(entry.index)}: ${entry.message}`
}

export function stashDroppedMessage(entry: Pick<StashEntry, 'index' | 'message'>): string {
  return `Deleted ${stashRefName(entry.index)}: ${entry.message}`
}

const NAMED_FILES = 3

/** 'a, b and c', or 'a, b, c and 2 more'. */
export function shortFileList(files: string[]): string {
  if (files.length <= NAMED_FILES) {
    return files.length === 1 ? files[0]! : `${files.slice(0, -1).join(', ')} and ${files.at(-1)}`
  }
  return `${files.slice(0, NAMED_FILES).join(', ')} and ${files.length - NAMED_FILES} more`
}

/** Message when applying or popping a stash leaves conflicts: names the files and reassures the user the stash stayed. */
export function stashApplyConflictMessage(entry: Pick<StashEntry, 'index' | 'message'>, files: string[]): string {
  const where = files.length > 0 ? ` in ${shortFileList(files)}` : ''
  return `Bringing back ${stashRefName(entry.index)} had conflicts${where}. The stash was kept.`
}

/** Message when a stash cannot be applied because local uncommitted changes would be overwritten. */
export function stashOverwriteRefusal(files: string[], untracked: boolean): string {
  if (untracked) {
    return `untracked ${pluralWord(files.length, 'file', 'files')} ${shortFileList(files)} would be overwritten by bringing the stash back. Move or remove ${pluralWord(files.length, 'it', 'them')} first.`
  }
  return `your changes to ${shortFileList(files)} would be overwritten by bringing the stash back. Commit, stash or discard them first.`
}
