import { browserStorage } from './browserStorage'
import type { DraftStorage } from './mergeDrafts'

const KEY_PREFIX = 'gm.commitDraft.'

export const commitDraftKey = (repoId: string) => `${KEY_PREFIX}${repoId}`

/** A commit message being written: its one-line summary and its description. */
export interface CommitDraft {
  summary: string
  description: string
}

export const EMPTY_DRAFT: CommitDraft = { summary: '', description: '' }

export interface CommitDrafts {
  load(repoId: string): CommitDraft
  save(repoId: string, draft: CommitDraft): void
  clear(repoId: string): void
}

/**
 * A half-written commit message is kept per repository, across restarts, in localStorage (the desktop app's
 * lives in its data folder). It is small and only a convenience: storage that is missing or full costs the
 * remembering, and nothing else.
 */
export function commitDrafts(storage: DraftStorage | null = browserStorage()): CommitDrafts {
  function load(repoId: string): CommitDraft {
    try {
      return validDraft(JSON.parse(storage?.getItem(commitDraftKey(repoId)) ?? 'null'))
    } catch {
      return EMPTY_DRAFT
    }
  }

  function save(repoId: string, draft: CommitDraft): void {
    if (!draft.summary && !draft.description) return clear(repoId)
    attempt(() => storage?.setItem(commitDraftKey(repoId), JSON.stringify(draft)))
  }

  function clear(repoId: string): void {
    attempt(() => storage?.removeItem(commitDraftKey(repoId)))
  }

  return { load, save, clear }
}

/** Storage refuses in private mode, and when its quota is full: the draft then lives only on screen. */
function attempt(work: () => void): void {
  try {
    work()
  } catch {
    // Nothing to do: the message is still on screen.
  }
}

/** What was saved, if it is a draft (another version of the app may have written something else). */
function validDraft(value: unknown): CommitDraft {
  const draft = value as Partial<CommitDraft> | null
  if (typeof draft?.summary !== 'string' || typeof draft.description !== 'string') return EMPTY_DRAFT
  return { summary: draft.summary, description: draft.description }
}
