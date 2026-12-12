import { type ComputedRef, type Ref, computed, ref } from 'vue'
import {
  type CommitButton,
  IDENTITY_MISSING,
  amendAvailability,
  commitButtonFor,
  commitMessageOf,
  draftOfMessage,
  identityProblem,
  pushedAmendWarning,
} from '@/lib/commit'
import {
  NOTHING_TO_DISCARD_ALL,
  canDiscard,
  canDiscardRun,
  cannotDiscardSubmodule,
} from '@/lib/discard'
import { errorMessage } from '@/lib/errorMessage'
import { shortHash } from '@/lib/format'
import { runLineNumber } from '@/lib/partialStaging'
import type { ButtonState } from '@/lib/remoteButtons'
import {
  NOTHING_TO_STAGE_ALL,
  type StagingKey,
  type StagingRow,
  canMove,
  changesInsideSubmodule,
  groupCount,
  keptRow,
  pathsToStageAll,
  pathsToUnstageAll,
  rowAfterMove,
} from '@/lib/staging'
import { isBlockingUnfinished, unfinishedReason } from '@/lib/unfinished'
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import type {
  AmendPreview,
  CommitIdentity,
  Hunk,
  LineRun,
  LocalBranch,
  OperationResult,
  Repository,
  RunRequest,
  UnfinishedOperation,
  WorkingTreeChange,
} from '@/types/git'
import { type CommitDraft, type CommitDrafts, EMPTY_DRAFT, commitDrafts } from './commitDrafts'
import type { Reporter } from './reporter'

/** Picks the row to select among the uncommitted changes just read; `shown` is the one selected when they arrived. */
export type RowChoice = (after: StagingRow[], shown: StagingKey | undefined) => number

/** What staging, discarding and committing need from useGitManager. */
export interface StagingFlowHost {
  source: GitDataSource
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  /** The uncommitted changes, each path once, while their row of the history is selected; empty otherwise. */
  changes: ComputedRef<WorkingTreeChange[]>
  /** The uncommitted changes' rows while their row of the history is selected; empty otherwise. */
  rows: ComputedRef<StagingRow[]>
  /** The row whose diff is on screen, while the uncommitted changes are; undefined otherwise. */
  selectedRow: ComputedRef<StagingRow | undefined>
  /** The hunks of the diff on screen. */
  hunks: ComputedRef<Hunk[]>
  unfinished: Ref<UnfinishedOperation | null>
  /** The checked-out branch as the branch list has it: null when it isn't listed (no commit yet), undefined while unknown. */
  checkedOut: ComputedRef<LocalBranch | null | undefined>
  runOperation(name: RepositoryOperation, progress: string, work: (repo: Repository) => Promise<void>): Promise<void>
  /** Resolves when a refresh already running has finished, so what it read can't land after the change. */
  refreshFinished(): Promise<void> | null
  /** Re-reads everything, as a refresh does. */
  reload(): Promise<void>
  /**
   * Reads the uncommitted changes again, kept on screen meanwhile, and selects the row `choose` picks; resolves
   * once the rows are read, before that row's diff is (`'after'`), or once the diff is read too (`'wait'`).
   */
  rereadUncommitted(repoId: string, choose: RowChoice, diff: 'wait' | 'after'): Promise<void>
  /** Reads again whether git is in the middle of something: staging the last conflicted file ends a stopped stash pop's. */
  rereadUnfinished(repoId: string): Promise<void>
  /** The Uncommitted changes row is selected in this repository, so the message box is on screen. */
  composerShown(repo: Repository): boolean
  /** Selects the Uncommitted changes row, which amend mode shows even when nothing has changed. */
  openUncommittedRow(): Promise<void>
  /** Amend mode has ended: with nothing changed, the Uncommitted changes row goes, and the newest commit is shown. */
  amendEnded(): Promise<void>
  drafts?: CommitDrafts
}

/** Why the last commit in a repository failed (a hook's refusal, with what it said), shown under the message. */
export interface CommitFailure {
  repoId: string
  reason: string
}

/** Amend mode, in one repository: the commit it makes again, and the message being written for it. */
export interface AmendMode {
  repoId: string
  /** The branch whose last commit it amends; amending is refused while another is checked out. */
  branch: string
  /** That branch's upstream when amend mode was turned on, which the warning names first. */
  upstream: string | null
  preview: AmendPreview
  draft: CommitDraft
}

