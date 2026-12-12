import { lstat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  cannotDiscardUntrackedRun,
  discardWouldOverwrite,
  discardedMessage,
  notMovedToRecycleBin,
  refusalToDiscard,
  runDiscardedMessage,
} from '../../../src/lib/discard'
import { errorMessage } from '../../../src/lib/errorMessage'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import { changeWithRuns, hunkText, partialHunk, patchHeader, runChanged, runIn, sameHunk } from '../../../src/lib/partialStaging'
import { NO_PATHS } from '../../../src/lib/staging'
import { isBlockingUnfinished, unfinishedReason } from '../../../src/lib/unfinished'
import type { Hunk, OperationResult, RunRequest } from '../../../src/types/git'
import { type PathToRestore, firstInTheWay } from './filesInTheWay'
import { unfinishedOperation } from './merge'
import { GitError, runGit } from './runGit'
import { type ListedChange, exactFileDiff, readWorkingTree, readWorkingTreeEntries, workingTreeDiff } from './workingTree'

// Discarding uncommitted changes: tracked paths go back to HEAD (unstaging them too), files git has no copy of
// (untracked, or new and staged) go to the Recycle Bin, and a single block of a tracked file's unstaged changes is
// reversed in the working tree alone.

/** Moves a file or folder to the Recycle Bin. */
export type TrashItem = (fullPath: string) => Promise<void>

const PATHS_ON_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul']

/**
 * Discards every uncommitted change of the paths in `paths` (a path can have two: the file git was told to forget,
 * and the one still there). Refuses, changing nothing, while a merge, rebase, cherry-pick or revert is unfinished, if
 * any path isn't listed or is a submodule, or if putting one back would overwrite something that isn't being discarded.
 */
export async function discardPaths(folder: string, paths: string[], trashItem: TrashItem): Promise<OperationResult> {
  await assertNotBlockedByUnfinished(folder)
  if (paths.length === 0) throw new GitError(NO_PATHS)
  const unique = [...new Set(paths)]
  const entries = await readWorkingTreeEntries(folder)
  const selected = unique.flatMap((path) => {
    const found = entries.filter(({ change }) => change.path === path)
    const refusal = refusalToDiscard(found[0]?.change, path)
    if (refusal !== null) throw new GitError(refusal)
    return found
  })
  await applyDiscard(folder, planFor(selected), trashItem)
  return { message: discardedMessage(unique) }
}

/**
 * Discards one run of a tracked, non-conflicted file's unstaged changes, reverting those lines in the working tree
 * back to the index (staged changes stay staged). The file's only unstaged run restores the working tree from the index.
 */
export async function discardFileRun(folder: string, request: RunRequest, maxDiffBytes: number): Promise<OperationResult> {
  await assertNotBlockedByUnfinished(folder)
  const { path } = request
  const changes = await readWorkingTree(folder)
  const change = asGitRefusal(() => changeWithRuns(changes, 'unstaged', path))
  if (change.untracked) throw new GitError(cannotDiscardUntrackedRun(path))
  const shown = await workingTreeDiff(folder, path, 'unstaged', maxDiffBytes)
  const hunks = shown.kind === 'hunks' ? shown.hunks : []
  const { hunkIndex, whole } = asGitRefusal(() => runIn(hunks, request))
  const message = runDiscardedMessage(path)
  if (whole) {
    await runGit(folder, ['--literal-pathspecs', 'restore', '--worktree', ...PATHS_ON_INPUT], { input: nulSeparated([path]) })
    return { message }
  }
  const exactDiff = await exactFileDiff(folder, change, 'unstaged', maxDiffBytes)
  const exact = parseUnifiedDiff(exactDiff.toString('latin1'), { exact: true })[hunkIndex]
  if (!exact || !sameHunk(asShown(exact), hunks[hunkIndex]!)) throw new GitError(runChanged(path))
  const { start, end } = request.run
  const patch = partialHunk(exact, (index) => index >= start && index < end, 'unstage')
  await runGit(folder, ['apply', '--reverse', '--whitespace=nowarn', '-'], {
    input: Buffer.concat([Buffer.from(patchHeader(path), 'utf8'), Buffer.from(hunkText(patch), 'latin1')]),
  })
  return { message }
}

async function assertNotBlockedByUnfinished(folder: string): Promise<void> {
  const unfinished = await unfinishedOperation(folder)
  if (isBlockingUnfinished(unfinished)) throw new GitError(unfinishedReason(unfinished))
}

interface DiscardPlan {
  toTrash: string[]
  /** New files the index has and HEAD doesn't. */
  toForget: string[]
  toRestore: PathToRestore[]
}

function planFor(entries: ListedChange[]): DiscardPlan {
  const plan: DiscardPlan = { toTrash: [], toForget: [], toRestore: [] }
  for (const { change, inHead, inIndex } of entries) {
    const isMove = change.oldPath !== undefined
    if (isMove) plan.toRestore.push({ path: change.oldPath!, change: change.path, known: false })
    else if (inHead !== null) plan.toRestore.push({ path: change.path, change: change.path, known: inIndex !== null || change.conflicted })
    if (!isMove && inHead !== null) continue
    plan.toTrash.push(change.path)
    if (!change.untracked) plan.toForget.push(change.path)
  }
  return plan
}

/** The Recycle Bin comes first: a file it refuses then stops everything before anything is lost for good. */
async function applyDiscard(folder: string, { toTrash, toForget, toRestore }: DiscardPlan, trashItem: TrashItem): Promise<void> {
  const trashed = new Set(toTrash)
  const trashedFolders = toTrash.filter((path) => path.endsWith('/'))
  const leaving = (path: string) => trashed.has(path) || trashedFolders.some((parent) => path.startsWith(parent))
  const blocked = await firstInTheWay(folder, toRestore, leaving)
  if (blocked) throw new GitError(discardWouldOverwrite(blocked.change, blocked.inTheWay))

  for (const path of toTrash) {
    const fullPath = insideRepoPath(folder, path)
    if (!(await pathExists(fullPath))) continue
    await trashItem(fullPath).catch((error: unknown) => {
      throw new GitError(notMovedToRecycleBin(path, errorMessage(error)))
    })
  }
  const run = (paths: string[], ...command: string[]) =>
    runGit(folder, ['--literal-pathspecs', ...command, ...PATHS_ON_INPUT], { input: nulSeparated(paths) })
  if (toForget.length > 0) await run(toForget, 'rm', '--cached', '--force', '--quiet')
  if (toRestore.length > 0) {
    await run(toRestore.map(({ path }) => path), 'restore', '--source=HEAD', '--staged', '--worktree')
  }
}

async function pathExists(fullPath: string): Promise<boolean> {
  return (await lstat(fullPath).catch(() => null)) !== null
}

/** Resolves a working-tree path (stripping a folder's trailing '/') inside `folder`, refusing anything outside. */
export function insideRepoPath(folder: string, path: string): string {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path
  const full = resolve(folder, trimmed)
  const rel = relative(folder, full)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new GitError(`${path} is outside the repository`)
  }
  return full
}

function nulSeparated(paths: string[]): string {
  return paths.map((path) => `${path}\0`).join('')
}

function asGitRefusal<T>(check: () => T): T {
  try {
    return check()
  } catch (error) {
    throw new GitError((error as Error).message)
  }
}

function asShown(hunk: Hunk): Hunk {
  return { ...hunk, lines: hunk.lines.map((line) => Buffer.from(line, 'latin1').toString('utf8').replace(/\r$/, '')) }
}
