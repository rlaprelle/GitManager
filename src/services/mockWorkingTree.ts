import type { SampleFileChange, SampleTexts, SampleWorkingTreeChange } from '@/data/sampleTypes'
import type { FileDiff, Hunk, RunRequest, StagingGroup } from '@/types/git'
import { NOTHING_STAGED } from '@/lib/commit'
import { cannotDiscardUntrackedRun, discardWouldOverwrite, refusalToDiscard } from '@/lib/discard'
import { changeWithRuns, directionFrom, partialHunk, runIn } from '@/lib/partialStaging'
import { NO_PATHS, halfIn, nothingToStage, nothingToUnstage, refusalToMove, stagedStateOf } from '@/lib/staging'
import { applyPatchHunk, hunksBetween } from './mockFileTexts'

// What staging, unstaging and committing do to a sample repository's uncommitted changes, as git would: a change
// is staged or unstaged whole, and its halves' diffs follow; a change the samples have the texts of
// (`changeFromTexts`) may have one run of its lines staged or unstaged too. Each function answers a new list and
// changes nothing it is given.

/** A changed text file as git would list it, with its halves and diffs worked out from its three versions. */
export function changeFromTexts(path: string, texts: SampleTexts): SampleWorkingTreeChange {
  const stagedHalf = texts.head === texts.index ? null : ({ status: 'M' } as const)
  const unstagedHalf = texts.index === texts.workingTree ? null : ({ status: 'M' } as const)
  const hunks = (from: string, to: string): FileDiff => ({ kind: 'hunks', hunks: hunksBetween(from, to) })
  return {
    path,
    status: 'M',
    kind: 'file',
    untracked: false,
    conflicted: false,
    staged: stagedStateOf(stagedHalf, unstagedHalf),
    stagedHalf,
    unstagedHalf,
    texts,
    diff: hunks(texts.head, texts.workingTree),
    stagedDiff: hunks(texts.head, texts.index),
    unstagedDiff: hunks(texts.index, texts.workingTree),
  }
}

/** One half's diff: its own, for a change that is partly staged; otherwise all of the change. */
export function sampleDiffOf(change: SampleWorkingTreeChange, group: StagingGroup): FileDiff {
  if (!halfIn(change, group)) throw new Error(group === 'staged' ? nothingToUnstage(change.path) : nothingToStage(change.path))
  const own = group === 'staged' ? change.stagedDiff : change.unstagedDiff
  return structuredClone(own ?? change.diff)
}

/** Every path staged, or a refusal naming the first that can't be, with nothing staged. */
export function stageSample(tree: SampleWorkingTreeChange[], paths: string[]): SampleWorkingTreeChange[] {
  const named = changesNamed(tree, paths, 'unstaged')
  return tree.flatMap((change) => (named.has(change) ? staged(change) : [change]))
}

/** Every path unstaged, or a refusal naming the first that can't be, with nothing unstaged. */
export function unstageSample(tree: SampleWorkingTreeChange[], paths: string[]): SampleWorkingTreeChange[] {
  const named = changesNamed(tree, paths, 'staged')
  return tree.flatMap((change) => (named.has(change) ? unstaged(change) : [change]))
}

/**
 * What a commit takes (each change's staged half, as a commit's file), and what it leaves (their unstaged halves).
 * The source has refused a commit of nothing first (`commitRefusal`); an amend may take nothing, and only reword.
 */
export function commitSample(tree: SampleWorkingTreeChange[]): { files: SampleFileChange[]; left: SampleWorkingTreeChange[] } {
  const committed = tree.filter((change) => change.stagedHalf)
  const files = committed.map((change) => ({
    path: change.path,
    ...change.stagedHalf!,
    hunks: hunksOf(sampleDiffOf(change, 'staged')),
  }))
  const left = tree.flatMap((change) => (change.unstagedHalf ? [leftAfterCommit(change)] : []))
  return { files, left }
}

/**
 * One run of a file's lines staged (`group` 'unstaged') or unstaged ('staged'), or a refusal, as both sources refuse
 * (`runIn`). The file's only run moves the whole path, as `stageSample`/`unstageSample` do; otherwise its patch is
 * applied to the index's text.
 */
export function moveSampleRun(tree: SampleWorkingTreeChange[], request: RunRequest, group: StagingGroup): SampleWorkingTreeChange[] {
  const change = changeWithRuns(tree, group, request.path) as SampleWorkingTreeChange
  const diff = sampleDiffOf(change, group)
  const hunks = hunksOf(diff)
  const { hunkIndex, whole } = runIn(hunks, request)
  if (whole) return group === 'unstaged' ? stageSample(tree, [request.path]) : unstageSample(tree, [request.path])
  const texts = textsOf(change)
  const { start, end } = request.run
  const direction = directionFrom(group)
  const patch = partialHunk(hunks[hunkIndex]!, (index) => index >= start && index < end, direction)
  const moved = changeFromTexts(change.path, { ...texts, index: applyPatchHunk(texts.index, patch, direction) })
  return tree.map((candidate) => (candidate === change ? moved : candidate))
}

/**
 * Discards every change of the named paths (both staged and unstaged), refusing submodules, unknown paths, and to put
 * a moved file back where there is a new one that isn't named too.
 */
