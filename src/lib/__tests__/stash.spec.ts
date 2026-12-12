import { describe, expect, it } from 'vitest'
import {
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  parseStashSubject,
  shortFileList,
  stashAppliedMessage,
  stashApplyConflictMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashOverwriteRefusal,
  stashPoppedMessage,
  stashRefName,
  unfinishedStashApplyReason,
  unfinishedStashReason,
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

  it('words unfinished-operation refusals clearly', () => {
    expect(unfinishedStashReason('merge')).toContain('A merge is in progress')
    expect(unfinishedStashReason('rebase')).toContain('A rebase is in progress')
    expect(unfinishedStashApplyReason('cherry-pick')).toContain('A cherry-pick is in progress')
    expect(unfinishedStashApplyReason('conflicts')).toContain('Unresolved conflicts')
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

    expect(shortFileList(['only.ts'])).toBe('only.ts')
    expect(stashOverwriteRefusal(['a.ts'], false)).toContain('your changes to a.ts would be overwritten')
    expect(stashOverwriteRefusal(['a.ts', 'b.ts'], true)).toContain('untracked files a.ts and b.ts would be overwritten')
  })
})
