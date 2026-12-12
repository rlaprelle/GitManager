import { describe, expect, it } from 'vitest'
import type { WorkingTreeChange } from '@/types/git'
import type { StagingRow } from '../staging'
import {
  NOTHING_TO_DISCARD_ALL,
  canDiscard,
  canDiscardRun,
  cannotDiscardSubmodule,
  cannotDiscardUntrackedRun,
  discardSummary,
  discardedMessage,
  isBlockingUnfinished,
  pathsToDiscardAll,
  refusalToDiscard,
  runDiscardedMessage,
  unfinishedDiscardReason,
} from '../discard'

const file = (overrides: Partial<WorkingTreeChange> = {}): WorkingTreeChange => ({
  path: 'src/app.ts',
  status: 'M',
  kind: 'file',
  untracked: false,
  staged: 'none',
  stagedHalf: null,
  unstagedHalf: { status: 'M' },
  conflicted: false,
  ...overrides,
})

const row = (overrides: Partial<StagingRow> = {}): StagingRow => ({
  ...file(),
  group: 'unstaged',
  ...overrides,
})

describe('discard rules', () => {
  it('blocks discarding during a merge, rebase, cherry-pick or revert, but allows leftover conflicts', () => {
    expect(isBlockingUnfinished(null)).toBe(false)
    expect(isBlockingUnfinished('conflicts')).toBe(false)
    expect(isBlockingUnfinished('merge')).toBe(true)
    expect(isBlockingUnfinished('rebase')).toBe(true)
    expect(isBlockingUnfinished('cherry-pick')).toBe(true)
    expect(isBlockingUnfinished('revert')).toBe(true)

    expect(unfinishedDiscardReason('merge')).toContain('A merge is in progress')
    expect(unfinishedDiscardReason('rebase')).toContain('A rebase is in progress')
    expect(unfinishedDiscardReason('cherry-pick')).toContain('A cherry-pick is in progress')
    expect(unfinishedDiscardReason('revert')).toContain('A revert is in progress')
  })

  it('allows discarding files and untracked folders, and refuses submodules and missing paths', () => {
    const tracked = file()
    const folder = file({ path: 'docs/', kind: 'folder', untracked: true, status: 'A' })
    const sub = file({ path: 'vendor/tokens', kind: 'submodule' })

    expect(canDiscard(tracked)).toBe(true)
    expect(canDiscard(folder)).toBe(true)
    expect(canDiscard(sub)).toBe(false)

    expect(refusalToDiscard(undefined, 'a.ts')).toBe('a.ts has no uncommitted changes')
    expect(refusalToDiscard(sub, 'vendor/tokens')).toBe(cannotDiscardSubmodule('vendor/tokens'))
    expect(refusalToDiscard(tracked, 'src/app.ts')).toBeNull()
    expect(pathsToDiscardAll([tracked, sub, folder])).toEqual(['src/app.ts', 'docs/'])
  })

  it('allows discarding a single block only on a tracked, non-conflicted file’s unstaged half', () => {
    expect(canDiscardRun(undefined)).toBe(false)
    expect(canDiscardRun(row())).toBe(true)
    expect(canDiscardRun(row({ group: 'staged' }))).toBe(false)
    expect(canDiscardRun(row({ untracked: true }))).toBe(false)
    expect(canDiscardRun(row({ conflicted: true }))).toBe(false)
    expect(canDiscardRun(row({ kind: 'folder' }))).toBe(false)
    expect(canDiscardRun(row({ kind: 'submodule' }))).toBe(false)
    expect(canDiscardRun(row({ insideSubmodule: true }))).toBe(false)
  })

  it('words messages and confirmation summaries clearly', () => {
    expect(NOTHING_TO_DISCARD_ALL).toContain('Nothing')
    expect(cannotDiscardUntrackedRun('notes.txt')).toContain('untracked file')
    expect(discardedMessage(['a.ts'])).toBe('Discarded a.ts')
    expect(discardedMessage(['a.ts', 'b.ts'])).toBe('Discarded 2 files')
    expect(runDiscardedMessage('a.ts')).toBe('Discarded a block of a.ts')

    const one = discardSummary([file({ staged: 'part', stagedHalf: { status: 'M' } })], false)
    expect(one).toEqual({
      title: 'Discard src/app.ts?',
      confirmLabel: 'Discard',
      names: ['src/app.ts'],
      more: 0,
      hasTracked: true,
      hasUntracked: false,
      hasStaged: true,
    })

    const several = discardSummary([file({ path: 'a.ts' }), file({ path: 'b.ts', untracked: true })], false)
    expect(several.title).toBe('Discard 2 files?')
    expect(several.hasTracked).toBe(true)
    expect(several.hasUntracked).toBe(true)

    const many = discardSummary(
      ['1', '2', '3', '4', '5', '6', '7'].map((n) => file({ path: `f${n}.ts` })),
      true,
    )
    expect(many.title).toBe('Discard all 7 changed files?')
    expect(many.confirmLabel).toBe('Discard all')
    expect(many.names).toEqual(['f1.ts', 'f2.ts', 'f3.ts', 'f4.ts', 'f5.ts'])
    expect(many.more).toBe(2)
  })
})
