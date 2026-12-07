import { describe, expect, it } from 'vitest'
import {
  type CommitState,
  EMPTY_SUMMARY,
  HOOK_OUTPUT_LINES,
  NOTHING_STAGED,
  NO_COMMIT_YET,
  amendAvailability,
  amendedMessage,
  amendBranchLeft,
  branchChangedSince,
  draftOfMessage,
  lastCommitMoved,
  pushedAmendWarning,
  whyNoAmend,
  commitButtonFor,
  commitMessageOf,
  commitRefusal,
  committedMessage,
  hookRefusal,
  identityProblem,
  identitySavedMessage,
  subjectOf,
  unfinishedCommitReason,
} from '../commit'
import { NO_BRANCH_CHECKED_OUT } from '../remoteButtons'

describe('commitMessageOf', () => {
  it('puts the description after the summary and a blank line', () => {
    expect(commitMessageOf('Show the empty cart', 'With a way back.\n\nAnd a picture.')).toBe(
      'Show the empty cart\n\nWith a way back.\n\nAnd a picture.',
    )
  })

  it('keeps the summary to one line, and leaves out a blank description', () => {
    expect(commitMessageOf('  Show the\nempty cart  ', '  \n ')).toBe('Show the empty cart')
  })

  it('keeps the description’s own leading indent, dropping only its trailing space', () => {
    expect(commitMessageOf('Fix', '    code block\n  ')).toBe('Fix\n\n    code block')
  })
})

describe('subjectOf', () => {
  it('is the first line, trimmed; blank when the message starts with a blank line', () => {
    expect(subjectOf('  Fix the cart \r\nMore')).toBe('Fix the cart')
    expect(subjectOf('\n\nOnly a description')).toBe('')
  })
})

describe('commitButtonFor', () => {
  const ready: CommitState = { branch: 'develop', stagedCount: 2, summary: 'Fix the cart', unfinished: null }

  it('names the files and the branch, and can be pressed', () => {
    expect(commitButtonFor(ready)).toEqual({ label: 'Commit 2 files to develop', state: { available: true, note: null } })
    expect(commitButtonFor({ ...ready, stagedCount: 1 }).label).toBe('Commit 1 file to develop')
  })

  it('says why it can’t be pressed, the most fundamental reason first', () => {
    const note = (fields: Partial<CommitState>) => commitButtonFor({ ...ready, ...fields }).state
    expect(note({ branch: null, stagedCount: 0, summary: '', unfinished: 'merge' })).toEqual({ available: false, note: NO_BRANCH_CHECKED_OUT })
    expect(note({ stagedCount: 0, summary: '', unfinished: 'rebase' })).toEqual({ available: false, note: unfinishedCommitReason('rebase') })
    expect(note({ stagedCount: 0, summary: '' })).toEqual({ available: false, note: NOTHING_STAGED })
    expect(note({ summary: '  ' })).toEqual({ available: false, note: EMPTY_SUMMARY })
  })

  it('leaves out what it doesn’t know: the branch on a detached HEAD, the count with nothing staged', () => {
    expect(commitButtonFor({ ...ready, branch: null }).label).toBe('Commit 2 files')
    expect(commitButtonFor({ ...ready, stagedCount: 0 }).label).toBe('Commit to develop')
  })
})

describe('commitButtonFor in amend mode', () => {
  const amending: CommitState = { branch: 'develop', stagedCount: 0, summary: 'Fix the cart', unfinished: null, amending: 'a1b2c3d4e5f6', lastCommit: 'a1b2c3d4e5f6' }
  const note = (fields: Partial<CommitState>) => commitButtonFor({ ...amending, ...fields }).state

  it('names the commit it amends, and can be pressed with nothing staged (a reword)', () => {
    expect(commitButtonFor(amending)).toEqual({ label: 'Amend a1b2c3d', state: { available: true, note: null } })
    expect(commitButtonFor({ ...amending, stagedCount: 3, lastCommit: undefined }).label).toBe('Amend a1b2c3d')
    expect(note({ lastCommit: undefined })).toEqual({ available: true, note: null })
  })

  it('says why it can’t be pressed, the most fundamental reason first', () => {
    expect(note({ branch: null, unfinished: 'merge', summary: '' })).toEqual({ available: false, note: NO_BRANCH_CHECKED_OUT })
    expect(note({ unfinished: 'rebase', lastCommit: 'ffff', summary: '' })).toEqual({ available: false, note: unfinishedCommitReason('rebase') })
    expect(note({ lastCommit: 'ffffffffffff', summary: '' })).toEqual({ available: false, note: lastCommitMoved('develop', 'a1b2c3d4e5f6') })
    expect(note({ lastCommit: null })).toEqual({ available: false, note: NO_COMMIT_YET })
    expect(note({ summary: ' ' })).toEqual({ available: false, note: EMPTY_SUMMARY })
  })

  it('is a new commit again with amending null', () => {
    expect(commitButtonFor({ ...amending, amending: null }).state).toEqual({ available: false, note: NOTHING_STAGED })
  })
})

