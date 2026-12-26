import { join, normalize } from 'node:path'
import { FOLDER_NOT_FOUND, NOT_A_REPOSITORY } from '../../../src/lib/worktrees'
import { folderKey } from '../folders'
import { type GitFolder, appPathOf, isFolderOn, runGitIn } from './host/GitHost'
import { GitError } from './host/runGit'

/** The folders of one repository: its main working folder, and the worktrees linked to it. */
export interface RepositoryFamily {
  /** The git folder they share, as an app path. */
  commonDir: string
  /**
   * The main working folder; null when git names none: asked from a worktree of a bare repository, or of one whose git
   * folder is kept elsewhere (a submodule, or `--separate-git-dir`), where git names only that folder.
   */
  main: string | null
  /** The linked worktrees, there or not; [] when `main` is null. */
  worktrees: string[]
}

interface ListedWorktree {
  path: string
  bare: boolean
}

/** The entries of `git worktree list --porcelain -z`, the main one first. */
export function parseWorktreeList(output: string): ListedWorktree[] {
  return output
    .split('\0\0')
    .filter(Boolean)
    .map((entry) => {
      const [worktree = '', ...attributes] = entry.split('\0')
      return { path: worktree.slice('worktree '.length), bare: attributes.includes('bare') }
    })
}

/**
 * The folders of the repository `folder` is one of. Rejects when git can't read it, and, without asking git, when it
 * isn't there or has no `.git` of its own: git would answer for a repository around it. A bare repository's own folder
 * has none. One process, and a second only where there are worktrees: the list may hold many repositories.
 */
export async function familyOf(folder: GitFolder): Promise<RepositoryFamily> {
  if (!(await hasDotGit(folder))) throw new GitError(`${FOLDER_NOT_FOUND}: ${folder.path}`)
  const [gitDir, commonDir] = await gitFoldersOf(folder, '--git-dir', '--git-common-dir')
  const listed = (await hasWorktrees(folder, commonDir!)) ? await listWorktrees(folder) : []
  const [first, ...linked] = listed
  // Only a main working folder's own git folder is the shared one. Git's list can't be asked: in a submodule it names
  // the git folder instead.
  const main = isSameFolder(gitDir!, commonDir!) ? folder.path : workingFolderOf(first, commonDir!)
  return { commonDir: commonDir!, main, worktrees: main === null ? [] : linked.map(({ path }) => path) }
}

/** The git folder a repository's working folders share, as an app path. */
export async function commonDirOf(folder: GitFolder): Promise<string> {
  const [commonDir] = await gitFoldersOf(folder, '--git-common-dir')
  return commonDir!
}

/**
 * Why no git may be run in a listed folder: it has gone, or has no `.git` of its own, and git would answer for a
 * repository around it. Null when it may.
 */
export async function whyNotOpen(folder: GitFolder, { isWorktree }: { isWorktree: boolean }): Promise<string | null> {
  if (await (isWorktree ? isWorktreeThere(folder) : hasDotGit(folder))) return null
  return !isWorktree && (await isFolderOn(folder)) ? NOT_A_REPOSITORY : FOLDER_NOT_FOUND
}

/**
 * Whether a worktree's folder is there, with its `.git` in it. Without that, git run in a worktree kept inside its
 * repository's folder answers for the repository around it. A worktree's `.git` is always a file: a folder is that of a
 * repository made where the worktree used to be, which git goes on listing.
 */
export async function isWorktreeThere(folder: GitFolder): Promise<boolean> {
  return folder.host.files.stat(join(folder.path, '.git')).then(
    (dotGit) => dotGit.isFile(),
    () => false,
  )
}

/** Whether a folder has a `.git` in it: a folder, or a worktree's or submodule's file. */
export async function hasDotGit(folder: GitFolder): Promise<boolean> {
  return folder.host.files.stat(join(folder.path, '.git')).then(
    () => true,
    () => false,
  )
}

/** The answers of `rev-parse` to options that each print a folder. */
async function gitFoldersOf(folder: GitFolder, ...options: string[]): Promise<string[]> {
  const printed = await runGitIn(folder, ['rev-parse', '--path-format=absolute', ...options])
  return printed.trim().split('\n').map((path) => printedFolder(folder, path))
}

function hasWorktrees({ host }: GitFolder, commonDir: string): Promise<boolean> {
  return isFolderOn({ host, path: join(commonDir, 'worktrees') })
}

async function listWorktrees(folder: GitFolder): Promise<ListedWorktree[]> {
  const listed = parseWorktreeList(await runGitIn(folder, ['worktree', 'list', '--porcelain', '-z']))
  return listed.map(({ path, bare }) => ({ path: printedFolder(folder, path), bare }))
}

/** The bare repository `folder` is a worktree of, as an app path; null when its repository has files of its own. */
export async function bareRepositoryOf(folder: GitFolder): Promise<string | null> {
  return (await listWorktrees(folder)).find(({ bare }) => bare)?.path ?? null
}

/** A path git printed, as an app path spelled this computer's way, as every folder in the list is. */
export function printedFolder(folder: GitFolder, printed: string): string {
  return normalize(appPathOf(folder, printed))
}

/** The working folder git's first entry names; null when it names only a git folder (a bare repository's, a submodule's). */
function workingFolderOf(first: ListedWorktree | undefined, commonDir: string): string | null {
  if (!first || first.bare || isSameFolder(first.path, commonDir)) return null
  return first.path
}

function isSameFolder(one: string, other: string): boolean {
  return folderKey(one) === folderKey(other)
}
