import { describe, expect, it } from 'vitest'
import type { WorkingTreeChange } from '@/types/git'
import { noUncommittedChanges } from '../workingTree'
import {
  NOTHING_TO_STAGE_ALL,
  NO_PATHS,
  canMove,
  changesInsideSubmodule,
  groupCount,
  halfIn,
  keptRow,
  keyOf,
  nothingToStage,
  nothingToUnstage,
  otherGroup,
  pathsToStageAll,
  pathsToUnstageAll,
  refusalToMove,
  rowAfterMove,
  stagedMessage,
  stagedStateOf,
  stagingRows,
  unstagedMessage,
} from '../staging'

const change = (path: string, fields: Partial<WorkingTreeChange> = {}): WorkingTreeChange => ({
  path,
  status: 'M',
  kind: 'file',
  untracked: false,
  staged: 'none',
  stagedHalf: null,
  unstagedHalf: { status: 'M' },
  conflicted: false,
  ...fields,
})

const partly = change('both.ts', { status: 'A', staged: 'part', stagedHalf: { status: 'A' }, unstagedHalf: { status: 'M' } })
const moved = change('new.ts', { status: 'R', oldPath: 'old.ts', staged: 'all', stagedHalf: { status: 'R', oldPath: 'old.ts' }, unstagedHalf: null })
const edited = change('edited.ts')
const conflicted = change('clash.ts', { conflicted: true })
/** A submodule whose commit was staged, with changes inside it left: those can't be staged here. */
const submodule = change('libs/core', {
  kind: 'submodule',
  staged: 'part',
  stagedHalf: { status: 'M' },
  unstagedHalf: { status: 'M', insideSubmodule: true },
})

describe('stagingRows', () => {
  it('lists the staged halves first, then the unstaged ones, each with its own status', () => {
    const rows = stagingRows([edited, partly, moved])
    expect(rows.map(({ group, path, status }) => [group, path, status])).toEqual([
      ['staged', 'both.ts', 'A'],
      ['staged', 'new.ts', 'R'],
      ['unstaged', 'edited.ts', 'M'],
      ['unstaged', 'both.ts', 'M'],
    ])
  })

  it('gives a moved half its old path, and no other half one', () => {
    const half = { ...moved, staged: 'part' as const, unstagedHalf: { status: 'M' as const } }
    const [stagedRow, unstagedRow] = stagingRows([half])
    expect(stagedRow).toMatchObject({ status: 'R', oldPath: 'old.ts' })
    expect(unstagedRow).toMatchObject({ status: 'M' })
    expect(unstagedRow).not.toHaveProperty('oldPath')
  })
})

describe('halves and groups', () => {
  it('finds the half a group lists', () => {
    expect(halfIn(partly, 'staged')).toEqual({ status: 'A' })
    expect(halfIn(partly, 'unstaged')).toEqual({ status: 'M' })
    expect(halfIn(moved, 'unstaged')).toBeNull()
  })

  it('says how much is staged from the halves', () => {
    expect(stagedStateOf(null, { status: 'M' })).toBe('none')
    expect(stagedStateOf({ status: 'M' }, null)).toBe('all')
    expect(stagedStateOf({ status: 'M' }, { status: 'D' })).toBe('part')
  })

  it('counts a group’s rows, and names the other group', () => {
    const rows = stagingRows([edited, partly, moved])
    expect(groupCount(rows, 'staged')).toBe(2)
    expect(groupCount(rows, 'unstaged')).toBe(2)
    expect(otherGroup('staged')).toBe('unstaged')
    expect(otherGroup('unstaged')).toBe('staged')
    expect(keyOf(rows[0]!)).toEqual({ group: 'staged', path: 'both.ts' })
  })
})

describe('keptRow', () => {
  const rows = stagingRows([edited, partly, moved])

  it('keeps a row by its group and path', () => {
    expect(keptRow(rows, { group: 'unstaged', path: 'both.ts' })).toBe(3)
  })

  it('follows the path into the other group, and falls back to the first row', () => {
    expect(keptRow(rows, { group: 'staged', path: 'edited.ts' })).toBe(2)
    expect(keptRow(rows, { group: 'staged', path: 'gone.ts' })).toBe(0)
    expect(keptRow(rows, undefined)).toBe(0)
  })
})

