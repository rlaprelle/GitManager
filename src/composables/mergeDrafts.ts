import type { MergeSession, ResolvingSession, StashSession } from '@/lib/resolving'
import { browserStorage } from './browserStorage'

const KEY_PREFIX = 'gm.mergeDraft.'

export const mergeDraftKey = (repoId: string) => `${KEY_PREFIX}${repoId}`

/** The part of Web Storage this needs; tests pass an in-memory one. */
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export interface MergeDrafts {
  load(repoId: string): ResolvingSession | null
  /** Answers whether it is now saved as given. When it isn't, no older copy of it is left either. */
  save(repoId: string, session: ResolvingSession): boolean
  clear(repoId: string): void
}

/**
 * Conflicts being resolved (a merge's, or a stash's) exist only in the app until they're finished, so closing the
 * app mustn't lose the user's choices: they're kept in localStorage (the desktop app's lives in its data folder), one
 * set per repository. Storage that is missing or full only costs the remembering: the user can carry on, and `save`
 * says the choices weren't kept so that they can be told.
 */
export function mergeDrafts(storage: DraftStorage | null = browserStorage()): MergeDrafts {
  function load(repoId: string): ResolvingSession | null {
    try {
      const saved = storage?.getItem(mergeDraftKey(repoId))
      return saved ? validDraft(JSON.parse(saved)) : null
    } catch {
      return null
    }
  }

  function save(repoId: string, session: ResolvingSession): boolean {
    const saved = storage !== null && attempt(() => storage.setItem(mergeDraftKey(repoId), JSON.stringify(session)))
    // A refused save leaves what was saved before in place: choices older than the ones on screen,
    // which a restart would bring back as if they were current. Better to have nothing saved.
    if (!saved) clear(repoId)
    return saved
  }

  function clear(repoId: string): void {
    attempt(() => storage?.removeItem(mergeDraftKey(repoId)))
  }

  return { load, save, clear }
}

/** Runs `work`, resolving whether it went through: storage refuses in private mode, and when its quota is full. */
function attempt(work: () => void): boolean {
  try {
    work()
    return true
  } catch {
    return false
  }
}

/** What was saved, if it still has the shape of a session (an older version may have written it). */
function validDraft(value: unknown): ResolvingSession | null {
  const draft = value as Partial<ResolvingSession> | null
  const filesValid =
    typeof draft?.path === 'string' &&
    Array.isArray(draft.files) &&
    draft.files.every((file) => typeof file?.path === 'string' && Array.isArray(file.chunks)) &&
    // The file on screen must be one of them: with none to show there would be a session open and no resolver to leave it by.
    draft.files.some((file) => file.path === draft.path)
  if (!filesValid) return null
  return draft.kind === 'stash' ? validStash(draft) : validMerge(draft as Partial<MergeSession>)
}

/** A merge saved before stashes could be has no `kind`. */
function validMerge(draft: Partial<MergeSession>): MergeSession | null {
  const { request } = draft
  const valid =
    typeof request?.branch === 'string' &&
    typeof request.into === 'string' &&
    typeof request.ours === 'string' &&
    typeof request.theirs === 'string' &&
    typeof draft.into === 'string' &&
    typeof draft.commits === 'number'
  return valid ? ({ ...draft, kind: 'merge' } as MergeSession) : null
}

function validStash(draft: Partial<StashSession>): StashSession | null {
  const { stash, into } = draft
  const valid =
    typeof stash?.hash === 'string' &&
    typeof stash.message === 'string' &&
    typeof draft.onto === 'string' &&
    typeof draft.pop === 'boolean' &&
    (into === null || typeof into === 'string')
  return valid ? (draft as StashSession) : null
}
