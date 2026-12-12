import type { StashEntry, UnfinishedOperation } from '@/types/git'
import { fileList } from './overwrite'
import { UNFINISHED_NAME, unfinishedReason } from './unfinished'

// Stashing uncommitted changes and bringing them back: rules, parsing and wording shared by the UI, the mock
// and real git, so both backends speak the same words.

export const NOTHING_TO_STASH = 'Nothing to stash: there are no uncommitted changes'
export const ONLY_UNTRACKED_TO_STASH = 'Only untracked files have changed: include untracked files to stash them'
export const NO_COMMIT_TO_STASH = 'There is no commit yet: make an initial commit before stashing'
export const STASH_LIST_CHANGED = 'The stash list has changed: refresh and try again'

/**
 * Why nothing can be stashed, or brought back, while git is in the middle of an operation or conflicts are left
 * unresolved: git can't write a stash of a conflicted file, and would mix another's changes into it.
 */
export function unfinishedStashReason(operation: UnfinishedOperation): string {
  if (operation === 'conflicts') return `${UNFINISHED_NAME.conflicts} are left from outside Git Manager: resolve or discard them first`
  return unfinishedReason(operation)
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

/** Message when applying or popping a stash leaves conflicts: names the files and reassures the user the stash stayed. */
export function stashApplyConflictMessage(entry: Pick<StashEntry, 'index' | 'message'>, files: string[]): string {
  const where = files.length > 0 ? ` in ${fileList(files)}` : ''
  return `Bringing back ${stashRefName(entry.index)} had conflicts${where}. The stash was kept.`
}

/** What bringing a stash back is called when it is refused for what it would overwrite. */
export const BRINGING_STASH_BACK = 'bringing the stash back'

/** What became of the uncommitted changes stashed so that a switch or a pull could go ahead. */
export type StashedChanges =
  /** Left in their stash, as asked. */
  | { kind: 'left' }
  /** Brought back, and their stash removed. */
  | { kind: 'back' }
  /** Brought back with conflicts in these files; the stash was kept. */
  | { kind: 'conflicts'; files: string[] }
  /** Not brought back, for this reason; they are all still in the stash. */
  | { kind: 'stuck'; reason: string }

/** The changes were to come back, and the stash is still needed. */
export type KeptStash = Extract<StashedChanges, { kind: 'conflicts' | 'stuck' }>

/** Whether the changes were to come back and the stash is still needed: something the user shouldn't miss. */
export function keptDespiteAsking(stashed: StashedChanges): stashed is KeptStash {
  return stashed.kind === 'conflicts' || stashed.kind === 'stuck'
}

/** `done` ('Switched to main', 'Pulled 2 commits from origin/main'), with what became of the changes stashed for it. */
export function withStashedChanges(done: string, stashed: StashedChanges): string {
  switch (stashed.kind) {
    case 'left':
      return `${done}; your changes were left in a stash`
    case 'back':
      return `${done} and brought your stashed changes back`
    case 'conflicts':
    case 'stuck':
      return `${done}, but ${whyKept(stashed)}`
  }
}

function whyKept(kept: KeptStash): string {
  return kept.kind === 'conflicts'
    ? `bringing your stashed changes back had conflicts in ${fileList(kept.files)}. The stash was kept.`
    : `your changes are still in a stash: ${kept.reason}`
}

/** Why stashed changes stayed in their stash when these files are where they would go. */
export function bringingBackWouldOverwrite(files: string[]): string {
  return `bringing them back would overwrite ${fileList(files)}`
}

/** A failed switch's or pull's own words, when the changes stashed for it couldn't be put back either, or not cleanly. */
export function failedWithChangesStashed(failure: string, kept: KeptStash): string {
  return `${failure.replace(/\.$/, '')}; ${whyKept(kept)}`
}
