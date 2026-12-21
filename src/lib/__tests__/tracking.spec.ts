import { describe, expect, it } from 'vitest'
import type { BranchSync, Branches, LocalBranch, RemoteBranch, TrackedBranch, Tracking } from '@/types/git'
import {
  NO_REMOTE,
  headerTracking,
  noteText,
  repositoryMark,
  repositoryMarkSpoken,
  repositorySentences,
  syncOf,
  trackingLine,
  trackingMark,
  trackingOf,
  trackingSentence,
  usualRemoteOf,
} from '../tracking'

const remoteBranch = (name: string): RemoteBranch => ({ name, tipHash: 'b2' })
const onRemote = (name: string, gone = false): TrackedBranch => ({ name, kind: 'remote', gone })

function local(name: string, upstream: TrackedBranch | null, counts: { ahead?: number; behind?: number } = {}): LocalBranch {
  return { name, ahead: counts.ahead ?? 0, behind: counts.behind ?? 0, tipHash: 'a1', upstream }
}

describe('usualRemoteOf', () => {
  it('is origin when there is one, whatever else there is', () => {
    expect(usualRemoteOf(['origin'])).toBe('origin')
    expect(usualRemoteOf(['fork', 'origin', 'team'])).toBe('origin')
  })

  it('is the only remote when it has another name', () => {
    expect(usualRemoteOf(['team'])).toBe('team')
  })

  it('is none when there is no remote, or several and none is called origin', () => {
    expect(usualRemoteOf([])).toBeNull()
    expect(usualRemoteOf(['fork', 'team'])).toBeNull()
  })
})

describe('trackingOf', () => {
  const origin = { remote: [remoteBranch('origin/main'), remoteBranch('origin/feature')], remotes: ['origin'] }

  it('is usual for a branch that tracks its own name on the usual remote', () => {
    expect(trackingOf(local('main', onRemote('origin/main')), origin)).toEqual({ kind: 'usual', upstream: 'origin/main' })
  })

  it('reads the usual remote as the only remote when that isn’t called origin, so its branches aren’t all marked', () => {
    const team = { remote: [remoteBranch('team/main')], remotes: ['team'] }
    expect(trackingOf(local('main', onRemote('team/main')), team)).toEqual({ kind: 'usual', upstream: 'team/main' })
  })

  it('is other for another name, another remote, or a local branch', () => {
    const two = { remote: [remoteBranch('origin/main'), remoteBranch('team/main')], remotes: ['origin', 'team'] }
    expect(trackingOf(local('topic', onRemote('origin/main')), two)).toEqual({ kind: 'other', upstream: 'origin/main' })
    expect(trackingOf(local('main', onRemote('team/main')), two)).toEqual({ kind: 'other', upstream: 'team/main' })
    expect(trackingOf(local('topic', { name: 'main', kind: 'local', gone: false }), two)).toEqual({ kind: 'other', upstream: 'main' })
  })

  it('doesn’t take a local branch called origin/topic for origin’s branch', () => {
    const tracked: TrackedBranch = { name: 'origin/topic', kind: 'local', gone: false }
    expect(trackingOf(local('topic', tracked), origin)).toEqual({ kind: 'other', upstream: 'origin/topic' })
  })

  it('is other for any upstream where there are several remotes and none is origin: none of them is the usual one', () => {
    const several = { remote: [remoteBranch('fork/main'), remoteBranch('team/main')], remotes: ['fork', 'team'] }
    expect(trackingOf(local('main', onRemote('team/main')), several)).toEqual({ kind: 'other', upstream: 'team/main' })
  })

  it('is local only for a branch that tracks nothing, where the usual remote has no branch of its name', () => {
    expect(trackingOf(local('topic', null), origin)).toEqual({ kind: 'local-only' })
  })

  it('is not tracking, rather than local only, where the usual remote has a branch of its name', () => {
    expect(trackingOf(local('feature', null), origin)).toEqual({ kind: 'not-tracking', candidate: 'origin/feature' })
  })

  it('looks for the branch’s name on the usual remote only', () => {
    const several = { remote: [remoteBranch('fork/feature'), remoteBranch('team/feature')], remotes: ['fork', 'team'] }
    expect(trackingOf(local('feature', null), several)).toEqual({ kind: 'local-only' })
    const withOrigin = { remote: [remoteBranch('team/feature')], remotes: ['origin', 'team'] }
    expect(trackingOf(local('feature', null), withOrigin)).toEqual({ kind: 'local-only' })
  })

  it('has nothing to say about a branch that tracks nothing in a repository with no remote', () => {
    expect(trackingOf(local('main', null), { remote: [], remotes: [] })).toEqual({ kind: 'no-remote' })
  })

  it('is deleted when the tracked branch is gone, saying whether it was a remote’s', () => {
    expect(trackingOf(local('feature', onRemote('origin/feature', true)), origin)).toEqual({
      kind: 'deleted',
      upstream: 'origin/feature',
      onRemote: true,
    })
    const goneLocal: TrackedBranch = { name: 'main', kind: 'local', gone: true }
    expect(trackingOf(local('topic', goneLocal), { remote: [], remotes: [] })).toEqual({ kind: 'deleted', upstream: 'main', onRemote: false })
  })
})

