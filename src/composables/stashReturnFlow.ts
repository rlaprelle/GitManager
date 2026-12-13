import { type ComputedRef, shallowRef } from 'vue'
import { errorMessage } from '@/lib/errorMessage'
import { pluralize } from '@/lib/format'
import { type MergeFile, carryChoices, resultText, toMergeFile } from '@/lib/mergeChunks'
import { LEFT_STASHED, NOTHING_ON_DISK, type SavedResolution, type StashSession, savedResolutionOf } from '@/lib/resolving'
import { STASH_MOVED_SINCE, needsAnswer, stashRefName, stashRefusal } from '@/lib/stash'
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import type { Branches, Repository, StashEntry, StashPreview, StashRef } from '@/types/git'
import { type ResolverControl, pathToShow, toResolveMessage } from './conflictResolver'
import type { ReportOptions, Reporter } from './reporter'

/** A stash to bring back, as the list has it. */
type StashToReturn = Pick<StashEntry, 'index' | 'hash' | 'message'>

/** The dialog asking about a stash that can't simply come back, while it's open. */
export interface StashReturnState {
  stash: StashToReturn
  /** Pop rather than Apply: the stash goes once its changes are back. */
  pop: boolean
  preview: StashPreview
  /** What is saved for this repository and would be replaced by resolving this stash's conflicts. */
  waiting: SavedResolution | null
  /** Why it couldn't be brought back, shown in the dialog. */
  problem: string | null
}

/** What bringing stashes back needs from useGitManager. */
export interface StashReturnHost {
  source: GitDataSource
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  branches: ComputedRef<Branches>
  operationRunning: ComputedRef<boolean>
  runOperation(name: RepositoryOperation, progress: string, work: (repo: Repository) => Promise<void>): Promise<void>
  /** Resolves when a refresh already running has finished, so what it read can't land afterwards. */
  refreshFinished(): Promise<void> | null
  reload(): Promise<void>
  resolver: ResolverControl
  /** Whether something saved for this repository may come on screen: it is open, with nothing else asked or resolved. */
  mayShowSaved(repo: Repository): boolean
  resumeSaved(repo: Repository, options: { quietly: boolean }): Promise<void>
}

/**
 * Bringing a stash back (Apply, Pop, or after a switch or a pull that stashed the changes). One that fits simply comes
 * back. One that conflicts, or whose files go somewhere else, asks first (`stashReturn`), and its conflicts are then
 * resolved where a merge's are. The files change only once every conflict is resolved.
 */
