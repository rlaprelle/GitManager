import type { ChangeHalf, StagedState, StagingGroup, WorkingTreeChange } from '@/types/git'
import { pluralize } from './format'
import { noUncommittedChanges } from './workingTree'

// The uncommitted changes as the file list shows them: in two groups, Staged and Not staged. A change that is
// partly staged is a row in each, and each row is its own half of the change, with that half's status and diff.
// Both data sources word staging with these, so the mock and real git can't drift apart.

/**
 * One row of the uncommitted changes' list: one half of a change, in the group it belongs to, with that half's status
 * (and its `insideSubmodule`, when it has one).
 */
export interface StagingRow extends WorkingTreeChange {
  group: StagingGroup
  insideSubmodule?: true
}

/** Which row is selected, by what a re-read can't change: its group and its path. */
export interface StagingKey {
  group: StagingGroup
  path: string
}

/** The rows, the staged ones first, each group in the changes' own (git's) order. */
export function stagingRows(changes: WorkingTreeChange[]): StagingRow[] {
  return [...rowsIn(changes, 'staged'), ...rowsIn(changes, 'unstaged')]
}

function rowsIn(changes: WorkingTreeChange[], group: StagingGroup): StagingRow[] {
  return changes.flatMap((change) => {
    const half = halfIn(change, group)
    return half ? [rowOf(change, group, half)] : []
  })
}

/** The half of a change a group lists; null when the group doesn't list it. */
export function halfIn(change: WorkingTreeChange, group: StagingGroup): ChangeHalf | null {
  return group === 'staged' ? change.stagedHalf : change.unstagedHalf
}

function rowOf(change: WorkingTreeChange, group: StagingGroup, { oldPath, ...half }: ChangeHalf): StagingRow {
  const { oldPath: _wholeChangesOldPath, ...rest } = change
  return { ...rest, ...half, ...(oldPath === undefined ? {} : { oldPath }), group }
}

/** Whether a row can go to the other group: all but a submodule's half that is only changes inside it. */
export function canMove(row: StagingRow): boolean {
  return !row.insideSubmodule
}

/**
 * Why `path` can't be moved out of `group` (staged out of Not staged, unstaged out of Staged), going by the changes
 * git lists now; null when it can. Both sources refuse with this, so they refuse the same paths in the same words.
 */
export function refusalToMove(change: WorkingTreeChange | undefined, path: string, group: StagingGroup): string | null {
  if (!change) return noUncommittedChanges(path)
  const half = halfIn(change, group)
  if (!half) return group === 'staged' ? nothingToUnstage(path) : nothingToStage(path)
  if (half.insideSubmodule) return changesInsideSubmodule(path)
  return null
}

/** How much of a change is staged, from its two halves. */
export function stagedStateOf(stagedHalf: ChangeHalf | null, unstagedHalf: ChangeHalf | null): StagedState {
  if (!stagedHalf) return 'none'
  return unstagedHalf ? 'part' : 'all'
}

/** How many rows a group has. */
export function groupCount(rows: StagingRow[], group: StagingGroup): number {
  return rows.filter((row) => row.group === group).length
}

/** Where a row's button moves it. */
export function otherGroup(group: StagingGroup): StagingGroup {
  return group === 'staged' ? 'unstaged' : 'staged'
}

export function keyOf(row: StagingRow): StagingKey {
  return { group: row.group, path: row.path }
}

/**
 * The row to select once the rows have been read again: the same one, by group and path; else the same path in the
 * other group (staged or unstaged meanwhile); else the first.
 */
export function keptRow(rows: StagingRow[], key: StagingKey | undefined): number {
  if (!key) return 0
  const same = rows.findIndex((row) => row.group === key.group && row.path === key.path)
  if (same >= 0) return same
  return Math.max(
    rows.findIndex((row) => row.path === key.path),
    0,
  )
}

/**
 * The row to select after the row at `moved` went to the other group: in the group it left, the row that took its
 * place (the next one, or the last when it was last). Only when that group is empty now does the selection follow
 * the file.
 */
export function rowAfterMove(before: StagingRow[], moved: number, after: StagingRow[]): number {
  const row = before[moved]
  if (!row) return keptRow(after, undefined)
  const place = moved - before.findIndex((candidate) => candidate.group === row.group)
  const left = after.flatMap((candidate, index) => (candidate.group === row.group ? [index] : []))
  if (left.length === 0) return keptRow(after, { group: otherGroup(row.group), path: row.path })
  return left[Math.min(place, left.length - 1)]!
}

/**
 * What Stage all sends: every path not staged that can be (`canMove`), but a conflicted one. Staging a conflicted
 * file tells git it is resolved, conflict markers and all, so that is done one file at a time, on purpose.
 */
export function pathsToStageAll(rows: StagingRow[]): string[] {
  return rows.filter((row) => row.group === 'unstaged' && canMove(row) && !row.conflicted).map((row) => row.path)
}

/** What Unstage all sends: every staged path. */
export function pathsToUnstageAll(rows: StagingRow[]): string[] {
  return rows.filter((row) => row.group === 'staged').map((row) => row.path)
}

/** A path asked to be staged that has nothing left to stage. */
export function nothingToStage(path: string): string {
  return `${path} has no changes to stage`
}

/** A path asked to be unstaged that has nothing staged. */
export function nothingToUnstage(path: string): string {
  return `${path} has nothing staged`
}

/** A submodule's half that is only changes inside it: they are committed in the submodule, not here. */
export function changesInsideSubmodule(path: string): string {
  return `Changes inside ${path} are committed in the submodule itself`
}

export const NO_PATHS = 'No files were named'

/** Stage all, with nothing left it would stage: only a conflicted file, or changes inside a submodule. */
export const NOTHING_TO_STAGE_ALL = 'Nothing here can be staged all at once'

export function stagedMessage(paths: string[]): string {
  return `Staged ${namedOrCounted(paths)}`
}

export function unstagedMessage(paths: string[]): string {
  return `Unstaged ${namedOrCounted(paths)}`
}

function namedOrCounted(paths: string[]): string {
  return paths.length === 1 ? paths[0]! : pluralize(paths.length, 'file', 'files')
}
