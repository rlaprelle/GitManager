import type { Repository } from '@/types/git'
import { isFinding } from './find'
import { type RepositoryFilter, matchesFilter } from './repositoryFilter'
import { matching, withWorktrees } from './repositoryList'

// Which rows the repository list shows: with its worktrees folded away, or narrowed to what is looked for.

export interface RepositoryListRow {
  repository: Repository
  /** How many worktrees can be folded away under it: 0 for a worktree, and while the list is narrowed. */
  worktreeCount: number
  unfolded: boolean
  /**
   * False, in a narrowed list, for a row shown for another reason than matching: it is a match's repository, or the open
   * one kept in sight. While nothing narrows the list every row matches, the open worktree of a folded repository too.
   */
  matches: boolean
}

/** The whole list: a repository's worktrees show only while it is unfolded, except the one that is open. */
export function foldedRows(arranged: readonly Repository[], unfolded: ReadonlySet<string>, openId: string | undefined): RepositoryListRow[] {
  return withWorktrees(arranged).flatMap(({ repository, worktrees }) => {
    const isUnfolded = worktrees.length > 0 && unfolded.has(repository.id)
    const shown = isUnfolded ? worktrees : worktrees.filter(({ id }) => id === openId)
    return [{ repository, worktreeCount: worktrees.length, unfolded: isUnfolded, matches: true }, ...shown.map((worktree) => plainRow(worktree, true))]
  })
}

/** What the list is narrowed by. */
export interface Narrowing {
  text: string
  filter: RepositoryFilter | null
  /** The open repository, if it keeps its row once it no longer matches the filter. The text can still hide it. */
  keptId: string | undefined
}

/** What matches, folded away or not, each worktree under its repository, which shows whose it is even where it doesn't match. */
export function narrowedRows(arranged: readonly Repository[], { text, filter, keptId }: Narrowing): RepositoryListRow[] {
  const found = isFinding(text) ? matching(arranged, text) : arranged
  const matches = new Set(found.filter((repo) => matchesFilter(repo, filter)))
  const shown = new Set(found.filter((repo) => matches.has(repo) || repo.id === keptId))
  const byId = new Map(arranged.map((repo) => [repo.id, repo]))
  // A set keeps the first place of what is added twice: a repository goes before the first of its worktrees, once.
  const rows = new Set([...shown].flatMap((repo) => [byId.get(repo.worktreeOf ?? repo.id) ?? repo, repo]))
  return [...rows].map((repo) => plainRow(repo, matches.has(repo)))
}

const plainRow = (repository: Repository, matches: boolean): RepositoryListRow => ({ repository, worktreeCount: 0, unfolded: false, matches })
