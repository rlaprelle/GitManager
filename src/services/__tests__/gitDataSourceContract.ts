import { describe, expect, it } from 'vitest'
import { invertHunks } from '@/lib/diff'
import { noUncommittedChanges } from '@/lib/workingTree'
import {
  EMPTY_SUMMARY,
  IDENTITY_MISSING,
  NOTHING_STAGED,
  amendedMessage,
  amendBranchLeft,
  branchChangedSince,
  identitySavedMessage,
  lastCommitMoved,
} from '@/lib/commit'
import { ALREADY_FETCHING_ALL } from '@/lib/fetchAll'
import { BEING_FETCHED, divergedPushRefusal } from '@/lib/remoteButtons'
import { syncOf } from '@/lib/tracking'
import { FOLDER_NOT_FOUND, WORKTREE_STAYS_LISTED, checkoutHeldRefusal, deleteHeldRefusal } from '@/lib/worktrees'
import { changesInsideSubmodule, halfIn, nothingToStage, nothingToUnstage, stagedStateOf } from '@/lib/staging'
import { changeRuns, noRunsIn, notARun, runChanged, runCount, runStagedMessage, runUnstagedMessage } from '@/lib/partialStaging'
import { NO_PATHS } from '@/lib/staging'
import {
  cannotDiscardSubmodule,
  cannotDiscardUntrackedRun,
  discardWouldOverwrite,
  discardedMessage,
  runDiscardedMessage,
} from '@/lib/discard'
import {
  NOTHING_IN_QUESTION,
  NOTHING_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  STASH_MOVED_SINCE,
  stashAppliedMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashPoppedMessage,
  stashRefusal,
  stashWouldConflict,
} from '@/lib/stash'
import type {
  FetchAllStep,
  CloneProgress,
  Commit,
  CompareSide,
  ConflictFile,
  FoundRepository,
  Hunk,
  MergeResolution,
  OperationResult,
  Repository,
  RunRequest,
  StagingGroup,
  StashEntry,
  StashMode,
  UnsurePlace,
  WorkingTreeChange,
} from '@/types/git'
import { NO_FOLDER_CHOSEN, NOT_FOUND_BY_SEARCH } from '@/lib/addFolder'
import type { GitDataSource } from '../GitDataSource'

/**
 * Rules every GitDataSource must follow, whatever repositories it serves. Run against the
 * mock and against real git so the two can't drift apart.
 */
export interface ContractSubject {
  source: GitDataSource
  /** Two files in the first repository's working tree that differ. */
  comparePaths: { left: string; right: string }
  /** Two branches of the first repository on which `path` differs. */
  compareBranches: { left: string; right: string; path: string }
}

/**
 * A repository the checkout rules may change: a fresh one per call. It has a remote 'origin',
 * a branch checked out, another local branch, and a remote branch with no local twin.
 */
export interface CheckoutSubject {
  source: GitDataSource
  repoId: string
  /** A local branch that isn't checked out. */
  otherLocal: string
  /** A remote branch ('origin/…') with no local branch of the same name. */
  remoteOnly: string
  /** The branch that is origin's default ('origin/…'), whether or not the repository itself records that. */
  remoteDefault: string
}

/**
 * A source for the clone rules: a fresh one per call, whose chooseCloneFolder picks a folder that
 * already holds a non-empty folder `takenName`.
 */
export interface CloneSubject {
  source: GitDataSource
  /** A repository URL that clones without a network, with `main` as its default branch. */
  url: string
  takenName: string
}

/**
 * A source for the rules of adding a folder of repositories: a fresh one per call, whose addRepository picks a folder
 * in no repository. Under it are a repository the source lists, at least two it doesn't (one of them not directly in
 * the folder), and a worktree of one it doesn't list, found right after it.
 */
export interface FolderSearchSubject {
  source: GitDataSource
}

/**
 * A repository with worktrees, for the rules about them: a fresh one per call. It has a branch checked out, a changed
 * file it could stash, and at least these two worktrees.
 */
export interface WorktreesSubject {
  source: GitDataSource
  repoId: string
  /** A worktree that can be read, and the branch it has checked out, which can be deleted once nothing holds it. */
  worktree: { name: string; branch: string }
  /** One whose folder has gone, and the branch it still holds. */
  missing: { name: string; branch: string }
  /** Adds a worktree, on a new branch, or removes one, as `git worktree` in a terminal would. */
  addOutside(name: string): Promise<void>
  removeOutside(name: string): Promise<void>
}

/** A repository for the merge rules: a fresh one per call, with a branch checked out. */
export interface MergeSubject {
  source: GitDataSource
  repoId: string
  /** A branch that clashes with the checked-out one in at least one file the user can resolve. */
  conflicting: string
  /** A branch that merges with no conflicts, needing a merge commit. */
  clean: string
  /** A branch whose commits the checked-out one already has. */
  upToDate: string
  /** Arranges (if needed) and names a branch the checked-out one can fast-forward to. */
  fastForward(): Promise<string>
  /**
   * Arranges (if needed) and names a branch that merges with no conflicts, though it has a file in a folder the
   * checked-out branch moved and another in a folder it split up.
   */
  movedFolders(): Promise<{ branch: string; places: UnsurePlace[] }>
  /** Has the checked-out branch track one that is then deleted, so that its upstream is gone. */
  deleteUpstreamOf(branch: string): Promise<void>
}

/**
 * A repository the staging and commit rules may change: a fresh one per call, with a branch checked out and nothing
 * left unfinished. Its uncommitted changes include a file partly staged, a file only staged, a tracked file changed
 * and not staged, a file git doesn't know, and a folder git doesn't know (holding at least two files). One tracked
 * file has at least three runs of changes not staged, with a hunk holding two or more of them.
 */
export interface StagingSubject {
  source: GitDataSource
  repoId: string
  /** The checked-out branch. */
  branch: string
  /**
   * Arranges for the branch's last commit to be on a remote branch, which the branch tracks, as a push would,
   * and names that remote branch ('origin/main').
   */
  pushed(): Promise<string>
}

/** What keeps a switch or a pull from going ahead, and what bringing it back afterwards does. */
export type InTheWay =
  /** An edit that fits the other side's version of the file. */
  | 'edit'
  /** An edit of the very lines the other side changed. */
  | 'conflictingEdit'
  /** A file git doesn't know, where the other side has one of its own. */
  | 'untrackedFile'
  /** The edit that fits, and beside it a file git doesn't know (`newFile`). */
  | 'editAndUntrackedFile'

/**
 * A repository for the rules about uncommitted changes in the way: a fresh one per call, with no stash. `file` is in
 * the way both of switching to `other` and of pulling into `branch`, which is checked out and one commit behind what
 * it tracks.
 */
export interface InTheWaySubject {
  source: GitDataSource
  repoId: string
  branch: string
  other: string
  file: string
  /** The other file in the way of both, for 'editAndUntrackedFile'. */
  newFile: string
}

export interface StagingOptions {
  /** Whether git knows the name and email to commit with. */
  identity: boolean
  /**
   * The changes include a submodule, not staged, checked out at another commit than the last commit records and with
   * changes inside it (a source may have one without being asked).
   */
  submodule?: boolean
  /** The changes include a staged move, moved.txt, and a new file, home.txt, where the moved one was. */
  movedAndReplaced?: boolean
}

/** Enough to cover every sample commit while keeping real-git runs quick. */
const COMMITS_CHECKED_PER_REPOSITORY = 25
const WHOLE_HISTORY = 10_000

/** The subjects every group of rules is run on, each made fresh per call. */
/** A source for the rules of fetching every repository: a fresh one per call, whose list has at least these. */
export interface FetchAllSubject {
  source: GitDataSource
  /** Can be fetched, and has a branch checked out. */
  working: string
  /** A worktree of `working` that can be read, by its name. */
  worktree: string
  /** A remote branch of `working` ('origin/…'). */
  remoteBranch: string
  /** Can't be fetched, though no sign-in would help; `mend` makes it possible again. */
  failing: string
  mend: () => Promise<void>
  withoutRemote: string
  /** Makes fetching `working` take until the function it answers is called. */
  hold: () => Promise<() => Promise<void>>
}

export interface ContractSubjects {
  repositories: () => Promise<ContractSubject>
  checkout: () => Promise<CheckoutSubject>
  clone: () => Promise<CloneSubject>
  folderSearch: () => Promise<FolderSearchSubject>
  worktrees: () => Promise<WorktreesSubject>
  fetchAll: () => Promise<FetchAllSubject>
  merge: () => Promise<MergeSubject>
  staging: (options: StagingOptions) => Promise<StagingSubject>
  inTheWay: (what: InTheWay) => Promise<InTheWaySubject>
}

const GROUPS: StagingGroup[] = ['staged', 'unstaged']

