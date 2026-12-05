import type { Commit, FileChange, WorkingTreeChange } from '@/types/git'
import { splitPath } from './format'

// What both data sources say about the uncommitted changes, written once so the mock and real git can't drift
// apart, and how the history and the diff area word and place them.

/** A path asked about that has no uncommitted changes (any more). */
export function noUncommittedChanges(path: string): string {
  return `${path} has no uncommitted changes`
}

/** A row of the file list is an uncommitted change (rather than a commit's file) when it says what kind of path it is. */
export function isWorkingTreeChange(file: FileChange): file is WorkingTreeChange {
  return 'kind' in file
}

/** An untracked folder ('docs/checkout/') is named like a file, with its slash: { name: 'checkout/', dir: 'docs/' }. */
export function entryName(path: string): { name: string; dir: string } {
  if (!path.endsWith('/')) return splitPath(path)
  const { name, dir } = splitPath(path.slice(0, -1))
  return { name: `${name}/`, dir }
}

/** A word the file list puts beside a change's name, and how it is coloured. */
export interface ChangeMark {
  label: string
  tone: 'conflict' | 'staged' | 'plain'
}

/**
 * What the file list says about an uncommitted change beside its name, most pressing first: a conflict, then
 * how much of it is staged, then what kind of path it is. A commit's file has none.
 */
export function changeMarks(file: FileChange): ChangeMark[] {
  if (!isWorkingTreeChange(file)) return []
  const marks: ChangeMark[] = []
  if (file.conflicted) marks.push({ label: 'conflict', tone: 'conflict' })
  if (file.staged === 'all') marks.push({ label: 'staged', tone: 'staged' })
  if (file.staged === 'part') marks.push({ label: 'partly staged', tone: 'staged' })
  if (file.untracked) marks.push({ label: 'untracked', tone: 'plain' })
  if (file.kind === 'submodule') marks.push({ label: 'submodule', tone: 'plain' })
  return marks
}

/** The lane the Uncommitted changes row's ring sits in: the checked-out branch's tip's, or the first. */
export function uncommittedLane(commits: Commit[], currentBranch: string): number {
  return commits.find((commit) => currentBranch !== '' && commit.refs.includes(currentBranch))?.graph.lane ?? 0
}
