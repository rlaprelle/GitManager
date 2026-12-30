import { type ComputedRef, type Ref, computed, ref } from 'vue'
import { errorMessage } from '@/lib/errorMessage'
import { type FetchAllProgress, type FetchStep, FETCHING_ALL, fetchAllOutcome } from '@/lib/fetchAllWords'
import { repositoryIdOf } from '@/lib/worktrees'
import type { GitDataSource } from '@/services/GitDataSource'
import type { FetchAllStep, Repository } from '@/types/git'
import type { Reporter } from './reporter'

/** What fetching every repository needs from useGitManager. */
export interface FetchAllFlowHost {
  source: GitDataSource
  report: Reporter
  repositories: Ref<Repository[]>
  repository: ComputedRef<Repository | undefined>
  /** Shows what the fetch changed: on the repository's row, and on the rest of the screen if it is the open one. */
  showFetched(fetched: Repository): void
}

/**
 * Fetching every repository. Not one of the operations that run one at a time: the user goes on working meanwhile, and
 * the data source keeps it from meeting another use of the network in the same repository.
 */
export function useFetchAllFlow({ source, report, repositories, repository, showFetched }: FetchAllFlowHost) {
  const fetchingAll = ref(false)
  /** Where each repository is, by id, while they are being fetched. */
  const steps = ref<Readonly<Record<string, FetchAllStep['kind']>>>({})

  /** What the rows of those still to be fetched say. */
  const fetchSteps = computed<Record<string, FetchStep>>(() =>
    Object.fromEntries(Object.entries(steps.value).filter((entry): entry is [string, FetchStep] => entry[1] !== 'ended')),
  )

  /** Counts those in the list now: one taken off it meanwhile is neither done nor still to do. Null when nothing is being counted. */
  const fetchAllProgress = computed<FetchAllProgress | null>(() => {
    const listed = repositories.value.map(({ id }) => steps.value[id]).filter((step) => step !== undefined)
    return listed.length === 0 ? null : { done: listed.filter((step) => step === 'ended').length, total: listed.length }
  })

  /** The open repository, or the one the open worktree is of, is being fetched just now: nothing else in it can use the network. */
  const openIsFetched = computed(() => {
    const open = repository.value
    const step = open && fetchSteps.value[repositoryIdOf(open)]
    return step === 'fetching' || step === 'signing-in'
  })

  async function fetchAll(): Promise<void> {
    if (fetchingAll.value) return
    fetchingAll.value = true
    report.info(FETCHING_ALL)
    try {
      const result = await source.fetchAll(follow)
      // The run stopped before these had ended, so no step told of them.
      result.partlyFetched.forEach(showFetched)
      const { level, text } = fetchAllOutcome(result)
      report[level](text)
    } catch (error) {
      report.failure(`Failed: ${errorMessage(error)}`)
    } finally {
      fetchingAll.value = false
      steps.value = {}
    }
  }

  function follow(step: FetchAllStep): void {
    const repoId = step.kind === 'ended' ? step.repository.id : step.repoId
    steps.value = { ...steps.value, [repoId]: step.kind }
    if (step.kind === 'ended') [step.repository, ...step.worktrees].forEach(showFetched)
  }

  /** What was fetched stays; `fetchAll` says how it ended. */
  async function cancelFetchAll(): Promise<void> {
    await source.cancelFetchAll()
  }

  return { screen: { fetchingAll, fetchSteps, fetchAllProgress, fetchAll, cancelFetchAll }, openIsFetched }
}
