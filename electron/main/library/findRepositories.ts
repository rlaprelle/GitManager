import { type Dirent } from 'node:fs'
import { access, lstat, readFile, readdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { compareNames } from '../../../src/lib/repositoryList'

/** A repository the search came to. */
export interface FoundFolder {
  path: string
  /** The name of the repository this is a worktree of; null when it is a repository of its own. */
  worktreeOf: string | null
}

type DiskEntry = Pick<Dirent, 'name' | 'isDirectory' | 'isFile' | 'isSymbolicLink'>

/** The questions the search asks of the disk, so a test can answer for folders it can't make (OneDrive's, or a locked one). */
export interface Disk {
  entries(folder: string): Promise<DiskEntry[]>
  /** Whether this is a folder itself, not a link to one. */
  isRealFolder(path: string): Promise<boolean>
  /** Whether this is a file itself, not a link to one. */
  isRealFile(path: string): Promise<boolean>
}

export const DISK: Disk = {
  entries: (folder) => readdir(folder, { withFileTypes: true }),
  isRealFolder: async (path) => (await lstat(path)).isDirectory(),
  isRealFile: async (path) => (await lstat(path)).isFile(),
}

export interface FolderSearchOptions {
  /** Hears what was found as the search goes, some at a time, in the order the list shows them. */
  onFound: (found: FoundFolder[]) => void
  /** Aborting ends the search where it is: nothing more is heard. */
  signal: AbortSignal
  disk?: Disk
}

/** How many folders are read at once: enough to keep the disk busy, and each batch's finds are heard together. */
const FOLDERS_AT_ONCE = 16

/** Folders with nothing of the user's own in them: packages, other programs' data, and what Windows keeps on each drive. */
const PASSED_OVER = new Set(['node_modules', 'appdata', '$recycle.bin', 'system volume information'])

/**
 * Every git repository under a folder, at any depth: the nearest first, and in name order among those equally deep.
 * It doesn't look inside a repository it found, in PASSED_OVER, in folders whose name starts with a dot, or through
 * links, which may lead round in a circle. Answers how many folders it couldn't read; rejects when the folder itself is
 * one of them.
 */
export async function findRepositories(folder: string, options: FolderSearchOptions): Promise<{ unreadable: number }> {
  const { onFound, signal, disk = DISK } = options
  let unreadable = 0

  async function look(path: string): Promise<LookedIn> {
    try {
      return await lookIn(path, disk)
    } catch (error) {
      if (path === folder) throw new Error(whyUnreadable(folder, error))
      // Gone since its parent was read: there is nothing there to miss.
      if (codeOf(error) !== 'ENOENT') unreadable++
      return NOTHING
    }
  }

  let level = [folder]
  while (level.length > 0) {
    const nextLevel: string[] = []
    for (let start = 0; start < level.length; start += FOLDERS_AT_ONCE) {
      const looked = await Promise.all(level.slice(start, start + FOLDERS_AT_ONCE).map(look))
      if (signal.aborted) return { unreadable }
      const found = looked.flatMap(({ repository }) => repository ?? [])
      if (found.length > 0) onFound(found)
      for (const { folders } of looked) for (const inside of folders) nextLevel.push(inside)
    }
    level = nextLevel
  }
  return { unreadable }
}

/** One folder, looked in: the repository it is, or the folders in it to look in next. */
interface LookedIn {
  repository: FoundFolder | null
  folders: string[]
}

const NOTHING: LookedIn = { repository: null, folders: [] }

async function lookIn(path: string, disk: Disk): Promise<LookedIn> {
  const entries = await disk.entries(path)
  const repository = await repositoryAt(path, entries.find((entry) => entry.name === '.git'), disk)
  if (repository) return { repository, folders: [] }
  const inside = await Promise.all(entries.map(async (entry) => ((await isWorthLooking(path, entry, disk)) ? entry.name : [])))
  return { repository: null, folders: inside.flat().sort(compareNames).map((name) => join(path, name)) }
}

async function isWorthLooking(parent: string, entry: DiskEntry, disk: Disk): Promise<boolean> {
  if (entry.name.startsWith('.') || PASSED_OVER.has(entry.name.toLowerCase())) return false
  if (entry.isDirectory()) return true
  // Node lists every folder Windows has marked specially as a link, and OneDrive's folder, where many people keep their
  // work, is one. Asked about by itself, a folder that isn't a link says so.
  return entry.isSymbolicLink() && disk.isRealFolder(join(parent, entry.name)).catch(() => false)
}

/**
 * The repository a folder is, if its `.git` leads to one: `.git` is the repository, or a file that says where that is
 * (`gitdir: …`), as a worktree's and a submodule's do. One that leads nowhere, such as that of a worktree whose
 * repository has gone, doesn't make the folder a repository. Nor does one that leads to a bare repository: there are no
 * files to see there, but such a folder is where some keep the worktrees of one, which the search then finds inside it.
 */
async function repositoryAt(path: string, dotGit: DiskEntry | undefined, disk: Disk): Promise<FoundFolder | null> {
  if (!dotGit) return null
  const dotGitPath = join(path, '.git')
  // A file can be listed as a link without being one, as OneDrive's folder is (`isWorthLooking`).
  const isFile = dotGit.isFile() || (dotGit.isSymbolicLink() && (await disk.isRealFile(dotGitPath).catch(() => false)))
  const gitFolder = isFile ? await gitFolderNamedIn(dotGitPath) : dotGitPath
  if (gitFolder === null || !(await exists(join(gitFolder, 'HEAD')))) return null
  // Only a file leads to a worktree's: a repository of its own may be in a folder that is called 'worktrees'.
  const worktreeOf = isFile ? worktreeOwner(gitFolder) : null
  if (worktreeOf === null && (await isBare(gitFolder))) return null
  return { path, worktreeOf }
}

/** The second file is where git moves the setting when one of the repository's worktrees gets settings of its own. */
async function isBare(gitFolder: string): Promise<boolean> {
  const configs = await Promise.all(['config', 'config.worktree'].map((name) => readFile(join(gitFolder, name), 'utf8').catch(() => '')))
  return configs.some((config) => /^\s*bare\s*=\s*true\s*$/im.test(config))
}

async function gitFolderNamedIn(file: string): Promise<string | null> {
  const text = await readFile(file, 'utf8').catch(() => '')
  const named = /^gitdir: (.+?)\s*$/m.exec(text)?.[1]
  return named === undefined ? null : resolve(dirname(file), named)
}

/** A worktree's git folder is `worktrees/<name>` inside its repository's: the name that repository goes by, or null for any other. */
function worktreeOwner(gitFolder: string): string | null {
  const worktrees = dirname(gitFolder)
  if (basename(worktrees) !== 'worktrees') return null
  const owner = dirname(worktrees)
  return ['.git', '.bare'].includes(basename(owner)) ? basename(dirname(owner)) : basename(owner, '.git')
}

function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  )
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

function whyUnreadable(folder: string, error: unknown): string {
  const code = codeOf(error)
  if (code === 'EPERM' || code === 'EACCES') return `${folder} can’t be read: Windows doesn’t let you open it`
  if (code === 'ENOENT') return `${folder} isn’t there any more`
  return `${folder} can’t be read: ${(error as Error).message}`
}
