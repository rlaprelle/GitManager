import { reactive, ref } from 'vue'
import { type FolderSearchProgress, repositoriesAddedMessage } from '@/lib/addFolder'
import { errorMessage } from '@/lib/errorMessage'
import type { GitDataSource } from '@/services/GitDataSource'
import type { FoundRepository, Repository } from '@/types/git'
import type { Reporter } from './reporter'

/** The folder being searched for repositories to add, as the dialog shows it. Nothing is on the list until they are added. */
export interface FolderSearch extends FolderSearchProgress {
  folder: string
  found: FoundRepository[]
  /** The ids of those to add. Never one that is listed already. */
  ticked: Set<string>
  adding: boolean
  /** Why the folder couldn't be searched, or why adding failed. */
  error: string | null
}

/** What searching a folder needs from useGitManager. */
export interface FolderSearchHost {
  source: Pick<GitDataSource, 'findRepositories' | 'stopFinding' | 'addFoundRepositories'>
  report: Reporter
  /**
   * Runs `work` at once as the one operation running, handing it what to wait for before it changes the list: the end of
   * a refresh already going. Does nothing while another operation runs.
   */
  runAdding(work: (refreshed: Promise<void>) => Promise<void>): Promise<void>
  /** Puts added repositories, with their worktrees, on the list, and opens the first when none is open. */
  listAdded(added: Repository[]): Promise<void>
}

/** Adding the repositories under a folder: it is searched, the user ticks which, and those are added all at once. */
export function useFolderSearchFlow({ source, report, runAdding, listAdded }: FolderSearchHost) {
  const folderSearch = ref<FolderSearch | null>(null)
  /** Whether what is found from now on starts ticked: not after the user unticked all. */
  let tickNewOnes = true

  /** Opens the dialog on a folder, which starts to look at once. */
  async function searchFolder(folder: string): Promise<void> {
    tickNewOnes = true
    // What arrives late for a search that was closed goes to its own object, which nothing shows any more.
    const search = reactive<FolderSearch>({
      folder,
      found: [],
      ticked: new Set(),
      state: 'looking',
      unreadable: 0,
      adding: false,
      error: null,
    })
    folderSearch.value = search
    try {
      const { unreadable } = await source.findRepositories((found) => {
        if (search.state !== 'looking') return
        search.found.push(...found)
        for (const repo of found) if (tickNewOnes && isNew(repo)) search.ticked.add(repo.id)
      })
      if (search.state !== 'looking') return
      search.state = 'finished'
      search.unreadable = unreadable
    } catch (error) {
      search.state = 'stopped'
      search.error = errorMessage(error)
    }
  }

  /** Ends the search; what it found stays, to be added. */
  async function stopSearch(): Promise<void> {
    if (folderSearch.value?.state !== 'looking') return
    folderSearch.value.state = 'stopped'
    await source.stopFinding()
  }

  function toggleFound(id: string): void {
    const search = folderSearch.value
    if (!search) return
    if (!search.ticked.delete(id)) search.ticked.add(id)
  }

  /** Every row that can be ticked, worktrees included. */
  function tickAllFound(): void {
    tickNewOnes = true
    const search = folderSearch.value
    if (search) search.ticked = new Set(search.found.filter((repo) => !repo.listed).map((repo) => repo.id))
  }

  function untickAllFound(): void {
    tickNewOnes = false
    folderSearch.value?.ticked.clear()
  }

  /** Adds those ticked and closes the dialog; a failure, which added none, stays in it. */
  async function addTicked(): Promise<void> {
    const search = folderSearch.value
    if (!search || search.adding || search.ticked.size === 0) return
    await runAdding(async (refreshed) => {
      // What the button said when it was pressed: nothing found, ticked or cancelled while a refresh ends changes it.
      search.adding = true
      search.error = null
      const wasLooking = search.state === 'looking'
      if (wasLooking) search.state = 'stopped'
      const wanted = search.found.filter((repo) => search.ticked.has(repo.id)).map((repo) => repo.id)
      try {
        if (wasLooking) await source.stopFinding()
        await refreshed
        const added = await source.addFoundRepositories(wanted)
        folderSearch.value = null
        await listAdded(added)
        report.info(repositoriesAddedMessage(added.filter((repo) => repo.worktreeOf === null).length))
      } catch (error) {
        search.error = errorMessage(error)
        report.failure(`Failed: ${search.error}`, { alreadyShown: true })
      } finally {
        search.adding = false
      }
    })
  }

  /** Closes the dialog, adding nothing, unless it is adding. */
  async function closeFolderSearch(): Promise<void> {
    const search = folderSearch.value
    if (!search || search.adding) return
    folderSearch.value = null
    if (search.state !== 'looking') return
    search.state = 'stopped'
    await source.stopFinding()
  }

  return { folderSearch, searchFolder, stopSearch, toggleFound, tickAllFound, untickAllFound, addTicked, closeFolderSearch }
}

/** Not on the list, and not a worktree: its repository is the one to add. */
const isNew = (repo: FoundRepository) => !repo.listed && repo.worktreeOf === null