/** The questions asked when git doesn't know who is committing, started from what its config has. */
export interface IdentityQuestion extends CommitIdentity {
  /** Why the last answer wasn't taken; null until there is one. */
  error: string | null
}

/** A discard waiting for the user to confirm before anything is lost. */
export type PendingDiscard =
  | { kind: 'files'; changes: WorkingTreeChange[]; all: boolean }
  | { kind: 'run'; path: string; hunk: Hunk; run: LineRun; lineNo: number }

/**
 * Staging, unstaging and discarding the uncommitted changes, a file or one run of its lines at a time, and committing
 * what is staged with the message being written.
 * Each is an operation (one at a time, after a refresh already running), and each reads the changes again
 * afterwards, so what the app shows as staged is what git says, whichever of the two staged it.
 */
export function useStagingFlow(host: StagingFlowHost) {
  const { source, report } = host
  const store = host.drafts ?? commitDrafts()

  /** Drafts written this session, by repository; the others are read from storage when first wanted. */
  const drafts = ref<Record<string, CommitDraft>>({})
  const failure = ref<CommitFailure | null>(null)
  const identityQuestion = ref<IdentityQuestion | null>(null)
  const pendingDiscard = ref<PendingDiscard | null>(null)
  /**
   * Amend mode, by repository, while it is on; the draft of a new commit is set aside meanwhile, and comes back after.
   * Kept when another repository opens, as a draft is: a stale one is refused by the branch or its last commit.
   */
  const amends = ref<Record<string, AmendMode>>({})
  /** The repository whose last commit is being read to turn amend mode on; null while none is. */
  const amendStarting = ref<string | null>(null)
  /** Counts the reads that turn amend mode on: one that a newer read, an untick or another repository overtook is dropped. */
  let amendReads = 0

  /** Amend mode in the open repository, or null. */
  const amending = computed<AmendMode | null>(() => amendIn(host.repository.value?.id))
  /** Whether "Amend last commit" shows ticked: amend mode is on, or its last commit is being read to turn it on. */
  const amendTicked = computed(() => amending.value !== null || amendStarting.value === host.repository.value?.id)

  /** The checked-out branch's last commit: null before its first, undefined while the branches aren't known. */
  const lastCommit = computed(() => {
    const checkedOut = host.checkedOut.value
    return checkedOut === undefined ? undefined : (checkedOut?.tipHash ?? null)
  })

  /** Whether "Amend last commit" (and the commit header's Amend…) can be used now, and why not. */
  const amendToggle = computed<ButtonState>(() =>
    amendAvailability({ branch: host.repository.value?.currentBranch ?? null, lastCommit: lastCommit.value, unfinished: host.unfinished.value }),
  )

  /** Said while amending a commit a remote branch already has: pushing afterwards needs a force push. */
  const amendWarning = computed<string | null>(() => {
    const mode = amending.value
    if (!mode || mode.preview.onRemote.length === 0) return null
    return pushedAmendWarning(mode.preview.hash, mode.branch, mode.preview.onRemote, mode.upstream)
  })

  /** Amending with nothing staged: only the message will change. */
  const rewordOnly = computed(() => amending.value !== null && groupCount(host.rows.value, 'staged') === 0)

  /** The open repository's commit message as far as it is written: amend mode's while it is on. */
  const commitDraft = computed<CommitDraft>(() => {
    const repoId = host.repository.value?.id
    if (!repoId) return EMPTY_DRAFT
    return amending.value?.draft ?? drafts.value[repoId] ?? store.load(repoId)
  })

  /** What the Commit button says, and whether it can be pressed now. */
  const commitButton = computed<CommitButton>(() =>
    commitButtonFor({
      branch: host.repository.value?.currentBranch ?? null,
      expected: amending.value?.branch,
      stagedCount: groupCount(host.rows.value, 'staged'),
      summary: commitDraft.value.summary,
      unfinished: host.unfinished.value,
      amending: amending.value?.preview.hash ?? null,
      lastCommit: lastCommit.value,
    }),
  )

  /** Why the open repository's last commit failed, until the next is tried or it is dismissed. */
  const commitFailure = computed(() => (failure.value?.repoId === host.repository.value?.id ? failure.value!.reason : null))

  function setCommitDraft(draft: CommitDraft): void {
    const repoId = host.repository.value?.id
    if (!repoId) return
    if (amending.value) {
      setAmendMode({ ...amending.value, draft: { ...draft } })
      return
    }
    drafts.value = { ...drafts.value, [repoId]: { ...draft } }
    store.save(repoId, draft)
  }

  /** A repository taken off the list takes its half-written message with it, and its amend mode. */
  function forgetCommitDraft(repoId: string): void {
    const { [repoId]: _forgotten, ...kept } = drafts.value
    drafts.value = kept
    store.clear(repoId)
    endAmendMode(repoId)
  }

  function amendIn(repoId: string | undefined): AmendMode | null {
    return (repoId !== undefined && amends.value[repoId]) || null
  }

  function setAmendMode(mode: AmendMode): void {
    amends.value = { ...amends.value, [mode.repoId]: mode }
  }

  function endAmendMode(repoId: string): void {
    const { [repoId]: _ended, ...kept } = amends.value
    amends.value = kept
  }

  function dismissCommitFailure(): void {
    failure.value = null
  }

  // ---- staging ----

  /** A row's button, or Enter or Space on it: the file goes to the other group, and the selection stays in this one. */
  async function moveToOtherGroup(index: number): Promise<void> {
    const before = host.rows.value
    const row = before[index]
    if (!row) return
    // Enter or Space on a row with no button: say why, rather than have git refuse it.
    if (!canMove(row)) return report.info(changesInsideSubmodule(row.path))
    const choose: RowChoice = (after) => rowAfterMove(before, index, after)
    await (row.group === 'staged' ? change('unstage', [row.path], choose) : change('stage', [row.path], choose))
  }

  /**
   * Stages every change not staged that can be (but a conflicted one, which is staged one at a time, on purpose).
   * The button is offered only when there is one.
   */
  async function stageAll(): Promise<void> {
    const paths = pathsToStageAll(host.rows.value)
    if (paths.length === 0) return report.info(NOTHING_TO_STAGE_ALL)
    await change('stage', paths, keptRow)
  }

  async function unstageAll(): Promise<void> {
    const paths = pathsToUnstageAll(host.rows.value)
    if (paths.length === 0) return
    await change('unstage', paths, keptRow)
  }

  /**
   * A run's button in the diff: its lines go to the other group, the rest of the file staying where it is. The row
   * stays selected while it has lines left in its group, and follows the file to the other group once it hasn't.
   * Unlike a whole file's, this one runs until the diff is read again: a run is named by the hunk it was shown in,
   * so a button pressed on the hunks still on screen would name one git no longer has.
   */
  async function moveRunToOtherGroup(hunkIndex: number, run: LineRun): Promise<void> {
    const row = host.selectedRow.value
    const hunk = host.hunks.value[hunkIndex]
    if (!row || !hunk) return
    const request: RunRequest = { path: row.path, hunk, run }
    const kind = row.group === 'staged' ? 'unstage' : 'stage'
    const call = (repoId: string) => (kind === 'stage' ? source.stageRun(repoId, request) : source.unstageRun(repoId, request))
    await change(kind, call, keptRow, 'wait')
  }

  /**
   * Stages or unstages, then reads the changes again, and git's state with them (the Commit button goes by both):
   * after a failure too, since something changed outside the app. The operation ends once the rows are read
   * (`'after'`), or once the selected row's diff is too (`'wait'`).
   */
  async function change(
    kind: 'stage' | 'unstage',
    what: string[] | ((repoId: string) => Promise<OperationResult>),
    choose: RowChoice,
    diff: 'wait' | 'after' = 'after',
  ): Promise<void> {
    const call = typeof what === 'function' ? what : (repoId: string) => source[kind](repoId, what)
    await host.runOperation('stage', kind === 'stage' ? 'Staging…' : 'Unstaging…', async (repo) => {
      let done = true
      try {
        await host.refreshFinished()
        report.info((await call(repo.id)).message)
      } catch (error) {
        done = false
        report.failure(`Failed: ${errorMessage(error)}`, { repository: repo.name })
      }
      await Promise.all([host.rereadUncommitted(repo.id, done ? choose : keptRow, diff), host.rereadUnfinished(repo.id)])
    })
  }

  // ---- committing ----

  /**
   * Commits what is staged with the message written. An unavailable button says why instead. Git must know
   * who is committing: when it doesn't, the user is asked first, and the commit goes ahead once they answer.
   */
  async function commitStaged(): Promise<void> {
    const button = commitButton.value.state
    if (!button.available) return report.info(button.note)
    await host.runOperation('commit', 'Committing…', async (repo) => {
      failure.value = null
      await host.refreshFinished()
      const identity = await askedIdentity(repo)
      if (identity === null) return
      if (!identity.ready) return askForIdentity(identity)
      await commitDraftIn(repo)
    })
  }

  /** What git's config says of the identity; null, with the failure reported, when even that couldn't be read. */
  async function askedIdentity(repo: Repository) {
    try {
      return await source.getCommitIdentity(repo.id)
    } catch (error) {
      reportCommitFailure(repo, errorMessage(error))
      return null
    }
  }

  function askForIdentity({ name, email }: CommitIdentity): void {
    identityQuestion.value = { name, email, error: null }
    report.info(IDENTITY_MISSING)
  }

  /** Commits, or amends in amend mode; afterwards the message written is done with, and the draft set aside comes back. */
  async function commitDraftIn(repo: Repository): Promise<void> {
    const mode = amendIn(repo.id)
    const draft = mode?.draft ?? drafts.value[repo.id] ?? store.load(repo.id)
    try {
      const message = commitMessageOf(draft.summary, draft.description)
      const request = mode ? { message, branch: mode.branch, amend: mode.preview.hash } : { message, branch: repo.currentBranch ?? '' }
      report.info((await source.commit(repo.id, request)).message)
    } catch (error) {
      reportCommitFailure(repo, errorMessage(error))
      // A hook that failed may have changed files (a formatter) before it did.
      await host.reload()
      return
    }
    if (mode) endAmendMode(repo.id)
    else forgetCommitDraft(repo.id)
    await host.reload()
  }

  /** The message stays, and so does the reason: under the message when it is on screen, as a toast when it isn't. */
  function reportCommitFailure(repo: Repository, reason: string): void {
    const shown = host.composerShown(repo)
    failure.value = { repoId: repo.id, reason }
    report.failure(`Failed: ${reason}`, { repository: repo.name, alreadyShown: shown })
  }

  /** Saves the name and email in git's global config, then makes the commit they were asked for. */
  async function saveIdentity(identity: CommitIdentity): Promise<void> {
    const question = identityQuestion.value
    if (!question) return
    const problem = identityProblem(identity)
    if (problem) {
      identityQuestion.value = { ...identity, error: problem }
      return
    }
    await host.runOperation('commit', 'Saving your name and email…', async (repo) => {
      try {
        report.info((await source.setCommitIdentity(repo.id, identity)).message)
      } catch (error) {
        const reason = errorMessage(error)
        identityQuestion.value = { ...identity, error: reason }
        report.failure(`Failed: ${reason}`, { repository: repo.name, alreadyShown: true })
        return
      }
      identityQuestion.value = null
      await commitDraftIn(repo)
    })
  }

  /** Closes the questions, committing nothing; the message stays. */
  function cancelIdentity(): void {
    if (!identityQuestion.value) return
    identityQuestion.value = null
    report.info('Nothing was committed')
  }

  // ---- amending ----

  /**
   * "Amend last commit" ticked or unticked. Ticked, the last commit's message fills the box (the draft written
   * before is set aside); unticked, that draft comes back.
   */
  async function setAmend(on: boolean): Promise<void> {
    if (on) await startAmend()
    else await stopAmend()
  }

  /** The commit header's Amend…: amend mode on, on the Uncommitted changes row, even with nothing changed. */
  async function amendLastCommit(): Promise<void> {
    if (!(await startAmend())) return
    await host.openUncommittedRow()
    // Opening the row says it is viewing the changes: what matters here is what the box now holds.
    sayAmending(amending.value!.preview.hash)
  }

  function sayAmending(hash: string): void {
    report.info(`Amending ${shortHash(hash)}: its message is in the box`)
  }

  /** Reads the last commit and turns amend mode on with its message; resolves whether amend mode is on. */
  async function startAmend(): Promise<boolean> {
    const repo = host.repository.value
    const toggle = amendToggle.value
    if (!repo || amendStarting.value) return false
    if (!toggle.available) {
      report.info(toggle.note)
      return false
    }
    if (amending.value) return true
    // Available, so a branch is checked out.
    const branch = repo.currentBranch!
    const upstream = host.checkedOut.value?.upstream?.name ?? null
    const read = ++amendReads
    amendStarting.value = repo.id
    try {
      const preview = await source.previewAmend(repo.id)
      if (read !== amendReads) return false
      setAmendMode({ repoId: repo.id, branch, upstream, preview, draft: draftOfMessage(preview.message) })
      failure.value = null
      sayAmending(preview.hash)
      return true
    } catch (error) {
      if (read === amendReads) report.failure(`Failed: ${errorMessage(error)}`, { repository: repo.name })
      return false
    } finally {
      if (read === amendReads) amendStarting.value = null
    }
  }

  /** Whatever last commit is being read now is dropped when it arrives, and the box isn't ticked meanwhile. */
  function dropAmendRead(): void {
    amendReads++
    amendStarting.value = null
  }

  async function stopAmend(): Promise<void> {
    if (amendStarting.value === host.repository.value?.id) dropAmendRead()
    if (!amending.value) return
    endAmendMode(amending.value.repoId)
    report.info('Not amending: the message you were writing is back')
    await host.amendEnded()
  }

  // ---- discarding ----

  /** Whether each run of the diff on screen can be discarded on its own. */
  const canDiscardSelectedRun = computed(() => canDiscardRun(host.selectedRow.value))

  /** Asks to discard all uncommitted changes (staged and unstaged) to the file at `index` in `rows`. */
  function askDiscardFile(index: number): void {
    const unfinished = host.unfinished.value
    if (isBlockingUnfinished(unfinished)) return report.info(unfinishedReason(unfinished))
    const row = host.rows.value[index]
    if (!row) return
    const change = host.changes.value.find((candidate) => candidate.path === row.path)!
    if (!canDiscard(change)) return report.info(cannotDiscardSubmodule(change.path))
    pendingDiscard.value = { kind: 'files', changes: [change], all: false }
  }

  /** Asks to discard every discardable uncommitted file in the repository. */
  function askDiscardAll(): void {
    const unfinished = host.unfinished.value
    if (isBlockingUnfinished(unfinished)) return report.info(unfinishedReason(unfinished))
    const changes = host.changes.value.filter(canDiscard)
    if (changes.length === 0) return report.info(NOTHING_TO_DISCARD_ALL)
    pendingDiscard.value = { kind: 'files', changes, all: true }
  }

  /** Asks to discard one block of the selected tracked file's unstaged changes. */
  function askDiscardRun(hunkIndex: number, run: LineRun): void {
    const unfinished = host.unfinished.value
    if (isBlockingUnfinished(unfinished)) return report.info(unfinishedReason(unfinished))
    const row = host.selectedRow.value
    const hunk = host.hunks.value[hunkIndex]
    if (!row || !hunk || !canDiscardRun(row)) return
    pendingDiscard.value = { kind: 'run', path: row.path, hunk, run, lineNo: runLineNumber(hunk, run) }
  }

  /** Carries out the pending discard once the user has confirmed. */
  async function confirmDiscard(): Promise<void> {
    const pending = pendingDiscard.value
    if (!pending) return
    pendingDiscard.value = null
    await host.runOperation('discard', 'Discarding…', async (repo) => {
      try {
        await host.refreshFinished()
        const result =
          pending.kind === 'files'
            ? await source.discard(
                repo.id,
                pending.changes.map((change) => change.path),
              )
            : await source.discardRun(repo.id, { path: pending.path, hunk: pending.hunk, run: pending.run })
        report.info(result.message)
      } catch (error) {
        report.failure(`Failed: ${errorMessage(error)}`, { repository: repo.name })
      }
      await Promise.all([host.rereadUncommitted(repo.id, keptRow, 'wait'), host.rereadUnfinished(repo.id)])
    })
  }

  function cancelDiscard(): void {
    if (!pendingDiscard.value) return
    pendingDiscard.value = null
    report.info('Nothing was discarded')
  }

  /** Another repository opened: the questions were about the one before (amend mode is kept with its repository). */
  function resetStaging(): void {
    identityQuestion.value = null
    pendingDiscard.value = null
    dropAmendRead()
  }

  return {
    commitDraft,
    setCommitDraft,
    forgetCommitDraft,
    commitButton,
    commitFailure,
    dismissCommitFailure,
    moveToOtherGroup,
    moveRunToOtherGroup,
    stageAll,
    unstageAll,
    commitStaged,
    amending,
    amendTicked,
    lastCommit,
    amendToggle,
    amendWarning,
    rewordOnly,
    setAmend,
    amendLastCommit,
    identityQuestion,
    saveIdentity,
    cancelIdentity,
    pendingDiscard,
    canDiscardSelectedRun,
    askDiscardFile,
    askDiscardAll,
    askDiscardRun,
    confirmDiscard,
    cancelDiscard,
    resetStaging,
  }
}