function describeStagingRules(name: string, createStagingSubject: (options: StagingOptions) => Promise<StagingSubject>): void {
  describe(`${name} follows the GitDataSource contract for staging and committing`, () => {
    const changesOf = ({ source, repoId }: StagingSubject) => source.getWorkingTreeFiles(repoId)
    const changeAt = async (subject: StagingSubject, path: string) => (await changesOf(subject)).find((change) => change.path === path)
    const countOf = async ({ source, repoId }: StagingSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!.changedFileCount
    const first = (changes: WorkingTreeChange[], wanted: (change: WorkingTreeChange) => boolean, what: string) => {
      const found = changes.find(wanted)
      if (!found) throw new Error(`The staging subject has no ${what}`)
      return found
    }
    const onlyChanged = (change: WorkingTreeChange) => change.kind === 'file' && !change.untracked && !change.conflicted && change.staged === 'none'

    it('stages a changed file whole, then unstages it, keeping its count by path', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const before = await changesOf(subject)
      const change = first(before, onlyChanged, 'tracked file changed and not staged')
      expect((await source.stage(repoId, [change.path])).message).toContain(change.path)
      expect(await changeAt(subject, change.path)).toMatchObject({ staged: 'all', stagedHalf: change.unstagedHalf, unstagedHalf: null })
      expect(await countOf(subject)).toBe(before.length)
      expect((await source.unstage(repoId, [change.path])).message).toContain(change.path)
      expect(await changeAt(subject, change.path)).toEqual(change)
    })

    it('stages the rest of a partly staged file, and unstages all of it', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const change = first(await changesOf(subject), (candidate) => candidate.staged === 'part', 'partly staged file')
      await source.stage(repoId, [change.path])
      expect(await changeAt(subject, change.path)).toMatchObject({ staged: 'all', unstagedHalf: null })
      await source.unstage(repoId, [change.path])
      expect(await changeAt(subject, change.path)).toMatchObject({ staged: 'none', stagedHalf: null, unstagedHalf: { status: change.status } })
    })

    it('stages a file git doesn’t know as added, and unstaging it leaves it untracked again', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const change = first(await changesOf(subject), (candidate) => candidate.untracked && candidate.kind === 'file', 'untracked file')
      await source.stage(repoId, [change.path])
      expect(await changeAt(subject, change.path)).toMatchObject({ untracked: false, staged: 'all', stagedHalf: { status: 'A' } })
      await source.unstage(repoId, [change.path])
      expect(await changeAt(subject, change.path)).toEqual(change)
    })

    it('stages a folder git doesn’t know whole: its files are then listed one by one, added', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const folder = first(await changesOf(subject), (candidate) => candidate.kind === 'folder', 'untracked folder')
      const inside = await source.getWorkingTreeDiff(repoId, folder.path, 'unstaged')
      if (inside.kind !== 'folder') throw new Error(`${folder.path} has no files listed`)
      expect(inside.files.length).toBeGreaterThan(1)
      await source.stage(repoId, [folder.path])
      const after = await changesOf(subject)
      expect(after.some((change) => change.path === folder.path)).toBe(false)
      const listed = after.filter((change) => change.path.startsWith(folder.path))
      expect(listed.map((change) => change.path).sort()).toEqual(inside.files)
      for (const change of listed) expect(change, change.path).toMatchObject({ kind: 'file', status: 'A', untracked: false, staged: 'all' })
      expect(await countOf(subject)).toBe(after.length)
    })

    it('stages a submodule’s checked-out commit, and refuses, staging nothing, what is left inside it', async () => {
      const subject = await createStagingSubject({ identity: true, submodule: true })
      const { source, repoId } = subject
      const before = await changesOf(subject)
      const submodule = first(before, (change) => change.kind === 'submodule' && change.staged === 'none', 'submodule not staged')
      const other = first(before, onlyChanged, 'tracked file changed and not staged')
      expect(submodule.unstagedHalf).toEqual({ status: 'M' })
      await source.stage(repoId, [submodule.path])
      expect(await changeAt(subject, submodule.path)).toMatchObject({
        staged: 'part',
        stagedHalf: { status: 'M' },
        unstagedHalf: { status: 'M', insideSubmodule: true },
      })
      const staged = await changesOf(subject)
      await expect(source.stage(repoId, [other.path, submodule.path])).rejects.toThrow(changesInsideSubmodule(submodule.path))
      expect(await changesOf(subject)).toEqual(staged)
      // Its commit can still be unstaged, which leaves it as it was.
      await source.unstage(repoId, [submodule.path])
      expect(await changeAt(subject, submodule.path)).toEqual(submodule)
    })

    it('refuses, staging nothing, a path it doesn’t list, one with nothing to stage or unstage, and no paths', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const before = await changesOf(subject)
      const unstagedOnly = first(before, onlyChanged, 'tracked file changed and not staged')
      const stagedOnly = first(before, (change) => change.staged === 'all', 'file only staged')
      await expect(source.stage(repoId, [unstagedOnly.path, 'no/such/file.txt'])).rejects.toThrow(noUncommittedChanges('no/such/file.txt'))
      await expect(source.stage(repoId, [unstagedOnly.path, stagedOnly.path])).rejects.toThrow(nothingToStage(stagedOnly.path))
      await expect(source.unstage(repoId, [stagedOnly.path, unstagedOnly.path])).rejects.toThrow(nothingToUnstage(unstagedOnly.path))
      await expect(source.stage(repoId, [])).rejects.toThrow()
      await expect(source.unstage(repoId, [])).rejects.toThrow()
      await expect(source.stage(repoId, ['--all'])).rejects.toThrow(noUncommittedChanges('--all'))
      await expect(source.stage('no-such-repo', [unstagedOnly.path])).rejects.toThrow('Unknown repository')
      await expect(source.unstage('no-such-repo', [stagedOnly.path])).rejects.toThrow('Unknown repository')
      expect(await changesOf(subject)).toEqual(before)
    })

    it('gives each half its own diff, and refuses a half a change hasn’t', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      for (const change of await changesOf(subject)) {
        for (const group of GROUPS) {
          const half = halfIn(change, group)
          const label = `${change.path} ${group}`
          if (!half) {
            await expect(source.getWorkingTreeDiff(repoId, change.path, group), label).rejects.toThrow(change.path)
            continue
          }
          const diff = await source.getWorkingTreeDiff(repoId, change.path, group)
          expect(diff.kind, label).toBe(change.kind === 'file' ? 'hunks' : change.kind)
          if (diff.kind === 'hunks') expectDiffMatchesStatus(diff.hunks, half.status, label)
        }
      }
      const partly = first(await changesOf(subject), (change) => change.staged === 'part', 'partly staged file')
      const [staged, unstaged] = await Promise.all(GROUPS.map((group) => source.getWorkingTreeDiff(repoId, partly.path, group)))
      expect(staged, 'each half of a partly staged file is a diff of its own').not.toEqual(unstaged)
    })

    /** The file with a hunk of several runs not staged, its diff, and that hunk. */
    async function fileWithRuns(subject: StagingSubject) {
      for (const change of await changesOf(subject)) {
        if (!change.unstagedHalf || change.kind !== 'file' || change.untracked) continue
        const hunks = await hunksOf(subject, change.path, 'unstaged')
        const hunk = hunks.find((candidate) => changeRuns(candidate).length > 1)
        if (hunk && runCount(hunks) > 2) return { change, hunk }
      }
      throw new Error('The staging subject has no file with a hunk of several runs')
    }
    const hunksOf = async ({ source, repoId }: StagingSubject, path: string, group: StagingGroup) => {
      const diff = await source.getWorkingTreeDiff(repoId, path, group)
      return diff.kind === 'hunks' ? diff.hunks : []
    }
    /** The first run of a half's diff now, as the diff area names it. */
    const firstRun = async (subject: StagingSubject, path: string, group: StagingGroup): Promise<RunRequest> => {
      const hunk = (await hunksOf(subject, path, group)).find((candidate) => changeRuns(candidate).length > 0)!
      return { path, hunk, run: changeRuns(hunk)[0]! }
    }
    const added = (hunks: Hunk[]) => hunks.flatMap((hunk) => hunk.lines.filter((line) => line.startsWith('+')))

    it('stages one run of a hunk that holds several: only its lines move to the staged half', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const { change, hunk } = await fileWithRuns(subject)
      const before = runCount(await hunksOf(subject, change.path, 'unstaged'))
      const run = changeRuns(hunk)[1]!
      const message = (await source.stageRun(repoId, { path: change.path, hunk, run })).message
      expect(message).toBe(runStagedMessage(change.path))
      expect(await changeAt(subject, change.path)).toMatchObject({ staged: 'part', stagedHalf: { status: 'M' }, unstagedHalf: { status: 'M' } })
      expect(runCount(await hunksOf(subject, change.path, 'unstaged'))).toBe(before - 1)
      const runAdded = hunk.lines.slice(run.start, run.end).filter((line) => line.startsWith('+'))
      expect(added(await hunksOf(subject, change.path, 'staged'))).toEqual(expect.arrayContaining(runAdded))
      expect(added(await hunksOf(subject, change.path, 'unstaged'))).not.toEqual(expect.arrayContaining(runAdded))
      expect(await countOf(subject)).toBe((await changesOf(subject)).length)
    })

    it('stages every run one at a time as staging the file whole does, and unstages them all one at a time', async () => {
      const [subject, wholly] = [await createStagingSubject({ identity: true }), await createStagingSubject({ identity: true })]
      const { source, repoId } = subject
      const { change } = await fileWithRuns(subject)
      while ((await changeAt(subject, change.path))?.unstagedHalf) {
        await source.stageRun(repoId, await firstRun(subject, change.path, 'unstaged'))
      }
      await wholly.source.stage(wholly.repoId, [change.path])
      expect(await changeAt(subject, change.path)).toEqual(await changeAt(wholly, change.path))
      expect(await hunksOf(subject, change.path, 'staged')).toEqual(await hunksOf(wholly, change.path, 'staged'))
      while ((await changeAt(subject, change.path))?.stagedHalf) {
        expect((await source.unstageRun(repoId, await firstRun(subject, change.path, 'staged'))).message).toBe(runUnstagedMessage(change.path))
      }
      await wholly.source.unstage(wholly.repoId, [change.path])
      expect(await changeAt(subject, change.path)).toEqual(await changeAt(wholly, change.path))
      expect(await hunksOf(subject, change.path, 'unstaged')).toEqual(await hunksOf(wholly, change.path, 'unstaged'))
    })

    it('stages and unstages a file’s only run as the whole file', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const change = first(await changesOf(subject), (candidate) => candidate.untracked && candidate.kind === 'file', 'untracked file')
      expect(runCount(await hunksOf(subject, change.path, 'unstaged'))).toBe(1)
      expect((await source.stageRun(repoId, await firstRun(subject, change.path, 'unstaged'))).message).toBe(runStagedMessage(change.path))
      expect(await changeAt(subject, change.path)).toMatchObject({ untracked: false, staged: 'all', stagedHalf: { status: 'A' } })
      await source.unstageRun(repoId, await firstRun(subject, change.path, 'staged'))
      expect(await changeAt(subject, change.path)).toEqual(change)
    })

    it('refuses, staging nothing, a hunk the diff hasn’t now, lines that aren’t a run, and what has no runs to move', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const before = await changesOf(subject)
      const { change, hunk } = await fileWithRuns(subject)
      const run = changeRuns(hunk)[0]!
      const request = { path: change.path, hunk, run }
      await expect(source.stageRun(repoId, { ...request, hunk: { ...hunk, oldStart: hunk.oldStart + 1 } })).rejects.toThrow(runChanged(change.path))
      await expect(source.stageRun(repoId, { ...request, hunk: { ...hunk, lines: [...hunk.lines, ' more'] } })).rejects.toThrow(runChanged(change.path))
      await expect(source.stageRun(repoId, { ...request, run: { start: run.start, end: run.end + 1 } })).rejects.toThrow(notARun(change.path))
      await expect(source.stageRun(repoId, { ...request, run: { start: run.start + 1, end: run.end } })).rejects.toThrow(notARun(change.path))
      await expect(source.stageRun(repoId, { ...request, path: 'no/such/file.txt' })).rejects.toThrow(noUncommittedChanges('no/such/file.txt'))
      const stagedOnly = first(before, (candidate) => candidate.staged === 'all', 'file only staged')
      await expect(source.stageRun(repoId, { ...request, path: stagedOnly.path })).rejects.toThrow(nothingToStage(stagedOnly.path))
      const notStagedOnly = first(before, onlyChanged, 'tracked file changed and not staged')
      await expect(source.unstageRun(repoId, { ...request, path: notStagedOnly.path })).rejects.toThrow(nothingToUnstage(notStagedOnly.path))
      const partly = first(before, (candidate) => candidate.staged === 'part', 'partly staged file')
      const notStagedRun = await firstRun(subject, partly.path, 'unstaged')
      await expect(source.unstageRun(repoId, notStagedRun), 'a run not staged, named as staged').rejects.toThrow(runChanged(partly.path))
      const folder = first(before, (candidate) => candidate.kind === 'folder', 'untracked folder')
      await expect(source.stageRun(repoId, { ...request, path: folder.path })).rejects.toThrow(noRunsIn(folder.path))
      await expect(source.stageRun('no-such-repo', request)).rejects.toThrow('Unknown repository')
      await expect(source.unstageRun('no-such-repo', request)).rejects.toThrow('Unknown repository')
      expect(await changesOf(subject)).toEqual(before)
    })

    it('refuses a run of the changes inside a submodule, as it refuses staging them whole', async () => {
      const subject = await createStagingSubject({ identity: true, submodule: true })
      const { source, repoId } = subject
      const submodule = first(await changesOf(subject), (change) => change.kind === 'submodule' && change.staged === 'none', 'submodule not staged')
      await source.stage(repoId, [submodule.path])
      const staged = await changesOf(subject)
      const { hunk } = await fileWithRuns(subject)
      const request = { path: submodule.path, hunk, run: changeRuns(hunk)[0]! }
      await expect(source.stageRun(repoId, request)).rejects.toThrow(changesInsideSubmodule(submodule.path))
      expect(await changesOf(subject)).toEqual(staged)
    })

    it('commits what is staged at the top of the history, on the checked-out branch, leaving what isn’t staged', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const before = await changesOf(subject)
      const identity = await source.getCommitIdentity(repoId)
      expect(identity.ready).toBe(true)
      const { message } = await source.commit(repoId, { message: 'Show the empty cart\n\nWith a button back to the shop.', branch })
      expect(message).toContain(`to ${branch}: Show the empty cart`)
      const [newest] = (await source.getHistory(repoId, 1)).commits
      expect(newest).toMatchObject({ message: 'Show the empty cart' })
      expect(newest!.refs).toContain(branch)
      expect((await source.getBranches(repoId)).local.find((local) => local.name === branch)!.tipHash).toBe(newest!.hash)
      const details = await source.getCommitDetails(repoId, newest!.hash)
      expect(details).toMatchObject({ subject: 'Show the empty cart', body: 'With a button back to the shop.' })
      expect(details.author).toMatchObject({ name: identity.name, email: identity.email })
      const committed = (await source.getCommitFiles(repoId, newest!.hash)).map((file) => file.path).sort()
      expect(committed).toEqual(before.filter((change) => change.stagedHalf).map((change) => change.path).sort())
      const after = await changesOf(subject)
      expect(after.map((change) => change.path)).toEqual(before.filter((change) => change.unstagedHalf).map((change) => change.path))
      for (const change of after) expect(change, change.path).toMatchObject({ staged: 'none', stagedHalf: null })
      expect(await countOf(subject)).toBe(after.length)
    })

    it('makes a commit just made the repository’s latest', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      // Git keeps whole seconds.
      const started = Math.floor(Date.now() / 1000) * 1000
      await source.commit(repoId, { message: 'Show the empty cart', branch })
      const { latestCommit } = (await source.listRepositories()).find((repo) => repo.id === repoId)!
      expect(Date.parse(latestCommit!)).toBeGreaterThanOrEqual(started)
    })

    it('refuses to commit, committing nothing, with no summary, another branch named, or nothing staged', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const history = await source.getHistory(repoId, 5)
      await expect(source.commit(repoId, { message: '  \n\nOnly a description', branch })).rejects.toThrow(EMPTY_SUMMARY)
      await expect(source.commit(repoId, { message: 'Summary', branch: 'not-checked-out' })).rejects.toThrow(
        branchChangedSince('not-checked-out', branch),
      )
      await expect(source.commit('no-such-repo', { message: 'Summary', branch })).rejects.toThrow('Unknown repository')
      const staged = (await changesOf(subject)).filter((change) => change.stagedHalf).map((change) => change.path)
      await source.unstage(repoId, staged)
      await expect(source.commit(repoId, { message: 'Summary', branch })).rejects.toThrow(NOTHING_STAGED)
      expect(await source.getHistory(repoId, 5)).toEqual(history)
    })

    it('refuses with the first reason in one order, the Commit button’s, whatever else holds', async () => {
      const subject = await createStagingSubject({ identity: false })
      const { source, repoId, branch } = subject
      // No summary, another branch named, and (below) nothing staged and nobody known to commit: the branch comes first.
      await expect(source.commit(repoId, { message: '', branch: 'not-checked-out' })).rejects.toThrow(branchChangedSince('not-checked-out', branch))
      await source.unstage(repoId, (await changesOf(subject)).filter((change) => change.stagedHalf).map((change) => change.path))
      await expect(source.commit(repoId, { message: '', branch })).rejects.toThrow(NOTHING_STAGED)
      const unstaged = first(await changesOf(subject), onlyChanged, 'tracked file changed and not staged')
      await source.stage(repoId, [unstaged.path])
      await expect(source.commit(repoId, { message: '', branch })).rejects.toThrow(EMPTY_SUMMARY)
      // Who commits is asked last, since only git knows.
      await expect(source.commit(repoId, { message: 'Summary', branch })).rejects.toThrow(IDENTITY_MISSING)
    })

    it('says when it doesn’t know who commits, refusing to commit, until a name and email are saved', async () => {
      const subject = await createStagingSubject({ identity: false })
      const { source, repoId, branch } = subject
      expect(await source.getCommitIdentity(repoId)).toMatchObject({ ready: false })
      await expect(source.commit(repoId, { message: 'Summary', branch })).rejects.toThrow(IDENTITY_MISSING)
      await expect(source.setCommitIdentity(repoId, { name: ' ', email: 'ada@example.com' })).rejects.toThrow('Enter your name')
      await expect(source.setCommitIdentity(repoId, { name: 'Ada <x>', email: 'ada@example.com' })).rejects.toThrow('can’t contain')
      await expect(source.setCommitIdentity('no-such-repo', { name: 'Ada', email: 'ada@example.com' })).rejects.toThrow('Unknown repository')
      await expect(source.getCommitIdentity('no-such-repo')).rejects.toThrow('Unknown repository')
      const identity = { name: 'Ada Lovelace', email: 'ada@example.com' }
      expect((await source.setCommitIdentity(repoId, identity)).message).toBe(identitySavedMessage(identity))
      expect(await source.getCommitIdentity(repoId)).toEqual({ ready: true, ...identity })
      await source.commit(repoId, { message: 'Summary', branch })
      const [newest] = (await source.getHistory(repoId, 1)).commits
      expect(newest).toMatchObject({ message: 'Summary', author: 'Ada Lovelace' })
    })
  })

  describeAmendingRules(name, createStagingSubject)
}

const workingChangesOf = ({ source, repoId }: StagingSubject) => source.getWorkingTreeFiles(repoId)
const workingChangeAt = async (subject: StagingSubject, path: string) =>
  (await workingChangesOf(subject)).find((change) => change.path === path)
const workingCountOf = async ({ source, repoId }: StagingSubject) =>
  (await source.listRepositories()).find((repo) => repo.id === repoId)!.changedFileCount
const firstMatching = (changes: WorkingTreeChange[], wanted: (change: WorkingTreeChange) => boolean, what: string) => {
  const found = changes.find(wanted)
  if (!found) throw new Error(`The staging subject has no ${what}`)
  return found
}
const onlyUnstagedTracked = (change: WorkingTreeChange) =>
  change.kind === 'file' && !change.untracked && !change.conflicted && change.staged === 'none'
const stagingHunksOf = async ({ source, repoId }: StagingSubject, path: string, group: StagingGroup) => {
  const diff = await source.getWorkingTreeDiff(repoId, path, group)
  return diff.kind === 'hunks' ? diff.hunks : []
}
const firstStagingRun = async (subject: StagingSubject, path: string, group: StagingGroup): Promise<RunRequest> => {
  const hunk = (await stagingHunksOf(subject, path, group)).find((candidate) => changeRuns(candidate).length > 0)!
  return { path, hunk, run: changeRuns(hunk)[0]! }
}
async function multiRunUnstagedFile(subject: StagingSubject) {
  for (const change of await workingChangesOf(subject)) {
    if (!change.unstagedHalf || change.kind !== 'file' || change.untracked) continue
    const hunks = await stagingHunksOf(subject, change.path, 'unstaged')
    const hunk = hunks.find((candidate) => changeRuns(candidate).length > 1)
    if (hunk && runCount(hunks) > 2) return { change, hunk }
  }
  throw new Error('The staging subject has no file with a hunk of several runs')
}

function describeDiscardingRules(name: string, createStagingSubject: (options: StagingOptions) => Promise<StagingSubject>): void {
  describe(`${name} follows the GitDataSource contract for discarding changes`, () => {
    it('discards tracked, partly staged, staged-only, untracked files and folders, deduplicating paths', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const before = await workingChangesOf(subject)

      const tracked = firstMatching(before, onlyUnstagedTracked, 'tracked file changed and not staged')
      expect(await source.discard(repoId, [tracked.path, tracked.path])).toEqual({ message: discardedMessage([tracked.path]) })
      expect(await workingChangeAt(subject, tracked.path)).toBeUndefined()

      const partly = firstMatching(before, (c) => c.staged === 'part', 'partly staged file')
      const stagedOnly = firstMatching(before, (c) => c.staged === 'all', 'staged-only file')
      const untrackedFile = firstMatching(before, (c) => c.untracked && c.kind === 'file', 'untracked file')
      const untrackedFolder = firstMatching(before, (c) => c.kind === 'folder', 'untracked folder')
      const batch = [partly.path, stagedOnly.path, untrackedFile.path, untrackedFolder.path]
      expect(await source.discard(repoId, batch)).toEqual({ message: discardedMessage(batch) })

      const after = await workingChangesOf(subject)
      for (const path of batch) expect(after.some((change) => change.path === path)).toBe(false)
      expect(await workingCountOf(subject)).toBe(after.length)
    })

    it('discards a single unstaged block without touching staged changes, or a sole unstaged block whole', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const { change } = await multiRunUnstagedFile(subject)

      // Ensure at least one staged change exists on the multi-run file, with >= 2 unstaged runs remaining.
      await source.stageRun(repoId, await firstStagingRun(subject, change.path, 'unstaged'))
      const stagedBefore = await stagingHunksOf(subject, change.path, 'staged')
      const unstagedCountBefore = runCount(await stagingHunksOf(subject, change.path, 'unstaged'))
      expect(unstagedCountBefore).toBeGreaterThanOrEqual(2)

      expect(await source.discardRun(repoId, await firstStagingRun(subject, change.path, 'unstaged'))).toEqual({
        message: runDiscardedMessage(change.path),
      })
      expect(runCount(await stagingHunksOf(subject, change.path, 'unstaged'))).toBe(unstagedCountBefore - 1)
      expect(await stagingHunksOf(subject, change.path, 'staged')).toEqual(stagedBefore)

      while ((await workingChangeAt(subject, change.path))?.unstagedHalf) {
        await source.discardRun(repoId, await firstStagingRun(subject, change.path, 'unstaged'))
      }
      expect(await workingChangeAt(subject, change.path)).toMatchObject({ staged: 'all', unstagedHalf: null })
      expect(await stagingHunksOf(subject, change.path, 'staged')).toEqual(stagedBefore)

      // Discarding the sole unstaged run of a modified unstaged-only file restores it completely.
      const single = firstMatching(await workingChangesOf(subject), onlyUnstagedTracked, 'tracked file changed and not staged')
      const soleRun = await firstStagingRun(subject, single.path, 'unstaged')
      expect(await source.discardRun(repoId, soleRun)).toEqual({ message: runDiscardedMessage(single.path) })
      expect(await workingChangeAt(subject, single.path)).toBeUndefined()
    })

    it('refuses, discarding nothing, to put a moved file back over a new one, unless that one is discarded too', async () => {
      const subject = await createStagingSubject({ identity: true, movedAndReplaced: true })
      const { source, repoId } = subject
      const before = await workingChangesOf(subject)
      expect(await workingChangeAt(subject, 'moved.txt')).toMatchObject({ status: 'R', oldPath: 'home.txt' })
      await expect(source.discard(repoId, ['moved.txt'])).rejects.toThrow(discardWouldOverwrite('moved.txt', 'home.txt'))
      expect(await workingChangesOf(subject)).toEqual(before)

      await source.discard(repoId, ['moved.txt', 'home.txt'])
      expect(await workingChangeAt(subject, 'moved.txt')).toBeUndefined()
      expect(await workingChangeAt(subject, 'home.txt')).toBeUndefined()
    })

    it('refuses invalid paths, submodules, untracked or stale runs, non-run slices, and unknown repositories cleanly', async () => {
      const subject = await createStagingSubject({ identity: true, submodule: true })
      const { source, repoId } = subject
      const before = await workingChangesOf(subject)

      const tracked = firstMatching(before, onlyUnstagedTracked, 'tracked file changed and not staged')
      const submodule = firstMatching(before, (c) => c.kind === 'submodule', 'submodule')
      const untracked = firstMatching(before, (c) => c.untracked && c.kind === 'file', 'untracked file')
      const stagedOnly = firstMatching(before, (c) => c.staged === 'all', 'staged-only file')
      const { change: runsFile, hunk: runsHunk } = await multiRunUnstagedFile(subject)
      const validRun = changeRuns(runsHunk)[0]!
      const request = { path: runsFile.path, hunk: runsHunk, run: validRun }
      const untrackedHunk = (await stagingHunksOf(subject, untracked.path, 'unstaged'))[0]!

      await expect(source.discard(repoId, [])).rejects.toThrow(NO_PATHS)
      await expect(source.discard(repoId, [tracked.path, 'no/such/file.txt'])).rejects.toThrow(noUncommittedChanges('no/such/file.txt'))
      await expect(source.discard(repoId, ['--all'])).rejects.toThrow(noUncommittedChanges('--all'))
      await expect(source.discard(repoId, [tracked.path, submodule.path])).rejects.toThrow(cannotDiscardSubmodule(submodule.path))

      await expect(
        source.discardRun(repoId, { path: untracked.path, hunk: untrackedHunk, run: changeRuns(untrackedHunk)[0]! }),
      ).rejects.toThrow(cannotDiscardUntrackedRun(untracked.path))
      await expect(source.discardRun(repoId, { ...request, hunk: { ...runsHunk, oldStart: runsHunk.oldStart + 1 } })).rejects.toThrow(
        runChanged(runsFile.path),
      )
      await expect(source.discardRun(repoId, { ...request, run: { start: validRun.start, end: validRun.end + 1 } })).rejects.toThrow(
        notARun(runsFile.path),
      )
      await expect(source.discardRun(repoId, { ...request, path: stagedOnly.path })).rejects.toThrow(nothingToStage(stagedOnly.path))

      await expect(source.discard('no-such-repo', [tracked.path])).rejects.toThrow('Unknown repository')
      await expect(source.discardRun('no-such-repo', request)).rejects.toThrow('Unknown repository')
      expect(await workingChangesOf(subject)).toEqual(before)
    })
  })
}

