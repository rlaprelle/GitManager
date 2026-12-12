import { isBlockingUnfinished } from '../../../src/lib/discard'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import {
  NOTHING_TO_STASH,
  NO_COMMIT_TO_STASH,
  ONLY_UNTRACKED_TO_STASH,
  STASH_LIST_CHANGED,
  parseStashSubject,
  stashAppliedMessage,
  stashApplyConflictMessage,
  stashCreatedMessage,
  stashDroppedMessage,
  stashOverwriteRefusal,
  stashPoppedMessage,
  stashRefName,
  unfinishedStashApplyReason,
  unfinishedStashReason,
} from '../../../src/lib/stash'
import type { FileChange, Hunk, OperationResult, StashApplyResult, StashEntry, StashRef, StashRequest } from '../../../src/types/git'
import { checkedOutBranch, unfinishedOperation } from './merge'
import { overwrittenFiles, parseNameStatus } from './parse'
import { GitError, runGit } from './runGit'
import { readWorkingTree } from './workingTree'

// Stashing uncommitted changes and bringing them back, using git's own stash stack (`refs/stash`).
// Every read/write on an existing stash checks its full hash at `stash@{index}`, so a stack that shifted outside
// the app never acts on the wrong stash.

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

/** Lists tracked changes (`^1..hash`) and, when the stash includes untracked files, its 3rd parent (`^3`). */
async function stashFileLists(folder: string, hash: string): Promise<StashFileLists> {
  const [trackedOut, thirdParent] = await Promise.all([
    runGit(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '-M', `${hash}^1`, hash]),
    runGit(folder, ['rev-parse', '--quiet', '--verify', `${hash}^3^{commit}`], { okExitCodes: [1] }),
  ])
  const tracked = parseNameStatus(trackedOut)
  const untracked = thirdParent.trim()
    ? parseNameStatus(await runGit(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '--root', `${hash}^3`]))
    : []
  return { tracked, untracked }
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

/** Puts uncommitted changes onto the stash stack. Refuses on unborn HEAD, nothing to stash, or blocking unfinished op. */
export async function createStash(folder: string, { message, includeUntracked }: StashRequest): Promise<OperationResult> {
  const [unfinished, head, changes, branch] = await Promise.all([
    unfinishedOperation(folder),
    runGit(folder, ['rev-parse', '--quiet', '--verify', 'HEAD^{commit}'], { okExitCodes: [1] }),
    readWorkingTree(folder),
    checkedOutBranch(folder),
  ])
  if (isBlockingUnfinished(unfinished)) throw new GitError(unfinishedStashReason(unfinished))
  if (!head.trim()) throw new GitError(NO_COMMIT_TO_STASH)
  if (changes.length === 0) throw new GitError(NOTHING_TO_STASH)
  if (!includeUntracked && changes.every((change) => change.untracked)) throw new GitError(ONLY_UNTRACKED_TO_STASH)

  const trimmed = message.trim()
  const args = ['stash', 'push', '--quiet', ...(includeUntracked ? ['--include-untracked'] : []), ...(trimmed ? ['-m', trimmed] : [])]
  await runGit(folder, args)
  return { message: stashCreatedMessage(trimmed, branch) }
}

/**
 * Brings a stash back into the working tree; drops it afterwards only when `dropAfter` is true and apply exited cleanly.
 * If bringing it back conflicts, the stash stays on the stack and the conflicted paths are returned.
 */
export async function applyStashEntry(folder: string, ref: StashRef, dropAfter: boolean): Promise<StashApplyResult> {
  const unfinished = await unfinishedOperation(folder)
  if (unfinished !== null) throw new GitError(unfinishedStashApplyReason(unfinished))
  const entry = await verifiedStash(folder, ref)
  const name = stashRefName(entry.index)
  try {
    await runGit(folder, ['stash', 'apply', '--quiet', name])
  } catch (error) {
    const conflicted = (await readWorkingTree(folder)).filter((change) => change.conflicted).map((change) => change.path)
    if (conflicted.length > 0) {
      return { message: stashApplyConflictMessage(entry, conflicted), conflicts: conflicted }
    }
    if (error instanceof GitError) {
      const blocked = overwrittenFiles(error.stderr, 'merge')
      if (blocked) throw new GitError(stashOverwriteRefusal(blocked.files, blocked.untracked), error.stderr, error.stdout)
    }
    throw error
  }
  if (dropAfter) {
    await runGit(folder, ['stash', 'drop', '--quiet', name])
    return { message: stashPoppedMessage(entry) }
  }
  return { message: stashAppliedMessage(entry) }
}

/** Permanently deletes one stash entry after verifying its hash. */
export async function dropStashEntry(folder: string, ref: StashRef): Promise<OperationResult> {
  const entry = await verifiedStash(folder, ref)
  await runGit(folder, ['stash', 'drop', '--quiet', stashRefName(entry.index)])
  return { message: stashDroppedMessage(entry) }
}

/**
 * Stashes all uncommitted changes (including untracked files) before a switch or pull; returns the new top
 * stash ref, or null if the working tree was already clean.
 */
export async function autoStash(folder: string, message: string): Promise<StashRef | null> {
  if ((await readWorkingTree(folder)).length === 0) return null
  await createStash(folder, { message, includeUntracked: true })
  const [created] = await readStashes(folder)
  return { index: created!.index, hash: created!.hash }
}

/** Best-effort rollback of an auto-stash when the switch or pull that followed it failed. */
export async function restoreAutoStash(folder: string, ref: StashRef): Promise<void> {
  await applyStashEntry(folder, ref, true).catch(() => {})
}
