import { type ComputedRef, computed, ref, shallowRef } from 'vue'
import { pluralize } from '@/lib/format'
import {
  type MergeFile,
  type MergeSide,
  conflictsIn,
  conflictsLeftIn,
  editConflict,
  isResolved,
  reopenConflict,
  toggleSide,
  useNeitherSide,
} from '@/lib/mergeChunks'
import { NOTHING_ON_DISK, type ResolvingSession, type SavedResolution, resolvingWords } from '@/lib/resolving'
import type { Repository } from '@/types/git'
import type { MergeDrafts } from './mergeDrafts'
import type { ReportOptions, Reporter } from './reporter'

/** What resolving conflicts on screen needs from useGitManager. */
export interface ConflictResolverHost {
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  operationRunning: ComputedRef<boolean>
  /** Where what is being resolved is kept, so closing the app doesn't lose it. */
  drafts: MergeDrafts
}

/** The resolver's other side, for the flows that put conflicts on screen and finish them. */
export type ResolverControl = ReturnType<typeof useConflictResolver>['control']

/**
 * The conflicts on screen, whether a merge's (mergeFlow.ts) or a stash's (stashReturnFlow.ts): the choices made in
 * them, saved as they are made, and dropping them. One is kept per repository.
 */
export function useConflictResolver(host: ConflictResolverHost) {
  const { report, drafts } = host

  /** A message about a repository says which, in case the user has moved on by the time they read it. */
  const about = (repo: Repository): ReportOptions => ({ repository: repo.name })

  // shallow: files are replaced whole on every change, and must reach IPC as plain objects.
  const mergeSession = shallowRef<ResolvingSession | null>(null)
  const mergeDiscardPending = ref(false)

  const mergeFile = computed(() => {
    const session = mergeSession.value
    return session?.files.find((file) => file.path === session.path) ?? null
  })
  const mergeConflictsLeft = computed(() => (mergeSession.value?.files ?? []).reduce((left, file) => left + conflictsLeftIn(file), 0))

  // ---- what is on screen, and what is saved ----

  /**
   * The user has been told that what is on screen couldn't be saved (once for each is enough): what was said, and
   * which repository it was said about, so it can be taken back about the same one.
   */
  let toldNotSaved: { message: string; about: ReportOptions } | null = null

  /**
   * Every change to what is being resolved goes through here, so what's saved always matches the screen. When it
   * can't be saved the user can carry on, and is warned: closing the app would now lose it.
   */
  function show(repo: Repository, session: ResolvingSession): void {
    mergeSession.value = session
    noLongerWaiting()
    if (drafts.save(repo.id, session) || toldNotSaved) return
    toldNotSaved = { message: resolvingWords(session).notSaved, about: about(repo) }
    report.warn(toldNotSaved.message, toldNotSaved.about)
  }

  /** Puts what is saved back on screen as it is. */
  function showSaved(session: ResolvingSession): void {
    mergeSession.value = session
  }

  /** Takes it off the screen, leaving whatever is saved of it. A warning about it goes with it. */
  function close(): void {
    mergeSession.value = null
    if (toldNotSaved) report.retract(toldNotSaved.message, toldNotSaved.about)
    toldNotSaved = null
  }

  /** It is finished, or there is nothing left it could apply to. */
  function end(repoId: string): void {
    close()
    noLongerWaiting()
    drafts.clear(repoId)
  }

  /**
   * Nothing could use what is saved for this repository any more: it is being taken off the list (added again, it is a
   * new one to the app), or a branch the merge is about, or the stash, has been deleted.
   */
  function forgetSaved(repoId: string): void {
    if (host.repository.value?.id === repoId) end(repoId)
    else drafts.clear(repoId)
  }

  /** The stash has gone, or come back without its choices: those saved for it are of no use now. */
  function forgetStash(repoId: string, hash: string): void {
    const saved = drafts.load(repoId)
    if (saved?.kind === 'stash' && saved.stash.hash === hash) forgetSaved(repoId)
  }

  function saved(repoId: string): ResolvingSession | null {
    return drafts.load(repoId)
  }

  // ---- what is saved and can't be shown yet ----

  /**
   * What was last said about something saved that couldn't be shown yet (its branch isn't checked out, say). It is
   * taken back once that is on screen again, or gone.
   */
  let waitingNotice: { message: string; about: ReportOptions } | null = null

  function sayWaiting(repo: Repository, message: string): void {
    waitingNotice = { message, about: about(repo) }
    report.notice(message, waitingNotice.about)
  }

  /** Takes back what was said about it waiting; given a message, only if that is what was said. */
  function noLongerWaiting(message?: string): void {
    if (waitingNotice === null || (message !== undefined && waitingNotice.message !== message)) return
    report.retract(waitingNotice.message, waitingNotice.about)
    waitingNotice = null
  }

  // ---- replacing what is saved ----

  /** What the user is being asked to drop for what they are starting; null when nothing is asked. */
  const replacePending = shallowRef<SavedResolution | null>(null)
  let startInstead: () => Promise<void> = async () => {}

  /** Only one is kept per repository: starting another asks first, and `start` runs if the answer is yes. */
  function askToReplace(waiting: SavedResolution, start: () => Promise<void>): void {
    replacePending.value = waiting
    startInstead = start
  }

  async function confirmReplaceMerge(): Promise<void> {
    if (!replacePending.value) return
    replacePending.value = null
    await startInstead()
  }

  /** Back to the dialog, with what was waiting untouched. */
  function cancelReplaceMerge(): void {
    replacePending.value = null
  }

  // ---- resolving ----

  function selectMergeFile(path: string): void {
    const session = mergeSession.value
    const repo = host.repository.value
    if (repo && session?.files.some((file) => file.path === path)) show(repo, { ...session, path })
  }

  /** Applies a change to the file on screen. */
  function changeFile(change: (file: MergeFile) => MergeFile): void {
    const session = mergeSession.value
    const repo = host.repository.value
    // While it is being finished, what was sent is what counts: a change now would be lost or, worse, half-applied.
    if (!session || !repo || host.operationRunning.value) return
    show(repo, { ...session, files: session.files.map((file) => (file.path === session.path ? change(file) : file)) })
    const left = mergeConflictsLeft.value
    report.info(`${left > 0 ? `${pluralize(left, 'conflict', 'conflicts')} left` : 'All conflicts resolved'} · ${NOTHING_ON_DISK}`)
  }

  function toggleMergeSide(chunkIndex: number, side: MergeSide): void {
    changeFile((file) => toggleSide(file, chunkIndex, side))
  }

  function useNeitherMergeSide(chunkIndex: number): void {
    changeFile((file) => useNeitherSide(file, chunkIndex))
  }

  function reopenMergeConflict(chunkIndex: number): void {
    changeFile((file) => reopenConflict(file, chunkIndex))
  }

  function editMergeConflict(chunkIndex: number, text: string): void {
    changeFile((file) => editConflict(file, chunkIndex, text))
  }

  /** The user's own "I've checked this file": nothing is staged, and finishing doesn't need it. */
  function markMergeFileResolved(): void {
    changeFile((file) => (conflictsLeftIn(file) === 0 ? { ...file, marked: true } : file))
    const path = mergeFile.value?.marked ? mergeFile.value.path : null
    if (path) report.info(`Marked ${path} as resolved. Nothing is staged or written: this only tracks your progress`)
  }

  // ---- leaving without finishing ----

  /**
   * Leaves what is on screen. Asks first only if that would throw away a decision. With nothing on screen there is
   * nothing to leave: something saved and waiting is not this.
   */
  function discardMerge(): void {
    const session = mergeSession.value
    if (!session || host.operationRunning.value) return
    const decided = session.files.some((file) => conflictsIn(file).some(isResolved))
    if (decided) mergeDiscardPending.value = true
    else drop(session)
  }

  function confirmDiscardMerge(): void {
    const session = mergeSession.value
    if (mergeDiscardPending.value && session) drop(session)
    mergeDiscardPending.value = false
  }

  function cancelDiscardMerge(): void {
    mergeDiscardPending.value = false
  }

  function drop(session: ResolvingSession): void {
    const repo = host.repository.value
    if (repo) end(repo.id)
    else close()
    report.info(resolvingWords(session).left)
  }

  /** Another repository is being opened: nothing on screen applies to it. What is saved stays saved. */
  function reset(): void {
    close()
    // What was said about something waiting in the repository being left still holds, and says where.
    waitingNotice = null
    mergeDiscardPending.value = false
    replacePending.value = null
  }

  return {
    /** What the components show, and the actions they call. */
    screen: {
      mergeSession,
      mergeFile,
      mergeConflictsLeft,
      mergeDiscardPending,
      replacePending,
      confirmReplaceMerge,
      cancelReplaceMerge,
      selectMergeFile,
      toggleMergeSide,
      useNeitherMergeSide,
      reopenMergeConflict,
      editMergeConflict,
      markMergeFileResolved,
      discardMerge,
      confirmDiscardMerge,
      cancelDiscardMerge,
    },
    control: {
      session: mergeSession,
      show,
      showSaved,
      end,
      saved,
      forgetSaved,
      forgetStash,
      sayWaiting,
      noLongerWaiting,
      askToReplace,
      stopAsking: cancelReplaceMerge,
      reset,
    },
  }
}

/** What opening the resolver says: how much there is to do, and that nothing has happened yet. */
export function toResolveMessage(files: MergeFile[]): string {
  const conflicts = files.reduce((total, file) => total + conflictsLeftIn(file), 0)
  return `${pluralize(conflicts, 'conflict', 'conflicts')} to resolve in ${pluralize(files.length, 'file', 'files')} · ${NOTHING_ON_DISK}`
}

/** The file the resolver shows: the one that was on screen if it is still among them, otherwise the first. */
export function pathToShow(files: MergeFile[], onScreen?: string): string {
  const shown = files.find((file) => file.path === onScreen) ?? files[0]
  return shown?.path ?? ''
}

