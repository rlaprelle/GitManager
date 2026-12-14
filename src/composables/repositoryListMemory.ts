import { type DeepReadonly, type Ref, readonly, ref } from 'vue'
import { type ListRecord, type RepositoryView, parseListRecord, withOpened, withoutRepository } from '@/lib/repositoryList'
import { type TextStorage, browserStorage, keptText } from './browserStorage'

export const REPOSITORY_LIST_KEY = 'gm.repositoryList'

/** What the app remembers about the repository list across restarts, and what changes it. */
export interface RepositoryListMemory {
  record: DeepReadonly<Ref<ListRecord>>
  /** A repository was opened: it is the last one now. */
  opened(id: string): void
  /** A repository left the list, and everything about it goes too. */
  forget(id: string): void
  setView(view: RepositoryView): void
}

/**
 * Kept in localStorage (the desktop app's lives in its data folder), apart from `repositories.json`, which only main
 * reads: a record that is lost costs the remembering, and no repository.
 */
export function repositoryListMemory(storage: TextStorage | null = browserStorage()): RepositoryListMemory {
  const saved = keptText(REPOSITORY_LIST_KEY, storage)
  const record = ref<ListRecord>(parseListRecord(saved.load()))

  function change(next: ListRecord): void {
    record.value = next
    saved.save(JSON.stringify(next))
  }

  return {
    record: readonly(record),
    opened: (id) => change(withOpened(record.value, id, Date.now())),
    forget: (id) => change(withoutRepository(record.value, id)),
    setView: (view) => change({ ...record.value, view }),
  }
}
