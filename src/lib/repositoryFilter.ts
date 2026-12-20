import type { BranchSync, Repository } from '@/types/git'
import { isFinding } from './find'
import { pluralize } from './format'
import { repositoryMark, trackingMark } from './tracking'

// Which repositories need attention, and the filters that show only those. What needs attention is what a repository's
// row says in amber, worked out from the row's own marks, so that a filter can't disagree with the rows it shows.

/**
 * What can need attention in a repository. A problem is a folder that can't be read, a fetch that failed, or a remote
 * branch that was deleted.
 */
export type AttentionKind = 'changes' | 'push' | 'pull' | 'problem'

/** What the list can be narrowed to: one kind, or any of them. */
export type RepositoryFilter = 'any' | AttentionKind

/** In the order they are offered. */
export const FILTERS: readonly RepositoryFilter[] = ['any', 'changes', 'push', 'pull', 'problem']

/** Everything in a repository that needs attention: what its row says in amber. A muted mark ('local only') doesn't count. */
export function attentionOf({ changedFileCount, sync, problem, fetchProblem }: Repository): AttentionKind[] {
  const inBranch = sync === null ? [] : attentionInBranch(sync)
  const kinds = [...when(changedFileCount > 0, 'changes'), ...inBranch, ...when(problem !== null || fetchProblem !== null, 'problem')]
  // A branch deleted on the remote and a failed fetch are one 'problem'.
  return [...new Set(kinds)]
}

/** An amber mark is the counts, or words that say what is wrong ('remote deleted'). */
function attentionInBranch(sync: BranchSync): AttentionKind[] {
  if (repositoryMark(sync)?.tone !== 'warning') return []
  if (trackingMark(sync.tracking) !== null) return ['problem']
  return [...when(sync.ahead > 0, 'push'), ...when(sync.behind > 0, 'pull')]
}

const when = (holds: boolean, kind: AttentionKind): AttentionKind[] => (holds ? [kind] : [])

/** Whether a filter shows the repository; with none on (null), every one is shown. */
export function matchesFilter(repository: Repository, filter: RepositoryFilter | null): boolean {
  if (filter === null) return true
  const kinds = attentionOf(repository)
  return filter === 'any' ? kinds.length > 0 : kinds.includes(filter)
}

/** How many repositories each filter shows. */
export type FilterCounts = Readonly<Record<RepositoryFilter, number>>

export function filterCountsOf(repositories: readonly Repository[]): FilterCounts {
  const count = (filter: RepositoryFilter) => repositories.filter((repo) => matchesFilter(repo, filter)).length
  return { any: count('any'), changes: count('changes'), push: count('push'), pull: count('pull'), problem: count('problem') }
}

const WORDS: Readonly<Record<RepositoryFilter, { name: string; which: string }>> = {
  any: { name: 'Anything that needs attention', which: 'that need attention' },
  changes: { name: 'Uncommitted changes', which: 'with uncommitted changes' },
  push: { name: 'Commits to push', which: 'with commits to push' },
  pull: { name: 'Commits to pull', which: 'with commits to pull' },
  problem: { name: 'Problems', which: 'with a problem' },
}

/** A filter in full words, since its button has room for an icon and a number alone: 'Commits to push: 3 repositories'. */
export function filterName(filter: RepositoryFilter, count: number): string {
  return `${WORDS[filter].name}: ${count === 0 ? 'no repositories' : pluralize(count, 'repository', 'repositories')}`
}

/** What the list says when nothing in it matches the text typed, the filter, or the two together. */
export function noMatchMessage(text: string, filter: RepositoryFilter | null): string {
  const which = filter === null ? '' : ` ${WORDS[filter].which}`
  const matching = isFinding(text) ? ` match “${text.trim()}”` : ''
  return `No repositories${which}${matching}`
}
