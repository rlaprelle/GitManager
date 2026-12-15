import type { OperationResult, StashEntry, StashPreview, StashRef, StashReturn, StashToResolve, UnfinishedOperation } from '@/types/git'
import { fileList, overwriteRefusal } from './overwrite'
import { CONFLICTS_LEFT, unfinishedReason } from './unfinished'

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
  if (operation === 'conflicts') return CONFLICTS_LEFT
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

/** A stash that comes back as it is: nothing clashes, and every file has its place. */
export const NOTHING_IN_QUESTION: StashReturn = { conflicts: [], unresolvable: [], unsurePlaces: [] }

/** Whether there is something to tell the user, or ask them, before stashed changes are brought back. */
export function needsAnswer({ conflicts, unresolvable, unsurePlaces }: StashReturn): boolean {
  return conflicts.length > 0 || unresolvable.length > 0 || unsurePlaces.length > 0
}

/** Why some files can't be resolved in the app, after their names. */
const NOT_RESOLVABLE = 'can’t be resolved here (deleted on one side, binary, not a plain file, or executable on one side only)'

const STILL_THERE = 'Nothing was changed, and the stash is still there.'

/** Why a stash can't be brought back whatever the user resolves, worded to follow "Failed: "; null when it can. */
export function stashRefusal(entry: Pick<StashEntry, 'index'>, { blockedBy, unresolvable }: StashPreview): string | null {
  if (blockedBy.changed.length > 0 || blockedBy.untracked.length > 0) return overwriteRefusal(blockedBy, BRINGING_STASH_BACK)
  if (unresolvable.length === 0) return null
  return `bringing ${stashRefName(entry.index)} back would conflict in ${fileList(unresolvable)}, which ${NOT_RESOLVABLE}. ${STILL_THERE}`
}

/** Why a stash wasn't brought back when its conflicts in these files weren't resolved first; follows "Failed: ". */
export function stashWouldConflict(entry: Pick<StashEntry, 'index'>, files: string[]): string {
  return `bringing ${stashRefName(entry.index)} back would conflict in ${fileList(files)}. ${STILL_THERE}`
}

/** Why a stash resolved against files that have changed since isn't brought back. */
export const STASH_MOVED_SINCE = 'your files have changed since this stash was worked out. Start again'

/** What bringing a stash back is called when it is refused for what it would overwrite. */
export const BRINGING_STASH_BACK = 'bringing the stash back'

/** What became of the uncommitted changes stashed so that a switch or a pull could go ahead. */
export type StashedChanges =
  /** Left in their stash, as asked. */
  | { kind: 'left' }
  /** Brought back, and their stash removed. */
  | { kind: 'back' }
  /** Not brought back, for this reason; they are all still in the stash (`toResolve`, when resolving its conflicts is all it takes). */
  | { kind: 'stuck'; reason: string; toResolve?: StashToResolve }

/** The changes were to come back, and the stash is still needed. */
export type KeptStash = Extract<StashedChanges, { kind: 'stuck' }>

/** Whether the changes were to come back and the stash is still needed: something the user shouldn't miss. */
export function keptDespiteAsking(stashed: StashedChanges): stashed is KeptStash {
  return stashed.kind === 'stuck'
}

/** What a switch or a pull answers about a stash still there after the changes were to come back; nothing when it isn't. */
export function keptStashResult(stashed: StashedChanges): Pick<OperationResult, 'stashKept' | 'toResolve'> {
  if (!keptDespiteAsking(stashed)) return {}
  return { stashKept: true, ...(stashed.toResolve && { toResolve: stashed.toResolve }) }
}

/** `done` ('Switched to main', 'Pulled 2 commits from origin/main'), with what became of the changes stashed for it. */
export function withStashedChanges(done: string, stashed: StashedChanges): string {
  switch (stashed.kind) {
    case 'left':
      return `${done}; your changes were left in a stash`
    case 'back':
      return `${done} and brought your stashed changes back`
    case 'stuck':
      return `${done}, but ${whyKept(stashed)}`
  }
}

function whyKept({ reason }: KeptStash): string {
  return `your changes are still in a stash: ${reason}`
}

/** Why stashed changes stayed in their stash when these files are where they would go. */
export function bringingBackWouldOverwrite(files: string[]): string {
  return `bringing them back would overwrite ${fileList(files)}`
}

/** Why changes stay in their stash when they would conflict: the files the app can't resolve, if there are any. */
export function bringingBackWouldConflict({ conflicts, unresolvable }: Pick<StashReturn, 'conflicts' | 'unresolvable'>): string {
  const would = 'bringing them back would conflict in'
  return unresolvable.length > 0 ? `${would} ${fileList(unresolvable)}, which ${NOT_RESOLVABLE}` : `${would} ${fileList(conflicts)}`
}

/** A failed switch's or pull's own words, when the changes stashed for it couldn't be put back either. */
export function failedWithChangesStashed(failure: string, kept: KeptStash): string {
  return `${failure.replace(/\.$/, '')}; ${whyKept(kept)}`
}