function describeStashingRules(name: string, createStagingSubject: (options: StagingOptions) => Promise<StagingSubject>): void {
  describe(`${name} follows the GitDataSource contract for stashing`, () => {
    const stashCountOf = async ({ source, repoId }: StagingSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!.stashCount

    it('creates, inspects, applies cleanly and atomically refuses untracked overwrites, pops, and drops stashes', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const beforeChanges = await workingChangesOf(subject)
      const beforeStashes = await source.getStashes(repoId)

      const tracked = firstMatching(beforeChanges, onlyUnstagedTracked, 'tracked file changed and not staged')
      const untrackedFile = firstMatching(beforeChanges, (c) => c.untracked && c.kind === 'file', 'untracked file')
      const untrackedFolder = firstMatching(beforeChanges, (c) => c.kind === 'folder', 'untracked folder')
      const folderListing = await source.getWorkingTreeDiff(repoId, untrackedFolder.path, 'unstaged')
      if (folderListing.kind !== 'folder') throw new Error(`${untrackedFolder.path} has no files listed`)

      expect(await source.createStash(repoId, { message: 'Pause for contract', includeUntracked: true })).toEqual({
        message: stashCreatedMessage('Pause for contract', branch),
      })
      const afterCreate = await source.getStashes(repoId)
      expect(afterCreate).toHaveLength(beforeStashes.length + 1)
      const top = afterCreate[0]!
      expect(top).toMatchObject({ index: 0, branch, message: 'Pause for contract' })
      expect(isIsoTimestamp(top.date)).toBe(true)
      expect(await stashCountOf(subject)).toBe(beforeStashes.length + 1)
      expect((await workingChangesOf(subject)).every((c) => c.kind === 'submodule')).toBe(true)

      const topRef = { index: top.index, hash: top.hash }
      const stashFiles = await source.getStashFiles(repoId, topRef)
      const stashPaths = stashFiles.map((file) => file.path)
      expect(stashPaths).toContain(tracked.path)
      expect(stashPaths).toContain(untrackedFile.path)
      for (const inner of folderListing.files) expect(stashPaths).toContain(inner)
      expect(stashPaths).not.toContain(untrackedFolder.path)

      const trackedDiff = await source.getStashFileDiff(repoId, topRef, tracked.path)
      expect(trackedDiff.length).toBeGreaterThan(0)
      const untrackedDiff = await source.getStashFileDiff(repoId, topRef, untrackedFile.path)
      expect(untrackedDiff.length).toBeGreaterThan(0)
      expectDiffMatchesStatus(untrackedDiff, 'A', `${untrackedFile.path} in stash`)
      await expect(source.getStashFileDiff(repoId, topRef, 'no/such/file.txt')).rejects.toThrow('no/such/file.txt is not in stash@{0}')

      // Apply keeps the stash and restores tracked + untracked changes.
      expect(await source.applyStash(repoId, topRef)).toEqual({ message: stashAppliedMessage(top) })
      expect(await stashCountOf(subject)).toBe(beforeStashes.length + 1)
      const afterApplyPaths = new Set((await workingChangesOf(subject)).map((c) => c.path))
      expect(afterApplyPaths.has(tracked.path)).toBe(true)
      expect(afterApplyPaths.has(untrackedFile.path)).toBe(true)

      // Discard only non-untracked changes: applying again must refuse atomically without writing tracked edits!
      const nonUntracked = (await workingChangesOf(subject)).filter((c) => !c.untracked && c.kind !== 'submodule').map((c) => c.path)
      await source.discard(repoId, nonUntracked)
      await expect(source.applyStash(repoId, topRef)).rejects.toThrow(/untracked .*would be overwritten/)
      expect(await workingChangeAt(subject, tracked.path)).toBeUndefined()

      // Clear remaining untracked files and pop: restores changes and removes the stash.
      const remaining = (await workingChangesOf(subject)).filter((c) => c.kind !== 'submodule').map((c) => c.path)
      await source.discard(repoId, remaining)
      expect(await source.popStash(repoId, topRef)).toEqual({ message: stashPoppedMessage(top) })
      expect(await source.getStashes(repoId)).toEqual(beforeStashes)
      expect(await stashCountOf(subject)).toBe(beforeStashes.length)

      // Stash tracked only with blank message leaves untracked files in working tree; stashing again without includeUntracked refuses.
      expect(await source.createStash(repoId, { message: '   ', includeUntracked: false })).toEqual({
        message: stashCreatedMessage('', branch),
      })
      const [trackedOnly] = await source.getStashes(repoId)
      expect(trackedOnly!.branch).toBe(branch)
      expect(trackedOnly!.message.length).toBeGreaterThan(0)
      expect(await workingChangeAt(subject, untrackedFile.path)).toBeDefined()
      const trackedOnlyRef = { index: trackedOnly!.index, hash: trackedOnly!.hash }
      expect((await source.getStashFiles(repoId, trackedOnlyRef)).map((f) => f.path)).not.toContain(untrackedFile.path)
      await expect(source.createStash(repoId, { message: '', includeUntracked: false })).rejects.toThrow(ONLY_UNTRACKED_TO_STASH)

      // Dropping removes the entry and makes stale refs fail cleanly across all stash operations.
      expect(await source.dropStash(repoId, trackedOnlyRef)).toEqual({ message: stashDroppedMessage(trackedOnly!) })
      expect(await source.getStashes(repoId)).toEqual(beforeStashes)
      await expect(source.getStashFiles(repoId, trackedOnlyRef)).rejects.toThrow(STASH_LIST_CHANGED)
      await expect(source.applyStash(repoId, trackedOnlyRef)).rejects.toThrow(STASH_LIST_CHANGED)
      await expect(source.popStash(repoId, trackedOnlyRef)).rejects.toThrow(STASH_LIST_CHANGED)
      await expect(source.dropStash(repoId, trackedOnlyRef)).rejects.toThrow(STASH_LIST_CHANGED)
    })

    it('leaves submodules out of stashes, refuses submodule-only stashes, and rejects unknown repositories', async () => {
      const subject = await createStagingSubject({ identity: true, submodule: true })
      const { source, repoId } = subject
      const submodule = firstMatching(await workingChangesOf(subject), (c) => c.kind === 'submodule', 'submodule')

      await source.createStash(repoId, { message: 'Keep sub out', includeUntracked: true })
      const [created] = await source.getStashes(repoId)
      expect(await workingChangeAt(subject, submodule.path)).toEqual(submodule)
      expect((await source.getStashFiles(repoId, { index: 0, hash: created!.hash })).map((f) => f.path)).not.toContain(submodule.path)

      const countBefore = (await source.getStashes(repoId)).length
      await expect(source.createStash(repoId, { message: 'Only sub left', includeUntracked: true })).rejects.toThrow(NOTHING_TO_STASH)
      expect(await source.getStashes(repoId)).toHaveLength(countBefore)

      const badRef = { index: 0, hash: '0'.repeat(40) }
      await expect(source.getStashes('no-such-repo')).rejects.toThrow('Unknown repository')
      await expect(source.getStashFiles('no-such-repo', badRef)).rejects.toThrow('Unknown repository')
      await expect(source.getStashFileDiff('no-such-repo', badRef, 'a.txt')).rejects.toThrow('Unknown repository')
      await expect(source.createStash('no-such-repo', { message: '', includeUntracked: true })).rejects.toThrow('Unknown repository')
      await expect(source.applyStash('no-such-repo', badRef)).rejects.toThrow('Unknown repository')
      await expect(source.popStash('no-such-repo', badRef)).rejects.toThrow('Unknown repository')
      await expect(source.dropStash('no-such-repo', badRef)).rejects.toThrow('Unknown repository')
    })
  })
}

function describeAmendingRules(name: string, createStagingSubject: (options: StagingOptions) => Promise<StagingSubject>): void {
  describe(`${name} follows the GitDataSource contract for amending the last commit`, () => {
    const changesOf = ({ source, repoId }: StagingSubject) => source.getWorkingTreeFiles(repoId)
    const tipOf = async ({ source, repoId, branch }: StagingSubject) =>
      (await source.getBranches(repoId)).local.find((local) => local.name === branch)!
    const filesOf = async ({ source, repoId }: StagingSubject, hash: string) =>
      (await source.getCommitFiles(repoId, hash)).map((file) => file.path).sort()
    const historyHashes = async ({ source, repoId }: StagingSubject) => (await source.getHistory(repoId, WHOLE_HISTORY)).commits.map((c) => c.hash)

    it('previews the branch’s last commit: its hash and whole message, on no remote branch yet', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId } = subject
      const { tipHash } = await tipOf(subject)
      const details = await source.getCommitDetails(repoId, tipHash)
      const preview = await source.previewAmend(repoId)
      expect(preview).toEqual({ hash: tipHash, message: details.body ? `${details.subject}\n\n${details.body}` : details.subject, onRemote: [] })
      await expect(source.previewAmend('no-such-repo')).rejects.toThrow('Unknown repository')
    })

    it('makes the last commit again with the new message and what is staged, in its place, leaving what isn’t staged', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const before = await changesOf(subject)
      const { hash } = await source.previewAmend(repoId)
      const [oldDetails, oldFiles] = await Promise.all([source.getCommitDetails(repoId, hash), filesOf(subject, hash)])
      const { message } = await source.commit(repoId, { message: 'Add the files, and more\n\nWith what was staged.', branch, amend: hash })
      const { tipHash } = await tipOf(subject)
      expect(tipHash).not.toBe(hash)
      expect(message).toBe(amendedMessage(hash, tipHash, branch, 'Add the files, and more'))
      const details = await source.getCommitDetails(repoId, tipHash)
      expect(details).toMatchObject({ subject: 'Add the files, and more', body: 'With what was staged.', parents: oldDetails.parents, author: oldDetails.author })
      const staged = before.filter((change) => change.stagedHalf).map((change) => change.path)
      expect(await filesOf(subject, tipHash)).toEqual([...new Set([...oldFiles, ...staged])].sort())
      const after = await changesOf(subject)
      expect(after.map((change) => change.path)).toEqual(before.filter((change) => change.unstagedHalf).map((change) => change.path))
      const history = await historyHashes(subject)
      expect(history[0]).toBe(tipHash)
      expect(history, 'nothing else has the amended commit, so it leaves the history').not.toContain(hash)
    })

    it('rewords the last commit with nothing staged, changing nothing else', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const staged = (await changesOf(subject)).filter((change) => change.stagedHalf).map((change) => change.path)
      await source.unstage(repoId, staged)
      const before = await changesOf(subject)
      const { hash } = await source.previewAmend(repoId)
      const oldFiles = await filesOf(subject, hash)
      await source.commit(repoId, { message: 'Reworded', branch, amend: hash })
      const { tipHash } = await tipOf(subject)
      expect((await source.getCommitDetails(repoId, tipHash)).subject).toBe('Reworded')
      expect(await filesOf(subject, tipHash)).toEqual(oldFiles)
      expect(await changesOf(subject)).toEqual(before)
    })

    it('refuses to amend with the first reason in the Commit button’s order, amending nothing, then asks who commits', async () => {
      const subject = await createStagingSubject({ identity: false })
      const { source, repoId, branch } = subject
      const { hash } = await source.previewAmend(repoId)
      const history = await source.getHistory(repoId, 5)
      const elsewhere = '0123456789abcdef0123456789abcdef01234567'
      // No summary, a commit that is no longer the last, and another branch named: the branch comes first.
      await expect(source.commit(repoId, { message: ' \n\nOnly a description', branch: 'not-checked-out', amend: elsewhere })).rejects.toThrow(
        amendBranchLeft('not-checked-out', branch),
      )
      await expect(source.commit(repoId, { message: ' \n\nOnly a description', branch, amend: elsewhere })).rejects.toThrow(lastCommitMoved(branch, elsewhere))
      await expect(source.commit(repoId, { message: ' \n\nOnly a description', branch, amend: hash })).rejects.toThrow(EMPTY_SUMMARY)
      // Who commits is asked last, since only git knows.
      await expect(source.commit(repoId, { message: 'Summary', branch, amend: hash })).rejects.toThrow(IDENTITY_MISSING)
      expect(await source.getHistory(repoId, 5)).toEqual(history)
    })

    it('takes an empty amend hash for an amend of a commit that isn’t the last, never for a new commit, rewriting nothing', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const history = await source.getHistory(repoId, 5)
      const changes = await changesOf(subject)
      await expect(source.commit(repoId, { message: 'Rewritten', branch, amend: '' })).rejects.toThrow(lastCommitMoved(branch, ''))
      expect(await source.getHistory(repoId, 5)).toEqual(history)
      expect(await changesOf(subject)).toEqual(changes)
    })

    it('names the remote branch that has the commit, which keeps it after the amend, and the branch then diverges from it', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const remote = await subject.pushed()
      const { hash, onRemote } = await source.previewAmend(repoId)
      expect(onRemote).toEqual([remote])
      expect((await tipOf(subject)).upstream).toMatchObject({ name: remote, gone: false })
      await source.commit(repoId, { message: 'Amended after the push', branch, amend: hash })
      expect(await tipOf(subject)).toMatchObject({ ahead: 1, behind: 1 })
      const { commits } = await source.getHistory(repoId, WHOLE_HISTORY)
      expect(commits.find((commit) => commit.hash === hash)?.refs).toContain(remote)
      expect((await source.previewAmend(repoId)).onRemote).toEqual([])
    })

    it('refuses to push after amending a pushed commit, in the words Push’s note uses, moving neither branch', async () => {
      const subject = await createStagingSubject({ identity: true })
      const { source, repoId, branch } = subject
      const remote = await subject.pushed()
      const { hash } = await source.previewAmend(repoId)
      await source.commit(repoId, { message: 'Amended after the push', branch, amend: hash })
      const before = await source.getBranches(repoId)
      await expect(source.push(repoId, branch)).rejects.toThrow(divergedPushRefusal(branch, remote))
      expect(await source.getBranches(repoId), 'the push changed nothing here').toEqual(before)
      expect(await tipOf(subject)).toMatchObject({ ahead: 1, behind: 1 })
    })
  })
}

