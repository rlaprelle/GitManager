import { lstat, rm, rmdir } from 'node:fs/promises'
import { errorMessage } from '../../../src/lib/errorMessage'
import { type OverwrittenFiles, overwriteRefusal } from '../../../src/lib/overwrite'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import {
  BRINGING_STASH_BACK,
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  type StashedChanges,
  bringingBackWouldOverwrite,
  failedWithChangesStashed,
  keptDespiteAsking,
  parseStashSubject,
  stashAppliedMessage,
  stashApplyConflictMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashPoppedMessage,
  stashRefName,
  unfinishedStashReason,
} from '../../../src/lib/stash'
import type { FileChange, Hunk, OperationResult, StashApplyResult, StashEntry, StashMode, StashRef, StashRequest } from '../../../src/types/git'
import { insideRepoPath } from './discard'
import { checkedOutBranch, unfinishedOperation } from './merge'
import { overwrittenFiles, parseNameStatus } from './parse'
import { GitError, runGit } from './runGit'
import { readWorkingTree } from './workingTree'

// Stashing uncommitted changes and bringing them back, using git's own stash stack (`refs/stash`).
// A stash is known by its hash, never by its place in the stack alone, which shifts whenever one is made or dropped.

const UNIT = '\x1f'
const STASH_LIST_FORMAT = '%H%x1f%aI%x1f%gs'

/** How many stashes the repository holds; 0 when there are none. */
export async function readStashCount(folder: string): Promise<number> {
  const output = await runGit(folder, ['stash', 'list', '--format=%H'])
  return output.split('\n').filter(Boolean).length
}

/** Parses `git stash list --format=%H%x1f%aI%x1f%gs`, newest first (`index` 0 = `stash@{0}`). */
export function parseStashList(output: string): StashEntry[] {
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line, index) => {
      const [hash = '', date = '', ...rest] = line.split(UNIT)
      const { branch, message } = parseStashSubject(rest.join(UNIT))
      return { index, hash, message, branch, date }
    })
}

export async function readStashes(folder: string): Promise<StashEntry[]> {
  return parseStashList(await runGit(folder, ['stash', 'list', `--format=${STASH_LIST_FORMAT}`]))
}

/** Ensures `stash@{index}` still points at `hash`, refusing if the stack shifted. */
async function verifiedStash(folder: string, ref: StashRef): Promise<StashEntry> {
  const stashes = await readStashes(folder)
  const entry = stashes[ref.index]
  if (!entry || entry.hash !== ref.hash) throw new GitError(STASH_LIST_CHANGED)
  return entry
}

interface StashFileLists {
  tracked: FileChange[]
  untracked: FileChange[]
}

/** Untracked files captured in a stash's 3rd parent (`^3`), if the stash has one. */
async function stashUntrackedFiles(folder: string, hash: string): Promise<FileChange[]> {
  const thirdParent = await runGit(folder, ['rev-parse', '--quiet', '--verify', `${hash}^3^{commit}`], { okExitCodes: [1] })
  if (!thirdParent.trim()) return []
  return parseNameStatus(await runGit(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '--root', `${hash}^3`]))
}

/** Lists tracked changes (`^1..hash`) and, when the stash includes untracked files, its 3rd parent (`^3`). */
async function stashFileLists(folder: string, hash: string): Promise<StashFileLists> {
  const [trackedOut, untracked] = await Promise.all([
    runGit(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '-M', `${hash}^1`, hash]),
    stashUntrackedFiles(folder, hash),
  ])
  return { tracked: parseNameStatus(trackedOut), untracked }
}

/** Every file changed or added (including untracked files) in one stash. */
export async function readStashFiles(folder: string, ref: StashRef): Promise<FileChange[]> {
  const entry = await verifiedStash(folder, ref)
  const { tracked, untracked } = await stashFileLists(folder, entry.hash)
  return [...tracked, ...untracked]
}

/** The unified diff of one file held in a stash (tracked or untracked). Respects `maxDiffBytes`. */
export async function readStashFileDiff(folder: string, ref: StashRef, path: string, maxDiffBytes: number): Promise<Hunk[]> {
  const entry = await verifiedStash(folder, ref)
  const { tracked, untracked } = await stashFileLists(folder, entry.hash)
  const trackedFile = tracked.find((file) => file.path === path)
  if (trackedFile) {
    const paths = trackedFile.oldPath ? [trackedFile.oldPath, trackedFile.path] : [trackedFile.path]
    const diff = await runGit(
      folder,
      ['--literal-pathspecs', 'diff-tree', '-r', '-p', '--no-ext-diff', '--no-commit-id', '-M', `${entry.hash}^1`, entry.hash, '--', ...paths],
      { maxOutputBytes: maxDiffBytes },
    )
    return parseUnifiedDiff(diff)
  }
  const untrackedFile = untracked.find((file) => file.path === path)
  if (untrackedFile) {
    const diff = await runGit(
      folder,
      ['--literal-pathspecs', 'diff-tree', '-r', '-p', '--no-ext-diff', '--no-commit-id', '--root', `${entry.hash}^3`, '--', untrackedFile.path],
      { maxOutputBytes: maxDiffBytes },
    )
    return parseUnifiedDiff(diff)
  }
  throw new GitError(`${path} is not in ${stashRefName(ref.index)}`)
}