describe('what a branch’s row says', () => {
  it('says nothing for a branch on its usual upstream, or with no remote to be on', () => {
    for (const tracking of [{ kind: 'usual', upstream: 'origin/main' }, { kind: 'no-remote' }] as const) {
      expect(trackingMark(tracking)).toBeNull()
      expect(trackingLine(tracking)).toBeNull()
      expect(trackingSentence(tracking)).toBeNull()
    }
  })

  it('marks a local-only branch quietly: every new branch starts that way', () => {
    expect(trackingMark({ kind: 'local-only' })).toEqual({ text: 'local only', tone: 'muted' })
    expect(trackingLine({ kind: 'local-only' })).toBeNull()
    expect(trackingSentence({ kind: 'local-only' })).toBe('This branch is local only: it tracks no branch on a remote')
  })

  it('marks a deleted upstream as a warning, and names it in the sentence', () => {
    const deleted = { kind: 'deleted', upstream: 'origin/feature', onRemote: true } as const
    expect(trackingMark(deleted)).toEqual({ text: 'remote deleted', tone: 'warning' })
    expect(trackingLine(deleted)).toBeNull()
    expect(trackingSentence(deleted)).toBe('origin/feature, which this branch tracks, was deleted')
  })

  it('doesn’t call a deleted local upstream a remote', () => {
    expect(trackingMark({ kind: 'deleted', upstream: 'main', onRemote: false })).toEqual({ text: 'upstream deleted', tone: 'warning' })
  })

  it('names another upstream on a second line, leaving the counts where they are', () => {
    const other = { kind: 'other', upstream: 'team/main' } as const
    expect(trackingMark(other)).toBeNull()
    expect(trackingLine(other)).toBe('tracks team/main')
    expect(trackingSentence(other)).toBe('This branch tracks team/main')
  })

  it('names the branch it could be tracking on a second line', () => {
    const notTracking = { kind: 'not-tracking', candidate: 'origin/feature' } as const
    expect(trackingMark(notTracking)).toBeNull()
    expect(trackingLine(notTracking)).toBe('not tracking origin/feature')
    expect(trackingSentence(notTracking)).toBe('This branch isn’t tracking origin/feature, though it has the same name')
  })
})

