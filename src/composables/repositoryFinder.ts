import { type ComputedRef, type DeepReadonly, type Ref, computed, ref, watch } from 'vue'
import { isFinding } from '@/lib/find'
import { type RepositoryFilter, filterCountsOf, matchesFilter } from '@/lib/repositoryFilter'
import { type ListRecord, arrange, matching } from '@/lib/repositoryList'
import type { Repository } from '@/types/git'

// What the repository list shows: all of them in the order chosen, or those that match what is typed and the filter.

export interface RepositoryFinderOptions {
  /** Every repository, in the order the source lists them. */
  repositories: Readonly<Ref<Repository[]>>
  /** The one that is open. */
  open: ComputedRef<Repository | undefined>
  record: DeepReadonly<Ref<ListRecord>>
}

export function useRepositoryFinder({ repositories, open, record }: RepositoryFinderOptions) {
  /** The repositories in the order the list shows them. */
  const shownRepositories = computed(() => arrange(repositories.value, record.value))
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

  /** Those the text finds, where a pin lifts nothing; all of them, as shown, when there is none. */
  const found = computed(() =>
    isFinding(findText.value) ? matching(arrange(repositories.value, { ...record.value, pinned: [] }), findText.value) : shownRepositories.value,
  )
  /** Those of them the filter lets through, and the open one while it keeps its row. */
  const foundRepositories = computed(() => found.value.filter((repo) => matchesFilter(repo, repositoryFilter.value) || repo.id === keptId.value))

  function showEverything(): void {
    findText.value = ''
    repositoryFilter.value = null
  }

  return { shownRepositories, findText, repositoryFilter, filterCounts, foundRepositories, showEverything }
}
