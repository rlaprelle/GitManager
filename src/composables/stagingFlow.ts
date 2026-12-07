import { type ComputedRef, type Ref, computed, ref } from 'vue'
import { type CommitButton, IDENTITY_MISSING, commitButtonFor, commitMessageOf, identityProblem } from '@/lib/commit'
import { errorMessage } from '@/lib/errorMessage'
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
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import type { CommitIdentity, Hunk, LineRun, OperationResult, Repository, RunRequest, UnfinishedOperation } from '@/types/git'
import { type CommitDraft, type CommitDrafts, EMPTY_DRAFT, commitDrafts } from './commitDrafts'
import type { Reporter } from './reporter'

/** Picks the row to select among the uncommitted changes just read; `shown` is the one selected when they arrived. */
export type RowChoice = (after: StagingRow[], shown: StagingKey | undefined) => number

/** What staging and committing need from useGitManager. */
export interface StagingFlowHost {
  source: GitDataSource
  report: Reporter
  repository: ComputedRef<Repository | undefined>
  /** The uncommitted changes' rows while their row of the history is selected; empty otherwise. */
  rows: ComputedRef<StagingRow[]>
  /** The row whose diff is on screen, while the uncommitted changes are; undefined otherwise. */
  selectedRow: ComputedRef<StagingRow | undefined>
  /** The hunks of the diff on screen. */
  hunks: ComputedRef<Hunk[]>
  unfinished: Ref<UnfinishedOperation | null>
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
  drafts?: CommitDrafts
}

/** Why the last commit in a repository failed (a hook's refusal, with what it said), shown under the message. */
export interface CommitFailure {
  repoId: string
  reason: string
}

/** The questions asked when git doesn't know who is committing, started from what its config has. */
export interface IdentityQuestion extends CommitIdentity {
  /** Why the last answer wasn't taken; null until there is one. */
  error: string | null
}

/**
 * Staging and unstaging the uncommitted changes, a file or one run of its lines at a time, and committing what is
 * staged with the message being written.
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

  /** The open repository's commit message as far as it is written. */
  const commitDraft = computed<CommitDraft>(() => {
    const repoId = host.repository.value?.id
    if (!repoId) return EMPTY_DRAFT
    return drafts.value[repoId] ?? store.load(repoId)
  })

  /** What the Commit button says, and whether it can be pressed now. */
  const commitButton = computed<CommitButton>(() =>
    commitButtonFor({
      branch: host.repository.value?.currentBranch ?? null,
      stagedCount: groupCount(host.rows.value, 'staged'),
      summary: commitDraft.value.summary,
      unfinished: host.unfinished.value,
    }),
  )

  /** Why the open repository's last commit failed, until the next is tried or it is dismissed. */
  const commitFailure = computed(() => (failure.value?.repoId === host.repository.value?.id ? failure.value!.reason : null))

  function setCommitDraft(draft: CommitDraft): void {
    const repoId = host.repository.value?.id
    if (!repoId) return
    drafts.value = { ...drafts.value, [repoId]: { ...draft } }
    store.save(repoId, draft)
  }

  /** A repository taken off the list takes its half-written message with it. */
  function forgetCommitDraft(repoId: string): void {
    const { [repoId]: _forgotten, ...kept } = drafts.value
    drafts.value = kept
    store.clear(repoId)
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

  async function commitDraftIn(repo: Repository): Promise<void> {
    const draft = drafts.value[repo.id] ?? store.load(repo.id)
    try {
      const request = { message: commitMessageOf(draft.summary, draft.description), branch: repo.currentBranch ?? '' }
      report.info((await source.commit(repo.id, request)).message)
    } catch (error) {
      reportCommitFailure(repo, errorMessage(error))
      // A hook that failed may have changed files (a formatter) before it did.
      await host.reload()
      return
    }
    forgetCommitDraft(repo.id)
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

  /** Another repository opened: the questions were about the one before. */
  function resetStaging(): void {
    identityQuestion.value = null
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
    identityQuestion,
    saveIdentity,
    cancelIdentity,
    resetStaging,
  }
}
