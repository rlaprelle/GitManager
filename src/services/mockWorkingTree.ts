import type { SampleFileChange, SampleWorkingTreeChange } from '@/data/sampleTypes'
import type { FileDiff, Hunk, StagingGroup } from '@/types/git'
import { NOTHING_STAGED } from '@/lib/commit'
import { NO_PATHS, halfIn, nothingToStage, nothingToUnstage } from '@/lib/staging'
import { noUncommittedChanges } from '@/lib/workingTree'

// What staging, unstaging and committing do to a sample repository's uncommitted changes, as git would: a change
// is staged or unstaged whole, and its halves' diffs follow. Each function answers a new list and changes nothing
// it is given.

/** One half's diff: its own, for a change that is partly staged; otherwise all of the change. */
export function sampleDiffOf(change: SampleWorkingTreeChange, group: StagingGroup): FileDiff {
  if (!halfIn(change, group)) throw new Error(group === 'staged' ? nothingToUnstage(change.path) : nothingToStage(change.path))
  const own = group === 'staged' ? change.stagedDiff : change.unstagedDiff
  return structuredClone(own ?? change.diff)
}

/** Every path staged, or a refusal naming the first that can't be, with nothing staged. */
export function stageSample(tree: SampleWorkingTreeChange[], paths: string[]): SampleWorkingTreeChange[] {
  const named = changesNamed(tree, paths, 'unstaged', nothingToStage)
  return tree.flatMap((change) => (named.has(change) ? staged(change) : [change]))
}

/** Every path unstaged, or a refusal naming the first that can't be, with nothing unstaged. */
export function unstageSample(tree: SampleWorkingTreeChange[], paths: string[]): SampleWorkingTreeChange[] {
  const named = changesNamed(tree, paths, 'staged', nothingToUnstage)
  return tree.flatMap((change) => (named.has(change) ? unstaged(change) : [change]))
}

/** What a commit takes (each change's staged half, as a commit's file), and what it leaves (their unstaged halves). */
export function commitSample(tree: SampleWorkingTreeChange[]): { files: SampleFileChange[]; left: SampleWorkingTreeChange[] } {
  if (!tree.some((change) => change.stagedHalf)) throw new Error(NOTHING_STAGED)
  return takeStaged(tree)
}

/** The same, with nothing staged allowed (an amend may only reword): it takes nothing and leaves everything. */
export function takeStaged(tree: SampleWorkingTreeChange[]): { files: SampleFileChange[]; left: SampleWorkingTreeChange[] } {
  const committed = tree.filter((change) => change.stagedHalf)
  const files = committed.map((change) => ({
    path: change.path,
    ...change.stagedHalf!,
    hunks: hunksOf(sampleDiffOf(change, 'staged')),
  }))
  const left = tree.flatMap((change) => (change.unstagedHalf ? [leftAfterCommit(change)] : []))
  return { files, left }
}

function changesNamed(
  tree: SampleWorkingTreeChange[],
  paths: string[],
  group: StagingGroup,
  refusal: (path: string) => string,
): Set<SampleWorkingTreeChange> {
  if (paths.length === 0) throw new Error(NO_PATHS)
  return new Set(
    paths.map((path) => {
      const change = tree.find((candidate) => candidate.path === path)
      if (!change) throw new Error(noUncommittedChanges(path))
      if (!halfIn(change, group)) throw new Error(refusal(path))
      return change
    }),
  )
}

function staged(change: SampleWorkingTreeChange): SampleWorkingTreeChange[] {
  if (change.kind === 'folder') return folderFilesOf(change)
  const { stagedDiff: _staged, unstagedDiff: _unstaged, ...whole } = change
  const half = { status: change.status, ...(change.oldPath === undefined ? {} : { oldPath: change.oldPath }) }
  const stagedWhole: SampleWorkingTreeChange = { ...whole, untracked: false, conflicted: false, staged: 'all', stagedHalf: half, unstagedHalf: null }
  return [change.diff.kind === 'submodule' && change.diff.changesInside ? submoduleStillChangedInside(stagedWhole, change.diff) : stagedWhole]
}

/** Staging a submodule records its checked-out commit; what changed in its own files is still not staged. */
function submoduleStillChangedInside(
  change: SampleWorkingTreeChange,
  diff: Extract<FileDiff, { kind: 'submodule' }>,
): SampleWorkingTreeChange {
  return {
    ...change,
    staged: 'part',
    unstagedHalf: { status: 'M' },
    stagedDiff: { ...diff, changesInside: false },
    unstagedDiff: { kind: 'submodule', from: diff.to, to: diff.to, changesInside: true },
  }
}

/** An untracked folder staged: its files, each one added. */
function folderFilesOf(folder: SampleWorkingTreeChange): SampleWorkingTreeChange[] {
  return Object.entries(folder.folderFiles ?? {}).map(([path, diff]) => ({
    path,
    status: 'A',
    kind: 'file',
    untracked: false,
    staged: 'all',
    stagedHalf: { status: 'A' },
    unstagedHalf: null,
    conflicted: false,
    diff,
  }))
}

function unstaged(change: SampleWorkingTreeChange): SampleWorkingTreeChange[] {
  if (change.status === 'R') return splitMove(change)
  const { stagedDiff: _staged, unstagedDiff: _unstaged, ...whole } = change
  // A file the last commit hasn't is one git doesn't know again.
  const untracked = change.status === 'A'
  return [{ ...whole, untracked, staged: 'none', stagedHalf: null, unstagedHalf: { status: change.status } }]
}

/** A move unstaged is its two paths: the old one deleted, the new one a file git doesn't know. */
function splitMove(move: SampleWorkingTreeChange): SampleWorkingTreeChange[] {
  const hunks = hunksOf(move.diff)
  const plain = { kind: 'file', conflicted: false, staged: 'none', stagedHalf: null } as const
  return [
    { ...plain, path: move.oldPath!, status: 'D', untracked: false, unstagedHalf: { status: 'D' }, diff: oneSide(hunks, '-') },
    { ...plain, path: move.path, status: 'A', untracked: true, unstagedHalf: { status: 'A' }, diff: oneSide(hunks, '+') },
  ]
}

/** A diff's lines on one side, all of them removed ('-') or added ('+'): as much of the file as the samples know. */
function oneSide(hunks: Hunk[], sign: '-' | '+'): FileDiff {
  return {
    kind: 'hunks',
    hunks: hunks.map((hunk) => ({
      oldStart: sign === '-' ? hunk.oldStart : 0,
      newStart: sign === '+' ? hunk.newStart : 0,
      context: '',
      lines: hunk.lines.filter((line) => line[0] === ' ' || line[0] === sign).map((line) => `${sign}${line.slice(1)}`),
    })),
  }
}

/** Once its staged half is committed, the unstaged half is all that differs from the last commit. */
function leftAfterCommit(change: SampleWorkingTreeChange): SampleWorkingTreeChange {
  const { stagedDiff: _staged, unstagedDiff, oldPath: _oldPath, ...rest } = change
  const half = change.unstagedHalf!
  return { ...rest, ...half, staged: 'none', stagedHalf: null, unstagedHalf: half, diff: unstagedDiff ?? change.diff }
}

function hunksOf(diff: FileDiff): Hunk[] {
  return diff.kind === 'hunks' ? diff.hunks : []
}
