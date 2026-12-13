import type { MergeRequest } from '@/types/git'
import type { MergeFile } from './mergeChunks'

// Conflicts being resolved on screen: what is resolved (a merge, or a stash being brought back), and what the screen
// calls it. Choosing lines is the same for both (mergeChunks.ts); what differs is the sides, and what finishing does.

interface Resolving {
  files: MergeFile[]
  /** The file on screen. */
  path: string
}

/** A merge being resolved. It exists only in the app (and in `mergeDrafts`, to survive a restart) until Complete merge: nothing on disk has changed. */
export interface MergeSession extends Resolving {
  kind: 'merge'
  request: MergeRequest
  into: string
  commits: number
}

/** A stash being brought back over files it conflicts with. Until it is finished, nothing on disk has changed here either. */
export interface StashSession extends Resolving {
  kind: 'stash'
  /** Found again by its hash: its number in the list may have changed since. */
  stash: { hash: string; message: string }
  /** The files it was worked out against (`StashPreview.onto`). */
  onto: string
  /** Finishing removes the stash. */
  pop: boolean
  /** The branch it comes back on; null on a detached HEAD. */
  into: string | null
}

export type ResolvingSession = MergeSession | StashSession

/** Choices saved for a repository, as a dialog names them. */
export type SavedResolution = { kind: 'merge'; branch: string; into: string } | { kind: 'stash'; message: string }

export function savedResolutionOf(session: ResolvingSession): SavedResolution {
  return session.kind === 'merge'
    ? { kind: 'merge', branch: session.request.branch, into: session.request.into }
    : { kind: 'stash', message: session.stash.message }
}

/** What is said once the user has chosen not to bring a stash back now. */
export const LEFT_STASHED = 'Your changes are still in the stash'

export const NOTHING_ON_DISK = 'Nothing on disk has changed yet'

/** One side's column: what it is, and the commit it is at, where it has one. */
interface SideLabel {
  label: string
  hash: string | null
}

/** What the resolver calls what it is resolving. */
export interface ResolvingWords {
  /** '[Merging] feature/login [into] main', so that the names can be set apart. */
  heading: { doing: string; what: string; joiner: string; target: string }
  ours: SideLabel
  theirs: SideLabel
  /** Each side in a sentence: '[main] changed this line'. */
  oursName: string
  theirsName: string
  result: string
  complete: string
  completing: string
  completeTitle: string
  leave: string
  /** The question asked before choices are dropped. */
  leaveTitle: string
  leaveConfirm: string
  /** What is said once they have been. */
  left: string
  /** The choices couldn't be kept for a restart: a warning, once for each session. */
  notSaved: string
}

export function resolvingWords(session: ResolvingSession): ResolvingWords {
  return session.kind === 'merge' ? mergeWords(session) : stashWords(session)
}

function mergeWords({ request, into }: MergeSession): ResolvingWords {
  return {
    heading: { doing: 'Merging', what: request.branch, joiner: 'into', target: into },
    ours: { label: `${into} (HEAD)`, hash: request.ours },
    theirs: { label: request.branch, hash: request.theirs },
    oursName: into,
    theirsName: request.branch,
    result: 'what will be committed',
    complete: 'Complete merge',
    completing: 'Merging…',
    completeTitle: 'Commit the merge and update your files',
    leave: 'Discard merge',
    leaveTitle: 'Discard this merge?',
    leaveConfirm: 'Discard merge',
    left: 'Merge discarded; nothing changed',
    notSaved: 'This merge couldn’t be saved, so closing the app would lose it. Complete or discard it before you close.',
  }
}

function stashWords({ stash, into, pop }: StashSession): ResolvingWords {
  const oursName = into ?? 'your files'
  return {
    heading: { doing: 'Bringing back', what: stash.message, joiner: 'onto', target: oursName },
    ours: { label: into === null ? 'your files as they are now' : `${into}, as your files are now`, hash: null },
    theirs: { label: 'your stashed changes', hash: stash.hash },
    oursName,
    theirsName: 'the stash',
    result: 'what your file will have, uncommitted',
    complete: pop ? 'Pop stash' : 'Apply stash',
    completing: pop ? 'Popping…' : 'Applying…',
    completeTitle: `Bring the changes back, uncommitted, and ${pop ? 'remove' : 'keep'} the stash`,
    leave: 'Leave stashed',
    leaveTitle: 'Leave these changes stashed?',
    leaveConfirm: 'Drop my choices',
    left: LEFT_STASHED,
    notSaved: 'Your choices for this stash couldn’t be saved, so closing the app would lose them. Finish before you close.',
  }
}