describe('headerTracking', () => {
  /** The note as it reads, and how loudly it is said. */
  const said = (branch: LocalBranch, tracking: Tracking) => {
    const note = headerTracking(branch, tracking)
    return note && { text: noteText(note), tone: note.tone }
  }

  it('gives the counts against the branch really compared with', () => {
    const ahead = local('main', onRemote('origin/main'), { ahead: 2, behind: 1 })
    expect(said(ahead, { kind: 'usual', upstream: 'origin/main' })).toEqual({ text: '↑2 ↓1 vs origin/main', tone: 'warning' })
    const elsewhere = local('main', onRemote('team/main'), { ahead: 2 })
    expect(said(elsewhere, { kind: 'other', upstream: 'team/main' })).toEqual({ text: '↑2 vs team/main', tone: 'warning' })
  })

  it('says nothing for a branch level with its usual upstream, but still names an unusual one', () => {
    expect(said(local('main', onRemote('origin/main')), { kind: 'usual', upstream: 'origin/main' })).toBeNull()
    expect(said(local('main', onRemote('team/main')), { kind: 'other', upstream: 'team/main' })).toEqual({
      text: 'tracks team/main',
      tone: 'muted',
    })
  })

  it('says the same as the row for a branch that tracks nothing', () => {
    expect(said(local('topic', null), { kind: 'local-only' })).toEqual({ text: 'local only', tone: 'muted' })
    expect(said(local('feature', null), { kind: 'not-tracking', candidate: 'origin/feature' })).toEqual({
      text: 'not tracking origin/feature',
      tone: 'muted',
    })
    expect(said(local('main', null), { kind: 'no-remote' })).toBeNull()
  })

  it('names the deleted branch, as a warning', () => {
    const feature = local('feature', onRemote('origin/feature', true))
    expect(said(feature, { kind: 'deleted', upstream: 'origin/feature', onRemote: true })).toEqual({
      text: 'origin/feature was deleted',
      tone: 'warning',
    })
  })

  it('keeps the branch it names apart from the words around it, so the name alone can be cut short', () => {
    const ahead = local('main', onRemote('origin/main'), { ahead: 2 })
    expect(headerTracking(ahead, { kind: 'usual', upstream: 'origin/main' })).toMatchObject({ before: '↑2 vs ', branch: 'origin/main', after: '' })
    const feature = local('feature', onRemote('origin/feature', true))
    expect(headerTracking(feature, { kind: 'deleted', upstream: 'origin/feature', onRemote: true })).toMatchObject({
      before: '',
      branch: 'origin/feature',
      after: ' was deleted',
    })
    expect(headerTracking(local('topic', null), { kind: 'local-only' })).toMatchObject({ before: 'local only', branch: '', after: '' })
  })
})

describe('syncOf', () => {
  const branches: Branches = {
    local: [local('main', onRemote('origin/main'), { ahead: 2, behind: 1 }), local('topic', null)],
    remote: [remoteBranch('origin/main')],
    remotes: ['origin'],
  }

  it('is how the checked-out branch stands, with its counts', () => {
    expect(syncOf('main', branches)).toEqual({ tracking: { kind: 'usual', upstream: 'origin/main' }, ahead: 2, behind: 1 })
    expect(syncOf('topic', branches)).toEqual({ tracking: { kind: 'local-only' }, ahead: 0, behind: 0 })
  })

  it('is nothing for a detached HEAD, or a branch with no commit yet, where there is a remote', () => {
    expect(syncOf(null, branches)).toBeNull()
    expect(syncOf('unborn', branches)).toBeNull()
  })

  it('says a repository has no remote whatever is checked out', () => {
    const alone: Branches = { local: [local('main', null)], remote: [], remotes: [] }
    for (const checkedOut of ['main', 'unborn', null]) {
      expect(syncOf(checkedOut, alone), String(checkedOut)).toEqual({ tracking: { kind: 'no-remote' }, ahead: 0, behind: 0 })
    }
  })
})

