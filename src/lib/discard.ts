import type { UnfinishedOperation, WorkingTreeChange } from '@/types/git'
import { pluralize } from './format'
import { type StagingRow, NO_PATHS } from './staging'
import { noUncommittedChanges } from './workingTree'

// Discarding uncommitted changes: putting tracked files back as they were in HEAD (unstaging them too),
// removing untracked files (to the Recycle Bin on desktop), or discarding one block of a file's unstaged
// changes. Both data sources and the UI share these rules and words.

/** Operations in progress outside the app during which nothing may be discarded. Leftover conflicts alone may be. */
export type BlockingUnfinished = Exclude<UnfinishedOperation, 'conflicts'>

export function isBlockingUnfinished(operation: UnfinishedOperation | null): operation is BlockingUnfinished {
  return operation !== null && operation !== 'conflicts'
}

const UNFINISHED_NAME: Record<BlockingUnfinished, string> = {
  merge: 'A merge',
  rebase: 'A rebase',
  'cherry-pick': 'A cherry-pick',
  revert: 'A revert',
}

/** Why nothing may be discarded while git is in the middle of a merge, rebase, cherry-pick or revert. */
export function unfinishedDiscardReason(operation: BlockingUnfinished): string {
  return `${UNFINISHED_NAME[operation]} is in progress here, started outside Git Manager: finish or abort it in a terminal first`
}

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

/** Every unique path in `changes` that Discard all can discard (submodules stay out). */
export function pathsToDiscardAll(changes: WorkingTreeChange[]): string[] {
  return changes.filter(canDiscard).map((change) => change.path)
}

export function cannotDiscardSubmodule(path: string): string {
  return `Changes in ${path} must be discarded inside the submodule itself`
}

export function cannotDiscardUntrackedRun(path: string): string {
  return `${path} is an untracked file: discard the whole file instead`
}

export const NOTHING_TO_DISCARD_ALL = 'Nothing here can be discarded'

export function discardedMessage(paths: string[]): string {
  return `Discarded ${paths.length === 1 ? paths[0]! : pluralize(paths.length, 'file', 'files')}`
}

export function runDiscardedMessage(path: string): string {
  return `Discarded a block of ${path}`
}

export { NO_PATHS }

/** How many paths the confirmation dialog names before summarising the rest. */
const NAMED_IN_DIALOG = 5

export interface DiscardSummary {
  title: string
  confirmLabel: string
  names: string[]
  more: number
  hasTracked: boolean
  hasUntracked: boolean
  hasStaged: boolean
}

/** What the confirmation dialog names and warns about when discarding one or more files. */
export function discardSummary(changes: WorkingTreeChange[], all: boolean): DiscardSummary {
  const names = changes.slice(0, NAMED_IN_DIALOG).map((change) => change.path)
  const more = Math.max(changes.length - NAMED_IN_DIALOG, 0)
  const hasTracked = changes.some((change) => !change.untracked)
  const hasUntracked = changes.some((change) => change.untracked)
  const hasStaged = changes.some((change) => change.stagedHalf !== null)
  const title = all
    ? `Discard all ${pluralize(changes.length, 'changed file', 'changed files')}?`
    : changes.length === 1
      ? `Discard ${changes[0]!.path}?`
      : `Discard ${pluralize(changes.length, 'file', 'files')}?`
  const confirmLabel = all ? 'Discard all' : 'Discard'
  return { title, confirmLabel, names, more, hasTracked, hasUntracked, hasStaged }
}
