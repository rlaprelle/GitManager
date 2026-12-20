import type { BranchSync, Branches, LocalBranch, Tracking } from '@/types/git'
import { countLabel, pluralize, syncLabel } from './format'

// What a local branch tracks, and how the app says so: the mark in its row of the branch list, the
// sentence behind the mark, the header's words for the checked-out branch, and the mark in its repository's
// row. Written once, here, so that the rows, the header and the buttons that depend on it can't tell different stories.

/** Said of a repository with no remote: by its row, and by Fetch, Pull and Push (`remoteButtons.ts`). */
export const NO_REMOTE = 'This repository has no remote'

/** The remote every repository cloned the usual way has. */
const DEFAULT_REMOTE = 'origin'

/**
 * The remote a branch that tracks nothing is pushed to, and so the one its own name is looked for on:
 * origin when there is one, else the only remote. Null when there is no remote, or several and none
 * is called origin.
 */
export function usualRemoteOf(remotes: string[]): string | null {
  if (remotes.includes(DEFAULT_REMOTE)) return DEFAULT_REMOTE
  return remotes.length === 1 ? remotes[0]! : null
}

/** How a branch that tracks nothing stands with the remotes. */
export type Untracked = Extract<Tracking, { kind: 'no-remote' | 'local-only' | 'not-tracking' }>

/** The remote branches and the remotes: what a branch's tracking is judged against. */
type RemoteLists = Pick<Branches, 'remote' | 'remotes'>

export function trackingOf(branch: LocalBranch, lists: RemoteLists): Tracking {
  const { upstream } = branch
  if (upstream === null) return untrackedOn(branch.name, lists)
  if (upstream.gone) return { kind: 'deleted', upstream: upstream.name, onRemote: upstream.kind === 'remote' }
  const usual = upstream.kind === 'remote' && upstream.name === ownNameOnUsualRemote(branch.name, lists.remotes)
  return { kind: usual ? 'usual' : 'other', upstream: upstream.name }
}

/**
 * How a branch of this name that tracks nothing stands with the remotes. The data sources ask it too,
 * of a branch they already know tracks nothing, when they refuse to pull it.
 */
export function untrackedOn(branchName: string, { remote, remotes }: RemoteLists): Untracked {
  if (remotes.length === 0) return { kind: 'no-remote' }
  const ownName = ownNameOnUsualRemote(branchName, remotes)
  const candidate = remote.find((listed) => listed.name === ownName)
  return candidate ? { kind: 'not-tracking', candidate: candidate.name } : { kind: 'local-only' }
}

/** The branch's own name on the usual remote ('origin/feature'); null when there is no usual remote. */
export function ownNameOnUsualRemote(branchName: string, remotes: string[]): string | null {
  const usualRemote = usualRemoteOf(remotes)
  return usualRemote === null ? null : `${usualRemote}/${branchName}`
}

/**
 * How the checked-out branch stands, for its repository's row: null when there is nothing to say of it (a detached HEAD, or
 * a branch the lists don't have, which has no commit yet). Having no remote is the repository's, whatever is checked out.
 */
export function syncOf(currentBranch: string | null, branches: Branches): BranchSync | null {
  const local = branches.local.find((branch) => branch.name === currentBranch)
  if (local) return { tracking: trackingOf(local, branches), ahead: local.ahead, behind: local.behind }
  return branches.remotes.length === 0 ? { tracking: { kind: 'no-remote' }, ahead: 0, behind: 0 } : null
}

/** How loudly something is said: `muted` is a fact, `warning` wants a look. */
export type Tone = 'muted' | 'warning'

/** A few words about a branch, and how loudly to say them. */
export interface TrackingNote {
  text: string
  tone: Tone
}

/**
 * The mark in a branch's row, where its ahead and behind counts would be; null when it has none
 * (it tracks its own name on the usual remote, or some other branch, which the row's second line says).
 */
export function trackingMark(tracking: Tracking): TrackingNote | null {
  switch (tracking.kind) {
    case 'local-only':
      return { text: 'local only', tone: 'muted' }
    case 'deleted':
      return { text: tracking.onRemote ? 'remote deleted' : 'upstream deleted', tone: 'warning' }
    default:
      return null
  }
}

/** The row's second line, for what takes a branch's name to say; null when there is nothing to add. */
export function trackingLine(tracking: Tracking): string | null {
  switch (tracking.kind) {
    case 'other':
      return `tracks ${tracking.upstream}`
    case 'not-tracking':
      return `not tracking ${tracking.candidate}`
    default:
      return null
  }
}

/**
 * The mark or the second line as a whole sentence, for the row's tooltip and its accessible name, where
 * it follows the branch's name; null for a branch whose row says nothing about tracking.
 */
