import { describe, expect, it } from 'vitest'
import {
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  type StashedChanges,
  bringingBackWouldOverwrite,
  failedWithChangesStashed,
  keptDespiteAsking,
  parseStashSubject,
  stashAppliedMessage,
  stashApplyConflictMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashPoppedMessage,
  stashRefName,
  unfinishedStashReason,
  withStashedChanges,
} from '../stash'

describe('stash rules and wording', () => {
  it('parses git stash reflog subjects for branches, detached HEAD and custom messages', () => {
    expect(parseStashSubject('On main: save theme tweaks')).toEqual({ branch: 'main', message: 'save theme tweaks' })
    expect(parseStashSubject('WIP on feature/cart: 9f3a1c2 Add cart')).toEqual({
      branch: 'feature/cart',
      message: '9f3a1c2 Add cart',
    })
    expect(parseStashSubject('On (no branch): temp work')).toEqual({ branch: null, message: 'temp work' })
    expect(parseStashSubject('Custom reflog line')).toEqual({ branch: null, message: 'Custom reflog line' })
    expect(parseStashSubject('')).toEqual({ branch: null, message: 'Stashed changes' })
    expect(parseStashSubject('On main:   ')).toEqual({ branch: 'main', message: 'On main:' })
  })

  it('says what must end before anything is stashed or brought back', () => {
    expect(unfinishedStashReason('merge')).toBe(
      'A merge is in progress here, started outside Git Manager: finish or abort it in a terminal first',
    )
    expect(unfinishedStashReason('conflicts')).toBe('Unresolved conflicts are left from outside Git Manager: resolve or discard them first')
  })

  it('words create, apply, pop, drop, conflict and overwrite messages', () => {
    expect(NOTHING_TO_STASH).toContain('no uncommitted changes')
    expect(ONLY_UNTRACKED_TO_STASH).toContain('untracked')
    expect(NO_COMMIT_TO_STASH).toContain('no commit yet')
    expect(STASH_LIST_CHANGED).toContain('changed')

    expect(stashRefName(2)).toBe('stash@{2}')
    expect(stashCreatedMessage('theme tweaks', 'main')).toBe('Stashed changes on main: theme tweaks')
    expect(stashCreatedMessage('  ', null)).toBe('Stashed changes on detached HEAD')

    const entry = { index: 0, message: 'theme tweaks' }
    expect(stashAppliedMessage(entry)).toBe('Applied stash@{0} (stash kept): theme tweaks')
    expect(stashPoppedMessage(entry)).toBe('Applied and removed stash@{0}: theme tweaks')
    expect(stashDroppedMessage(entry)).toBe('Deleted stash@{0}: theme tweaks')

    expect(stashApplyConflictMessage(entry, ['a.ts'])).toBe('Bringing back stash@{0} had conflicts in a.ts. The stash was kept.')
    expect(stashApplyConflictMessage(entry, ['a.ts', 'b.ts'])).toBe('Bringing back stash@{0} had conflicts in a.ts and b.ts. The stash was kept.')
    expect(stashApplyConflictMessage(entry, ['a.ts', 'b.ts', 'c.ts', 'd.ts'])).toBe(
      'Bringing back stash@{0} had conflicts in a.ts, b.ts, c.ts and 1 more. The stash was kept.',
    )
    expect(stashApplyConflictMessage(entry, [])).toBe('Bringing back stash@{0} had conflicts. The stash was kept.')

  })
})

describe('withStashedChanges', () => {
  const after = (stashed: StashedChanges) => withStashedChanges('Switched to main', stashed)

  it('says what became of the changes stashed for a switch or a pull', () => {
    expect(after({ kind: 'left' })).toBe('Switched to main; your changes were left in a stash')
    expect(after({ kind: 'back' })).toBe('Switched to main and brought your stashed changes back')
    expect(after({ kind: 'conflicts', files: ['a.ts', 'b.ts'] })).toBe(
      'Switched to main, but bringing your stashed changes back had conflicts in a.ts and b.ts. The stash was kept.',
    )
    expect(after({ kind: 'stuck', reason: bringingBackWouldOverwrite(['a.ts']) })).toBe(
      'Switched to main, but your changes are still in a stash: bringing them back would overwrite a.ts',
    )
  })

  it('is news the user shouldn’t miss only when the changes were to come back and didn’t, or not cleanly', () => {
    expect(keptDespiteAsking({ kind: 'conflicts', files: ['a.ts'] })).toBe(true)
    expect(keptDespiteAsking({ kind: 'stuck', reason: 'x' })).toBe(true)
    expect(keptDespiteAsking({ kind: 'left' })).toBe(false)
    expect(keptDespiteAsking({ kind: 'back' })).toBe(false)
  })
})

describe('failedWithChangesStashed', () => {
  it('adds where the changes are to the failure', () => {
    const stuck = { kind: 'stuck', reason: 'disk full' } as const
    expect(failedWithChangesStashed('no such branch.', stuck)).toBe('no such branch; your changes are still in a stash: disk full')
    expect(failedWithChangesStashed('no such branch', stuck)).toBe('no such branch; your changes are still in a stash: disk full')
    expect(failedWithChangesStashed('no such branch.', { kind: 'conflicts', files: ['a.ts', 'b.ts'] })).toBe(
      'no such branch; bringing your stashed changes back had conflicts in a.ts and b.ts. The stash was kept.',
    )
  })
})
