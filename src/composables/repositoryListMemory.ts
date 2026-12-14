import { type DeepReadonly, type Ref, readonly, ref } from 'vue'
import {
  type ListRecord,
  type RepositoryOrder,
  type RepositoryView,
  parseListRecord,
  withOpened,
  withPinToggled,
  withoutRepository,
} from '@/lib/repositoryList'
import { type TextStorage, browserStorage, keptText } from './browserStorage'

export const REPOSITORY_LIST_KEY = 'gm.repositoryList'

/** What the app remembers about the repository list across restarts, and what changes it. */
export interface RepositoryListMemory {
  record: DeepReadonly<Ref<ListRecord>>
  /**
   * When each repository was opened, as far as the order shown goes: `record`'s times as they were when the app started
   * or the order was last settled. So opening a repository doesn't move its row from under the mouse.
   */
  settledOpenedAt: DeepReadonly<Ref<ListRecord['openedAt']>>
  /** A repository was opened: it is the last one now. */
  opened(id: string): void
  /** A repository was added to be opened: it counts as opened, and takes its place at once, while the others keep theirs. */
  addedToOpen(id: string): void
  /** A repository left the list, and everything about it goes too. */
  forget(id: string): void
  setView(view: RepositoryView): void
  /** Picking an order also settles it: the list moves at the user's word, so it may as well be up to date. */
  setOrder(order: RepositoryOrder): void
  togglePin(id: string): void
  /** Brings the order shown up to date with what has been opened. */
  settleOrder(): void
}

/**
 * Kept in localStorage (the desktop app's lives in its data folder), apart from `repositories.json`, which only main
 * reads: a record that is lost costs the remembering, and no repository.
 */
export function repositoryListMemory(storage: TextStorage | null = browserStorage()): RepositoryListMemory {
  const saved = keptText(REPOSITORY_LIST_KEY, storage)
  const record = ref<ListRecord>(parseListRecord(saved.load()))

  const settledOpenedAt = ref<ListRecord['openedAt']>(record.value.openedAt)

  function change(next: ListRecord): void {
    record.value = next
    saved.save(JSON.stringify(next))
  }

  const opened = (id: string) => change(withOpened(record.value, id, Date.now()))
  const settleOrder = () => {
    settledOpenedAt.value = record.value.openedAt
  }

  return {
    record: readonly(record),
    settledOpenedAt: readonly(settledOpenedAt),
    opened,
    addedToOpen: (id) => {
      opened(id)
      settledOpenedAt.value = { ...settledOpenedAt.value, [id]: record.value.openedAt[id]! }
    },
    forget: (id) => {
      change(withoutRepository(record.value, id))
      const { [id]: _forgotten, ...others } = settledOpenedAt.value
      settledOpenedAt.value = others
    },
    setView: (view) => change({ ...record.value, view }),
    setOrder: (order) => {
      change({ ...record.value, order })
      settleOrder()
    },
    togglePin: (id) => change(withPinToggled(record.value, id)),
    settleOrder,
  }
}