describe('rowAfterMove', () => {
  const another = change('another.ts')
  const before = stagingRows([edited, another, moved])

  it('selects the row that took the moved one’s place in its group', () => {
    // edited.ts (index 1) is staged: another.ts is the next row of Not staged.
    const after = stagingRows([{ ...edited, staged: 'all', stagedHalf: { status: 'M' }, unstagedHalf: null }, another, moved])
    expect(after[rowAfterMove(before, 1, after)]).toMatchObject({ group: 'unstaged', path: 'another.ts' })
  })

  it('selects the group’s last row when the moved one was last', () => {
    const after = stagingRows([edited, { ...another, staged: 'all', stagedHalf: { status: 'M' }, unstagedHalf: null }, moved])
    expect(after[rowAfterMove(before, 2, after)]).toMatchObject({ group: 'unstaged', path: 'edited.ts' })
  })

  it('follows the file when its group is left empty, and copes with a row that wasn’t there', () => {
    const after = stagingRows([edited, another, { ...moved, staged: 'none', stagedHalf: null, unstagedHalf: { status: 'R', oldPath: 'old.ts' } }])
    expect(after[rowAfterMove(before, 0, after)]).toMatchObject({ group: 'unstaged', path: 'new.ts' })
    expect(rowAfterMove(before, 9, after)).toBe(0)
  })
})

describe('Stage all and Unstage all', () => {
  it('stage every path not staged but a conflicted one or changes inside a submodule, and unstage every staged path', () => {
    const rows = stagingRows([edited, partly, moved, conflicted, submodule])
    expect(pathsToStageAll(rows)).toEqual(['edited.ts', 'both.ts'])
    expect(pathsToUnstageAll(rows)).toEqual(['both.ts', 'new.ts', 'libs/core'])
  })
})

describe('what can be moved to the other group', () => {
  it('is every row but a submodule’s half that is only changes inside it, which the row carries', () => {
    const rows = stagingRows([edited, submodule])
    expect(rows.map((row) => [row.group, row.path, canMove(row)])).toEqual([
      ['staged', 'libs/core', true],
      ['unstaged', 'edited.ts', true],
      ['unstaged', 'libs/core', false],
    ])
    expect(rows[2]).toMatchObject({ insideSubmodule: true })
    expect(rows[0]).not.toHaveProperty('insideSubmodule')
  })

  it('refuses, in both sources’ words, a path not listed, a half the change hasn’t, and changes inside a submodule', () => {
    expect(refusalToMove(undefined, 'gone.ts', 'unstaged')).toBe(noUncommittedChanges('gone.ts'))
    expect(refusalToMove(moved, 'new.ts', 'unstaged')).toBe(nothingToStage('new.ts'))
    expect(refusalToMove(edited, 'edited.ts', 'staged')).toBe(nothingToUnstage('edited.ts'))
    expect(refusalToMove(submodule, 'libs/core', 'unstaged')).toBe(changesInsideSubmodule('libs/core'))
    expect(refusalToMove(submodule, 'libs/core', 'staged')).toBeNull()
    expect(refusalToMove(edited, 'edited.ts', 'unstaged')).toBeNull()
  })
})

describe('wording', () => {
  it('names one path, and counts several', () => {
    expect(stagedMessage(['a.ts'])).toBe('Staged a.ts')
    expect(stagedMessage(['a.ts', 'b.ts'])).toBe('Staged 2 files')
    expect(unstagedMessage(['a.ts'])).toBe('Unstaged a.ts')
    expect(unstagedMessage(['a.ts', 'b.ts', 'c.ts'])).toBe('Unstaged 3 files')
  })

  it('says why a path can’t be staged or unstaged', () => {
    expect(nothingToStage('a.ts')).toBe('a.ts has no changes to stage')
    expect(nothingToUnstage('a.ts')).toBe('a.ts has nothing staged')
    expect(NO_PATHS).toBe('No files were named')
    expect(changesInsideSubmodule('libs/core')).toBe('Changes inside libs/core are committed in the submodule itself')
    expect(NOTHING_TO_STAGE_ALL).toBe('Nothing here can be staged all at once')
  })
})