function describeMergingRules(name: string, createMergeSubject: () => Promise<MergeSubject>): void {
  describe(`${name} follows the GitDataSource contract for merging`, () => {
    const checkedOut = async ({ source, repoId }: MergeSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!.currentBranch!
    const tipOf = async ({ source, repoId }: MergeSubject, branch: string) =>
      (await source.getBranches(repoId)).local.find((candidate) => candidate.name === branch)!.tipHash

    it('has no unfinished operation in an ordinary repository, and rejects one it doesn’t know', async () => {
      const { source, repoId } = await createMergeSubject()
      expect(await source.getUnfinishedOperation(repoId)).toBeNull()
      await expect(source.getUnfinishedOperation('no-such-repo')).rejects.toThrow('Unknown repository')
    })

    it('previews a conflicting merge, changing nothing', async () => {
      const subject = await createMergeSubject()
      const { source, repoId, conflicting } = subject
      const into = await checkedOut(subject)
      const [branchesBefore, historyBefore] = [await source.getBranches(repoId), await source.getHistory(repoId, WHOLE_HISTORY)]
      const preview = await source.previewMerge(repoId, conflicting)
      expect(preview).toMatchObject({ branch: conflicting, into, outcome: 'merge-commit', unresolvable: [], blockedBy: [] })
      expect(preview.conflicts.length).toBeGreaterThan(0)
      expect(preview.commits).toBeGreaterThan(0)
      expect(preview.ours).toBe(await tipOf(subject, into))
      expect(await source.getBranches(repoId)).toEqual(branchesBefore)
      expect(await source.getHistory(repoId, WHOLE_HISTORY)).toEqual(historyBefore)
    })

    it('gives the three versions of each conflicted file', async () => {
      const { source, repoId, conflicting } = await createMergeSubject()
      const preview = await source.previewMerge(repoId, conflicting)
      const files = await source.getMergeConflicts(repoId, preview)
      expect(files.map((file) => file.path)).toEqual(preview.conflicts)
      for (const file of files) expect(file.ours).not.toBe(file.theirs)
    })

    it('completes a resolved merge: the branch moves to a new commit at the top of the history', async () => {
      const subject = await createMergeSubject()
      const { source, repoId, conflicting } = subject
      const into = await checkedOut(subject)
      const preview = await source.previewMerge(repoId, conflicting)
      const resolutions = preview.conflicts.map((path) => ({ path, text: 'resolved\n' }))
      const { message } = await source.merge(repoId, preview, resolutions)
      expect(message).toContain(`Merged ${conflicting} into ${into}`)
      const tip = await tipOf(subject, into)
      expect(tip).not.toBe(preview.ours)
      const [newest] = (await source.getHistory(repoId, 1)).commits
      expect(newest).toMatchObject({ hash: tip })
      expect(newest!.message).toContain(conflicting)
      expect((await source.previewMerge(repoId, conflicting)).outcome).toBe('up-to-date')
    })

    it('makes a clean merge with no resolutions', async () => {
      const subject = await createMergeSubject()
      const { source, repoId, clean } = subject
      const preview = await source.previewMerge(repoId, clean)
      expect(preview).toMatchObject({ outcome: 'merge-commit', conflicts: [] })
      await source.merge(repoId, preview, [])
      expect(await tipOf(subject, preview.into)).not.toBe(preview.ours)
    })

    it('counts no commits ahead for a branch that tracks nothing, or whose upstream was deleted', async () => {
      const subject = await createMergeSubject()
      const { source, repoId, clean } = subject
      const start = { kind: 'local', name: await checkedOut(subject) } as const
      const mergedInto = async (name: string) => {
        await source.merge(repoId, await source.previewMerge(repoId, clean), [])
        return (await source.getBranches(repoId)).local.find((branch) => branch.name === name)
      }
      await source.createBranch(repoId, { name: 'tracks-nothing', start, checkout: true })
      expect(await mergedInto('tracks-nothing')).toMatchObject({ upstream: null, ahead: 0, behind: 0 })
      await source.createBranch(repoId, { name: 'upstream-deleted', start, checkout: true })
      await subject.deleteUpstreamOf('upstream-deleted')
      expect(await mergedInto('upstream-deleted')).toMatchObject({ upstream: { gone: true }, ahead: 0, behind: 0 })
    })

    it('says where files whose folder was moved will go, and merges them', async () => {
      const subject = await createMergeSubject()
      const { source, repoId, clean } = subject
      expect((await source.previewMerge(repoId, clean)).unsurePlaces).toEqual([])
      const { branch, places } = await subject.movedFolders()
      expect(places.map((place) => place.goesTo === null).sort(), 'one that follows its folder and one that stays').toEqual([false, true])
      const preview = await source.previewMerge(repoId, branch)
      expect(preview).toMatchObject({ outcome: 'merge-commit', conflicts: [], unresolvable: [] })
      expect(preview.unsurePlaces).toHaveLength(places.length)
      expect(preview.unsurePlaces).toEqual(expect.arrayContaining(places))
      await source.merge(repoId, preview, [])
      expect(await tipOf(subject, preview.into)).not.toBe(preview.ours)
    })

    it('fast-forwards to a branch that is simply ahead', async () => {
      const subject = await createMergeSubject()
      const { source, repoId } = subject
      const branch = await subject.fastForward()
      const preview = await source.previewMerge(repoId, branch)
      expect(preview).toMatchObject({ outcome: 'fast-forward', conflicts: [] })
      expect((await source.merge(repoId, preview, [])).message).toContain('forward')
      expect(await tipOf(subject, preview.into)).toBe(preview.theirs)
    })

    it('has nothing to do for a branch it already contains, and refuses to merge it', async () => {
      const { source, repoId, upToDate } = await createMergeSubject()
      const preview = await source.previewMerge(repoId, upToDate)
      expect(preview).toMatchObject({ outcome: 'up-to-date', commits: 0 })
      await expect(source.merge(repoId, preview, [])).rejects.toThrow(/already has every commit/)
    })

    it('refuses, changing nothing, a merge without a resolution for every conflict', async () => {
      const subject = await createMergeSubject()
      const { source, repoId, conflicting } = subject
      const preview = await source.previewMerge(repoId, conflicting)
      await expect(source.merge(repoId, preview, [])).rejects.toThrow(/conflicts to resolve/)
      await expect(
        source.merge(repoId, preview, [...preview.conflicts.map((path) => ({ path, text: 'x\n' })), { path: 'not-conflicted', text: 'x\n' }]),
      ).rejects.toThrow(/Not a conflicted file/)
      expect(await tipOf(subject, preview.into)).toBe(preview.ours)
    })

    it('refuses a merge whose branches have moved since the preview', async () => {
      const { source, repoId, conflicting, clean } = await createMergeSubject()
      const preview = await source.previewMerge(repoId, conflicting)
      await source.merge(repoId, await source.previewMerge(repoId, clean), [])
      await expect(source.getMergeConflicts(repoId, preview)).rejects.toThrow(/moved since/)
      await expect(source.merge(repoId, preview, preview.conflicts.map((path) => ({ path, text: 'x\n' })))).rejects.toThrow(/moved since/)
    })

    it('refuses a merge previewed for a different checked-out branch', async () => {
      const { source, repoId, conflicting } = await createMergeSubject()
      const preview = await source.previewMerge(repoId, conflicting)
      const request = { ...preview, into: 'some-other-branch' }
      await expect(source.getMergeConflicts(repoId, request)).rejects.toThrow(/moved since/)
      await expect(source.merge(repoId, request, preview.conflicts.map((path) => ({ path, text: 'x\n' })))).rejects.toThrow(/moved since/)
    })

    it('refuses the checked-out branch, a branch it doesn’t have, and a repository it doesn’t know', async () => {
      const subject = await createMergeSubject()
      const { source, repoId } = subject
      await expect(source.previewMerge(repoId, await checkedOut(subject))).rejects.toThrow(/the branch you’re on/)
      await expect(source.previewMerge(repoId, '--no-such-branch')).rejects.toThrow('Unknown branch')
      await expect(source.previewMerge('no-such-repo', 'main')).rejects.toThrow('Unknown repository')
    })
  })
}

function describeCloneRules(name: string, createCloneSubject: () => Promise<CloneSubject>): void {
  describe(`${name} follows the GitDataSource contract for clone`, () => {
    const listedNames = async (source: GitDataSource) => (await source.listRepositories()).map((repo) => repo.name)

    it('clones into a new folder in the chosen one, reporting progress, and lists the clone', async () => {
      const { source, url } = await createCloneSubject()
      const folder = await source.chooseCloneFolder()
      expect(folder).toBeTruthy()
      const heard: CloneProgress[] = []
      const { repository, message } = await source.cloneRepository({ url, name: 'cloned' }, (progress) => heard.push(progress))
      expect(message).toBe(`Cloned cloned, in ${repository!.path}`)
      expect(repository).toMatchObject({ name: 'cloned', currentBranch: 'main', changedFileCount: 0, problem: null })
      // A clone brings everything, but git records no fetch.
      expect(repository!.lastFetch).toBeNull()
      expect(repository!.sync).toEqual({ tracking: { kind: 'usual', upstream: 'origin/main' }, ahead: 0, behind: 0 })
      // The sample data is a Windows machine's; real git uses the platform's separator.
      const slashed = (path: string) => path.replaceAll('\\', '/').toLowerCase()
      expect(slashed(repository!.path)).toBe(slashed(`${folder}/cloned`))
      expect(await listedNames(source)).toContain('cloned')
      expect((await source.getHistory(repository!.id, 5)).commits.length).toBeGreaterThan(0)
      expect(heard.length).toBeGreaterThan(0)
      for (const progress of heard) expect(progress.percent).toBeGreaterThanOrEqual(0)
    })

    it('refuses to clone before a folder is chosen', async () => {
      const { source, url } = await createCloneSubject()
      await expect(source.cloneRepository({ url, name: 'cloned' })).rejects.toThrow('Choose a folder to clone into first')
    })

    it('refuses, before git runs, a URL or name it mustn’t use, or a folder that isn’t empty', async () => {
      const { source, url, takenName } = await createCloneSubject()
      await source.chooseCloneFolder()
      const before = await listedNames(source)
      await expect(source.cloneRepository({ url: '--upload-pack=calc.exe', name: 'x' })).rejects.toThrow('isn’t a repository URL')
      await expect(source.cloneRepository({ url: '-x@host:repo.git', name: 'x' })).rejects.toThrow('isn’t a repository URL')
      await expect(source.cloneRepository({ url: 'ext::sh -c calc', name: 'x' })).rejects.toThrow('isn’t a repository URL')
      await expect(source.cloneRepository({ url, name: '..' })).rejects.toThrow('can’t be a folder name')
      await expect(source.cloneRepository({ url, name: 'a\\b' })).rejects.toThrow('can’t be a folder name')
      await expect(source.cloneRepository({ url, name: takenName })).rejects.toThrow('already exists and isn’t empty')
      expect(await listedNames(source)).toEqual(before)
    })

    it('does nothing when asked to cancel with no clone running', async () => {
      const { source } = await createCloneSubject()
      await expect(source.cancelClone()).resolves.toBeUndefined()
    })
  })
}

function describeFindingRepositoriesRules(name: string, createSubject: () => Promise<FolderSearchSubject>): void {
  describe(`${name} follows the GitDataSource contract for adding a folder of repositories`, () => {
    const listedPaths = async (source: GitDataSource) => (await source.listRepositories()).map((repo) => repo.path)

    /** Has a folder picked and searched to the end, with the list read before, as the app has by then. */
    async function searched(source: GitDataSource) {
      await source.listRepositories()
      const { folderToSearch } = await source.addRepository()
      const found: FoundRepository[] = []
      const result = await source.findRepositories((some) => found.push(...some))
      return { folder: folderToSearch!, found, result, unlisted: found.filter((repo) => !repo.listed) }
    }

    it('adds nothing for a folder in no repository, and answers the folder to search', async () => {
      const { source } = await createSubject()
      const before = await listedPaths(source)
      expect(await source.addRepository()).toEqual({ repository: null, listed: [], message: '', folderToSearch: expect.any(String) })
      expect(await listedPaths(source)).toEqual(before)
    })

    it('finds the repositories at any depth, and says which are listed, which are worktrees and where each is', async () => {
      const { source } = await createSubject()
      const { folder, found, result } = await searched(source)
      expect(result).toEqual({ unreadable: 0 })
      const listed = await listedPaths(source)
      const slashed = (path: string) => path.replaceAll('\\', '/')
      for (const repo of found) {
        expect(repo.listed, repo.path).toBe(listed.includes(repo.path))
        expect(slashed(repo.path)).toBe(slashed([folder, repo.inside, repo.name].filter(Boolean).join('/')))
      }
      expect(found.some((repo) => repo.listed)).toBe(true)
      expect(found.some((repo) => repo.inside !== '')).toBe(true)
      const worktrees = found.filter((repo) => repo.worktreeOf !== null)
      expect(worktrees.some((repo) => !repo.listed)).toBe(true)
      for (const { name: worktree, worktreeOf } of worktrees) expect(found.map((repo) => repo.name), worktree).toContain(worktreeOf)
      expect(new Set(found.map((repo) => repo.id)).size).toBe(found.length)
    })

    it('adds those asked for, in that order, and can open them', async () => {
      const { source } = await createSubject()
      const { unlisted } = await searched(source)
      const before = await listedPaths(source)
      const added = await source.addFoundRepositories(unlisted.map((repo) => repo.id))
      expect(added.map(({ name, path, problem }) => ({ name, path, problem }))).toEqual(
        unlisted.map(({ name, path }) => ({ name, path, problem: null })),
      )
      expect(await listedPaths(source)).toEqual([...before, ...unlisted.map((repo) => repo.path)])
      for (const repo of added) expect((await source.getHistory(repo.id, 5)).commits.length, repo.name).toBeGreaterThan(0)
    })

    it('finds what it added as listed the next time, and adding it again lists it once', async () => {
      const { source } = await createSubject()
      const { unlisted } = await searched(source)
      const added = await source.addFoundRepositories([unlisted[0]!.id])
      const { found } = await searched(source)
      const again = found.find((repo) => repo.path === added[0]!.path)!
      expect(again.listed).toBe(true)
      const listed = await listedPaths(source)
      expect(await source.addFoundRepositories([again.id])).toEqual(added)
      expect(await listedPaths(source)).toEqual(listed)
    })

    it('adds the repository of a worktree found, and answers both once, however many of them are asked for', async () => {
      const { source } = await createSubject()
      const { unlisted } = await searched(source)
      const before = await listedPaths(source)
      const worktree = unlisted.find((repo) => repo.worktreeOf !== null)!
      const main = unlisted.find((repo) => repo.name === worktree.worktreeOf)!
      const added = await source.addFoundRepositories([worktree.id, main.id])
      expect(added.map(({ path }) => path)).toEqual([main.path, worktree.path])
      expect(added.map(({ worktreeOf }) => worktreeOf)).toEqual([null, added[0]!.id])
      expect(await listedPaths(source)).toEqual([...before, main.path, worktree.path])
    })

    it('refuses an id the latest search didn’t give, and adds none of the others', async () => {
      const { source } = await createSubject()
      const { unlisted } = await searched(source)
      const before = await listedPaths(source)
      await expect(source.addFoundRepositories([unlisted[0]!.id, 'found-elsewhere'])).rejects.toThrow(NOT_FOUND_BY_SEARCH)
      await searched(source)
      await expect(source.addFoundRepositories([unlisted[0]!.id])).rejects.toThrow(NOT_FOUND_BY_SEARCH)
      expect(await listedPaths(source)).toEqual(before)
    })

    it('searches nothing before a folder is chosen', async () => {
      const { source } = await createSubject()
      await expect(source.findRepositories(() => {})).rejects.toThrow(NO_FOLDER_CHOSEN)
    })

    it('stops when asked to, and hears no more', async () => {
      const { source } = await createSubject()
      await source.addRepository()
      const found: FoundRepository[] = []
      const search = source.findRepositories((some) => found.push(...some))
      await source.stopFinding()
      await search
      expect(found).toEqual([])
    })

    it('does nothing when asked to stop with no search running', async () => {
      const { source } = await createSubject()
      await expect(source.stopFinding()).resolves.toBeUndefined()
    })
  })
}

function describeWorktreesRules(name: string, createSubject: () => Promise<WorktreesSubject>): void {
  describe(`${name} follows the GitDataSource contract for worktrees`, () => {
    const rowNamed = async ({ source }: WorktreesSubject, wanted: string) =>
      (await source.listRepositories()).find((repo) => repo.name === wanted)
    const local = (branch: string) => ({ kind: 'local', name: branch }) as const
    const localNames = async ({ source }: WorktreesSubject, id: string) => (await source.getBranches(id)).local.map((branch) => branch.name)

    it('lists them right after their repository, each by its own name and branch', async () => {
      const subject = await createSubject()
      const { source, repoId, worktree } = subject
      const rows = await source.listRepositories()
      const at = rows.findIndex((repo) => repo.id === repoId)
      const ofRepository = rows.filter((repo) => repo.worktreeOf === repoId)
      expect(rows[at]!.worktreeOf).toBeNull()
      expect(rows.slice(at + 1, at + 1 + ofRepository.length)).toEqual(ofRepository)
      expect(ofRepository.map((repo) => repo.name)).toEqual(expect.arrayContaining([worktree.name, subject.missing.name]))
      expect(await rowNamed(subject, worktree.name)).toMatchObject({ worktreeOf: repoId, currentBranch: worktree.branch, problem: null })
    })

    it('gives them the same ids each time', async () => {
      const { source } = await createSubject()
      const ids = async () => (await source.listRepositories()).map((repo) => repo.id)
      expect(await ids()).toEqual(await ids())
    })

    it('says when a worktree’s folder has gone, and refuses what is asked of it', async () => {
      const subject = await createSubject()
      const { source, repoId } = subject
      const missing = (await rowNamed(subject, subject.missing.name))!
      expect(missing).toMatchObject({ worktreeOf: repoId, problem: FOLDER_NOT_FOUND, currentBranch: null, changedFileCount: 0, stashCount: 0, sync: null })
      const refusal = `${FOLDER_NOT_FOUND}: ${missing.path}`
      await expect(source.getBranches(missing.id)).rejects.toThrow(refusal)
      await expect(source.getWorkingTreeFiles(missing.id)).rejects.toThrow(refusal)
      await expect(source.checkout(missing.id, { local: subject.missing.branch })).rejects.toThrow(refusal)
    })

    it('follows one added or removed outside the app at the next listing', async () => {
      const subject = await createSubject()
      const { source, repoId } = subject
      expect(await rowNamed(subject, 'added-outside')).toBeUndefined()
      await subject.addOutside('added-outside')
      const added = (await rowNamed(subject, 'added-outside'))!
      expect(added).toMatchObject({ worktreeOf: repoId, problem: null })
      expect(await localNames(subject, added.id)).toContain(added.currentBranch)
      await subject.removeOutside('added-outside')
      expect(await rowNamed(subject, 'added-outside')).toBeUndefined()
      await expect(source.getBranches(added.id)).rejects.toThrow('Unknown repository')
    })

    it('says which other folder has a branch checked out, and refuses to check it out or delete it', async () => {
      const subject = await createSubject()
      const { source, repoId, worktree, missing } = subject
      const { local: before } = await source.getBranches(repoId)
      const own = (await source.listRepositories()).find((repo) => repo.id === repoId)!
      for (const { name: folder, branch } of [worktree, missing]) {
        const { path } = (await rowNamed(subject, folder))!
        const held = before.find((candidate) => candidate.name === branch)!
        expect(held.checkedOutIn, branch).toBe(path)
        await expect(source.checkout(repoId, { local: branch })).rejects.toThrow(checkoutHeldRefusal(branch, path))
        await expect(source.checkout(repoId, { local: branch }, { stash: 'carry' })).rejects.toThrow(checkoutHeldRefusal(branch, path))
        await expect(source.previewDelete(repoId, local(branch))).rejects.toThrow(deleteHeldRefusal(branch, path))
        await expect(source.deleteBranch(repoId, { branch: local(branch), tipHash: held.tipHash })).rejects.toThrow(deleteHeldRefusal(branch, path))
      }
      expect((await source.getBranches(repoId)).local).toEqual(before)
      expect(await source.getStashes(repoId)).toEqual([])
      // Only another folder's hold is said: not the repository's own of its branch, but that one in the worktree.
      expect(before.find((branch) => branch.name === own.currentBranch)).not.toHaveProperty('checkedOutIn')
      const fromWorktree = (await source.getBranches((await rowNamed(subject, worktree.name))!.id)).local
      expect(fromWorktree.find((branch) => branch.name === own.currentBranch)!.checkedOutIn).toBe(own.path)
      expect(fromWorktree.find((branch) => branch.name === worktree.branch)).not.toHaveProperty('checkedOutIn')
    })

    it('lets go of a branch once its worktree has checked out another', async () => {
      const subject = await createSubject()
      const { source, repoId, worktree } = subject
      const { id } = (await rowNamed(subject, worktree.name))!
      await source.createBranch(id, { name: 'moved-on', start: local(worktree.branch), checkout: true })
      expect(await rowNamed(subject, worktree.name)).toMatchObject({ currentBranch: 'moved-on' })
      const { branch, tipHash } = await source.previewDelete(repoId, local(worktree.branch))
      await source.deleteBranch(repoId, { branch, tipHash })
      expect(await localNames(subject, id)).not.toContain(worktree.branch)
    })

    it('shares stashes and branches between a repository and its worktrees, but not uncommitted changes', async () => {
      const subject = await createSubject()
      const { source, repoId, worktree } = subject
      const { id } = (await rowNamed(subject, worktree.name))!
      const changesBefore = await source.getWorkingTreeFiles(id)
      expect(await source.getStashes(id)).toEqual([])
      await source.createStash(repoId, { message: 'From the repository', includeUntracked: true })
      expect(await source.getStashes(id)).toEqual(await source.getStashes(repoId))
      expect(await source.getStashes(id)).toMatchObject([{ message: 'From the repository' }])
      expect(await source.getWorkingTreeFiles(repoId)).toEqual([])
      expect(await source.getWorkingTreeFiles(id)).toEqual(changesBefore)

      await source.createBranch(id, { name: 'from-worktree', start: local(worktree.branch), checkout: false })
      await source.createBranch(repoId, { name: 'from-repository', start: local(worktree.branch), checkout: false })
      expect(await localNames(subject, repoId)).toContain('from-worktree')
      expect(await localNames(subject, id)).toContain('from-repository')
    })

    it('takes them off the list with their repository, never one by itself', async () => {
      const subject = await createSubject()
      const { source, repoId } = subject
      const before = await source.listRepositories()
      const worktrees = before.filter((repo) => repo.worktreeOf === repoId)
      expect(worktrees.length).toBeGreaterThan(0)
      for (const { id } of worktrees) await expect(source.removeRepository(id)).rejects.toThrow(WORKTREE_STAYS_LISTED)
      expect(await source.listRepositories()).toEqual(before)

      await source.removeRepository(repoId)
      expect(await source.listRepositories()).toEqual(before.filter((repo) => repo.id !== repoId && repo.worktreeOf !== repoId))
      for (const { id } of worktrees) await expect(source.getBranches(id)).rejects.toThrow('Unknown repository')
    })
  })
}

function describeChangesInTheWayRules(name: string, createSubject: (what: InTheWay) => Promise<InTheWaySubject>): void {
  /** The two things that would overwrite uncommitted changes: each one's call, and what it says once done. */
  const moves = [
    {
      move: 'switch',
      done: ({ other }: InTheWaySubject) => `Switched to ${other}`,
      attempt: async ({ source, repoId, other }: InTheWaySubject, stash?: StashMode) => {
        const result = await source.checkout(repoId, { local: other }, stash && { stash })
        if (result.kind === 'blocked') {
          const { changed, untracked, onReturn } = result
          return { blocked: { changed, untracked, onReturn } }
        }
        if (result.kind === 'confirm') throw new Error('Nothing is left behind by this switch')
        return { message: result.message, stashKept: result.stashKept, toResolve: result.toResolve }
      },
    },
    {
      move: 'pull',
      done: ({ branch }: InTheWaySubject) => `Pulled 1 commit from origin/${branch}`,
      attempt: ({ source, repoId, branch }: InTheWaySubject, stash?: StashMode) => source.pull(repoId, branch, stash && { stash }),
    },
  ]

  describe.each(moves)(`${name} follows the GitDataSource contract for uncommitted changes in the way of a $move`, ({ done, attempt }) => {
    /** Where the repository is: the branch checked out, how far behind it is, its changes and its stashes. */
    const stateOf = async ({ source, repoId, branch }: InTheWaySubject) => ({
      current: (await source.listRepositories()).find((repo) => repo.id === repoId)!.currentBranch,
      behind: (await source.getBranches(repoId)).local.find((candidate) => candidate.name === branch)!.behind,
      changes: await source.getWorkingTreeFiles(repoId),
      stashes: (await source.getStashes(repoId)).length,
    })

    it('names the files in the way, those git doesn’t know apart, changing nothing', async () => {
      const expected = {
        edit: ({ file }: InTheWaySubject) => ({ changed: [file], untracked: [] }),
        untrackedFile: ({ file }: InTheWaySubject) => ({ changed: [], untracked: [file] }),
        editAndUntrackedFile: ({ file, newFile }: InTheWaySubject) => ({ changed: [file], untracked: [newFile] }),
      }
      for (const what of ['edit', 'untrackedFile', 'editAndUntrackedFile'] as const) {
        const subject = await createSubject(what)
        const before = await stateOf(subject)
        expect(await attempt(subject), what).toMatchObject({ blocked: { ...expected[what](subject), onReturn: NOTHING_IN_QUESTION } })
        expect(await stateOf(subject)).toEqual(before)
      }
    })

    it('says beforehand which files the changes would conflict in on the way back, changing nothing', async () => {
      const subject = await createSubject('conflictingEdit')
      const before = await stateOf(subject)
      expect(await attempt(subject)).toMatchObject({
        blocked: { changed: [subject.file], untracked: [], onReturn: { ...NOTHING_IN_QUESTION, conflicts: [subject.file] } },
      })
      expect(await stateOf(subject)).toEqual(before)
    })

    it('goes ahead and leaves the changes in a stash when asked to', async () => {
      const subject = await createSubject('edit')
      const before = await stateOf(subject)
      const { message, stashKept } = (await attempt(subject, 'keep')) as OperationResult
      expect(message).toBe(`${done(subject)}; your changes were left in a stash`)
      // What was asked for: nothing to warn about.
      expect(stashKept).toBeUndefined()
      const after = await stateOf(subject)
      expect([after.current, after.behind]).not.toEqual([before.current, before.behind])
      expect(after).toMatchObject({ changes: [], stashes: 1 })
    })

    it('goes ahead and brings the changes back', async () => {
      const subject = await createSubject('edit')
      const before = await stateOf(subject)
      const { message, stashKept } = (await attempt(subject, 'carry')) as OperationResult
      expect(message).toBe(`${done(subject)} and brought your stashed changes back`)
      expect(stashKept).toBeUndefined()
      expect(await stateOf(subject)).toMatchObject({ changes: before.changes, stashes: 0 })
    })

    it('goes ahead and leaves the changes stashed, and no file conflicted, when they would conflict on the way back, naming the stash to resolve and its preview', async () => {
      const subject = await createSubject('conflictingEdit')
      const result = (await attempt(subject, 'carry')) as OperationResult
      const [stash] = (await subject.source.getStashes(subject.repoId)) as [StashEntry]
      // The preview that found the conflicts, so that resolving them needn't ask for it again.
      const preview = await subject.source.previewStash(subject.repoId, { index: stash.index, hash: stash.hash })
      expect(preview.conflicts).toEqual([subject.file])
      expect(result).toEqual({
        message: `${done(subject)}, but your changes are still in a stash: bringing them back would conflict in ${subject.file}`,
        stashKept: true,
        toResolve: { stash, preview },
      })
      expect(await stateOf(subject)).toMatchObject({ changes: [], stashes: 1 })
    })

    it('goes ahead and keeps the stash when an untracked file can’t come back, rather than say it failed', async () => {
      for (const [what, file] of [['untrackedFile', 'file'], ['editAndUntrackedFile', 'newFile']] as const) {
        const subject = await createSubject(what)
        const result = (await attempt(subject, 'carry')) as OperationResult
        expect(result).toMatchObject({
          message: `${done(subject)}, but your changes are still in a stash: bringing them back would overwrite ${subject[file]}`,
          stashKept: true,
        })
        expect(result.toResolve).toBeUndefined()
        expect(await stateOf(subject)).toMatchObject({ changes: [], stashes: 1 })
      }
    })
  })
}

function describeResolvingStashRules(name: string, createSubject: (what: InTheWay) => Promise<InTheWaySubject>): void {
  describe(`${name} follows the GitDataSource contract for resolving a stash’s conflicts`, () => {
    /** A stash whose only change clashes with the branch now checked out, and a preview of bringing it back. */
    async function clashing() {
      const subject = await createSubject('conflictingEdit')
      const { source, repoId, other, file } = subject
      await source.checkout(repoId, { local: other }, { stash: 'keep' })
      const [{ index, hash, message }] = (await source.getStashes(repoId)) as [StashEntry]
      const stash = { index, hash }
      const preview = await source.previewStash(repoId, stash)
      const [versions] = (await source.getStashConflicts(repoId, stash, preview.onto)) as [ConflictFile]
      const stateOf = async () => ({
        changes: (await source.getWorkingTreeFiles(repoId)).map(({ path, staged }) => ({ path, staged })),
        stashes: (await source.getStashes(repoId)).length,
        commit: (await source.getHistory(repoId, 1)).commits[0]!.hash,
      })
      return { source, repoId, file, stash, message, preview, versions, stateOf }
    }

    it('says what bringing one back comes to, and gives the versions that clash, changing nothing', async () => {
      const { source, repoId, file, stash, preview, versions, stateOf } = await clashing()
      expect(preview).toEqual({
        ...NOTHING_IN_QUESTION,
        conflicts: [file],
        onto: expect.stringMatching(/^[0-9a-f]{7,64}$/),
        blockedBy: { changed: [], untracked: [] },
      })
      expect(versions.path).toBe(file)
      expect(new Set([versions.base, versions.ours, versions.theirs]).size).toBe(3)
      expect(await stateOf()).toMatchObject({ changes: [], stashes: 1 })
      // Nothing has changed, so it is worked out the same again.
      expect(await source.previewStash(repoId, stash)).toEqual(preview)
    })

    it.each(['apply', 'pop'] as const)('brings it back (%s) uncommitted and not staged, with the text chosen, and no commit', async (how) => {
      const { source, repoId, file, stash, message, preview, versions, stateOf } = await clashing()
      const before = await stateOf()
      const resolved = { onto: preview.onto, files: [{ path: file, text: `settled\n${versions.ours}` }] }
      const result = how === 'pop' ? await source.popStash(repoId, stash, resolved) : await source.applyStash(repoId, stash, resolved)
      expect(result.message).toBe((how === 'pop' ? stashPoppedMessage : stashAppliedMessage)({ index: 0, message }))
      expect(await stateOf()).toEqual({ ...before, changes: [{ path: file, staged: 'none' }], stashes: how === 'pop' ? 0 : 1 })
      const diff = await source.getWorkingTreeDiff(repoId, file, 'unstaged')
      if (diff.kind !== 'hunks') throw new Error(`${file} has no lines to show`)
      expect(diff.hunks.flatMap((hunk) => hunk.lines).filter((line) => !line.startsWith(' '))).toEqual(['+settled'])
    })

    it('leaves nothing uncommitted when every file is kept as it is now', async () => {
      const { source, repoId, file, stash, preview, versions, stateOf } = await clashing()
      await source.popStash(repoId, stash, { onto: preview.onto, files: [{ path: file, text: versions.ours }] })
      expect(await stateOf()).toMatchObject({ changes: [], stashes: 0 })
    })

    it('refuses, changing nothing, when a file has no text, when one didn’t clash, and when the files have changed since', async () => {
      const { source, repoId, file, stash, preview, stateOf } = await clashing()
      const before = await stateOf()
      const mine = { path: file, text: 'settled\n' }
      const pop = (onto: string, files: MergeResolution[]) => source.popStash(repoId, stash, { onto, files })
      await expect(source.popStash(repoId, stash)).rejects.toThrow(stashWouldConflict({ index: 0 }, [file]))
      await expect(pop(preview.onto, [])).rejects.toThrow(`${file} still has conflicts to resolve`)
      await expect(pop(preview.onto, [mine, { path: 'no/such.txt', text: '' }])).rejects.toThrow('Not a conflicted file: no/such.txt')
      const other = 'a'.repeat(40)
      await expect(pop(other, [mine])).rejects.toThrow(STASH_MOVED_SINCE)
      await expect(source.getStashConflicts(repoId, stash, other)).rejects.toThrow(STASH_MOVED_SINCE)
      expect(await stateOf()).toEqual(before)
    })

    it('refuses to give the versions once something stands where the stash’s changes go, in the words bringing it back uses', async () => {
      const { source, repoId, file, stash, preview, versions } = await clashing()
      // An edit to a file the stash changes, not staged: the files it was worked out against are the same.
      await source.applyStash(repoId, stash, { onto: preview.onto, files: [{ path: file, text: `edited\n${versions.ours}` }] })
      const now = await source.previewStash(repoId, stash)
      expect(now.onto).toBe(preview.onto)
      const refusal = stashRefusal(stash, now)
      expect(refusal).toContain(file)
      await expect(source.getStashConflicts(repoId, stash, preview.onto)).rejects.toThrow(refusal!)
    })

    it('has nothing to resolve in a stash that fits', async () => {
      const { source, repoId } = await createSubject('edit')
      await source.createStash(repoId, { message: '', includeUntracked: false })
      const [{ index, hash }] = (await source.getStashes(repoId)) as [StashEntry]
      const preview = await source.previewStash(repoId, { index, hash })
      expect(preview).toMatchObject({ conflicts: [], unresolvable: [], unsurePlaces: [] })
      expect(await source.getStashConflicts(repoId, { index, hash }, preview.onto)).toEqual([])
    })

    it('refuses a stash that isn’t there, and an unknown repository', async () => {
      const { source, repoId, preview } = await clashing()
      const gone = { index: 0, hash: '0'.repeat(40) }
      await expect(source.previewStash(repoId, gone)).rejects.toThrow(STASH_LIST_CHANGED)
      await expect(source.getStashConflicts(repoId, gone, preview.onto)).rejects.toThrow(STASH_LIST_CHANGED)
      await expect(source.previewStash('no-such-repo', gone)).rejects.toThrow('Unknown repository')
      await expect(source.getStashConflicts('no-such-repo', gone, preview.onto)).rejects.toThrow('Unknown repository')
    })
  })
}

function describeCheckoutRules(name: string, createCheckoutSubject: () => Promise<CheckoutSubject>): void {
  describe(`${name} follows the GitDataSource contract for checkout`, () => {
    const currentBranchOf = async ({ source, repoId }: CheckoutSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!.currentBranch

    it('switches to a local branch', async () => {
      const subject = await createCheckoutSubject()
      const result = await subject.source.checkout(subject.repoId, { local: subject.otherLocal })
      expect(result).toMatchObject({ kind: 'switched', branch: subject.otherLocal })
      if (result.kind === 'switched') expect(result.message).toMatch(new RegExp(`^Switched to ${subject.otherLocal}\\b`))
      expect(await currentBranchOf(subject)).toBe(subject.otherLocal)
    })

    it('checks out a remote branch as a new local branch level with it', async () => {
      const subject = await createCheckoutSubject()
      const localName = subject.remoteOnly.slice('origin/'.length)
      const result = await subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })
      expect(result).toMatchObject({ kind: 'switched', branch: localName })
      expect(await currentBranchOf(subject)).toBe(localName)
      const { local, remote } = await subject.source.getBranches(subject.repoId)
      const tip = remote.find((branch) => branch.name === subject.remoteOnly)!.tipHash
      expect(local.find((branch) => branch.name === localName)).toEqual({
        name: localName,
        ahead: 0,
        behind: 0,
        tipHash: tip,
        upstream: { name: subject.remoteOnly, kind: 'remote', gone: false },
      })
    })

    it('rejects a branch the repository doesn’t have, or that looks like an option, and changes nothing', async () => {
      const subject = await createCheckoutSubject()
      const before = await currentBranchOf(subject)
      for (const target of [{ local: 'no-such-branch' }, { local: '-f' }, { local: '--orphan=x' }, { remote: 'origin/no-such' }, { remote: '-f' }]) {
        await expect(subject.source.checkout(subject.repoId, target), JSON.stringify(target)).rejects.toThrow()
      }
      await expect(subject.source.checkout('no-such-repository', { local: subject.otherLocal })).rejects.toThrow()
      expect(await currentBranchOf(subject)).toBe(before)
    })

    it('rejects a remote branch that already has a local branch of its name', async () => {
      const subject = await createCheckoutSubject()
      await subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })
      await subject.source.checkout(subject.repoId, { local: subject.otherLocal })
      const localName = subject.remoteOnly.slice('origin/'.length)
      await expect(subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })).rejects.toThrow(
        `A local branch ${localName} already exists`,
      )
      expect(await currentBranchOf(subject)).toBe(subject.otherLocal)
    })
  })
}

