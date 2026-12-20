import type { FetchAllResult, FetchAllStep, Repository } from '@/types/git'
import { pluralWord, pluralize } from './format'

// What the app says about fetching every repository: a row while its turn comes, the list's heading, and the end.

export const FETCH_ALL = 'Fetch every repository'
export const CANCEL_FETCH_ALL = 'Cancel fetching every repository'
export const FETCHING_ALL = 'Fetching every repository…'
export const NOTHING_TO_FETCH = 'No repository here has a remote to fetch from'

/** Where a repository is that is still to be fetched, or being fetched. */
export type FetchStep = Exclude<FetchAllStep['kind'], 'ended'>

/** What a row says of it, where its marks are. */
export const FETCH_STEP_LABELS: Readonly<Record<FetchStep, string>> = { waiting: 'waiting', fetching: 'fetching', 'signing-in': 'signing in' }

/** How far it has come: the repositories that are done, fetched or not, of those there are to fetch. */
export interface FetchAllProgress {
  done: number
  total: number
}

/** The list's heading meanwhile. Short: it shares its line with five buttons. */
export function fetchAllHeading({ done, total }: FetchAllProgress): string {
  return `${done} of ${total}`
}

/** The same for a screen reader, which hears it without the list around it. */
export function fetchAllSpoken(progress: FetchAllProgress): string {
  return `Fetching every repository: ${fetchAllHeading(progress)} done`
}

/** What is said at the end, and how loudly: what wasn't fetched shouldn't be missed, the rest is only commentary. */
export interface FetchAllOutcome {
  level: 'info' | 'warn' | 'failure'
  text: string
}

export function fetchAllOutcome({ cancelled, total, ended }: FetchAllResult): FetchAllOutcome {
  const notFetched = ended.filter((repo) => repo.fetchProblem !== null)
  const fetched = ended.length - notFetched.length
  const failures = failureSentences(notFetched)
  if (cancelled && total === 0) return { level: 'info', text: 'Fetching was cancelled before it began' }
  if (cancelled) {
    const text = [`Fetching was cancelled. ${fetched} of ${total} ${pluralWord(fetched, 'was', 'were')} fetched before that.`, ...failures].join(' ')
    return { level: failures.length > 0 ? 'warn' : 'info', text }
  }
  if (total === 0) return { level: 'info', text: NOTHING_TO_FETCH }
  if (failures.length === 0) return { level: 'info', text: `Fetched ${pluralize(fetched, 'repository', 'repositories')}` }
  return { level: 'failure', text: [...failures, ...othersSentence(fetched)].join(' ') }
}

/** One sentence for each reason, naming every repository it kept from being fetched. */
function failureSentences(notFetched: Repository[]): string[] {
  const reasons = [...new Set(notFetched.map((repo) => repo.fetchProblem))]
  return reasons.map((reason) => `Couldn’t fetch ${listOf(notFetched.filter((repo) => repo.fetchProblem === reason).map(({ name }) => name))}: ${reason}.`)
}

function othersSentence(fetched: number): string[] {
  if (fetched === 0) return []
  return [fetched === 1 ? 'The other one was fetched.' : `The other ${fetched} were fetched.`]
}

/** 'a', 'a and b', 'a, b and c'. */
function listOf(names: string[]): string {
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`
}