describe('amendAvailability', () => {
  it('is available on a branch with a commit and nothing unfinished, and while the branches aren’t known', () => {
    expect(amendAvailability({ branch: 'main', lastCommit: 'a1b2', unfinished: null })).toEqual({ available: true, note: null })
    expect(amendAvailability({ branch: 'main', lastCommit: undefined, unfinished: null })).toEqual({ available: true, note: null })
  })

  it('says why not, the most fundamental reason first', () => {
    expect(amendAvailability({ branch: null, lastCommit: null, unfinished: 'merge' })).toEqual({ available: false, note: NO_BRANCH_CHECKED_OUT })
    expect(amendAvailability({ branch: 'main', lastCommit: null, unfinished: 'revert' })).toEqual({ available: false, note: unfinishedCommitReason('revert') })
    expect(amendAvailability({ branch: 'main', lastCommit: null, unfinished: null })).toEqual({ available: false, note: NO_COMMIT_YET })
    expect(NO_COMMIT_YET).toBe('There is no commit to amend yet')
    expect(whyNoAmend('main', 'a1b2', null)).toBeNull()
  })
})

describe('draftOfMessage', () => {
  it('takes the first line as the summary and the rest, after the blank line, as the description', () => {
    expect(draftOfMessage('Fix the cart\n\nWith a way back.\n\n  And code.\n')).toEqual({ summary: 'Fix the cart', description: 'With a way back.\n\n  And code.' })
    expect(draftOfMessage('Fix the cart\r\n\r\nDetails\r\n')).toEqual({ summary: 'Fix the cart', description: 'Details' })
    expect(draftOfMessage('Only a summary\n')).toEqual({ summary: 'Only a summary', description: '' })
  })

  it('gives back the message it was made from', () => {
    const message = 'Fix the cart\n\nWith a way back.'
    const { summary, description } = draftOfMessage(message)
    expect(commitMessageOf(summary, description)).toBe(message)
  })
})

describe('what amending says', () => {
  it('warns that a remote branch has the commit, naming the upstream first, and that the push will need force', () => {
    expect(pushedAmendWarning('a1b2c3d4e5', 'main', ['origin/main'], 'origin/main')).toBe(
      'origin/main already has a1b2c3d. Once it is amended, pushing main needs a force push, which Git Manager can’t do yet: use git push --force-with-lease in a terminal',
    )
    expect(pushedAmendWarning('a1b2c3d4e5', 'main', ['origin/release', 'origin/main'], 'origin/main')).toMatch(
      /^origin\/main \(and 1 other remote branch\) already has a1b2c3d\./,
    )
    expect(pushedAmendWarning('a1b2c3d4e5', 'topic', ['origin/a', 'origin/b', 'origin/c'], null)).toMatch(/^origin\/a \(and 2 other remote branches\) already/)
  })

  it('names the commit before and after, the branch and the summary', () => {
    expect(amendedMessage('a1b2c3d4e5', 'e4f5a6b7c8', 'develop', 'Fix the cart\n\nDetails')).toBe('Amended a1b2c3d on develop, now e4f5a6b: Fix the cart')
  })
})