function describeCreatingBranchRules(name: string, createCheckoutSubject: () => Promise<CheckoutSubject>): void {
  describe(`${name} follows the GitDataSource contract for creating a branch`, () => {
    const currentBranchOf = async ({ source, repoId }: CheckoutSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!.currentBranch
    const branchesOf = ({ source, repoId }: CheckoutSubject) => source.getBranches(repoId)

    it('creates a branch at another branch’s tip, tracking nothing, and stays where it was', async () => {
      const subject = await createCheckoutSubject()
      const before = await currentBranchOf(subject)
      const result = await subject.source.createBranch(subject.repoId, {
        name: 'topic',
        start: { kind: 'local', name: subject.otherLocal },
        checkout: false,
      })
      expect(result.message).toBe(`Created topic from ${subject.otherLocal}`)
      expect(await currentBranchOf(subject)).toBe(before)
      const { local } = await branchesOf(subject)
      const tip = local.find((branch) => branch.name === subject.otherLocal)!.tipHash
      expect(local.find((branch) => branch.name === 'topic')).toEqual({ name: 'topic', ahead: 0, behind: 0, tipHash: tip, upstream: null })
    })

    it('creates a branch at a remote branch’s tip', async () => {
      const subject = await createCheckoutSubject()
      await subject.source.createBranch(subject.repoId, { name: 'topic', start: { kind: 'remote', name: subject.remoteOnly }, checkout: false })
      const { local, remote } = await branchesOf(subject)
      const tip = remote.find((branch) => branch.name === subject.remoteOnly)!.tipHash
      expect(local.find((branch) => branch.name === 'topic')?.tipHash).toBe(tip)
    })

    it('creates a branch at an older commit and switches to it, labelling the commit', async () => {
      const subject = await createCheckoutSubject()
      const { commits } = await subject.source.getHistory(subject.repoId, WHOLE_HISTORY)
      const older = commits[commits.length - 1]!
      const result = await subject.source.createBranch(subject.repoId, {
        name: 'from-the-start',
        start: { kind: 'commit', hash: older.hash },
        checkout: true,
      })
      expect(result.message).toMatch(new RegExp(`^Switched to a new branch from-the-start, from ${older.hash.slice(0, 7)}\\b`))
      expect(await currentBranchOf(subject)).toBe('from-the-start')
      expect((await branchesOf(subject)).local.find((branch) => branch.name === 'from-the-start')?.tipHash).toBe(older.hash)
      const labelled = (await subject.source.getHistory(subject.repoId, WHOLE_HISTORY)).commits.find((c) => c.hash === older.hash)
      expect(labelled?.refs).toContain('from-the-start')
    })

    it('refuses, creating nothing, a name it mustn’t use, a start it doesn’t have, and a repository it doesn’t know', async () => {
      const subject = await createCheckoutSubject()
      const before = await branchesOf(subject)
      const remoteTwin = subject.remoteOnly.slice('origin/'.length)
      const fromOther = { kind: 'local', name: subject.otherLocal } as const
      for (const [name, start, refusal] of [
        [subject.otherLocal, fromOther, `A local branch ${subject.otherLocal} already exists`],
        [subject.otherLocal.toUpperCase(), fromOther, `A local branch ${subject.otherLocal} already exists`],
        [remoteTwin, fromOther, `${subject.remoteOnly} already exists`],
        [subject.remoteOnly, fromOther, `${subject.remoteOnly} is a remote branch`],
        ['-f', fromOther, 'can’t be a branch name'],
        ['--orphan=x', fromOther, 'can’t be a branch name'],
        ['two words', fromOther, 'can’t be a branch name'],
        ['', fromOther, 'Enter a name for the branch'],
        ['topic', { kind: 'local', name: 'no-such-branch' }, 'Unknown branch: no-such-branch'],
        ['topic', { kind: 'local', name: subject.remoteOnly }, `Unknown branch: ${subject.remoteOnly}`],
        ['topic', { kind: 'remote', name: subject.otherLocal }, `Unknown branch: ${subject.otherLocal}`],
        ['topic', { kind: 'commit', hash: '0000000000000000000000000000000000000000' }, 'Unknown commit'],
        ['topic', { kind: 'commit', hash: '--all' }, 'commit'],
      ] as const) {
        await expect(
          subject.source.createBranch(subject.repoId, { name, start, checkout: true }),
          JSON.stringify([name, start]),
        ).rejects.toThrow(refusal)
      }
      await expect(subject.source.createBranch('no-such-repository', { name: 'topic', start: fromOther, checkout: false })).rejects.toThrow()
      expect(await branchesOf(subject)).toEqual(before)
    })
  })
}

function describeDeletingBranchRules(name: string, createCheckoutSubject: () => Promise<CheckoutSubject>): void {
  describe(`${name} follows the GitDataSource contract for deleting a branch`, () => {
    const currentBranchOf = async ({ source, repoId }: CheckoutSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!.currentBranch!
    const branchesOf = ({ source, repoId }: CheckoutSubject) => source.getBranches(repoId)
    const tipOf = (branches: { name: string; tipHash: string }[], branch: string) =>
      branches.find((candidate) => candidate.name === branch)!.tipHash

    it('previews a local branch, changing nothing', async () => {
      const subject = await createCheckoutSubject()
      const before = await branchesOf(subject)
      const branch = { kind: 'local', name: subject.otherLocal } as const
      const preview = await subject.source.previewDelete(subject.repoId, branch)
      // Its remote twin has every one of its commits.
      expect(preview).toEqual({ branch, tipHash: tipOf(before.local, subject.otherLocal), commitsLost: 0, localCopy: null })
      expect(await branchesOf(subject)).toEqual(before)
    })

    it('deletes a local branch, naming its tip, and leaves its remote branch alone', async () => {
      const subject = await createCheckoutSubject()
      const before = await branchesOf(subject)
      const { branch, tipHash } = await subject.source.previewDelete(subject.repoId, { kind: 'local', name: subject.otherLocal })
      const { message } = await subject.source.deleteBranch(subject.repoId, { branch, tipHash })
      expect(message).toBe(`Deleted ${subject.otherLocal} (was ${tipHash.slice(0, 7)})`)
      const after = await branchesOf(subject)
      expect(after.local).toEqual(before.local.filter((candidate) => candidate.name !== subject.otherLocal))
      expect(after.remote).toEqual(before.remote)
      const { commits } = await subject.source.getHistory(subject.repoId, WHOLE_HISTORY)
      expect(commits.flatMap((commit) => commit.refs)).not.toContain(subject.otherLocal)
    })

    it('offers a remote branch’s local copy, and says when it’s checked out', async () => {
      const subject = await createCheckoutSubject()
      const remote = { kind: 'remote', name: subject.remoteOnly } as const
      expect((await subject.source.previewDelete(subject.repoId, remote)).localCopy).toBeNull()
      const localName = subject.remoteOnly.slice('origin/'.length)
      await subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })
      const copied = await subject.source.previewDelete(subject.repoId, remote)
      // HEAD keeps the copy's commits, and it can't be deleted anyway.
      expect(copied).toMatchObject({
        commitsLost: 0,
        localCopy: { name: localName, tipHash: copied.tipHash, checkedOut: true, commitsLost: 0 },
      })
      await subject.source.checkout(subject.repoId, { local: subject.otherLocal })
      expect((await subject.source.previewDelete(subject.repoId, remote)).localCopy?.checkedOut).toBe(false)
    })

    it('deletes a remote branch and leaves its local copy alone, tracking a branch that has gone', async () => {
      const subject = await createCheckoutSubject()
      await subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })
      const localName = subject.remoteOnly.slice('origin/'.length)
      const before = await branchesOf(subject)
      const { branch, tipHash } = await subject.source.previewDelete(subject.repoId, { kind: 'remote', name: subject.remoteOnly })
      const { message } = await subject.source.deleteBranch(subject.repoId, { branch, tipHash })
      expect(message).toBe(`Deleted ${subject.remoteOnly} (was ${tipHash.slice(0, 7)})`)
      const after = await branchesOf(subject)
      expect(after.remote).toEqual(before.remote.filter((candidate) => candidate.name !== subject.remoteOnly))
      expect(after.local).toEqual(
        before.local.map((candidate) =>
          candidate.name === localName ? { ...candidate, upstream: { name: subject.remoteOnly, kind: 'remote', gone: true } } : candidate,
        ),
      )
    })

    it('refuses, deleting nothing, the checked-out branch, one it doesn’t have, and a repository it doesn’t know', async () => {
      const subject = await createCheckoutSubject()
      const before = await branchesOf(subject)
      const current = await currentBranchOf(subject)
      const tipHash = tipOf(before.local, current)
      for (const [branch, refusal] of [
        [{ kind: 'local', name: current }, `${current} is checked out: check out another branch to delete it`],
        [{ kind: 'local', name: 'no-such-branch' }, 'Unknown branch: no-such-branch'],
        [{ kind: 'local', name: subject.remoteOnly }, `Unknown branch: ${subject.remoteOnly}`],
        [{ kind: 'local', name: '--all' }, 'Unknown branch: --all'],
        [{ kind: 'remote', name: subject.otherLocal }, `Unknown branch: ${subject.otherLocal}`],
        [{ kind: 'remote', name: '--mirror' }, 'Unknown branch: --mirror'],
      ] as const) {
        await expect(subject.source.previewDelete(subject.repoId, branch), JSON.stringify(branch)).rejects.toThrow(refusal)
        await expect(subject.source.deleteBranch(subject.repoId, { branch, tipHash }), JSON.stringify(branch)).rejects.toThrow(refusal)
      }
      const branch = { kind: 'local', name: subject.otherLocal } as const
      await expect(subject.source.previewDelete('no-such-repository', branch)).rejects.toThrow()
      await expect(subject.source.deleteBranch('no-such-repository', { branch, tipHash })).rejects.toThrow()
      expect(await branchesOf(subject)).toEqual(before)
    })

    it('previews the remote’s default branch like any other, and refuses to delete it', async () => {
      const subject = await createCheckoutSubject()
      const before = await branchesOf(subject)
      const branch = { kind: 'remote', name: subject.remoteDefault } as const
      const preview = await subject.source.previewDelete(subject.repoId, branch)
      expect(preview).toMatchObject({ branch, tipHash: tipOf(before.remote, subject.remoteDefault) })
      await expect(subject.source.deleteBranch(subject.repoId, { branch, tipHash: preview.tipHash })).rejects.toThrow(
        `${subject.remoteDefault} is its remote’s default branch, which can’t be deleted here`,
      )
      expect(await branchesOf(subject)).toEqual(before)
    })

    it('refuses to delete a branch that has moved since its preview', async () => {
      const subject = await createCheckoutSubject()
      const before = await branchesOf(subject)
      for (const branch of [
        { kind: 'local', name: subject.otherLocal },
        { kind: 'remote', name: subject.remoteOnly },
      ] as const) {
        await expect(subject.source.deleteBranch(subject.repoId, { branch, tipHash: '0'.repeat(40) })).rejects.toThrow(
          `${branch.name} has moved since you asked to delete it. Try again.`,
        )
      }
      expect(await branchesOf(subject)).toEqual(before)
    })
  })
}

