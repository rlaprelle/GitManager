import { type ComputedRef, type Ref, ref } from 'vue'
import { isBlockingUnfinished } from '@/lib/discard'
import { errorMessage } from '@/lib/errorMessage'
import { unfinishedStashReason } from '@/lib/stash'
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import type { Repository, StashEntry, StashRequest, UnfinishedOperation } from '@/types/git'
import type { Reporter } from './reporter'

/** What stashing and bringing stashes back need from useGitManager. */
export interface StashFlowHost {
  source: GitDataSource
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  operationRunning: ComputedRef<boolean>
  runningOperation: Ref<RepositoryOperation | null>
  unfinished: Ref<UnfinishedOperation | null>
  runOperation(name: RepositoryOperation, progress: string, work: (repo: Repository) => Promise<void>): Promise<void>
  refreshFinished(): Promise<void> | null
  reload(): Promise<void>
}

/**
 * Creating stashes, bringing them back (Apply or Pop), and deleting them (after confirmation).
 * Every action runs as a single `'stash'` operation after any running refresh, and reloads afterwards.
 */
export function useStashFlow(host: StashFlowHost) {
  const { source, report } = host

  const stashDialogOpen = ref(false)
  const stashError = ref<string | null>(null)
  const pendingDropStash = ref<StashEntry | null>(null)

  function openStashDialog(): void {
    if (host.operationRunning.value) return
    const unfinished = host.unfinished.value
    if (isBlockingUnfinished(unfinished)) return report.info(unfinishedStashReason(unfinished))
    stashError.value = null
    stashDialogOpen.value = true
  }

  function closeStashDialog(): void {
    if (host.runningOperation.value === 'stash') return
    stashDialogOpen.value = false
  }

  async function createStash(request: StashRequest): Promise<void> {
    await host.runOperation('stash', 'Stashing changes…', async (repo) => {
      stashError.value = null
      try {
        await host.refreshFinished()
        const { message } = await source.createStash(repo.id, request)
        stashDialogOpen.value = false
        report.info(message)
      } catch (error) {
        const reason = errorMessage(error)
        const inDialog = stashDialogOpen.value
        report.failure(`Failed: ${reason}`, { repository: repo.name, alreadyShown: inDialog })
        if (inDialog) stashError.value = reason
        return
      }
      await host.reload()
    })
  }

  async function applyStash(stash: StashEntry): Promise<void> {
    await bringBack(stash, false)
  }

  async function popStash(stash: StashEntry): Promise<void> {
    await bringBack(stash, true)
  }

  async function bringBack(stash: StashEntry, dropAfter: boolean): Promise<void> {
    await host.runOperation('stash', dropAfter ? 'Popping stash…' : 'Applying stash…', async (repo) => {
      try {
        await host.refreshFinished()
        const refArg = { index: stash.index, hash: stash.hash }
        const result = dropAfter ? await source.popStash(repo.id, refArg) : await source.applyStash(repo.id, refArg)
        if (result.conflicts && result.conflicts.length > 0) {
          report.warn(result.message, { repository: repo.name })
        } else {
          report.info(result.message)
        }
      } catch (error) {
        report.failure(`Failed: ${errorMessage(error)}`, { repository: repo.name })
      }
      await host.reload()
    })
  }

  function askDropStash(stash: StashEntry): void {
    if (host.operationRunning.value) return
    pendingDropStash.value = stash
  }

  async function confirmDropStash(): Promise<void> {
    const target = pendingDropStash.value
    if (!target) return
    pendingDropStash.value = null
    await host.runOperation('stash', 'Deleting stash…', async (repo) => {
      try {
        await host.refreshFinished()
        const { message } = await source.dropStash(repo.id, { index: target.index, hash: target.hash })
        report.info(message)
      } catch (error) {
        report.failure(`Failed: ${errorMessage(error)}`, { repository: repo.name })
      }
      await host.reload()
    })
  }

  function cancelDropStash(): void {
    if (!pendingDropStash.value) return
    pendingDropStash.value = null
    report.info('Stash kept')
  }

  function resetStash(): void {
    stashDialogOpen.value = false
    stashError.value = null
    pendingDropStash.value = null
  }

  return {
    stashDialogOpen,
    stashError,
    pendingDropStash,
    openStashDialog,
    closeStashDialog,
    createStash,
    applyStash,
    popStash,
    askDropStash,
    confirmDropStash,
    cancelDropStash,
    resetStash,
  }
}