/** Current top commit hash at `refs/stash`, or null when the stash list is empty. */
async function stashTip(folder: string): Promise<string | null> {
  const hash = await runGit(folder, ['rev-parse', '--quiet', '--verify', 'refs/stash^{commit}'], { okExitCodes: [1] })
  return hash.trim() || null
}

/** Puts uncommitted changes onto `refs/stash` and checks that `refs/stash` moved so submodules never silently no-op. */
async function pushStash(folder: string, { message, includeUntracked }: StashRequest): Promise<{ ref: StashRef; message: string }> {
  const [unfinished, head, changes, branch, before] = await Promise.all([
    unfinishedOperation(folder),
    runGit(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], { okExitCodes: [1] }),
    readWorkingTree(folder),
    checkedOutBranch(folder),
    stashTip(folder),
  ])
  if (unfinished !== null) throw new GitError(unfinishedStashReason(unfinished))
  if (!head.trim()) throw new GitError(NO_COMMIT_TO_STASH)
  if (changes.length === 0) throw new GitError(NOTHING_TO_STASH)
  const nonSubmodules = changes.filter((change) => change.kind !== 'submodule')
  if (!includeUntracked && nonSubmodules.length > 0 && nonSubmodules.every((change) => change.untracked)) {
    throw new GitError(ONLY_UNTRACKED_TO_STASH)
  }

  const trimmed = message.trim()
  const args = ['stash', 'push', '--quiet', ...(includeUntracked ? ['--include-untracked'] : []), ...(trimmed ? ['-m', trimmed] : [])]
  await runGit(folder, args)
  const after = await stashTip(folder)
  if (!after || after === before) throw new GitError(NOTHING_TO_STASH)
  return { ref: { index: 0, hash: after }, message: stashCreatedMessage(trimmed, branch) }
}

/** Puts uncommitted changes onto the stash stack. Refuses on unborn HEAD, nothing to stash, or blocking unfinished op. */
export async function createStash(folder: string, request: StashRequest): Promise<OperationResult> {
  return { message: (await pushStash(folder, request)).message }
}

/** Bringing a stash back would overwrite these files. Nothing was changed. */
export class StashWouldOverwrite extends GitError {
  constructor(
    readonly overwritten: OverwrittenFiles,
    git?: GitError,
  ) {
    super(overwriteRefusal(overwritten, BRINGING_STASH_BACK), git?.stderr, git?.stdout)
  }
}

/**
 * Brings a stash back into the working tree, what was staged as staged when git can; drops it afterwards only when
 * `dropAfter` is true and it came back cleanly. If bringing it back conflicts, the stash stays on the stack and the
 * conflicted paths are returned. A refusal changes nothing.
 */
export async function applyStashEntry(folder: string, ref: StashRef, dropAfter: boolean): Promise<StashApplyResult> {
  return applyEntry(folder, await verifiedStash(folder, ref), dropAfter)
}

async function applyEntry(folder: string, entry: StashEntry, dropAfter: boolean): Promise<StashApplyResult> {
  const unfinished = await unfinishedOperation(folder)
  if (unfinished !== null) throw new GitError(unfinishedStashReason(unfinished))
  const untracked = (await stashUntrackedFiles(folder, entry.hash)).map((file) => file.path)
  // Git writes the stash's tracked edits even when something is where an untracked file goes, so look first.
  const { inTheWay, newFolders } = await lookWhereFilesGo(folder, untracked)
  if (inTheWay.length > 0) throw new StashWouldOverwrite({ files: inTheWay, untracked: true })

  try {
    await applyKeepingStaged(folder, entry.hash)
  } catch (error) {
    const conflicts = (await readWorkingTree(folder)).filter((change) => change.conflicted).map((change) => change.path)
    if (conflicts.length > 0) return { message: stashApplyConflictMessage(entry, conflicts), conflicts }
    // Git writes the stash's untracked files even when it refuses the tracked ones. None was there before (see above).
    for (const path of untracked) await rm(insideRepoPath(folder, path), { force: true })
    for (const path of newFolders.reverse()) await rmdir(insideRepoPath(folder, path)).catch(() => {})
    throw overwriteRefused(error) ?? error
  }
  if (!dropAfter) return { message: stashAppliedMessage(entry) }
  await dropByHash(folder, entry.hash)
  return { message: stashPoppedMessage(entry) }
}

/**
 * What stops git from writing these new files: anything at all where one goes, an empty folder included, and a file
 * where one of its folders goes. `newFolders` are the folders git will make for them, each before those inside it.
 */