function describeFetchingAllRules(name: string, createSubject: () => Promise<FetchAllSubject>): void {
  describe(`${name} follows the GitDataSource contract for fetching every repository`, () => {
    const repositoryOf = async ({ source }: FetchAllSubject, repoId: string) => (await source.listRepositories()).find((repo) => repo.id === repoId)!

    /** Runs it with `working` held while `meanwhile` does its part, and answers once it has ended. */
    const whileWorkingIsFetched = async (subject: FetchAllSubject, meanwhile: () => Promise<unknown>) => {
      const release = await subject.hold()
      const steps: FetchAllStep[] = []
      let underWay = () => {}
      const reached = new Promise<void>((resolve) => (underWay = resolve))
      const run = subject.source.fetchAll((step) => {
        steps.push(step)
        if (step.kind === 'fetching' && step.repoId === subject.working) underWay()
      })
      try {
        // A run that ends, or fails, without getting there must not leave the test waiting.
        await Promise.race([reached, run])
        await meanwhile()
      } finally {
        await release()
      }
      return { steps, result: await run }
    }

    it('fetches each that has a remote, telling where it is; one that fails stops no other, and says why', async () => {
      const subject = await createSubject()
      const { source, working, failing, withoutRemote } = subject
      const started = Date.now() - 2000
      const steps: FetchAllStep[] = []
      const result = await source.fetchAll((step) => steps.push(step))

      const kindsOf = (repoId: string) => steps.filter((step) => (step.kind === 'ended' ? step.repository.id : step.repoId) === repoId).map((step) => step.kind)
      expect(kindsOf(working)).toEqual(['waiting', 'fetching', 'ended'])
      expect(kindsOf(failing)).toEqual(['waiting', 'fetching', 'ended'])
      expect(kindsOf(withoutRemote)).toEqual([])
      expect(result).toMatchObject({ cancelled: false, total: result.ended.length })
      expect(steps.flatMap((step) => (step.kind === 'ended' ? [step.repository] : []))).toEqual(result.ended)

      const fetched = await repositoryOf(subject, working)
      expect(Date.parse(fetched.lastFetch!)).toBeGreaterThanOrEqual(started)
      expect(fetched.fetchProblem).toBeNull()
      expect(result.ended.find(({ id }) => id === working)).toEqual(fetched)
      const failed = await repositoryOf(subject, failing)
      expect(failed.fetchProblem).toMatch(/\w/)
      expect(result.ended.find(({ id }) => id === failing)).toEqual(failed)
      expect((await repositoryOf(subject, withoutRemote)).fetchProblem).toBeNull()
    })

    it('fetches a repository once whatever worktrees it has, holding them back meanwhile, and then reads their rows again', async () => {
      const subject = await createSubject()
      const { source, working } = subject
      const before = await source.listRepositories()
      const worktree = before.find((repo) => repo.name === subject.worktree)!
      expect(worktree).toMatchObject({ worktreeOf: working, problem: null })
      const started = Date.now() - 2000
      const { steps, result } = await whileWorkingIsFetched(subject, async () => {
        await expect(source.fetch(worktree.id)).rejects.toThrow(BEING_FETCHED)
      })

      const repositories = new Set(before.filter(({ worktreeOf }) => worktreeOf === null).map(({ id }) => id))
      const told = steps.flatMap((step) => (step.kind === 'ended' ? [] : [step]))
      expect(told.every(({ repoId }) => repositories.has(repoId))).toBe(true)
      expect(told.filter(({ kind, repoId }) => kind === 'fetching' && repoId === working)).toHaveLength(1)
      expect(result.total).toBe(new Set(told.map(({ repoId }) => repoId)).size)
      expect(result.ended.every(({ id }) => repositories.has(id))).toBe(true)

      const ended = steps.flatMap((step) => (step.kind === 'ended' ? [step] : []))
      const { repository, worktrees } = ended.find((step) => step.repository.id === working)!
      expect(Date.parse(repository.lastFetch!)).toBeGreaterThanOrEqual(started)
      expect(worktrees.map(({ id, lastFetch }) => [id, lastFetch])).toEqual([[worktree.id, repository.lastFetch]])
      expect(worktrees).toEqual((await source.listRepositories()).filter(({ worktreeOf }) => worktreeOf === working))
      expect(result.worktrees).toEqual(ended.flatMap((step) => step.worktrees))
    })

    it('forgets why one couldn’t be fetched once it has been, by itself or with the others', async () => {
      const subject = await createSubject()
      await subject.source.fetchAll(() => {})
      expect((await repositoryOf(subject, subject.failing)).fetchProblem).not.toBeNull()
      await subject.mend()
      await subject.source.fetch(subject.failing)
      expect((await repositoryOf(subject, subject.failing)).fetchProblem).toBeNull()
    })

    it('refuses everything else that uses the network in a repository while it is being fetched, and nothing more', async () => {
      const subject = await createSubject()
      const { source, working, remoteBranch } = subject
      const { currentBranch } = await repositoryOf(subject, working)
      const { branch, tipHash } = await source.previewDelete(working, { kind: 'remote', name: remoteBranch })
      await whileWorkingIsFetched(subject, async () => {
        await expect(source.fetch(working)).rejects.toThrow(BEING_FETCHED)
        await expect(source.pull(working, currentBranch!)).rejects.toThrow(BEING_FETCHED)
        await expect(source.push(working, currentBranch!)).rejects.toThrow(BEING_FETCHED)
        await expect(source.deleteBranch(working, { branch, tipHash })).rejects.toThrow(BEING_FETCHED)
        const start = { kind: 'local', name: currentBranch! } as const
        await source.createBranch(working, { name: 'meanwhile', start, checkout: false })
        const meanwhile = await source.previewDelete(working, { kind: 'local', name: 'meanwhile' })
        await source.deleteBranch(working, { branch: meanwhile.branch, tipHash: meanwhile.tipHash })
      })
      expect((await source.fetch(working)).message).toMatch(/^Fetched: /)
    })

    it('runs once at a time', async () => {
      const subject = await createSubject()
      await whileWorkingIsFetched(subject, async () => {
        await expect(subject.source.fetchAll(() => {})).rejects.toThrow(ALREADY_FETCHING_ALL)
      })
    })

    it('stops when cancelled, keeping what had ended, and can be run again', async () => {
      const subject = await createSubject()
      const { source, working } = subject
      const { lastFetch } = await repositoryOf(subject, working)
      const { result } = await whileWorkingIsFetched(subject, () => source.cancelFetchAll())
      expect(result.cancelled).toBe(true)
      expect(result.ended.map(({ id }) => id)).not.toContain(working)
      expect(result.total).toBeGreaterThan(result.ended.length)
      expect(result.partlyFetched).toEqual([])
      expect(await repositoryOf(subject, working)).toMatchObject({ lastFetch, fetchProblem: null })
      // Nothing runs any more, so there is nothing to cancel.
      await source.cancelFetchAll()
      expect((await source.fetchAll(() => {})).ended.map(({ id }) => id)).toContain(working)
    })

    it('cancelled before it has begun, tells nothing and fetches nothing', async () => {
      const subject = await createSubject()
      const { lastFetch } = await repositoryOf(subject, subject.working)
      const steps: FetchAllStep[] = []
      const run = subject.source.fetchAll((step) => steps.push(step))
      await subject.source.cancelFetchAll()
      expect(await run).toEqual({ cancelled: true, total: 0, ended: [], worktrees: [], partlyFetched: [] })
      expect(steps).toEqual([])
      expect((await repositoryOf(subject, subject.working)).lastFetch).toBe(lastFetch)
    })

    it('says nothing of a repository taken off the list meanwhile', async () => {
      const subject = await createSubject()
      const { source, working } = subject
      const { steps, result } = await whileWorkingIsFetched(subject, () => source.removeRepository(working))
      expect(result.ended.map(({ id }) => id)).not.toContain(working)
      expect(result).toMatchObject({ cancelled: false, total: result.ended.length })
      expect(steps.filter((step) => step.kind === 'ended' && step.repository.id === working)).toEqual([])
    })
  })
}

