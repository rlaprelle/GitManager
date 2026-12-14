import type { FoundRepository } from '@/types/git'
import { pluralize } from './format'

/** What both data sources refuse with. */
export const NO_FOLDER_CHOSEN = 'Choose a folder to search first'
export const NOT_FOUND_BY_SEARCH = 'That repository isn’t one the search found. Search the folder again'

/** A search of a folder as it stands. */
export interface FolderSearchProgress {
  found: readonly Pick<FoundRepository, 'listed'>[]
  /** 'stopped' by the user, or by adding before it had finished. */
  state: 'looking' | 'stopped' | 'finished'
  /** Folders that couldn't be read; known only once it has finished. */
  unreadable: number
}

/** Where a search has got to: 'Looking… 5 found', then '12 found, 2 already in your list. 3 folders couldn’t be read'. */
export function searchSummary({ found, state, unreadable }: FolderSearchProgress): string {
  if (state === 'looking') return `Looking… ${found.length} found`
  const listed = found.filter((repo) => repo.listed).length
  const count = found.length === 0 ? 'No repositories found' : `${found.length} found`
  const counts = listed === 0 ? count : `${count}, ${listed} already in your list`
  const parts = [
    ...(state === 'stopped' ? ['Stopped before the end'] : []),
    counts,
    ...(unreadable > 0 ? [`${pluralize(unreadable, 'folder', 'folders')} couldn’t be read`] : []),
  ]
  return parts.join('. ')
}

/** The button that adds what is ticked. */
export function addTickedLabel(ticked: number): string {
  return ticked === 0 ? 'Add repositories' : `Add ${pluralize(ticked, 'repository', 'repositories')}`
}

export function repositoriesAddedMessage(added: number): string {
  return `Added ${pluralize(added, 'repository', 'repositories')}`
}
