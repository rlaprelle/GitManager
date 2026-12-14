import type { Repository } from '@/types/git'

// What the app remembers of the repository list across restarts, and what follows from it. Pure: the record is kept by
// repositoryListMemory.ts.

/** What is remembered about the list. Repositories are named by id, so one that has left the list costs nothing. */
export interface ListRecord {
  /** When each repository was last opened, in milliseconds; one that never was has no entry. */
  openedAt: Readonly<Record<string, number>>
}

export const NO_LIST_RECORD: ListRecord = { openedAt: {} }

/** Reads a saved record, taking the default for whatever is missing, damaged, or another version's. */
export function parseListRecord(text: string | null): ListRecord {
  const saved = parsed(text)
  return { openedAt: timesIn(saved['openedAt']) }
}

function parsed(text: string | null): Record<string, unknown> {
  try {
    return objectOr(JSON.parse(text ?? 'null'))
  } catch {
    return {}
  }
}

function objectOr(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function timesIn(value: unknown): Record<string, number> {
  const times = Object.entries(objectOr(value)).filter((entry): entry is [string, number] => Number.isFinite(entry[1]))
  return Object.fromEntries(times)
}

/** The record once a repository has been opened: always later than every other, whatever the clock says. */
export function withOpened(record: ListRecord, id: string, now: number): ListRecord {
  const latest = Math.max(0, ...Object.values(record.openedAt))
  return { ...record, openedAt: { ...record.openedAt, [id]: Math.max(now, latest + 1) } }
}

/** The record once a repository has left the list. */
export function withoutRepository(record: ListRecord, id: string): ListRecord {
  const { [id]: _forgotten, ...openedAt } = record.openedAt
  return { ...record, openedAt }
}

/** The repository opened most recently; undefined when none has been. */
export function lastOpenedId(record: ListRecord): string | undefined {
  const [last] = Object.entries(record.openedAt).sort(([, a], [, b]) => b - a)
  return last?.[0]
}

/**
 * What to open when the app starts, or when the open repository leaves the list: the one wanted, if it is listed and
 * can be read; otherwise the first one shown that can be read. When none can, the first one, which says why.
 */
export function repositoryToOpen(shown: readonly Repository[], wantedId: string | undefined): Repository | undefined {
  const readable = shown.filter((repo) => repo.problem === null)
  return readable.find((repo) => repo.id === wantedId) ?? readable[0] ?? shown[0]
}

const NAMES = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** Names as people sort them: capitals make no difference, and numbers go by their size ('api-2' before 'api-10'). */
export function compareNames(a: string, b: string): number {
  return NAMES.compare(a, b)
}