export function discardSample(tree: SampleWorkingTreeChange[], paths: string[]): SampleWorkingTreeChange[] {
  if (paths.length === 0) throw new Error(NO_PATHS)
  for (const path of paths) {
    const change = tree.find((candidate) => candidate.path === path)
    const refusal = refusalToDiscard(change, path)
    if (refusal !== null) throw new Error(refusal)
    const oldPath = change!.oldPath
    if (oldPath !== undefined && !paths.includes(oldPath) && tree.some((candidate) => candidate.path === oldPath)) {
      throw new Error(discardWouldOverwrite(path, oldPath))
    }
  }
  return tree.filter((candidate) => !paths.includes(candidate.path))
}

/**
 * Discards one run of a tracked, non-conflicted file's unstaged changes, reverting those lines in the working tree
 * back to the index (staged changes stay staged).
 */
export function discardSampleRun(tree: SampleWorkingTreeChange[], request: RunRequest): SampleWorkingTreeChange[] {
  const change = changeWithRuns(tree, 'unstaged', request.path) as SampleWorkingTreeChange
  if (change.untracked) throw new Error(cannotDiscardUntrackedRun(request.path))
  const hunks = hunksOf(sampleDiffOf(change, 'unstaged'))
  const { hunkIndex, whole } = runIn(hunks, request)
  if (whole) return discardUnstagedWhole(tree, change)
  const texts = textsOf(change)
  const { start, end } = request.run
  const patch = partialHunk(hunks[hunkIndex]!, (index) => index >= start && index < end, 'unstage')
  const updated = changeFromTexts(change.path, { ...texts, workingTree: applyPatchHunk(texts.workingTree, patch, 'unstage') })
  return tree.map((candidate) => (candidate === change ? updated : candidate))
}

/** Reverts a file's unstaged half back to the index: drops the file if nothing was staged, keeps only staged otherwise. */
function discardUnstagedWhole(tree: SampleWorkingTreeChange[], change: SampleWorkingTreeChange): SampleWorkingTreeChange[] {
  if (!change.stagedHalf) return tree.filter((candidate) => candidate !== change)
  const kept: SampleWorkingTreeChange = change.texts
    ? changeFromTexts(change.path, { ...change.texts, workingTree: change.texts.index })
    : {
        ...change,
        status: change.stagedHalf.status,
        staged: 'all',
        unstagedHalf: null,
        diff: change.stagedDiff ?? change.diff,
        stagedDiff: undefined,
        unstagedDiff: undefined,
      }
  return tree.map((candidate) => (candidate === change ? kept : candidate))
}

/** Only a sample with texts has more than one run. */
function textsOf(change: SampleWorkingTreeChange): SampleTexts {
  if (!change.texts) throw new Error(`The samples have only the diff of ${change.path}`)
  return change.texts
}

function changesNamed(tree: SampleWorkingTreeChange[], paths: string[], group: StagingGroup): Set<SampleWorkingTreeChange> {
  if (paths.length === 0) throw new Error(NO_PATHS)
  return new Set(
    paths.map((path) => {
      const change = tree.find((candidate) => candidate.path === path)
      const refusal = refusalToMove(change, path, group)
      if (refusal !== null) throw new Error(refusal)
      return change!
    }),
  )
}

function staged(change: SampleWorkingTreeChange): SampleWorkingTreeChange[] {
  if (change.kind === 'folder') return folderFilesOf(change)
  if (change.texts) return [changeFromTexts(change.path, { ...change.texts, index: change.texts.workingTree })]
  const { stagedDiff: _staged, unstagedDiff: _unstaged, ...whole } = change
  const half = { status: change.status, ...(change.oldPath === undefined ? {} : { oldPath: change.oldPath }) }
  const stagedWhole: SampleWorkingTreeChange = { ...whole, untracked: false, conflicted: false, staged: 'all', stagedHalf: half, unstagedHalf: null }
  return [change.diff.kind === 'submodule' && change.diff.changesInside ? submoduleStillChangedInside(stagedWhole, change.diff) : stagedWhole]
}

/**
 * Staging a submodule records its checked-out commit; what changed in its own files is still not staged, and can't
 * be here (it is committed in the submodule).
 */
function submoduleStillChangedInside(
  change: SampleWorkingTreeChange,
  diff: Extract<FileDiff, { kind: 'submodule' }>,
): SampleWorkingTreeChange {
  return {
    ...change,
    staged: 'part',
    unstagedHalf: { status: 'M', insideSubmodule: true },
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
  if (change.texts) return [changeFromTexts(change.path, { ...change.texts, index: change.texts.head })]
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
  if (change.texts) return changeFromTexts(change.path, { ...change.texts, head: change.texts.index })
  const { stagedDiff: _staged, unstagedDiff, oldPath: _oldPath, ...rest } = change
  const half = change.unstagedHalf!
  const { insideSubmodule: _halfOnly, ...statusAndPath } = half
  return { ...rest, ...statusAndPath, staged: 'none', stagedHalf: null, unstagedHalf: half, diff: unstagedDiff ?? change.diff }
}

function hunksOf(diff: FileDiff): Hunk[] {
  return diff.kind === 'hunks' ? diff.hunks : []
}