describe('what a repository’s row says of its checked-out branch', () => {
  const sync = (tracking: Tracking, ahead = 0, behind = 0): BranchSync => ({ tracking, ahead, behind })
  const usual: Tracking = { kind: 'usual', upstream: 'origin/main' }

  it('marks the counts as the branch list does, speaks them in words, and says against what', () => {
    const both = sync(usual, 2, 1)
    expect(repositoryMark(both)).toEqual({ text: '↑2 ↓1', tone: 'warning' })
    expect(repositoryMarkSpoken(both)).toBe('2 ahead, 1 behind')
    expect(repositorySentences(both)).toEqual(['2 commits ahead of origin/main, 1 behind'])
    expect(repositoryMarkSpoken(sync(usual, 1))).toBe('1 ahead')
    expect(repositorySentences(sync(usual, 1))).toEqual(['1 commit ahead of origin/main'])
    expect(repositoryMarkSpoken(sync(usual, 0, 4))).toBe('4 behind')
    expect(repositorySentences(sync(usual, 0, 4))).toEqual(['4 commits behind origin/main'])
  })

  it('says nothing of a branch level with its remote branch', () => {
    expect(repositoryMark(sync(usual))).toBeNull()
    expect(repositoryMarkSpoken(sync(usual))).toBe('')
    expect(repositorySentences(sync(usual))).toEqual([])
  })

  it('says quietly that the branch is local only, or that the repository has no remote', () => {
    expect(repositoryMark(sync({ kind: 'local-only' }))).toEqual({ text: 'local only', tone: 'muted' })
    expect(repositoryMarkSpoken(sync({ kind: 'local-only' }))).toBe('local only')
    expect(repositorySentences(sync({ kind: 'local-only' }))).toEqual(['This branch is local only: it tracks no branch on a remote'])
    expect(repositoryMark(sync({ kind: 'no-remote' }))).toEqual({ text: 'no remote', tone: 'muted' })
    expect(repositoryMarkSpoken(sync({ kind: 'no-remote' }))).toBe('no remote')
    expect(repositorySentences(sync({ kind: 'no-remote' }))).toEqual([NO_REMOTE])
  })

  it('warns of a deleted remote branch, naming it', () => {
    const deleted = sync({ kind: 'deleted', upstream: 'origin/main', onRemote: true })
    expect(repositoryMark(deleted)).toEqual({ text: 'remote deleted', tone: 'warning' })
    expect(repositoryMarkSpoken(deleted)).toBe('remote deleted')
    expect(repositorySentences(deleted)).toEqual(['origin/main, which this branch tracks, was deleted'])
  })

  it('says the same to the eye and the ear, whatever the counts: none for a branch with nothing to be compared with', () => {
    const uncounted: Tracking[] = [
      { kind: 'no-remote' },
      { kind: 'local-only' },
      { kind: 'not-tracking', candidate: 'origin/main' },
      { kind: 'deleted', upstream: 'origin/main', onRemote: true },
      { kind: 'deleted', upstream: 'base', onRemote: false },
    ]
    for (const tracking of uncounted) {
      const counted = sync(tracking, 2, 1)
      expect(repositoryMark(counted), tracking.kind).toEqual(repositoryMark(sync(tracking)))
      expect(repositoryMarkSpoken(counted), tracking.kind).toBe(repositoryMark(counted)?.text ?? '')
      expect(repositorySentences(counted), tracking.kind).toEqual(repositorySentences(sync(tracking)))
    }
  })

  it('leaves an unusual upstream, and an untracked namesake, to the tooltip', () => {
    const other: Tracking = { kind: 'other', upstream: 'team/main' }
    expect(repositoryMark(sync(other))).toBeNull()
    expect(repositorySentences(sync(other))).toEqual(['This branch tracks team/main'])
    expect(repositoryMark(sync(other, 3))).toEqual({ text: '↑3', tone: 'warning' })
    expect(repositorySentences(sync(other, 3))).toEqual(['This branch tracks team/main', '3 commits ahead of team/main'])
    const namesake = sync({ kind: 'not-tracking', candidate: 'origin/main' })
    expect(repositoryMark(namesake)).toBeNull()
    expect(repositoryMarkSpoken(namesake)).toBe('')
    expect(repositorySentences(namesake)).toEqual(['This branch isn’t tracking origin/main, though it has the same name'])
  })
})