function describeRemotesRules(name: string, createCheckoutSubject: () => Promise<CheckoutSubject>): void {
  describe(`${name} follows the GitDataSource contract for fetch, pull and push`, () => {
    const repositoryOf = async ({ source, repoId }: CheckoutSubject) =>
      (await source.listRepositories()).find((repo) => repo.id === repoId)!
    const localBranch = async ({ source, repoId }: CheckoutSubject, branch: string) =>
      (await source.getBranches(repoId)).local.find((candidate) => candidate.name === branch)!

    it('fetches, and records when, leaving the latest commit as it was: other people’s work isn’t the user’s', async () => {
      const subject = await createCheckoutSubject()
      const { latestCommit } = await repositoryOf(subject)
      // File times can trail the clock by a little; a fetch now is still well after this.
      const started = Date.now() - 2000
      expect((await subject.source.fetch(subject.repoId)).message).toMatch(/^Fetched: /)
      const fetched = await repositoryOf(subject)
      expect(fetched.lastFetch).not.toBeNull()
      expect(Date.parse(fetched.lastFetch!)).toBeGreaterThanOrEqual(started)
      expect(fetched.latestCommit).toBe(latestCommit)
    })

    it('pulls into the checked-out branch, which is then behind by nothing', async () => {
      const subject = await createCheckoutSubject()
      const current = (await repositoryOf(subject)).currentBranch!
      expect((await subject.source.pull(subject.repoId, current)).message).toMatch(/^(Pulled|Already up to date)/)
      expect((await localBranch(subject, current)).behind).toBe(0)
    })

    it('records when it pulled, since a pull fetches first, even with nothing to bring', async () => {
      const subject = await createCheckoutSubject()
      const current = (await repositoryOf(subject)).currentBranch!
      await subject.source.pull(subject.repoId, current)
      const started = Date.now() - 2000
      await subject.source.pull(subject.repoId, current)
      expect(Date.parse((await repositoryOf(subject)).lastFetch!)).toBeGreaterThanOrEqual(started)
    })

    it('pushes a branch, which is then ahead by nothing', async () => {
      const subject = await createCheckoutSubject()
      const current = (await repositoryOf(subject)).currentBranch!
      expect((await subject.source.push(subject.repoId, current)).message).toMatch(/^(Pushed|Nothing to push)/)
      expect((await localBranch(subject, current)).ahead).toBe(0)
    })

    it('makes a branch the remote doesn’t have track the branch its first push creates', async () => {
      const subject = await createCheckoutSubject()
      await subject.source.createBranch(subject.repoId, { name: 'topic', start: { kind: 'local', name: subject.otherLocal }, checkout: false })
      expect((await localBranch(subject, 'topic')).upstream).toBeNull()
      expect(await subject.source.push(subject.repoId, 'topic')).toEqual({
        message: 'Pushed topic to origin as a new branch; it now tracks origin/topic',
      })
      const pushed = await localBranch(subject, 'topic')
      expect(pushed).toMatchObject({ ahead: 0, behind: 0, upstream: { name: 'origin/topic', kind: 'remote', gone: false } })
      const { remote } = await subject.source.getBranches(subject.repoId)
      expect(remote.find((branch) => branch.name === 'origin/topic')?.tipHash).toBe(pushed.tipHash)
    })

    it('makes a deleted remote branch again when the branch that tracks it is pushed', async () => {
      const subject = await createCheckoutSubject()
      const localName = subject.remoteOnly.slice('origin/'.length)
      await subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })
      const { branch, tipHash } = await subject.source.previewDelete(subject.repoId, { kind: 'remote', name: subject.remoteOnly })
      await subject.source.deleteBranch(subject.repoId, { branch, tipHash })
      expect((await localBranch(subject, localName)).upstream).toMatchObject({ name: subject.remoteOnly, gone: true })

      expect(await subject.source.push(subject.repoId, localName)).toEqual({
        message: `Pushed ${localName}, creating ${subject.remoteOnly} again`,
      })
      expect(await localBranch(subject, localName)).toMatchObject({ ahead: 0, behind: 0, upstream: { name: subject.remoteOnly, gone: false } })
      const { remote } = await subject.source.getBranches(subject.repoId)
      expect(remote.find((candidate) => candidate.name === subject.remoteOnly)?.tipHash).toBe(tipHash)
    })

    it('lists how the checked-out branch stands with the remote, through its first push and its deletion there', async () => {
      const subject = await createCheckoutSubject()
      const { source, repoId } = subject
      const syncNow = async () => {
        const { sync, currentBranch } = await repositoryOf(subject)
        expect(sync).toEqual(syncOf(currentBranch, await source.getBranches(repoId)))
        return sync
      }
      await source.createBranch(repoId, { name: 'topic', start: { kind: 'local', name: subject.otherLocal }, checkout: true })
      expect(await syncNow()).toEqual({ tracking: { kind: 'local-only' }, ahead: 0, behind: 0 })
      await source.push(repoId, 'topic')
      expect(await syncNow()).toEqual({ tracking: { kind: 'usual', upstream: 'origin/topic' }, ahead: 0, behind: 0 })
      const { branch, tipHash } = await source.previewDelete(repoId, { kind: 'remote', name: 'origin/topic' })
      await source.deleteBranch(repoId, { branch, tipHash })
      expect(await syncNow()).toEqual({ tracking: { kind: 'deleted', upstream: 'origin/topic', onRemote: true }, ahead: 0, behind: 0 })
    })

    it('refuses to pull a branch with no branch to pull from, in the words its Pull button has', async () => {
      const subject = await createCheckoutSubject()
      await subject.source.createBranch(subject.repoId, { name: 'topic', start: { kind: 'local', name: subject.otherLocal }, checkout: true })
      await expect(subject.source.pull(subject.repoId, 'topic')).rejects.toThrow('topic is local only, so there is nothing to pull')

      const localName = subject.remoteOnly.slice('origin/'.length)
      await subject.source.checkout(subject.repoId, { remote: subject.remoteOnly })
      const { branch, tipHash } = await subject.source.previewDelete(subject.repoId, { kind: 'remote', name: subject.remoteOnly })
      await subject.source.deleteBranch(subject.repoId, { branch, tipHash })
      await expect(subject.source.pull(subject.repoId, localName)).rejects.toThrow(`${subject.remoteOnly} was deleted`)
    })

    it('pulls only the checked-out branch, and pushes only a branch it has', async () => {
      const subject = await createCheckoutSubject()
      const current = (await repositoryOf(subject)).currentBranch!
      await expect(subject.source.pull(subject.repoId, subject.otherLocal)).rejects.toThrow(
        `${subject.otherLocal} isn’t checked out; ${current} is`,
      )
      for (const branch of ['no-such-branch', '--force', '-f']) {
        await expect(subject.source.push(subject.repoId, branch), branch).rejects.toThrow(`Unknown branch: ${branch}`)
      }
    })

    it('rejects a repository it doesn’t know', async () => {
      const { source } = await createCheckoutSubject()
      await expect(source.fetch('no-such-repository')).rejects.toThrow()
      await expect(source.pull('no-such-repository', 'main')).rejects.toThrow()
      await expect(source.push('no-such-repository', 'main')).rejects.toThrow()
    })
  })
}

/** The rules for reading the repository list. Each part's reading rules share one title, as they did when they were one group. */
function describeReadingLibraryRules(name: string, createSubject: () => Promise<ContractSubject>): void {
  describe(`${name} follows the GitDataSource contract`, () => {
    it('lists repositories with unique ids', async () => {
      const { source } = await createSubject()
      const ids = (await source.listRepositories()).map((repo) => repo.id)
      expect(new Set(ids).size).toBe(ids.length)
    })

    it('describes a problem only for a repository it can’t read', async () => {
      const { source } = await createSubject()
      for (const repo of await source.listRepositories()) {
        if (repo.problem === null) continue
        expect(repo.problem, repo.name).not.toBe('')
      }
      const first = (await source.listRepositories())[0]!
      expect(first.problem).toBeNull()
    })

    it('removes a repository from the list, and rejects one it doesn’t know', async () => {
      const { source } = await createSubject()
      const [first, ...rest] = await source.listRepositories()
      const result = await source.removeRepository(first!.id)
      expect(result.message).toBe(`Removed ${first!.name} from the list`)
      expect((await source.listRepositories()).map((repo) => repo.id)).toEqual(rest.map((repo) => repo.id))
      await expect(source.removeRepository('no-such-repository')).rejects.toThrow()
    })

    it('rejects a repository, commit or file it doesn’t know', async () => {
      const { source } = await createSubject()
      // The first repository must have commits.
      const repo = (await source.listRepositories())[0]!
      const newest = (await source.getHistory(repo.id, 1)).commits[0]!

      await expect(source.getBranches('no-such-repository')).rejects.toThrow()
      await expect(source.getHistory('no-such-repository', 10)).rejects.toThrow()
      await expect(source.getCommitFiles(repo.id, 'f00dfeed')).rejects.toThrow()
      await expect(source.getCommitDetails(repo.id, 'f00dfeed')).rejects.toThrow('Unknown commit')
      await expect(source.getCommitDetails('no-such-repository', newest.hash)).rejects.toThrow()
      await expect(source.locateCommit('no-such-repository', newest.hash, null)).rejects.toThrow()
      await expect(source.getFileDiff(repo.id, newest.hash, 'no/such/file.txt')).rejects.toThrow()
    })
  })
}

/** The rules for reading the branch lists. Each part's reading rules share one title, as they did when they were one group. */
function describeReadingBranchesRules(name: string, createSubject: () => Promise<ContractSubject>): void {
  describe(`${name} follows the GitDataSource contract`, () => {
    it('lists the remotes, each remote branch under one of them, and what each local branch tracks', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        const { local, remote, remotes } = await source.getBranches(repo.id)
        expect(new Set(remotes).size, repo.name).toBe(remotes.length)
        for (const branch of remote) {
          expect(remotes.some((name) => branch.name.startsWith(`${name}/`)), `${repo.name}: ${branch.name}`).toBe(true)
        }
        const namesOf = { local: local.map((branch) => branch.name), remote: remote.map((branch) => branch.name) }
        for (const { name, upstream } of local) {
          // A branch that is still there is one the lists have; one that has gone is in neither.
          if (upstream !== null) expect(namesOf[upstream.kind].includes(upstream.name), `${repo.name}: ${name}`).toBe(!upstream.gone)
        }
      })
    })

    it('says in the repository list what its branches say of the checked-out one', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        expect(repo.sync, repo.name).toEqual(syncOf(repo.currentBranch, await source.getBranches(repo.id)))
      })
    })

    it('lists unique branch names, with the checked-out branch among the local ones', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        const { local, remote } = await source.getBranches(repo.id)
        const names = [...local, ...remote].map((branch) => branch.name)
        expect(new Set(names).size, repo.name).toBe(names.length)
        // A detached HEAD has no current branch, and a new repository's branch has no commit to exist on yet.
        const { commits } = await source.getHistory(repo.id, 1)
        if (repo.currentBranch !== null && commits.length > 0) {
          expect(local.map((branch) => branch.name), repo.name).toContain(repo.currentBranch)
        }
      })
    })
  })
}