describe('commitRefusal', () => {
  const ready: CommitState = { branch: 'develop', expected: 'develop', stagedCount: 2, summary: 'Fix the cart', unfinished: null }

  it('gives the sources’ first reason in the button’s order, with the branch asked for checked after there is one', () => {
    const refusal = (fields: Partial<CommitState>) => commitRefusal({ ...ready, ...fields })
    const everything: Partial<CommitState> = { expected: 'main', stagedCount: 0, summary: '', unfinished: 'merge' }
    expect(refusal({ ...everything, branch: null })).toBe(NO_BRANCH_CHECKED_OUT)
    expect(refusal(everything)).toBe(branchChangedSince('main', 'develop'))
    expect(refusal({ ...everything, expected: 'develop' })).toBe(unfinishedCommitReason('merge'))
    expect(refusal({ stagedCount: 0, summary: '' })).toBe(NOTHING_STAGED)
    expect(refusal({ summary: ' ' })).toBe(EMPTY_SUMMARY)
    expect(refusal({})).toBeNull()
    // The button knows no other branch than the one checked out.
    expect(refusal({ expected: undefined })).toBeNull()
  })

  it('refuses an amend in the same order, with the commit it was opened on in place of something staged', () => {
    const refusal = (fields: Partial<CommitState>) => commitRefusal({ ...ready, stagedCount: 0, amending: 'a1b2c3d4e5f6', lastCommit: 'a1b2c3d4e5f6', ...fields })
    const everything: Partial<CommitState> = { expected: 'main', unfinished: 'merge', lastCommit: 'ffffffffffff', summary: '' }
    expect(refusal({ ...everything, branch: null })).toBe(NO_BRANCH_CHECKED_OUT)
    // Another branch checked out since amend mode was turned on: said for the amend, before it is pressed.
    expect(refusal(everything)).toBe(amendBranchLeft('main', 'develop'))
    expect(refusal({ ...everything, expected: 'develop' })).toBe(unfinishedCommitReason('merge'))
    expect(refusal({ lastCommit: 'ffffffffffff', summary: '' })).toBe(lastCommitMoved('develop', 'a1b2c3d4e5f6'))
    expect(refusal({ lastCommit: null, summary: '' })).toBe(NO_COMMIT_YET)
    // An empty hash is still an amend (the sources run --amend for it), of a commit that isn't the last.
    expect(refusal({ amending: '', stagedCount: 2 })).toBe(lastCommitMoved('develop', ''))
    expect(refusal({ summary: ' ' })).toBe(EMPTY_SUMMARY)
    expect(refusal({})).toBeNull()
  })
})

describe('unfinishedCommitReason', () => {
  it('names what is in progress, and says what to do', () => {
    expect(unfinishedCommitReason('merge')).toBe('A merge is in progress here, started outside Git Manager: finish or abort it in a terminal first')
    expect(unfinishedCommitReason('cherry-pick')).toContain('A cherry-pick is in progress')
    expect(unfinishedCommitReason('revert')).toContain('A revert is in progress')
    expect(unfinishedCommitReason('conflicts')).toBe('Unresolved conflicts are left from outside Git Manager: resolve and stage them first')
  })
})

describe('what a commit says', () => {
  it('names the commit, the branch and the summary', () => {
    expect(committedMessage('a1b2c3d4e5f60718', 'develop', 'Fix the cart\n\nDetails')).toBe('Committed a1b2c3d to develop: Fix the cart')
  })

  it('says when another branch is checked out', () => {
    expect(branchChangedSince('develop', 'main')).toBe('main is checked out now, not develop: nothing was committed')
    expect(branchChangedSince('develop', null)).toBe('A detached HEAD is checked out now, not develop: nothing was committed')
    expect(amendBranchLeft('develop', 'main')).toBe(
      'main is checked out now, not develop, whose last commit is being amended: check out develop again, or turn Amend last commit off',
    )
  })
})

describe('hookRefusal', () => {
  it('names the hook and shows the end of what it said', () => {
    const output = Array.from({ length: 30 }, (_, index) => `line ${index + 1}`).join('\r\n')
    const refusal = hookRefusal('pre-commit', `${output}\n\n`)
    const lines = refusal.split('\n')
    expect(lines[0]).toBe('The pre-commit hook refused the commit:')
    expect(lines.slice(1)).toHaveLength(HOOK_OUTPUT_LINES)
    expect(lines.at(-1)).toBe('line 30')
    expect(lines[1]).toBe('line 11')
  })

  it('says so when the hook said nothing', () => {
    expect(hookRefusal('commit-msg', ' \n')).toBe('The commit-msg hook refused the commit, and said nothing')
  })
})

describe('identityProblem', () => {
  it('asks for both, and refuses what git can’t store', () => {
    expect(identityProblem({ name: ' ', email: 'a@b' })).toBe('Enter your name')
    expect(identityProblem({ name: 'Ada', email: '' })).toBe('Enter your email')
    expect(identityProblem({ name: 'Ada <x>', email: 'a@b' })).toBe('A name or email can’t contain <, > or a line break')
    expect(identityProblem({ name: 'Ada', email: 'a@b\n' })).toContain('line break')
    expect(identityProblem({ name: 'Ada Lovelace', email: 'ada@example.com' })).toBeNull()
  })

  it('says where they were saved', () => {
    expect(identitySavedMessage({ name: ' Ada ', email: ' ada@example.com ' })).toBe(
      'Saved Ada <ada@example.com> in your global git config, for every repository',
    )
  })
})