export function trackingSentence(tracking: Tracking): string | null {
  switch (tracking.kind) {
    case 'other':
      return `This branch tracks ${tracking.upstream}`
    case 'local-only':
      return 'This branch is local only: it tracks no branch on a remote'
    case 'not-tracking':
      return `This branch isn’t tracking ${tracking.candidate}, though it has the same name`
    case 'deleted':
      return `${tracking.upstream}, which this branch tracks, was deleted`
    default:
      return null
  }
}

/**
 * The mark in a repository's row: the checked-out branch's own in the branch list (its counts, or its mark), and that the
 * repository has no remote, which only this list says. Null when there is none.
 */
export function repositoryMark(sync: BranchSync): TrackingNote | null {
  if (sync.tracking.kind === 'no-remote') return { text: 'no remote', tone: 'muted' }
  const compared = comparedUpstream(sync)
  const counts = compared === null ? '' : syncLabel(sync)
  return counts ? { text: counts, tone: 'warning' } : trackingMark(sync.tracking)
}

/** The branch the counts are against; null when there is none any more, or never was, and so no counts to say. */
function comparedUpstream({ tracking }: BranchSync): string | null {
  return tracking.kind === 'usual' || tracking.kind === 'other' ? tracking.upstream : null
}

/** The same mark as a screen reader hears it in the row's name: '2 ahead, 1 behind', since arrows aren't read out; '' when there is none. */
export function repositoryMarkSpoken(sync: BranchSync): string {
  if (comparedUpstream(sync) === null) return repositoryMark(sync)?.text ?? ''
  return [sync.ahead > 0 && `${sync.ahead} ahead`, sync.behind > 0 && `${sync.behind} behind`].filter(Boolean).join(', ')
}

/** What a screen reader hears of the mark a repository has while its last fetch, with all the others, stands as failed. */
export const NOT_FETCHED_SPOKEN = 'couldn’t be fetched'

/** The same mark's tooltip, and its line in the row's. */
export function notFetchedSentence(reason: string): string {
  return `Couldn’t be fetched: ${reason}`
}

/** What the row's tooltip says of the mark, and of what has none (an unusual upstream), as whole lines. */
export function repositorySentences(sync: BranchSync): string[] {
  const { tracking } = sync
  if (tracking.kind === 'no-remote') return [NO_REMOTE]
  const compared = comparedUpstream(sync)
  const counts = compared === null ? null : countsSentence(sync, compared)
  return [trackingSentence(tracking), counts].filter((line) => line !== null)
}

/** '2 commits ahead of origin/main, 1 behind'; null when the branch is level. */
function countsSentence({ ahead, behind }: BranchSync, upstream: string): string | null {
  if (ahead > 0) return `${pluralize(ahead, 'commit', 'commits')} ahead of ${upstream}${behind > 0 ? `, ${countLabel(behind)} behind` : ''}`
  return behind > 0 ? `${pluralize(behind, 'commit', 'commits')} behind ${upstream}` : null
}

/**
 * The header's note about the checked-out branch, in the three parts it is shown in. The header has little
 * room, so the branch the note names gives way (it is cut short with an ellipsis) and the words around it stay.
 */
export interface HeaderNote {
  tone: Tone
  /** The words before the branch's name ('↑2 vs '); the whole note when it names no branch ('local only'). */
  before: string
  /** The branch the note names ('origin/main'), or '' when it names none. */
  branch: string
  /** The words after the name (' was deleted'), or ''. */
  after: string
}

/** The note as one line: how it reads where there is room for all of it, and what its tooltip says. */
export function noteText({ before, branch, after }: HeaderNote): string {
  return `${before}${branch}${after}`
}

/**
 * What the header says beside the checked-out branch: its counts against the branch it is really
 * compared with ('↑2 ↓1 vs origin/main'), or the same words as its row. Null when there is nothing
 * to say: it is level with the branch of its own name, or the repository has no remote.
 */
export function headerTracking(branch: LocalBranch, tracking: Tracking): HeaderNote | null {
  switch (tracking.kind) {
    case 'usual':
    case 'other':
      return comparedWith(branch, tracking.upstream, tracking.kind === 'other')
    case 'local-only':
      return { tone: 'muted', before: 'local only', branch: '', after: '' }
    case 'not-tracking':
      return { tone: 'muted', before: 'not tracking ', branch: tracking.candidate, after: '' }
    case 'deleted':
      return { tone: 'warning', before: '', branch: tracking.upstream, after: ' was deleted' }
    case 'no-remote':
      return null
  }
}

/** The counts against the upstream. A branch level with an unusual upstream still says which. */
function comparedWith(branch: LocalBranch, upstream: string, unusual: boolean): HeaderNote | null {
  const counts = syncLabel(branch)
  if (counts) return { tone: 'warning', before: `${counts} vs `, branch: upstream, after: '' }
  return unusual ? { tone: 'muted', before: 'tracks ', branch: upstream, after: '' } : null
}