export function useStashReturnFlow(host: StashReturnHost) {
  const { source, report, resolver } = host

  const about = (repo: Repository): ReportOptions => ({ repository: repo.name })
  const stillOpen = (repo: Repository) => host.repository.value?.id === repo.id

  // shallow: what it holds goes back to the source, and must reach IPC as plain objects.
  const stashReturn = shallowRef<StashReturnState | null>(null)

  async function applyStash(stash: StashEntry): Promise<void> {
    await bringBack(stash, false)
  }

  async function popStash(stash: StashEntry): Promise<void> {
    await bringBack(stash, true)
  }

  async function bringBack(stash: StashEntry, pop: boolean): Promise<void> {
    const found: { question?: () => void } = {}
    await host.runOperation('stash', progressOf(pop), async (repo) => {
      try {
        await host.refreshFinished()
        const preview = await source.previewStash(repo.id, refOf(stash))
        // What can't come back at all is refused by the source, in the words it always has.
        if (needsAnswer(preview) && stashRefusal(stash, preview) === null) {
          found.question = () => ask(repo, stash, pop, preview, whatIsAsked(stash, preview))
          return
        }
        await finish(repo, stash, pop)
      } catch (error) {
        report.failure(`Failed: ${errorMessage(error)}`, about(repo))
      }
      await host.reload()
    })
    found.question?.()
  }

  /**
   * Opens the dialog, saying `said` in the status bar. Only once nothing is running: it would open with its buttons
   * disabled, and the keyboard nowhere.
   */
  function ask(repo: Repository, { index, hash, message }: StashToReturn, pop: boolean, preview: StashPreview, said: string): void {
    if (!stillOpen(repo)) {
      report.notice(`Bringing “${message}” back needs your answer: open ${repo.name} and press ${pop ? 'Pop' : 'Apply'} again`, about(repo))
      return
    }
    report.info(said)
    stashReturn.value = { stash: { index, hash, message }, pop, preview, waiting: waitingBesides(repo, hash), problem: null }
  }

  /** What resolving this stash's conflicts would replace: not choices saved for the stash itself, which are carried over. */
  function waitingBesides(repo: Repository, hash: string): SavedResolution | null {
    const saved = resolver.saved(repo.id)
    if (!saved || (saved.kind === 'stash' && saved.stash.hash === hash)) return null
    return savedResolutionOf(saved)
  }

  /** Brings back a stash with nothing to resolve. */
  async function finish(repo: Repository, stash: StashToReturn, pop: boolean): Promise<void> {
    const { message } = pop ? await source.popStash(repo.id, refOf(stash)) : await source.applyStash(repo.id, refOf(stash))
    resolver.forgetStash(repo.id, stash.hash)
    report.info(message)
  }

  // ---- the dialog ----

  /** The dialog's main button: conflicts open the resolver; otherwise the changes come back now. */
  async function startStashReturn(): Promise<void> {
    const state = stashReturn.value
    if (!state) return
    if (state.preview.conflicts.length > 0 && state.waiting) resolver.askToReplace(state.waiting, () => goAhead(state))
    else await goAhead(state)
  }

  async function goAhead({ stash, pop, preview }: StashReturnState): Promise<void> {
    await host.runOperation('stash', progressOf(pop), async (repo) => {
      try {
        await host.refreshFinished()
        if (preview.conflicts.length > 0) {
          await openResolver(repo, stash, pop, preview)
          return
        }
        await finish(repo, stash, pop)
        stashReturn.value = null
      } catch (error) {
        reportInDialog(repo, errorMessage(error))
      }
      await host.reload()
    })
  }

  /** The dialog stays open with the reason. Opening another repository meanwhile closed it: then nothing else shows it. */
  function reportInDialog(repo: Repository, problem: string): void {
    const state = stashReturn.value
    report.failure(`Failed: ${problem}`, state ? { alreadyShown: true } : about(repo))
    if (state) stashReturn.value = { ...state, problem }
  }

  function closeStashReturn(): void {
    if (host.operationRunning.value || !stashReturn.value) return
    stashReturn.value = null
    resolver.stopAsking()
    report.info(LEFT_STASHED)
    // What the open dialog kept off screen can come back now, if it is able to continue.
    const repo = host.repository.value
    if (repo) void host.resumeSaved(repo, { quietly: true })
  }

  /** Puts the conflicts on screen; answers false when another repository was opened while they were read. */
  async function openResolver(repo: Repository, stash: StashToReturn, pop: boolean, preview: StashPreview): Promise<boolean> {
    const fresh = await conflictFiles(repo, stash, preview)
    if (!stillOpen(repo)) return false
    const saved = resolver.saved(repo.id)
    const earlier = saved?.kind === 'stash' && saved.stash.hash === stash.hash ? saved : null
    const files = earlier ? carryChoices(earlier.files, fresh).files : fresh
    resolver.show(repo, {
      kind: 'stash',
      stash: { hash: stash.hash, message: stash.message },
      onto: preview.onto,
      pop,
      into: repo.currentBranch,
      files,
      path: pathToShow(files, earlier?.path),
    })
    stashReturn.value = null
    report.info(toResolveMessage(files))
    return true
  }

  async function conflictFiles(repo: Repository, stash: StashRef, { onto }: StashPreview): Promise<MergeFile[]> {
    return (await source.getStashConflicts(repo.id, refOf(stash), onto)).map(toMergeFile)
  }

  // ---- after a switch or a pull ----

  /**
   * A switch or a pull went ahead (`message` says so), and the changes stashed for it conflict where it went: goes
   * straight on to resolving them, as the user was told it would. The stash goes once they are back, as it would have
   * without conflicts. When that can't start, they are told where their changes are instead.
   */
  async function resolveAfterMove(moved: Repository, stash: StashRef, message: string): Promise<void> {
    if (!stillOpen(moved)) {
      report.warn(message, about(moved))
      return
    }
    const found: { question?: () => void } = {}
    await host.runOperation('stash', 'Working out the conflicts…', async (repo) => {
      try {
        await host.refreshFinished()
        const entry = await entryOf(repo, stash.hash)
        const preview = entry && (await source.previewStash(repo.id, refOf(entry)))
        if (!entry || !preview || !stillOpen(repo) || stashRefusal(entry, preview) !== null) {
          report.warn(message, about(repo))
          return
        }
        if (preview.conflicts.length === 0 || waitingBesides(repo, entry.hash)) found.question = () => ask(repo, entry, true, preview, message)
        else if (!(await openResolver(repo, entry, true, preview))) report.warn(message, about(repo))
      } catch {
        report.warn(message, about(repo))
      }
    })
    found.question?.()
  }

  async function entryOf(repo: Repository, hash: string): Promise<StashEntry | undefined> {
    return (await source.getStashes(repo.id)).find((entry) => entry.hash === hash)
  }

  // ---- picking one back up ----

  /**
   * Choices saved for a stash come back on screen, worked out again if the files have changed. They wait while another
   * branch is checked out than the one it was coming back on, or while something is in its way, and are dropped only by
   * the user or when the stash has gone. `quietly`: a refresh looking, which says nothing if they can't come back yet.
   */
  async function resumeStashReturn(repo: Repository, draft: StashSession, { quietly }: { quietly: boolean }): Promise<void> {
    const { stash, into } = draft
    const say = (message: string) => {
      if (!quietly) resolver.sayWaiting(repo, message)
    }
    // Asked now: while git answers, another repository may be opened, whose branches these would then be.
    const elsewhere = isElsewhere(repo, into)
    const waitingForBranch = `Your choices for the stash “${stash.message}” are waiting: check out ${whereMade(into)} to continue`
    try {
      // Looked for first: checking out its branch would be for nothing when the stash has gone.
      const entry = await entryOf(repo, stash.hash)
      if (entry && elsewhere && into !== null) return say(waitingForBranch)
      if (!elsewhere) resolver.noLongerWaiting(waitingForBranch)
      if (!entry) {
        resolver.forgetStash(repo.id, stash.hash)
        report.warn(`Your choices for the stash “${stash.message}” were dropped: it is no longer in the list`, about(repo))
        return
      }
      const preview = await source.previewStash(repo.id, refOf(entry))
      // A dialog may have been opened while git was answering: it wins, and the choices stay saved.
      if (!host.mayShowSaved(repo)) return
      const refusal = stashRefusal(entry, preview)
      if (refusal !== null) return say(notYet(stash.message, refusal))
      if (preview.onto === draft.onto) {
        resolver.showSaved(draft)
        resolver.noLongerWaiting()
        report.info(`Continuing to bring back “${stash.message}” · ${NOTHING_ON_DISK}`)
      } else if (elsewhere) say(waitingForBranch)
      else await workOutAgain(repo, draft, entry, preview)
    } catch (error) {
      say(notYet(stash.message, errorMessage(error)))
    }
  }

  /**
   * Whether another branch is checked out than the one the choices were made on (null: on a detached HEAD), which they
   * wait for unless it has gone. With no branches listed, they couldn't be read, and it may still be there.
   */
  function isElsewhere(repo: Repository, into: string | null): boolean {
    const { local } = host.branches.value
    const gone = into !== null && local.length > 0 && !local.some((branch) => branch.name === into)
    return repo.currentBranch !== into && !gone
  }

  /** The files changed since the choices were made: the conflicts are worked out again, keeping the choices that still apply. */
  async function workOutAgain(repo: Repository, earlier: StashSession, entry: StashEntry, preview: StashPreview): Promise<void> {
    const { stash } = earlier
    if (preview.conflicts.length === 0) {
      resolver.end(repo.id)
      report.notice(`“${stash.message}” no longer conflicts: ${earlier.pop ? 'pop' : 'apply'} it again to bring it back`, about(repo))
      return
    }
    // Two looks at the same choices can overlap (opening the repository, then a refresh): the first to finish counts.
    const onScreen = resolver.session.value
    const { files, changed } = carryChoices(earlier.files, await conflictFiles(repo, entry, preview))
    if (!stillOpen(repo) || stashReturn.value || resolver.session.value !== onScreen) return
    resolver.show(repo, { ...earlier, onto: preview.onto, into: repo.currentBranch, files, path: pathToShow(files, earlier.path) })
    report.notice(
      `Your files changed, so bringing the stash back was worked out again: ${pluralize(changed, 'file needs', 'files need')} another look · ${NOTHING_ON_DISK}`,
      about(repo),
    )
  }

  // ---- finishing ----

  /** Brings the changes back with what the user chose: only now do files change. A failure keeps every choice. */
  async function completeStashReturn(session: StashSession): Promise<void> {
    await host.runOperation('stash', progressOf(session.pop), async (repo) => {
      try {
        await host.refreshFinished()
        const entry = await entryOf(repo, session.stash.hash)
        if (!entry) throw new Error(`“${session.stash.message}” is no longer in the list of stashes`)
        const resolved = { onto: session.onto, files: session.files.map((file) => ({ path: file.path, text: resultText(file) })) }
        const { message } = session.pop
          ? await source.popStash(repo.id, refOf(entry), resolved)
          : await source.applyStash(repo.id, refOf(entry), resolved)
        resolver.end(repo.id)
        report.info(message)
        await host.reload()
      } catch (error) {
        await explainFailure(repo, session, errorMessage(error))
      }
    })
  }

  async function explainFailure(repo: Repository, session: StashSession, reason: string): Promise<void> {
    const fail = (why: string) => report.failure(`Failed: ${why}`, about(repo))
    if (!reason.includes(STASH_MOVED_SINCE)) return fail(reason)
    // A branch checked out in a terminal may be why: the one the app last read says nothing of it.
    await host.reload()
    const open = host.repository.value
    if (open?.id !== repo.id) return fail(reason)
    if (isElsewhere(open, session.into)) {
      const now = open.currentBranch === null ? 'No branch is checked out now' : `${open.currentBranch} is checked out now`
      report.warn(`${now}: check out ${whereMade(session.into)} to finish bringing the stash back, or leave it stashed`, about(repo))
      return
    }
    try {
      const entry = await entryOf(repo, session.stash.hash)
      if (!entry) return fail(reason)
      const preview = await source.previewStash(repo.id, refOf(entry))
      const refusal = stashRefusal(entry, preview)
      if (refusal !== null) return fail(refusal)
      await workOutAgain(open, session, entry, preview)
    } catch (again) {
      fail(errorMessage(again))
    }
  }

  function resetStashReturn(): void {
    stashReturn.value = null
  }

  return {
    /** What the components show, and the actions they call. */
    screen: { stashReturn, applyStash, popStash, startStashReturn, closeStashReturn },
    resolveAfterMove,
    resumeStashReturn,
    completeStashReturn,
    resetStashReturn,
  }
}

function progressOf(pop: boolean): string {
  return pop ? 'Popping stash…' : 'Applying stash…'
}

function whereMade(into: string | null): string {
  return into ?? 'the commit you made them on'
}

/** What the status bar says while the dialog asks. */
function whatIsAsked({ index }: StashRef, { conflicts }: StashPreview): string {
  const stash = stashRefName(index)
  return conflicts.length > 0 ? `${stash} conflicts with your files as they are now` : `Some files in ${stash} belong to folders that have moved`
}

function notYet(stash: string, reason: string): string {
  return `Couldn’t continue bringing back “${stash}” yet: ${reason.replace(/\.$/, '')}. Your choices are saved`
}

/** Only what identifies the stash (an entry has more fields, and may be a reactive proxy). */
function refOf({ index, hash }: StashRef): StashRef {
  return { index, hash }
}
