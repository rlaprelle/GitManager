import type { Repository } from '@/types/git'

/**
 * Why repositories weren't fetched the last time every one was, for the marks on their rows. One goes as soon as the
 * repository has been fetched since, however that was done (the Fetch button, Pull, a terminal): its last fetch is then
 * another than when the problem was noted. A failed fetch leaves that time as it was.
 */
export class FetchProblems {
  private readonly noted = new Map<string, { problem: string; lastFetch: string | null }>()

  /** Notes how a fetch ended: with a problem, or null. `lastFetch` is the repository's, read after it. */
  note({ id, lastFetch }: Pick<Repository, 'id' | 'lastFetch'>, problem: string | null): void {
    if (problem === null) this.noted.delete(id)
    else this.noted.set(id, { problem, lastFetch })
  }

  /** Null too for one that can't be read: its row says that, and its last fetch isn't known. */
  of({ id, lastFetch, problem }: Pick<Repository, 'id' | 'lastFetch' | 'problem'>): string | null {
    if (problem !== null) return null
    const noted = this.noted.get(id)
    return noted !== undefined && noted.lastFetch === lastFetch ? noted.problem : null
  }
}
