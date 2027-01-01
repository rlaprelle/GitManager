import { type ComputedRef, type DeepReadonly, type Ref, computed, ref, watch } from 'vue'
import { isFinding } from '@/lib/find'
import { type RepositoryFilter, filterCountsOf, matchesFilter } from '@/lib/repositoryFilter'
import { type ListRecord, arrange } from '@/lib/repositoryList'
import { type RepositoryListRow, foldedRows, narrowedRows } from '@/lib/repositoryRows'
import type { Repository } from '@/types/git'

// What the repository list shows: all of them in the order chosen, their worktrees folded away until asked for, or those
// that match what is typed and the filter.

export interface RepositoryFinderOptions {
  /** Every repository, in the order the source lists them. */
  repositories: Readonly<Ref<Repository[]>>
  /** The one that is open. */
  open: ComputedRef<Repository | undefined>
  record: DeepReadonly<Ref<ListRecord>>
}

export function useRepositoryFinder({ repositories, open, record }: RepositoryFinderOptions) {
  /** All of them in the list's order, whether their rows show or not. */
  const arrangedRepositories = computed(() => arrange(repositories.value, record.value))
  /** What the user typed to find a repository; kept through a refresh, and cleared when one is added. */
  const findText = ref('')
  /** The filter that is on, or null; kept and cleared as the text is. */
  const repositoryFilter = ref<RepositoryFilter | null>(null)
  /** How many each filter shows, of every repository: the text typed doesn't change what is outstanding. */
  const filterCounts = computed(() => filterCountsOf(repositories.value))

  /**
   * The open repository, once it has matched the filter while open: it keeps its row when it no longer does, until
   * another is opened, so that committing, or pushing, doesn't make the repository being worked in vanish.
   */
  const keptId = ref<string>()
  watch(
    [repositoryFilter, () => open.value?.id, () => open.value !== undefined && matchesFilter(open.value, repositoryFilter.value)] as const,
    ([filter, id, matches], [filterBefore, idBefore]) => {
      if (filter !== filterBefore || id !== idBefore) keptId.value = undefined
      if (matches) keptId.value = id
    },
    // At once: an operation can change the repository and change it back between two redraws.
    { flush: 'sync' },
  )

  /** The repositories whose worktrees show, by id. Never saved: the app starts with them all folded away. */
  const unfolded = ref<ReadonlySet<string>>(new Set())

  function toggleFold(id: string): void {
    const others = [...unfolded.value].filter((one) => one !== id)
    unfolded.value = new Set(others.length < unfolded.value.size ? others : [...others, id])
  }

  const rows = computed<RepositoryListRow[]>(() => {
    const [text, filter] = [findText.value, repositoryFilter.value]
    if (!isFinding(text) && filter === null) return foldedRows(arrangedRepositories.value, unfolded.value, open.value?.id)
    // A pin lifts nothing the text finds.
    const searched = isFinding(text) ? arrange(repositories.value, { ...record.value, pinned: [] }) : arrangedRepositories.value
    return narrowedRows(searched, { text, filter, keptId: keptId.value })
  })

  function showEverything(): void {
    findText.value = ''
    repositoryFilter.value = null
  }

  return { arrangedRepositories, rows, toggleFold, findText, repositoryFilter, filterCounts, showEverything }
}
