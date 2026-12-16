import { basename, join } from 'node:path'
import type { CompareSide } from '../../../src/types/git'
import { type GitFolder, type GitHost, type HostPath, runGitBytesIn } from './host/GitHost'
import { GitError, GitOutputTooLarge } from './host/runGit'

/** What compareSides needs from the data source: where a repository is, which branches it has, and picked files. */
export interface CompareLookup {
  folderOf(repoId: string): Promise<GitFolder>
  /** A file the user picked, by the id the renderer was given (`PickedFiles`), on the host whose files it is among. */
  pickedFileOf(fileId: string): HostPath
  branchNamesOf(folder: GitFolder): Promise<string[]>
  /** A working-tree path made absolute, refused when it leaves the repository. */
  insideFolder(folder: GitFolder, path: string): string
  /** The most a diff, or a branch's file read to be diffed, may be before it is too large (`runGit`'s `maxOutputBytes`). */
  maxOutputBytes: number
}

/** A file on disk to diff, and how to tidy up after (a branch's version is a temporary copy). */
interface Materialized extends HostPath {
  cleanup(): Promise<void>
}

const NOTHING_TO_TIDY = async () => {}

/**
 * Puts both sides on disk and diffs them with `git diff --no-index`. A working-tree or picked file is used
 * where it is; a branch's version is copied out of git as bytes (so binary files stay binary) into a
 * temporary folder, removed afterwards. Git compares on the left side's host: a right side on another host
 * is copied there first.
 */
export async function compareSides(lookup: CompareLookup, left: CompareSide, right: CompareSide): Promise<string> {
  const sides = await Promise.allSettled([materialize(lookup, left), materialize(lookup, right)])
  const ready = sides.flatMap((side) => (side.status === 'fulfilled' ? [side.value] : []))
  try {
    const failed = sides.find((side) => side.status === 'rejected')
    if (failed) throw failed.reason
    const [a, b] = ready as [Materialized, Materialized]
    const beside = await onHost(a.host, b)
    ready.push(beside)
    // Exit code 1 means "the files differ", which is the answer, not a failure.
    return await gitDiffNoIndex(a, beside, lookup.maxOutputBytes)
  } finally {
    await Promise.all(ready.map((side) => side.cleanup()))
  }
}

/** Runs the diff in a temporary folder of the host's, where no repository's config applies. */
async function gitDiffNoIndex(left: Materialized, right: Materialized, maxOutputBytes: number): Promise<string> {
  const { host } = left
  const empty = await host.temporaryFolder('git-manager-diff-')
  try {
    const args = ['diff', '--no-index', '--no-ext-diff', '--', host.toGitPath(left.path), host.toGitPath(right.path)]
    return await host.run(empty, args, { okExitCodes: [1], maxOutputBytes })
  } finally {
    await host.files.rm(empty, { recursive: true, force: true })
  }
}

/** The side as a file on `host`: itself when it is there already, or else a temporary copy. */
async function onHost(host: GitHost, side: Materialized): Promise<Materialized> {
  if (side.host === host) return { ...side, cleanup: NOTHING_TO_TIDY }
  return temporaryCopy(host, basename(side.path), await side.host.files.readFile(side.path))
}

async function materialize(lookup: CompareLookup, side: CompareSide): Promise<Materialized> {
  if (side.kind === 'file') return existingFile(lookup.pickedFileOf(side.fileId))
  const folder = await lookup.folderOf(side.repoId)
  if (side.branch === null) return existingFile({ host: folder.host, path: lookup.insideFolder(folder, side.path) })
  await requireBranch(lookup.branchNamesOf, folder, side.branch)
  // A file too large to read is on the branch: only that failure says something else.
  const read = ['cat-file', 'blob', `${side.branch}:${treePath(side.path)}`]
  const bytes = await runGitBytesIn(folder, read, { maxOutputBytes: lookup.maxOutputBytes }).catch((error: unknown) => {
    throw error instanceof GitOutputTooLarge ? error : new GitError(`${side.path} isn’t on ${side.branch}`)
  })
  return temporaryCopy(folder.host, basename(treePath(side.path)), bytes)
}

/** Writes `bytes` as a file named `name` in a temporary folder of the host's, removed by its cleanup. */
async function temporaryCopy(host: GitHost, name: string, bytes: Buffer): Promise<Materialized> {
  const temporary = await host.temporaryFolder('git-manager-compare-')
  const path = join(temporary, name)
  await host.files.writeFile(path, bytes)
  return { host, path, cleanup: () => host.files.rm(temporary, { recursive: true, force: true }) }
}

async function existingFile({ host, path }: HostPath): Promise<Materialized> {
  const found = await host.files.stat(path).catch(() => null)
  if (!found?.isFile()) throw new GitError(`${path} isn’t a file`)
  return { host, path, cleanup: NOTHING_TO_TIDY }
}

/** Only a branch git listed reaches git, so a "branch" can never be read as an option or a revision expression. */
export async function requireBranch(
  branchNamesOf: (folder: GitFolder) => Promise<string[]>,
  folder: GitFolder,
  branch: string,
): Promise<void> {
  if (!(await branchNamesOf(folder)).includes(branch)) throw new GitError(`No branch named ${branch}`)
}

/** git's tree paths use forward slashes and start at the repository's top folder. */
function treePath(path: string): string {
  return path.trim().replaceAll('\\', '/').replace(/^(\.\/|\/)+/, '')
}