/** The rules for reading the history and what each commit holds. Each part's reading rules share one title, as they did when they were one group. */
function describeReadingHistoryRules(name: string, createSubject: () => Promise<ContractSubject>): void {
  describe(`${name} follows the GitDataSource contract`, () => {
    it('returns history with unique hashes, and a limited page is the start of the whole history', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        const whole = await source.getHistory(repo.id, WHOLE_HISTORY)
        const hashes = whole.commits.map((commit) => commit.hash)
        expect(new Set(hashes).size, repo.name).toBe(hashes.length)
        expect(whole.hasMore, repo.name).toBe(false)

        // Graph rows depend on what the page holds (whether main is in view), so compare without them.
        const withoutGraph = ({ graph: _graph, ...commit }: Commit) => commit
        const page = await source.getHistory(repo.id, 2)
        expect(page.commits.map(withoutGraph), repo.name).toEqual(whole.commits.slice(0, 2).map(withoutGraph))
        expect(page.hasMore, repo.name).toBe(whole.commits.length > 2)
      })
    })

    it('dates every commit, the latest commit and the last fetch if there was one, with an ISO 8601 timestamp', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        if (repo.lastFetch !== null) expect(isIsoTimestamp(repo.lastFetch), repo.name).toBe(true)
        if (repo.latestCommit !== null) expect(isIsoTimestamp(repo.latestCommit), repo.name).toBe(true)
        const { commits } = await source.getHistory(repo.id, COMMITS_CHECKED_PER_REPOSITORY)
        for (const commit of commits) expect(isIsoTimestamp(commit.date), `${commit.hash} ${commit.date}`).toBe(true)
      })
    })

    it('labels commits only with branches the repository has', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        const { local, remote } = await source.getBranches(repo.id)
        const branchNames = new Set([...local, ...remote].map((branch) => branch.name))
        const { commits } = await source.getHistory(repo.id, WHOLE_HISTORY)
        for (const ref of commits.flatMap((commit) => commit.refs)) expect(branchNames, repo.name).toContain(ref)
      })
    })

    it('lists each commit’s changed files once, with a status of A, M, D or R (with the old path)', async () => {
      await eachCheckedCommit(createSubject, async (source, repo, commit) => {
        const files = await source.getCommitFiles(repo.id, commit.hash)
        const paths = files.map((file) => file.path)
        expect(new Set(paths).size, commit.hash).toBe(paths.length)
        for (const file of files) {
          const label = `${commit.hash} ${file.path}`
          expect(['A', 'M', 'D', 'R'], label).toContain(file.status)
          if (file.status === 'R') expect(file.oldPath, label).toBeTruthy()
          else expect(file.oldPath, label).toBeUndefined()
        }
      })
    })

    it('gives every changed file a diff that matches its status', async () => {
      await eachCheckedCommit(createSubject, async (source, repo, commit) => {
        for (const file of await source.getCommitFiles(repo.id, commit.hash)) {
          const hunks = await source.getFileDiff(repo.id, commit.hash, file.path)
          expectDiffMatchesStatus(hunks, file.status, `${commit.hash} ${file.path}`)
        }
      })
    })

    it('gives each commit’s details, agreeing with its row in the history', async () => {
      await eachCheckedCommit(createSubject, async (source, repo, commit) => {
        const details = await source.getCommitDetails(repo.id, commit.hash)
        const label = `${repo.name} ${commit.hash}`
        expect(details, label).toMatchObject({ hash: commit.hash, subject: commit.message, author: { name: commit.author } })
        expect(Date.parse(details.author.date), label).toBe(Date.parse(commit.date))
        for (const { name, email, date } of [details.author, details.committer]) {
          expect(name, label).not.toBe('')
          expect(email, label).toContain('@')
          expect(isIsoTimestamp(date), label).toBe(true)
        }
        // The body is the message after the subject: nothing of git's own around it.
        expect(details.body, label).toBe(details.body.trimEnd())
        expect(details.body.startsWith('\n'), label).toBe(false)
        expect(new Set(details.parents).size, label).toBe(details.parents.length)
      })
    })

    it('finds a commit’s parents further down the history than the commit', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        const { commits } = await source.getHistory(repo.id, COMMITS_CHECKED_PER_REPOSITORY)
        for (const [index, commit] of commits.entries()) {
          for (const parent of (await source.getCommitDetails(repo.id, commit.hash)).parents) {
            const location = await source.locateCommit(repo.id, parent, null)
            // A sample may stop short of its oldest commit's parent, as a shallow clone would.
            if (location.kind === 'absent') continue
            expect(location, `${repo.name} ${commit.hash} → ${parent}`).toMatchObject({ kind: 'found' })
            expect((location as { index: number }).index, `${repo.name} ${commit.hash}`).toBeGreaterThan(index)
          }
        }
      })
    })

    it('locates a commit where the history has it, and says when it didn’t look far enough', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        const { commits } = await source.getHistory(repo.id, WHOLE_HISTORY)
        for (const [index, commit] of commits.slice(0, COMMITS_CHECKED_PER_REPOSITORY).entries()) {
          const label = `${repo.name} ${commit.hash}`
          expect(await source.locateCommit(repo.id, commit.hash, null), label).toEqual({ kind: 'found', index })
          expect(await source.locateCommit(repo.id, commit.hash, index + 1), label).toEqual({ kind: 'found', index })
          if (index > 0) expect(await source.locateCommit(repo.id, commit.hash, index), label).toEqual({ kind: 'further' })
        }
        // A commit it doesn't have: absent once the whole history was looked through, otherwise maybe further on.
        expect(await source.locateCommit(repo.id, 'f00dfeed', null), repo.name).toEqual({ kind: 'absent' })
        expect(await source.locateCommit(repo.id, 'f00dfeed', commits.length), repo.name).toEqual({ kind: 'absent' })
        if (commits.length > 1) expect(await source.locateCommit(repo.id, 'f00dfeed', 1), repo.name).toEqual({ kind: 'further' })
      })
    })
  })
}

/** The rules for reading the uncommitted changes. Each part's reading rules share one title, as they did when they were one group. */
function describeReadingWorkingTreeRules(name: string, createSubject: () => Promise<ContractSubject>): void {
  describe(`${name} follows the GitDataSource contract`, () => {
    it('lists as many uncommitted changes as the repository’s count says, each path once', async () => {
      let changed = 0
      await eachRepository(createSubject, async (source, repo) => {
        const paths = (await source.getWorkingTreeFiles(repo.id)).map((change) => change.path)
        expect(paths, repo.name).toHaveLength(repo.changedFileCount)
        expect(new Set(paths).size, repo.name).toBe(paths.length)
        changed += paths.length
      })
      expect(changed, 'no subject repository has uncommitted changes').toBeGreaterThan(0)
    })

    it('marks each uncommitted change consistently: a folder or a file git doesn’t know is untracked and added', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        for (const change of await source.getWorkingTreeFiles(repo.id)) {
          const label = `${repo.name} ${change.path}`
          expect(['A', 'M', 'D', 'R'], label).toContain(change.status)
          if (change.status === 'R') expect(change.oldPath, label).toBeTruthy()
          else expect(change.oldPath, label).toBeUndefined()
          expect(change.kind === 'folder', label).toBe(change.path.endsWith('/'))
          if (change.kind === 'folder') expect(change.untracked, label).toBe(true)
          if (change.untracked) expect(change, label).toMatchObject({ status: 'A', staged: 'none', conflicted: false })
        }
      })
    })

    it('splits each uncommitted change into halves that agree with how much of it is staged', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        for (const change of await source.getWorkingTreeFiles(repo.id)) {
          const label = `${repo.name} ${change.path}`
          expect(change.stagedHalf ?? change.unstagedHalf, `${label} has neither half`).toBeTruthy()
          expect(stagedStateOf(change.stagedHalf, change.unstagedHalf), label).toBe(change.staged)
          for (const half of [change.stagedHalf, change.unstagedHalf].filter((candidate) => candidate !== null)) {
            expect(['A', 'M', 'D', 'R'], label).toContain(half.status)
            expect(half.status === 'R', label).toBe(half.oldPath !== undefined)
          }
          if (change.untracked || change.conflicted) expect(change.stagedHalf, label).toBeNull()
          if (change.untracked) expect(change.unstagedHalf, label).toEqual({ status: 'A' })
        }
      })
    })

    it('gives every half of an uncommitted change a diff of its kind, and rejects a path that has none', async () => {
      await eachRepository(createSubject, async (source, repo) => {
        for (const change of await source.getWorkingTreeFiles(repo.id)) {
          for (const group of GROUPS) {
            const half = halfIn(change, group)
            if (!half) continue
            const diff = await source.getWorkingTreeDiff(repo.id, change.path, group)
            const label = `${repo.name} ${change.path} ${group}`
            expect(diff.kind, label).toBe(change.kind === 'file' ? 'hunks' : change.kind)
            if (diff.kind === 'hunks') expectDiffMatchesStatus(diff.hunks, half.status, label)
            if (diff.kind === 'folder') expect(diff.files.every((file) => file.startsWith(change.path)), label).toBe(true)
          }
        }
        for (const group of GROUPS) {
          await expect(source.getWorkingTreeDiff(repo.id, 'no/such/file.txt', group), repo.name).rejects.toThrow(
            noUncommittedChanges('no/such/file.txt'),
          )
        }
      })
      const { source } = await createSubject()
      await expect(source.getWorkingTreeFiles('no-such-repo')).rejects.toThrow('Unknown repository')
    })
  })
}

/** The rules for reading comparing files. Each part's reading rules share one title, as they did when they were one group. */
function describeReadingCompareRules(name: string, createSubject: () => Promise<ContractSubject>): void {
  describe(`${name} follows the GitDataSource contract`, () => {
    // Git labels a hunk with a function name taken from the left file, so the label may change on a swap.
    const withoutContext = (hunks: Hunk[]) => hunks.map(({ context: _context, ...hunk }) => hunk)
    const inRepository = (repoId: string, branch: string | null, path: string): CompareSide => ({
      kind: 'repository',
      repoId,
      branch,
      path,
    })

    it('compares two files, and swapping them inverts the diff', async () => {
      const { source, comparePaths } = await createSubject()
      const repo = (await source.listRepositories())[0]!
      const left = inRepository(repo.id, null, comparePaths.left)
      const right = inRepository(repo.id, null, comparePaths.right)
      const forward = await source.compareFiles(left, right)
      const backward = await source.compareFiles(right, left)
      expect(forward.length).toBeGreaterThan(0)
      expect(withoutContext(backward)).toEqual(withoutContext(invertHunks(forward)))
    })

    it('compares a file as it is on two branches, and finds no difference between a file and itself', async () => {
      const { source, compareBranches } = await createSubject()
      const repo = (await source.listRepositories())[0]!
      const left = inRepository(repo.id, compareBranches.left, compareBranches.path)
      const right = inRepository(repo.id, compareBranches.right, compareBranches.path)
      const forward = await source.compareFiles(left, right)
      expect(forward.length).toBeGreaterThan(0)
      expect(withoutContext(await source.compareFiles(right, left))).toEqual(withoutContext(invertHunks(forward)))
      expect(await source.compareFiles(left, left)).toEqual([])
    })

    it('lists a branch’s files, and rejects a branch, file or picked file it doesn’t have', async () => {
      const { source, compareBranches } = await createSubject()
      const repo = (await source.listRepositories())[0]!
      expect(await source.listBranchFiles(repo.id, compareBranches.left)).toContain(compareBranches.path)
      await expect(source.listBranchFiles(repo.id, 'no-such-branch')).rejects.toThrow('No branch named no-such-branch')
      await expect(source.listBranchFiles(repo.id, '--all')).rejects.toThrow('No branch named --all')
      const onBranch = inRepository(repo.id, compareBranches.left, compareBranches.path)
      await expect(source.compareFiles(inRepository(repo.id, '--output=x', 'a'), onBranch)).rejects.toThrow('No branch named')
      await expect(source.compareFiles(inRepository(repo.id, compareBranches.left, 'no/such/file.txt'), onBranch)).rejects.toThrow(
        'isn’t on',
      )
      await expect(source.compareFiles({ kind: 'file', fileId: 'never-picked' }, onBranch)).rejects.toThrow('choose it again')
      await expect(source.compareFiles(inRepository('no-such-repository', null, 'a'), onBranch)).rejects.toThrow()
    })
  })
}

/** Runs `check` on every repository the subject lists: all can be read but a worktree whose folder has gone. */
async function eachRepository(createSubject: () => Promise<ContractSubject>, check: (source: GitDataSource, repo: Repository) => Promise<void>) {
  const { source } = await createSubject()
  const repositories = await source.listRepositories()
  const isGone = ({ worktreeOf, problem }: Repository) => worktreeOf !== null && problem === FOLDER_NOT_FOUND
  const readable = repositories.filter((repo) => !isGone(repo))
  expect(readable.length).toBeGreaterThan(0)
  for (const repo of readable) {
    expect(repo.problem, repo.name).toBeNull()
    await check(source, repo)
  }
}

/** Runs `check` on the first commits of every repository's history. */
async function eachCheckedCommit(
  createSubject: () => Promise<ContractSubject>,
  check: (source: GitDataSource, repo: Repository, commit: Commit) => Promise<void>,
) {
  await eachRepository(createSubject, async (source, repo) => {
    const { commits } = await source.getHistory(repo.id, COMMITS_CHECKED_PER_REPOSITORY)
    for (const commit of commits) await check(source, repo, commit)
  })
}

/**
 * The groups of rules, by name. A data source runs every group: the mock in one file, real git spread over
 * several (so that its slow groups run side by side), each file naming the groups it runs.
 */
export const CONTRACT_GROUPS = {
  merging: (name: string, subjects: ContractSubjects) => describeMergingRules(name, subjects.merge),
  clone: (name: string, subjects: ContractSubjects) => describeCloneRules(name, subjects.clone),
  findingRepositories: (name: string, subjects: ContractSubjects) => describeFindingRepositoriesRules(name, subjects.folderSearch),
  worktrees: (name: string, subjects: ContractSubjects) => describeWorktreesRules(name, subjects.worktrees),
  checkout: (name: string, subjects: ContractSubjects) => describeCheckoutRules(name, subjects.checkout),
  creatingBranch: (name: string, subjects: ContractSubjects) => describeCreatingBranchRules(name, subjects.checkout),
  deletingBranch: (name: string, subjects: ContractSubjects) => describeDeletingBranchRules(name, subjects.checkout),
  changesInTheWay: (name: string, subjects: ContractSubjects) => describeChangesInTheWayRules(name, subjects.inTheWay),
  remotes: (name: string, subjects: ContractSubjects) => describeRemotesRules(name, subjects.checkout),
  fetchingAll: (name: string, subjects: ContractSubjects) => describeFetchingAllRules(name, subjects.fetchAll),
  readingLibrary: (name: string, subjects: ContractSubjects) => describeReadingLibraryRules(name, subjects.repositories),
  readingBranches: (name: string, subjects: ContractSubjects) => describeReadingBranchesRules(name, subjects.repositories),
  readingHistory: (name: string, subjects: ContractSubjects) => describeReadingHistoryRules(name, subjects.repositories),
  readingWorkingTree: (name: string, subjects: ContractSubjects) => describeReadingWorkingTreeRules(name, subjects.repositories),
  readingCompare: (name: string, subjects: ContractSubjects) => describeReadingCompareRules(name, subjects.repositories),
  staging: (name: string, subjects: ContractSubjects) => describeStagingRules(name, subjects.staging),
  discarding: (name: string, subjects: ContractSubjects) => describeDiscardingRules(name, subjects.staging),
  stashing: (name: string, subjects: ContractSubjects) => describeStashingRules(name, subjects.staging),
  resolvingStashes: (name: string, subjects: ContractSubjects) => describeResolvingStashRules(name, subjects.inTheWay),
} as const

export type ContractGroup = keyof typeof CONTRACT_GROUPS

/**
 * The groups by the part of `GitDataSource` they hold to its rules (`src/services/parts/`), so a part can be checked, or
 * replaced, with its own rules in view. A group about changes in the way covers every move they can block (checkout,
 * pull, merge), all of which reach the same stashing: it is listed with Branches, whose checkout it was written for.
 */
export const CONTRACT_PARTS = {
  library: ['readingLibrary', 'clone', 'findingRepositories', 'worktrees'],
  history: ['readingHistory'],
  branches: ['readingBranches', 'checkout', 'creatingBranch', 'deletingBranch', 'changesInTheWay'],
  workingTree: ['readingWorkingTree', 'staging', 'discarding'],
  stashes: ['stashing', 'resolvingStashes'],
  merging: ['merging'],
  remotes: ['remotes', 'fetchingAll'],
  compare: ['readingCompare'],
} as const satisfies Record<string, readonly ContractGroup[]>

/** Every group's name, in the order they run. */
export const ALL_CONTRACT_GROUPS = Object.keys(CONTRACT_GROUPS) as ContractGroup[]

/** Runs these groups of the contract on `name`. */
export function describeContractGroups(name: string, subjects: ContractSubjects, groups: readonly ContractGroup[]): void {
  for (const group of groups) CONTRACT_GROUPS[group](name, subjects)
}

/** Runs the whole contract on `name`. */
export function describeGitDataSourceContract(name: string, subjects: ContractSubjects): void {
  describeContractGroups(name, subjects, ALL_CONTRACT_GROUPS)
}

function isIsoTimestamp(value: string): boolean {
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/
  return iso.test(value) && !Number.isNaN(Date.parse(value))
}

/** '\' marks git's "No newline at end of file" note, which belongs to the line before it. */
function expectDiffMatchesStatus(hunks: Hunk[], status: string, label: string): void {
  const lines = hunks.flatMap((hunk) => hunk.lines)
  for (const line of lines) expect(['+', '-', ' ', '\\'], `${label}: ${line}`).toContain(line[0])
  if (status === 'A') {
    expect(lines.every((line) => line.startsWith('+') || line.startsWith('\\')), label).toBe(true)
    expect(hunks.every((hunk) => hunk.oldStart === 0), label).toBe(true)
  }
  if (status === 'D') {
    expect(lines.every((line) => line.startsWith('-') || line.startsWith('\\')), label).toBe(true)
    expect(hunks.every((hunk) => hunk.newStart === 0), label).toBe(true)
  }
}
