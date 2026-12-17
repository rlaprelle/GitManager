import type { Hunk, OperationResult, RunRequest, StagingGroup } from '../../../src/types/git'
import { parseUnifiedDiff } from '../../../src/lib/parseDiff'
import {
  changeWithRuns,
  directionFrom,
  hunkText,
  partialHunk,
  patchHeader,
  runChanged,
  runIn,
  runStagedMessage,
  runUnstagedMessage,
  sameHunk,
} from '../../../src/lib/partialStaging'
import { stagePaths, unstagePaths } from './staging'
import { GitError } from './host/runGit'
import { exactFileDiff, readWorkingTree, workingTreeDiff } from './workingTree'
import { type GitFolder, runGitIn } from './host/GitHost'

// Staging or unstaging one run of a file's changes: a patch of its hunk in which only the run changes, applied to the
// index alone (`git apply --cached`; to unstage, `--reverse`). The renderer names the hunk as it saw it, and nothing
// is applied unless the half's diff has that hunk now, read afresh; the patch is made from git's own bytes of it.

/**
 * `group` is the row's: a run not staged is staged, a staged one unstaged. The only run of a half is staged or
 * unstaged as the whole path is, by `stagePaths`/`unstagePaths`. Rejects with GitOutputTooLarge past `maxDiffBytes`.
 */
export async function applyRun(folder: GitFolder, request: RunRequest, group: StagingGroup, maxDiffBytes: number): Promise<OperationResult> {
  const { path } = request
  const changes = await readWorkingTree(folder)
  const change = asGitRefusal(() => changeWithRuns(changes, group, path))
  const shown = await workingTreeDiff(folder, path, group, maxDiffBytes)
  const hunks = shown.kind === 'hunks' ? shown.hunks : []
  const { hunkIndex, whole } = asGitRefusal(() => runIn(hunks, request))
  const message = group === 'unstaged' ? runStagedMessage(path) : runUnstagedMessage(path)
  if (whole) {
    await (group === 'unstaged' ? stagePaths(folder, [path]) : unstagePaths(folder, [path]))
    return { message }
  }
  const exactDiff = await exactFileDiff(folder, change, group, maxDiffBytes)
  const exact = parseUnifiedDiff(exactDiff.toString('latin1'), { exact: true })[hunkIndex]
  // The diff is read twice: a change made in between is caught here.
  if (!exact || !sameHunk(asShown(exact), hunks[hunkIndex]!)) throw new GitError(runChanged(path))
  const { start, end } = request.run
  const patch = partialHunk(exact, (index) => index >= start && index < end, directionFrom(group))
  await applyToIndex(folder, Buffer.concat([Buffer.from(patchHeader(path), 'utf8'), Buffer.from(hunkText(patch), 'latin1')]), group)
  return { message }
}

/** What a check throws, thrown as git's own refusals are. */
function asGitRefusal<T>(check: () => T): T {
  try {
    return check()
  } catch (error) {
    throw new GitError((error as Error).message)
  }
}

/** A hunk read as bytes (a latin1 character each), as the diff on screen read it: UTF-8, with no CR before the line feed. */
function asShown(hunk: Hunk): Hunk {
  return { ...hunk, lines: hunk.lines.map((line) => Buffer.from(line, 'latin1').toString('utf8').replace(/\r$/, '')) }
}

/** `--whitespace=nowarn`: the user's `apply.whitespace` mustn't refuse lines they wrote. */
async function applyToIndex(folder: GitFolder, patch: Buffer, group: StagingGroup): Promise<void> {
  const reverse = group === 'staged' ? ['--reverse'] : []
  await runGitIn(folder, ['apply', '--cached', ...reverse, '--whitespace=nowarn', '-'], { input: patch })
}
