import { errorMessage } from '../../../src/lib/errorMessage'
import { type OverwrittenFiles, overwriteRefusal } from '../../../src/lib/overwrite'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import {
  BRINGING_STASH_BACK,
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  STASH_MOVED_SINCE,
  type StashedChanges,
  bringingBackWouldConflict,
  bringingBackWouldOverwrite,
  failedWithChangesStashed,
  keptDespiteAsking,
  parseStashSubject,
  stashAppliedMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashPoppedMessage,
  stashRefName,
  stashRefusal,
  stashWouldConflict,
  unfinishedStashReason,
} from '../../../src/lib/stash'
import type {
  ConflictFile,
  FileChange,
  Hunk,
  OperationResult,
  StashEntry,
  StashMode,
  StashPreview,
  StashRef,
  StashRequest,
  StashResolutions,
} from '../../../src/types/git'
import { insideRepoPath } from './discard'
import { checkedOutBranch, parseTreeChanges, unfinishedOperation } from './merge'
import { overwrittenFiles, parseNameStatus } from './parse'
import { GitError } from './host/runGit'
import { type SettledStash, type StashPlan, planStash, settleStash, stashConflictFiles } from './settledStash'
import { foldersAbove } from './unsurePlaces'
import { readWorkingTree } from './workingTree'
import { type GitFolder, runGitIn } from './host/GitHost'

// Stashing uncommitted changes and bringing them back, using git's own stash stack (`refs/stash`).
// A stash is known by its hash, never by its place in the stack alone, which shifts whenever one is made or dropped.

const UNIT = '\x1f'
const STASH_LIST_FORMAT = '%H%x1f%aI%x1f%gs'

/** How many stashes the repository holds; 0 when there are none. The repository list has it from `readSummaryStatus`. */
export async function readStashCount(folder: GitFolder): Promise<number> {
  const output = await runGitIn(folder, ['stash', 'list', '--format=%H'])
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

export async function readStashes(folder: GitFolder): Promise<StashEntry[]> {
  return parseStashList(await runGitIn(folder, ['stash', 'list', `--format=${STASH_LIST_FORMAT}`]))
}

/** Ensures `stash@{index}` still points at `hash`, refusing if the stack shifted. */
async function verifiedStash(folder: GitFolder, ref: StashRef): Promise<StashEntry> {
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
async function stashUntrackedFiles(folder: GitFolder, hash: string): Promise<FileChange[]> {
  const thirdParent = await runGitIn(folder, ['rev-parse', '--quiet', '--verify', `${hash}^3^{commit}`], { okExitCodes: [1] })
  if (!thirdParent.trim()) return []
  return parseNameStatus(await runGitIn(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '--root', `${hash}^3`]))
}

/** Lists tracked changes (`^1..hash`) and, when the stash includes untracked files, its 3rd parent (`^3`). */
async function stashFileLists(folder: GitFolder, hash: string): Promise<StashFileLists> {
  const [trackedOut, untracked] = await Promise.all([
    runGitIn(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '-M', `${hash}^1`, hash]),
    stashUntrackedFiles(folder, hash),
  ])
  return { tracked: parseNameStatus(trackedOut), untracked }
}

/** Every file changed or added (including untracked files) in one stash. */
export async function readStashFiles(folder: GitFolder, ref: StashRef): Promise<FileChange[]> {
  const entry = await verifiedStash(folder, ref)
  const { tracked, untracked } = await stashFileLists(folder, entry.hash)
  return [...tracked, ...untracked]
}

/** The unified diff of one file held in a stash (tracked or untracked). Respects `maxDiffBytes`. */
export async function readStashFileDiff(folder: GitFolder, ref: StashRef, path: string, maxDiffBytes: number): Promise<Hunk[]> {
  const entry = await verifiedStash(folder, ref)
  const { tracked, untracked } = await stashFileLists(folder, entry.hash)
  const trackedFile = tracked.find((file) => file.path === path)
  if (trackedFile) {
    const paths = trackedFile.oldPath ? [trackedFile.oldPath, trackedFile.path] : [trackedFile.path]
    const diff = await runGitIn(
      folder,
      ['--literal-pathspecs', 'diff-tree', '-r', '-p', '--no-ext-diff', '--no-commit-id', '-M', `${entry.hash}^1`, entry.hash, '--', ...paths],
      { maxOutputBytes: maxDiffBytes },
    )
    return parseUnifiedDiff(diff)
  }
  const untrackedFile = untracked.find((file) => file.path === path)
  if (untrackedFile) {
    const diff = await runGitIn(
      folder,
      ['--literal-pathspecs', 'diff-tree', '-r', '-p', '--no-ext-diff', '--no-commit-id', '--root', `${entry.hash}^3`, '--', untrackedFile.path],
      { maxOutputBytes: maxDiffBytes },
    )
    return parseUnifiedDiff(diff)
  }
  throw new GitError(`${path} is not in ${stashRefName(ref.index)}`)
}

