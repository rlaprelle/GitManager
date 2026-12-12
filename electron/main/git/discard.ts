import { lstat, rm } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import {
  NO_PATHS,
  cannotDiscardUntrackedRun,
  discardedMessage,
  refusalToDiscard,
  runDiscardedMessage,
} from '../../../src/lib/discard'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import { changeWithRuns, hunkText, partialHunk, patchHeader, runChanged, runIn, sameHunk } from '../../../src/lib/partialStaging'
import { isBlockingUnfinished, unfinishedReason } from '../../../src/lib/unfinished'
import type { Hunk, OperationResult, RunRequest } from '../../../src/types/git'
import { unfinishedOperation } from './merge'
import { GitError, runGit } from './runGit'
import { type ListedChange, exactFileDiff, readWorkingTree, readWorkingTreeEntries, workingTreeDiff } from './workingTree'

// Discarding uncommitted changes: tracked paths go back to HEAD (unstaging them too), untracked and newly
// staged files go to the Recycle Bin (`trashItem` on desktop; `rm` in headless tests), and a single block of a
// tracked file's unstaged changes is reversed in the working tree alone.

/** Removes an untracked file or folder (moves it to the Recycle Bin in the desktop app). */
export type TrashItem = (fullPath: string) => Promise<void>

/** Fallback removal for unit tests that don't inject Electron's shell.trashItem. */
export const removeDirectly: TrashItem = (fullPath) => rm(fullPath, { recursive: true, force: true })

const PATHS_ON_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul']

/**
 * Discards uncommitted changes for every path in `paths`, putting tracked files back as they were in HEAD and
 * removing untracked files (and newly staged files not in HEAD) through `trashItem`. Refuses, changing nothing,
 * while a merge, rebase, cherry-pick or revert is unfinished, or if any path isn't listed or is a submodule.
 */
export async function discardPaths(folder: string, paths: string[], trashItem: TrashItem = removeDirectly): Promise<OperationResult> {
  await assertNotBlockedByUnfinished(folder)
  if (paths.length === 0) throw new GitError(NO_PATHS)
  const entries = await readWorkingTreeEntries(folder)
  const selected = paths.map((path) => {
    const found = entries.find(({ change }) => change.path === path)
    const refusal = refusalToDiscard(found?.change, path)
    if (refusal !== null) throw new GitError(refusal)
    return found!
  })
  const unique = [...new Map(selected.map((entry) => [entry.change.path, entry])).values()]
  await applyDiscard(folder, unique, trashItem)
  return { message: discardedMessage(unique.map((entry) => entry.change.path)) }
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

async function applyDiscard(folder: string, entries: ListedChange[], trashItem: TrashItem): Promise<void> {
  const restoreFromHead: string[] = []
  const unstageNew: string[] = []
  const toTrash: string[] = []

  for (const { change, inHead } of entries) {
    if (change.untracked) {
      toTrash.push(change.path)
    } else if (change.status === 'R' && change.oldPath !== undefined) {
      restoreFromHead.push(change.oldPath)
      unstageNew.push(change.path)
      toTrash.push(change.path)
    } else if (inHead === null) {
      unstageNew.push(change.path)
      toTrash.push(change.path)
    } else {
      restoreFromHead.push(change.path)
    }
  }

  if (unstageNew.length > 0) {
    await runGit(folder, ['--literal-pathspecs', 'rm', '--cached', '--force', '--quiet', ...PATHS_ON_INPUT], {
      input: nulSeparated(unstageNew),
    })
  }
  if (restoreFromHead.length > 0) {
    await runGit(folder, ['--literal-pathspecs', 'restore', '--source=HEAD', '--staged', '--worktree', ...PATHS_ON_INPUT], {
      input: nulSeparated(restoreFromHead),
    })
  }
  for (const path of toTrash) {
    const fullPath = insideRepoPath(folder, path)
    if (await pathExists(fullPath)) await trashItem(fullPath)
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
