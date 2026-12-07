import type { ChangeHalf, OperationResult, StagingGroup } from '../../../src/types/git'
import { NO_PATHS, halfIn, nothingToStage, nothingToUnstage, stagedMessage, unstagedMessage } from '../../../src/lib/staging'
import { noUncommittedChanges } from '../../../src/lib/workingTree'
import { GitError, runGit } from './runGit'
import { readWorkingTree } from './workingTree'

// Staging and unstaging uncommitted changes, whole: the index is the only thing either writes. Every path is
// checked against a fresh `status` first, so nothing the renderer sends reaches git unless git listed it with
// that half, and a list with one path refused changes nothing.

/**
 * Literal, so a name like '[id].txt' is a file name, not a wildcard. The paths go on git's input, NUL-separated,
 * so no list is too long for a command line and no path is read as an option.
 */
const PATHS_ON_INPUT = ['--pathspec-from-file=-', '--pathspec-file-nul']

/**
 * `git add`: all of a file's changes (a deletion too), an untracked folder whole, a submodule's checked-out
 * commit; a conflicted file is then resolved as it is.
 */
export async function stagePaths(folder: string, paths: string[]): Promise<OperationResult> {
  const named = await halvesNamed(folder, paths, 'unstaged', nothingToStage)
  await runGit(folder, ['--literal-pathspecs', 'add', ...PATHS_ON_INPUT], { input: nulSeparated(named.map(({ path }) => path)) })
  return { message: stagedMessage(paths) }
}

/**
 * `git reset` of the paths, which puts the last commit's version back in the index and leaves the working tree
 * alone; before the first commit, it takes them out of the index (`restore --staged` can't, with no HEAD). A staged
 * move is unstaged whole: its old path too, or the old file would stay deleted in the index.
 */
export async function unstagePaths(folder: string, paths: string[]): Promise<OperationResult> {
  const named = await halvesNamed(folder, paths, 'staged', nothingToUnstage)
  const all = named.flatMap(({ path, half }) => (half.oldPath === undefined ? [path] : [half.oldPath, path]))
  await runGit(folder, ['--literal-pathspecs', 'reset', '--quiet', ...PATHS_ON_INPUT], { input: nulSeparated(all) })
  return { message: unstagedMessage(paths) }
}

interface NamedHalf {
  path: string
  half: ChangeHalf
}

/** Each path's half in `group`, or a refusal naming the first path that has none. */
async function halvesNamed(
  folder: string,
  paths: string[],
  group: StagingGroup,
  refusal: (path: string) => string,
): Promise<NamedHalf[]> {
  if (paths.length === 0) throw new GitError(NO_PATHS)
  const changes = await readWorkingTree(folder)
  return paths.map((path) => {
    const change = changes.find((candidate) => candidate.path === path)
    if (!change) throw new GitError(noUncommittedChanges(path))
    const half = halfIn(change, group)
    if (!half) throw new GitError(refusal(path))
    return { path, half }
  })
}

function nulSeparated(paths: string[]): string {
  return paths.map((path) => `${path}\0`).join('')
}