async function lookWhereFilesGo(folder: string, files: string[]): Promise<{ inTheWay: string[]; newFolders: string[] }> {
  const look = (paths: string[]) =>
    Promise.all(paths.map(async (path) => ({ path, stats: await lstat(insideRepoPath(folder, path)).catch(() => null) })))
  const [parents, places] = await Promise.all([look([...new Set(files.flatMap(foldersAbove))]), look(files)])
  const blocking = [...parents.filter(({ stats }) => stats && !stats.isDirectory()), ...places.filter(({ stats }) => stats)]
  return {
    inTheWay: blocking.map(({ path }) => path),
    newFolders: parents.filter(({ stats }) => !stats).map(({ path }) => path),
  }
}

/** 'a/b/c.txt' → ['a', 'a/b'] */
function foldersAbove(path: string): string[] {
  const names = path.split('/')
  return names.slice(1).map((_, index) => names.slice(0, index + 1).join('/'))
}

/** How `git stash apply --index` says that it's only what was staged that can't come back. */
const INDEX_DOES_NOT_FIT = 'Try without --index'

/**
 * `git stash apply`, with `--index` (what was staged comes back staged) when nothing is staged now: with something
 * staged, git resets the index on the way and would unstage it. Git refuses `--index`, changing nothing, when the
 * staged version no longer fits the commit checked out; the changes then come back not staged.
 */
async function applyKeepingStaged(folder: string, hash: string): Promise<void> {
  // In English whatever the user's language is: what git says is how the refusal of --index is known.
  const apply = (...options: string[]) => runGit(folder, ['stash', 'apply', '--quiet', ...options, hash], { env: { LC_ALL: 'C' } })
  if ((await readWorkingTree(folder)).some((change) => change.stagedHalf !== null)) return void (await apply())
  try {
    await apply('--index')
  } catch (error) {
    if (!(error instanceof GitError && error.stderr.includes(INDEX_DOES_NOT_FIT))) throw error
    await apply()
  }
}

function overwriteRefused(error: unknown): StashWouldOverwrite | null {
  if (!(error instanceof GitError)) return null
  const overwritten = overwrittenFiles(error.stderr, 'merge')
  return overwritten && new StashWouldOverwrite(overwritten, error)
}

/** Drops the stash with this hash from wherever in the stack it is now; nothing if it has gone already. */
async function dropByHash(folder: string, hash: string): Promise<void> {
  const entry = (await readStashes(folder)).find((stash) => stash.hash === hash)
  if (entry) await runGit(folder, ['stash', 'drop', '--quiet', stashRefName(entry.index)])
}

/** Permanently deletes one stash, if it is still where the user saw it. */
export async function dropStashEntry(folder: string, ref: StashRef): Promise<OperationResult> {
  const entry = await verifiedStash(folder, ref)
  await runGit(folder, ['stash', 'drop', '--quiet', stashRefName(entry.index)])
  return { message: stashDroppedMessage(entry) }
}

/**
 * Stashes all uncommitted changes (including untracked files) before a switch or pull; returns the new top
 * stash ref, or null if nothing stashed (clean tree or submodule-only changes).
 */
export async function autoStash(folder: string, message: string): Promise<StashRef | null> {
  const changes = await readWorkingTree(folder)
  if (changes.every((change) => change.kind === 'submodule')) return null
  return (await pushStash(folder, { message, includeUntracked: true })).ref
}

/**
 * Runs `move` (a switch or a pull) with every uncommitted change stashed out of its way, then brings the changes back
 * or leaves them stashed, as `mode` says; `stashed` is null when there was nothing to stash. Once `move` is done it is
 * never reported as failed: changes that can't come back are told as still stashed. When `move` itself fails, the
 * changes are put back and it fails as it did, saying so if they couldn't be, or not cleanly.
 */
export async function withChangesStashed<T>(
  folder: string,
  message: string,
  mode: StashMode,
  move: () => Promise<T>,
): Promise<{ moved: T; stashed: StashedChanges | null }> {
  const ref = await autoStash(folder, message)
  if (ref === null) return { moved: await move(), stashed: null }
  let moved: T
  try {
    moved = await move()
  } catch (error) {
    const putBack = await bringBack(folder, ref)
    if (!keptDespiteAsking(putBack)) throw error
    throw new GitError(failedWithChangesStashed(errorMessage(error), putBack))
  }
  return { moved, stashed: mode === 'keep' ? { kind: 'left' } : await bringBack(folder, ref) }
}

/** Finds the stash by its hash alone: a hook of the move's, or a terminal, may have made another on top of it. */
async function bringBack(folder: string, { hash }: StashRef): Promise<StashedChanges> {
  try {
    const entry = (await readStashes(folder)).find((stash) => stash.hash === hash)
    if (!entry) throw new GitError(STASH_LIST_CHANGED)
    const { conflicts } = await applyEntry(folder, entry, true)
    return conflicts ? { kind: 'conflicts', files: conflicts } : { kind: 'back' }
  } catch (error) {
    const reason = error instanceof StashWouldOverwrite ? bringingBackWouldOverwrite(error.overwritten.files) : errorMessage(error)
    return { kind: 'stuck', reason }
  }
}
