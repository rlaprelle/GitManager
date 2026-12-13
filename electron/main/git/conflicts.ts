import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolutionsProblem } from '../../../src/lib/merge'
import type { ConflictFile, MergeResolution } from '../../../src/types/git'
import type { MergedTree, Stage } from './merge'
import { GitError, runGit, runGitBytes } from './runGit'
import { isOnlyUnsurelyPlaced } from './unsurePlaces'

/*
 * The files a merge worked out in memory (`mergeTree`) conflicts in: which the user can resolve in the app, their
 * three versions, and the merged tree with the user's text in their place. For a branch being merged (`merge.ts`)
 * and a stash being brought back (`settledStash.ts`) alike; nothing here touches the working tree, the repository's
 * index or a ref.
 */

/** A regular file (plain or executable); anything else (a link, a submodule) can't be resolved as text. */
const REGULAR_FILE_MODES = new Set(['100644', '100755'])

/** git calls a file binary when its first 8000 bytes hold a NUL; the app does the same. */
const BINARY_SNIFF_BYTES = 8000

const LFS_POINTER = 'version https://git-lfs.github.com/spec/'

/** Splits the conflicted files into those the user can resolve as text and those that need a terminal. */
export async function sortConflicts(folder: string, { stages, messages }: MergedTree): Promise<{ conflicts: string[]; unresolvable: string[] }> {
  const listed = [...new Set(stages.map((stage) => stage.path))]
  const paths = listed.filter((path) => !isOnlyUnsurelyPlaced(messages, path))
  const resolvable = await Promise.all(paths.map((path) => isResolvableAsText(folder, stagesOf(stages, path))))
  return {
    conflicts: paths.filter((_, index) => resolvable[index]),
    unresolvable: paths.filter((_, index) => !resolvable[index]),
  }
}

function stagesOf(stages: Stage[], path: string): Stage[] {
  return stages.filter((stage) => stage.path === path)
}

/**
 * Both sides still have the file, every version is a regular file the app can show and write back
 * exactly, and the only thing clashing is its text.
 */
async function isResolvableAsText(folder: string, stages: Stage[]): Promise<boolean> {
  const has = (n: number) => stages.some((stage) => stage.stage === n)
  if (!has(2) || !has(3)) return false
  if (!stages.every((stage) => REGULAR_FILE_MODES.has(stage.mode))) return false
  if (modesClash(stages)) return false
  const contents = await Promise.all(stages.map((stage) => blob(folder, stage.oid)))
  return contents.every(isEditableText)
}

/**
 * The executable bit, settled differently by each branch with no earlier version to say which of
 * them changed it: both added the file, one of them executable. Git counts that as a conflict (on
 * its own, when the text is the same), and a resolver that shows text has no way to ask about it.
 */
function modesClash(stages: Stage[]): boolean {
  const modeOf = (n: number) => stages.find((stage) => stage.stage === n)?.mode
  const [base, ours, theirs] = [modeOf(1), modeOf(2), modeOf(3)]
  return ours !== theirs && base !== ours && base !== theirs
}

/**
 * Not binary, not a Git LFS pointer, and valid UTF-8: text in another encoding would come back
 * from the app changed (every byte UTF-8 can't read becomes U+FFFD).
 */
function isEditableText(bytes: Buffer): boolean {
  if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return false
  const text = bytes.toString('utf8')
  return !text.startsWith(LFS_POINTER) && Buffer.from(text, 'utf8').equals(bytes)
}

async function blob(folder: string, oid: string): Promise<Buffer> {
  return runGitBytes(folder, ['cat-file', 'blob', oid])
}

/** The three versions of each of these files, which the user can resolve. */
export async function conflictFiles(folder: string, stages: Stage[], paths: string[]): Promise<ConflictFile[]> {
  return Promise.all(paths.map((path) => conflictFile(folder, stages, path)))
}

async function conflictFile(folder: string, stages: Stage[], path: string): Promise<ConflictFile> {
  const text = async (n: number) => {
    const stage = stagesOf(stages, path).find((candidate) => candidate.stage === n)
    return stage ? (await blob(folder, stage.oid)).toString('utf8') : null
  }
  const [base, ours, theirs] = await Promise.all([text(1), text(2), text(3)])
  return { path, base, ours: ours ?? '', theirs: theirs ?? '' }
}

/** The merged tree with each conflicted file replaced by the user's text. */
export async function treeWithResolutions(
  folder: string,
  tree: string,
  stages: Stage[],
  conflicts: string[],
  resolutions: MergeResolution[],
): Promise<string> {
  const problem = resolutionsProblem(conflicts, resolutions)
  if (problem) throw new GitError(problem)
  if (resolutions.length === 0) return tree
  return editedTree(folder, tree, async (index, scratch) => {
    for (const [n, resolution] of resolutions.entries()) {
      const oid = await storeText(folder, join(scratch, `resolved-${n}`), resolution)
      const mode = mergedMode(stagesOf(stages, resolution.path))
      await runGit(folder, ['update-index', '--cacheinfo', `${mode},${oid},${resolution.path}`], { env: index })
    }
  })
}

/** The tree with these files as another tree has them, or null when that one hasn't all of them. */
export async function treeWithFilesFrom(folder: string, tree: string, other: string, paths: string[]): Promise<string | null> {
  if (paths.length === 0) return tree
  const listing = await runGit(folder, ['--literal-pathspecs', 'ls-tree', '-r', '-z', '--full-tree', other, '--', ...paths])
  if (listing.split('\0').filter(Boolean).length !== paths.length) return null
  return editedTree(folder, tree, async (index) => {
    await runGit(folder, ['update-index', '-z', '--index-info'], { env: index, input: listing })
  })
}

/** Writes a tree made by editing another in an index of its own, so that the repository's index isn't touched. */
async function editedTree(
  folder: string,
  tree: string,
  edit: (index: Record<string, string>, scratch: string) => Promise<void>,
): Promise<string> {
  const scratch = await mkdtemp(join(tmpdir(), 'git-manager-merge-'))
  try {
    const index = { GIT_INDEX_FILE: join(scratch, 'index') }
    await runGit(folder, ['read-tree', tree], { env: index })
    await edit(index, scratch)
    return (await runGit(folder, ['write-tree'], { env: index })).trim()
  } finally {
    await rm(scratch, { recursive: true, force: true })
  }
}

/** The three-way answer for a file's mode: theirs if only they changed it (a new executable bit), else ours. Modes that clash never get here. */
function mergedMode(stages: Stage[]): string {
  const modeOf = (n: number) => stages.find((stage) => stage.stage === n)?.mode
  return modeOf(2) === modeOf(1) ? modeOf(3)! : modeOf(2)!
}

/**
 * Stores the text exactly as given. It came from blobs and is already in the form git stores, so
 * running the file's filters again (line endings, encodings) would change what the user saw.
 */
async function storeText(folder: string, scratchFile: string, resolution: MergeResolution): Promise<string> {
  await writeFile(scratchFile, resolution.text, 'utf8')
  return (await runGit(folder, ['hash-object', '-w', '--no-filters', '--', scratchFile])).trim()
}