/** Current top commit hash at `refs/stash`, or null when the stash list is empty. */
async function stashTip(folder: GitFolder): Promise<string | null> {
  const hash = await runGitIn(folder, ['rev-parse', '--quiet', '--verify', 'refs/stash^{commit}'], { okExitCodes: [1] })
  return hash.trim() || null
}

/** Puts uncommitted changes onto `refs/stash` and checks that `refs/stash` moved so submodules never silently no-op. */
async function pushStash(folder: GitFolder, { message, includeUntracked }: StashRequest): Promise<{ ref: StashRef; message: string }> {
  const [unfinished, head, changes, branch, before] = await Promise.all([
    unfinishedOperation(folder),
    runGitIn(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], { okExitCodes: [1] }),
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
  await runGitIn(folder, args)
  const after = await stashTip(folder)
  if (!after || after === before) throw new GitError(NOTHING_TO_STASH)
  return { ref: { index: 0, hash: after }, message: stashCreatedMessage(trimmed, branch) }
}

/** Puts uncommitted changes onto the stash stack. Refuses on unborn HEAD, nothing to stash, or blocking unfinished op. */
export async function createStash(folder: GitFolder, request: StashRequest): Promise<OperationResult> {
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

/** Bringing a stash back would conflict, and the conflicts weren't resolved. Nothing was changed. */
class StashWouldConflict extends GitError {
  constructor(
    readonly entry: StashEntry,
    readonly preview: StashPreview,
  ) {
    super(stashRefusal(entry, preview) ?? stashWouldConflict(entry, preview.conflicts))
  }
}

/** Everything a preview of a stash and bringing it back both need, worked out the same way for each. */
interface StashReturnPlan {
  plan: StashPlan
  preview: StashPreview
  /** The stash's untracked files, and the folders git will make for them, each before those inside it. */
  untracked: string[]
  newFolders: string[]
}

/** What bringing the stash back would do. Changes nothing. */
export async function previewStash(folder: GitFolder, ref: StashRef): Promise<StashPreview> {
  return (await planReturn(folder, await verifiedStash(folder, ref))).preview
}

/**
 * The three versions of each file the user can resolve, refused if the files have changed since the preview, or if the
 * stash can't come back now whatever is resolved (something stands where its changes go).
 */
export async function stashConflicts(folder: GitFolder, ref: StashRef, onto: string): Promise<ConflictFile[]> {
  const entry = await verifiedStash(folder, ref)
  const { plan, preview } = await planReturn(folder, entry)
  if (plan.onto !== onto) throw new GitError(STASH_MOVED_SINCE)
  const refusal = stashRefusal(entry, preview)
  if (refusal !== null) throw new GitError(refusal)
  return stashConflictFiles(folder, plan)
}

async function planReturn(folder: GitFolder, entry: StashEntry): Promise<StashReturnPlan> {
  const unfinished = await unfinishedOperation(folder)
  if (unfinished !== null) throw new GitError(unfinishedStashReason(unfinished))
  const untracked = (await stashUntrackedFiles(folder, entry.hash)).map((file) => file.path)
  // Git writes the stash's tracked edits even when something is where an untracked file goes, so look first.
  const [{ inTheWay, newFolders }, plan] = await Promise.all([lookWhereFilesGo(folder, untracked), planStash(folder, entry.hash, untracked)])
  const tracked = await trackedFilesInTheWay(folder, plan)
  const blockedBy = { changed: tracked.changed, untracked: [...tracked.untracked, ...inTheWay] }
  return { plan, preview: { ...plan.comesTo, onto: plan.onto, blockedBy }, untracked, newFolders }
}

/**
 * What the stash's tracked files would overwrite: files with changes not staged (one deleted but not staged is simply
 * put back), and files git has no copy of where it adds one, ignored ones included, which git would overwrite without
 * a word. Known beforehand, so that nobody resolves conflicts only to be refused. Git looks again when the stash is
 * applied, and what else it finds (a folder where a file goes) is its to say.
 */
async function trackedFilesInTheWay(folder: GitFolder, { onto, merged }: StashPlan): Promise<OverwrittenFiles> {
  const [diff, working] = await Promise.all([
    runGitIn(folder, ['diff-tree', '-r', '-z', '--no-renames', onto, merged.tree]),
    readWorkingTree(folder),
  ])
  const changes = parseTreeChanges(diff).filter((change) => !change.submodule)
  const paths = new Set(changes.map((change) => change.path))
  const { untracked, otherwiseSpelt } = await filesInPlaceOf(folder, changes.filter((change) => change.added).map((change) => change.path))
  for (const path of otherwiseSpelt) paths.add(path)
  const changed = working.filter((change) => paths.has(change.path) && !change.untracked && change.unstagedHalf && change.unstagedHalf.status !== 'D')
  return { changed: changed.map((change) => change.path), untracked }
}

/**
 * What is where the stash adds these files. On Windows and macOS a file is found by its name in any capitals, and git
 * would overwrite it all the same, so one git doesn't track is in the way however it is spelt. When git tracks it under
 * the other spelling (`otherwiseSpelt`), the stash only changed the capitals: it is that file, not one in its way.
 */
async function filesInPlaceOf(folder: GitFolder, added: string[]): Promise<{ untracked: string[]; otherwiseSpelt: string[] }> {
  const look = (path: string) => folder.host.files.lstatExactly(insideRepoPath(folder, path)).catch(() => null)
  const places = await Promise.all(added.map(async (path) => ({ path, file: await look(path) })))
  const taken = places.flatMap(({ path, file }) => (file && !file.isDirectory() ? [{ path, file }] : []))
  if (taken.length === 0) return { untracked: [], otherwiseSpelt: [] }

  const tracked = (await runGitIn(folder, ['ls-files', '-z'])).split('\0').filter(Boolean)
  const found = await Promise.all(
    taken.map(async ({ path, file }) => {
      const spellings = tracked.filter((name) => name.toLowerCase() === path.toLowerCase())
      const files = await Promise.all(spellings.map(async (name) => ({ name, file: await look(name) })))
      return { path, trackedAs: files.find((other) => other.file?.ino === file.ino && other.file.dev === file.dev)?.name }
    }),
  )
  return {
    untracked: found.filter(({ trackedAs }) => trackedAs === undefined).map(({ path }) => path),
    otherwiseSpelt: found.flatMap(({ trackedAs }) => trackedAs ?? []),
  }
}

/**
 * Brings a stash back into the working tree, what was staged as staged when that fits; drops it afterwards only when
 * `dropAfter` is true. A stash that conflicts needs the user's text for each file (`resolved`), and is refused without,
 * or when the files have changed since that text was chosen. A refusal changes nothing, and no conflict marker is ever
 * written into a file.
 */
export async function applyStashEntry(
  folder: GitFolder,
  ref: StashRef,
  dropAfter: boolean,
  resolved?: StashResolutions,
): Promise<OperationResult> {
  return applyEntry(folder, await verifiedStash(folder, ref), dropAfter, resolved)
}

async function applyEntry(folder: GitFolder, entry: StashEntry, dropAfter: boolean, resolved?: StashResolutions): Promise<OperationResult> {
  const { plan, preview, untracked, newFolders } = await planReturn(folder, entry)
  if (resolved && resolved.onto !== plan.onto) throw new GitError(STASH_MOVED_SINCE)
  const { blockedBy } = preview
  if (blockedBy.changed.length > 0 || blockedBy.untracked.length > 0) throw new StashWouldOverwrite(blockedBy)
  if (preview.unresolvable.length > 0 || (preview.conflicts.length > 0 && !resolved)) throw new StashWouldConflict(entry, preview)
  const settled = await settleStash(folder, entry.hash, plan, resolved?.files ?? [])

  try {
    await applyKeepingStaged(folder, settled)
  } catch (error) {
    // Git writes the stash's untracked files even when it refuses the tracked ones. None was there before (see above).
    for (const path of untracked) await folder.host.files.rm(insideRepoPath(folder, path), { force: true })
    for (const path of newFolders.reverse()) await folder.host.files.rmdir(insideRepoPath(folder, path)).catch(() => {})
    throw overwriteRefused(error) ?? error
  }
  // Only the index: the files are as the user wants them.
  if (settled.nothingStaged) await runGitIn(folder, ['read-tree', '--reset', plan.onto])
  if (!dropAfter) return { message: stashAppliedMessage(entry) }
  await dropByHash(folder, entry.hash)
  return { message: stashPoppedMessage(entry) }
}

/**
 * What stops git from writing these new files: anything at all where one goes, an empty folder included, and a file
 * where one of its folders goes. `newFolders` are the folders git will make for them, each before those inside it.
 */
async function lookWhereFilesGo(folder: GitFolder, files: string[]): Promise<{ inTheWay: string[]; newFolders: string[] }> {
  const look = (paths: string[]) =>
    Promise.all(paths.map(async (path) => ({ path, stats: await folder.host.files.lstat(insideRepoPath(folder, path)).catch(() => null) })))
  const [parents, places] = await Promise.all([look([...new Set(files.flatMap(foldersAbove))]), look(files)])
  const blocking = [...parents.filter(({ stats }) => stats && !stats.isDirectory()), ...places.filter(({ stats }) => stats)]
  return {
    inTheWay: blocking.map(({ path }) => path),
    newFolders: parents.filter(({ stats }) => !stats).map(({ path }) => path),
  }
}

/**
 * `git stash apply` of a settled stash, with `--index` (what was staged comes back staged) when nothing is staged now:
 * with something staged, git resets the index on the way and would unstage it. In English whatever the user's
 * language is: what git says is how changes in the way are known.
 */
async function applyKeepingStaged(folder: GitFolder, settled: SettledStash): Promise<void> {
  const somethingStaged = (await readWorkingTree(folder)).some((change) => change.stagedHalf !== null)
  await runGitIn(folder, ['stash', 'apply', '--quiet', ...(somethingStaged ? [] : ['--index']), settled.hash], { env: { LC_ALL: 'C' } })
}

function overwriteRefused(error: unknown): StashWouldOverwrite | null {
  if (!(error instanceof GitError)) return null
  const overwritten = overwrittenFiles(error.stderr, 'merge')
  return overwritten && new StashWouldOverwrite(overwritten, error)
}

/** Drops the stash with this hash from wherever in the stack it is now; nothing if it has gone already. */
async function dropByHash(folder: GitFolder, hash: string): Promise<void> {
  const entry = (await readStashes(folder)).find((stash) => stash.hash === hash)
  if (entry) await runGitIn(folder, ['stash', 'drop', '--quiet', stashRefName(entry.index)])
}

/** Permanently deletes one stash, if it is still where the user saw it. */
export async function dropStashEntry(folder: GitFolder, ref: StashRef): Promise<OperationResult> {
  const entry = await verifiedStash(folder, ref)
  await runGitIn(folder, ['stash', 'drop', '--quiet', stashRefName(entry.index)])
  return { message: stashDroppedMessage(entry) }
}

/**
 * Stashes all uncommitted changes (including untracked files) before a switch or pull; returns the new top
 * stash ref, or null if nothing stashed (clean tree or submodule-only changes).
 */
export async function autoStash(folder: GitFolder, message: string): Promise<StashRef | null> {
  const changes = await readWorkingTree(folder)
  if (changes.every((change) => change.kind === 'submodule')) return null
  return (await pushStash(folder, { message, includeUntracked: true })).ref
}

/**
 * Runs `move` (a switch or a pull) with every uncommitted change stashed out of its way, then brings the changes back
 * or leaves them stashed, as `mode` says; `stashed` is null when there was nothing to stash. Once `move` is done it is
 * never reported as failed: changes that can't come back are told as still stashed. When `move` itself fails, the
 * changes are put back and it fails as it did, saying so if they couldn't be.
 */
export async function withChangesStashed<T>(
  folder: GitFolder,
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
async function bringBack(folder: GitFolder, { hash }: StashRef): Promise<StashedChanges> {
  try {
    const entry = (await readStashes(folder)).find((stash) => stash.hash === hash)
    if (!entry) throw new GitError(STASH_LIST_CHANGED)
    await applyEntry(folder, entry, true)
    return { kind: 'back' }
  } catch (error) {
    return stillStashed(error)
  }
}

/** Why the changes are still in their stash, and whether resolving its conflicts is all it takes to bring them back. */
function stillStashed(error: unknown): StashedChanges {
  if (error instanceof StashWouldOverwrite) {
    return { kind: 'stuck', reason: bringingBackWouldOverwrite([...error.overwritten.changed, ...error.overwritten.untracked]) }
  }
  if (!(error instanceof StashWouldConflict)) return { kind: 'stuck', reason: errorMessage(error) }
  const { entry, preview } = error
  const reason = bringingBackWouldConflict(preview)
  return preview.unresolvable.length > 0 ? { kind: 'stuck', reason } : { kind: 'stuck', reason, toResolve: { stash: entry, preview } }
}
