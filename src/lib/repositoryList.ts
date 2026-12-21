import type { Repository } from '@/types/git'
import { fullDateLabel, headLabel, pluralize } from './format'
import { hasEveryWord } from './find'
import { NOT_FETCHED_SPOKEN, notFetchedSentence, repositoryMarkSpoken, repositorySentences } from './tracking'

// What the app remembers of the repository list across restarts, and what follows from it. Pure: the record is kept by
// repositoryListMemory.ts.

/** How much a row shows: one line, or three with the folder and the stashes. */
export type RepositoryView = 'compact' | 'detailed'

/**
 * By name, or by the latest commit, newest first. Never by what the user opened: that would move rows as they go through
 * them, and moving them later instead (when the window loses the focus, say) left the list rearranged for no reason in sight.
 */
export type RepositoryOrder = 'name' | 'commit'

/** What is remembered about the list. Repositories are named by id, so one that has left the list costs nothing. */
export interface ListRecord {
  /** When each repository was last opened, in milliseconds, so that the app opens the last one again; one that never was has no entry. */
  openedAt: Readonly<Record<string, number>>
  view: RepositoryView
  order: RepositoryOrder
  /** The repositories kept on top, by id. */
  pinned: readonly string[]
}

export const NO_LIST_RECORD: ListRecord = { openedAt: {}, view: 'compact', order: 'name', pinned: [] }

/** Reads a saved record, taking the default for whatever is missing, damaged, or another version's. */
export function parseListRecord(text: string | null): ListRecord {
  const saved = parsed(text)
  return {
    openedAt: timesIn(saved['openedAt']),
    view: saved['view'] === 'detailed' ? 'detailed' : 'compact',
    order: saved['order'] === 'commit' ? 'commit' : 'name',
    pinned: textsIn(saved['pinned']),
  }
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

function textsIn(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** The record once a repository has been opened: always later than every other, whatever the clock says. */
export function withOpened(record: ListRecord, id: string, now: number): ListRecord {
  const latest = Math.max(0, ...Object.values(record.openedAt))
  return { ...record, openedAt: { ...record.openedAt, [id]: Math.max(now, latest + 1) } }
}

/** The record once a repository has left the list. */
export function withoutRepository(record: ListRecord, id: string): ListRecord {
  const { [id]: _forgotten, ...openedAt } = record.openedAt
  return { ...record, openedAt, pinned: record.pinned.filter((pinned) => pinned !== id) }
}

/** The record once a repository has been pinned, or unpinned if it was. */
export function withPinToggled(record: ListRecord, id: string): ListRecord {
  const others = record.pinned.filter((pinned) => pinned !== id)
  return { ...record, pinned: others.length < record.pinned.length ? others : [...others, id] }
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

/** By name, and repositories of the same name by folder. */
export function byName(a: Repository, b: Repository): number {
  return compareNames(a.name, b.name) || compareNames(a.path, b.path)
}

/** The latest commit first; those with none (no commits yet, or unreadable) after the rest. Then by name. */
function byLatestCommit(a: Repository, b: Repository): number {
  return committedAt(b) - committedAt(a) || byName(a, b)
}

/** Git writes the time in the committer's zone, so the text isn't comparable: the moment is. */
const committedAt = (repo: Repository) => (repo.latestCommit === null ? -Infinity : Date.parse(repo.latestCommit))

/** The repositories as the list shows them: the pinned ones first, and both groups in the order chosen. */
export function arrange(repositories: readonly Repository[], { order, pinned }: Pick<ListRecord, 'order' | 'pinned'>): Repository[] {
  const sorted = [...repositories].sort(order === 'commit' ? byLatestCommit : byName)
  const isPinned = (repo: Repository) => pinned.includes(repo.id)
  return [...sorted.filter(isPinned), ...sorted.filter((repo) => !isPinned(repo))]
}

/**
 * The repositories with every word of `text` somewhere in their name or folder, whatever the capitals. Those whose names
 * have them all come first: a word of a folder many share ('git') would otherwise find them all in no useful order.
 */
export function matching(repositories: readonly Repository[], text: string): Repository[] {
  const has = (where: string) => hasEveryWord(where, text)
  const named = repositories.filter((repo) => has(repo.name))
  return [...named, ...repositories.filter((repo) => !has(repo.name) && has(`${repo.path}\n${repo.name}`))]
}

/**
 * A row as a screen reader names it, in either view: 'storefront-web on develop, 1 ahead, 7 changed'. `fetching` is what
 * it shows in place of the marks while every repository is fetched ('waiting').
 */
export function repositoryRowName(repo: Repository, fetching = ''): string {
  const head = `${repo.name} ${repo.problem ?? `on ${headLabel(repo.currentBranch)}`}`
  const counts = repo.sync === null ? '' : repositoryMarkSpoken(repo.sync)
  const marks = fetching ? [fetching] : [repo.fetchProblem === null ? '' : NOT_FETCHED_SPOKEN, counts]
  const changed = repo.changedFileCount > 0 ? `${repo.changedFileCount} changed` : ''
  return [head, ...marks, changed].filter(Boolean).join(', ')
}

/**
 * What a row leaves out or cuts short, in words: the folder, the branch and how it stands with its remote, the changes and
 * stashes, the latest commit, which says why a row is where it is in that order, and the last fetch, which says how old
 * the counts against the remote are. Dates in full: nothing redraws a tooltip as the clock moves on.
 */
export function repositoryDetails(repo: Repository): string {
  const counts = [
    ...(repo.changedFileCount > 0 ? [pluralize(repo.changedFileCount, 'changed file', 'changed files')] : []),
    ...(repo.stashCount > 0 ? [pluralize(repo.stashCount, 'stash', 'stashes')] : []),
  ]
  const latest = repo.latestCommit === null ? '' : `Last commit ${fullDateLabel(repo.latestCommit)}`
  const sync = repo.sync === null ? [] : repositorySentences(repo.sync)
  const notFetched = repo.fetchProblem === null ? '' : notFetchedSentence(repo.fetchProblem)
  const lines = [repo.path, repo.problem ?? checkedOutLine(repo.currentBranch), ...sync, counts.join(', '), latest, notFetched, fetchedLine(repo)]
  return lines.filter(Boolean).join('\n')
}

function checkedOutLine(branch: string | null): string {
  return branch === null ? 'Detached HEAD: a commit is checked out, not a branch' : `On ${branch}`
}

/** When it was last fetched; '' where that says nothing: it can't be read, or never was and has no remote to fetch from. */
function fetchedLine({ lastFetch, sync, problem }: Repository): string {
  if (lastFetch !== null) return `Last fetched ${fullDateLabel(lastFetch)}`
  return problem !== null || sync?.tracking.kind === 'no-remote' ? '' : 'Not fetched since it was cloned or added'
}

/** What the status bar says of a repository, with its folder, which a compact row doesn't show. */
export function repositoryMessage(done: 'Opened' | 'Added' | 'Cloned', { name, path }: Pick<Repository, 'name' | 'path'>): string {
  return `${done} ${name}, in ${path}`
}
