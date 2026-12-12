import type { WorkingTreeChange } from '@/types/git'
import { pluralize } from './format'
import type { StagingRow } from './staging'
import { noUncommittedChanges } from './workingTree'

// Discarding uncommitted changes: putting tracked files back as they were in HEAD (unstaging them too),
// moving files no commit has to the Recycle Bin, or discarding one block of a file's unstaged
// changes. Both data sources and the UI share these rules and words.

/** Whether a change can be discarded here: files and untracked folders can; submodules are discarded inside themselves. */
export function canDiscard(change: Pick<WorkingTreeChange, 'kind'>): boolean {
  return change.kind !== 'submodule'
}

/** Whether a single block (run) of a row's diff can be discarded: a tracked, non-conflicted file's unstaged half. */
export function canDiscardRun(row: StagingRow | undefined): boolean {
  return row !== undefined && row.group === 'unstaged' && row.kind === 'file' && !row.untracked && !row.conflicted && !row.insideSubmodule
}

/** Why `path` can't be discarded, going by what `status` lists now; null when it can. */
export function refusalToDiscard(change: WorkingTreeChange | undefined, path: string): string | null {
  if (!change) return noUncommittedChanges(path)
  if (!canDiscard(change)) return cannotDiscardSubmodule(path)
  return null
}

export function cannotDiscardSubmodule(path: string): string {
  return `Changes in ${path} must be discarded inside the submodule itself`
}

export function cannotDiscardUntrackedRun(path: string): string {
  return `${path} is an untracked file: discard the whole file instead`
}

/** Why `path` can't go back to the last commit: `inTheWay` is where it goes, and there is no other copy of that. */
export function discardWouldOverwrite(path: string, inTheWay: string): string {
  if (inTheWay === path) return `discarding ${path} would overwrite the file that is there now, which git doesn’t track: move it first`
  return `discarding ${path} would overwrite ${inTheWay}: discard or move it first`
}

export function notMovedToRecycleBin(path: string, reason: string): string {
  return `couldn’t move ${path} to the Recycle Bin: ${reason}`
}

export const NOTHING_TO_DISCARD_ALL = 'Nothing here can be discarded'

export function discardedMessage(paths: string[]): string {
  return `Discarded ${paths.length === 1 ? paths[0]! : pluralize(paths.length, 'file', 'files')}`
}

export function runDiscardedMessage(path: string): string {
  return `Discarded a block of ${path}`
}

/** How many paths the question names before counting the rest. */
const NAMED_IN_QUESTION = 5

/** What the app asks before discarding. */
export interface DiscardQuestion {
  title: string
  confirmLabel: string
  /** What will happen to the files, and whether that can be undone: a sentence for each kind of file there is. */
  effects: string[]
  names: string[]
  /** How many more files there are than are named. */
  more: number
}

/** The question before discarding these changes: one file's, or every one there is (`all`). */
export function discardQuestion(changes: WorkingTreeChange[], all: boolean): DiscardQuestion {
  const added = changes.filter(isNew)
  const tracked = changes.filter((change) => !isNew(change))
  const paths = [...new Set(changes.map((change) => change.path))]
  return {
    title: all ? `Discard all ${pluralize(paths.length, 'changed file', 'changed files')}?` : `Discard ${paths[0]}?`,
    confirmLabel: all ? 'Discard all' : 'Discard',
    effects: [
      ...(tracked.length > 0 ? [goBackEffect(tracked, changes.length === 1)] : []),
      ...(added.length > 0 ? [recycleBinEffect(added, changes.length === 1)] : []),
    ],
    names: paths.slice(0, NAMED_IN_QUESTION),
    more: Math.max(paths.length - NAMED_IN_QUESTION, 0),
  }
}

/** The question before discarding one block of a file's unstaged changes. */
export function discardRunQuestion(path: string, lineNo: number): DiscardQuestion {
  return {
    title: `Discard block at line ${lineNo}?`,
    confirmLabel: 'Discard block',
    effects: ['The block’s unstaged changes will be reverted. This can’t be undone.'],
    names: [path],
    more: 0,
  }
}

/** The last commit doesn't have the file, so it can't go back to that; its only copy is the one on disk. */
function isNew(change: WorkingTreeChange): boolean {
  return change.untracked || change.status === 'A'
}

function goBackEffect(tracked: WorkingTreeChange[], alone: boolean): string {
  const one = tracked.length === 1
  const files = alone ? 'The file' : pluralize(tracked.length, 'file', 'files')
  const goBack = one ? 'goes back to how it was' : 'go back to how they were'
  const staged = tracked.some((change) => change.stagedHalf !== null) ? `, ${one ? 'its' : 'their'} staged changes included` : ''
  return `${files} ${goBack} in the last commit${staged}. This can’t be undone.`
}

function recycleBinEffect(added: WorkingTreeChange[], alone: boolean): string {
  const files = alone ? `The new ${added[0]!.kind === 'folder' ? 'folder' : 'file'}` : pluralize(added.length, 'new file', 'new files')
  return `${files} will be moved to the Recycle Bin.`
}
