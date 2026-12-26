import { normalize } from 'node:path'
import type { FolderSearchResult, FoundRepository, PickedFile } from '../../../src/types/git'
import { WORKTREE_STAYS_LISTED, repositoryIdOf } from '../../../src/lib/worktrees'
import { folderKey } from '../folders'
import type { ChooseHost, GitFolder, HostPath } from '../git/host/GitHost'
import { GitError } from '../git/host/runGit'
import { type RepositoryFamily, whyNotOpen } from '../git/worktrees'
import { FolderSearch } from './folderSearch'
import { type ListedFolder, listedFolders } from './listedFolders'
import { PickedFiles } from './pickedFiles'

/** A repository the user added: where it is, and the id the UI knows it by. */
export interface StoredRepository {
  id: string
  path: string
}

/** What adding a folder found: its entry, and whether the folder was new to the list. */
export interface AddedRepository {
  repository: StoredRepository
  added: boolean
}

/** The user's list of repositories (RepositoryStore keeps it in repositories.json). */
export interface RepositoryCatalog {
  list(): Promise<StoredRepository[]>
  /** Adds a folder, or finds the existing entry for it. */
  add(path: string): Promise<AddedRepository>
  /** The same for many, all or none of them, answered in the same order. */
  addAll(paths: string[]): Promise<AddedRepository[]>
  /** Forgets these entries, all in one save; an id that isn't saved is let go. */
  remove(ids: readonly string[]): Promise<void>
}

/** Asks the user for a folder (`title` heads the picker); null when they cancel. */
export type ChooseFolder = (title: string) => Promise<string | null>

/** Asks the user for a file; null when they cancel. */
export type ChooseFile = () => Promise<string | null>

/** The native pickers the library asks; a file picker is optional, since only the desktop app offers one. */
export interface LibraryPickers {
  chooseFolder: ChooseFolder
  chooseFile?: ChooseFile
}

/**
 * The app's own concerns about repositories, apart from git: the saved list and the rows it makes, the folder and file pickers, the folder
 * being searched for repositories, the files picked for Compare, the folder to clone into and the one clone that may
 * run. It runs no git. Everything the renderer names (a repository, a find, a picked file) arrives as an id, and only
 * this class turns an id into a folder, on the host its git runs on (`chooseHost`, from where the folder is).
 */
export class RepositoryLibrary {
  private readonly chooseFolder: ChooseFolder

  private readonly chooseFile: ChooseFile

  /**
   * The rows as they were last read, so that a worktree, which isn't saved, is found by its id. Only `known` reads them:
   * it leaves out those of a repository that has been removed.
   */
  private remembered: readonly ListedFolder[] = []

  /** The folder being searched for repositories to add, and what was found in it. */
  private readonly search: FolderSearch

  /** Files picked for comparing, by the ids the renderer was given. */
  private readonly pickedFiles = new PickedFiles()

  /** The folder the user last picked to clone into. Main-process state: the renderer never names a folder. */
  private cloneFolder: string | null = null

  /** Stops the clone that is running, if one is. */
  private stopRunningClone: AbortController | null = null

  constructor(
    private readonly catalog: RepositoryCatalog,
    { chooseFolder, chooseFile = async () => null }: LibraryPickers,
    private readonly chooseHost: ChooseHost,
  ) {
    this.chooseFolder = chooseFolder
    this.chooseFile = chooseFile
    this.search = new FolderSearch(async () => (await this.known()).map((row) => row.path))
  }

  /** The folders the user added, and nothing else. */
  list(): Promise<StoredRepository[]> {
    return this.catalog.list()
  }

  /** The rows of the whole list, from what git says of each saved folder. */
  showing(saved: readonly StoredRepository[], families: ReadonlyMap<string, RepositoryFamily | null>): ListedFolder[] {
    const rows = listedFolders(saved, families)
    this.remembered = rows
    return rows
  }

  /** The rows of the repositories the entries in `families` are of, in place of what was known of those; the rest stay. */
  alsoShowing(saved: readonly StoredRepository[], families: ReadonlyMap<string, RepositoryFamily | null>): ListedFolder[] {
    const rows = listedFolders(saved, families)
    const read = new Set([...families.keys(), ...rows.map(({ id }) => id)])
    const replaced = repositoriesWith(this.remembered, read)
    this.remembered = [...this.remembered.filter((row) => !replaced.has(repositoryIdOf(row))), ...rows]
    return rows
  }

  /** The row the renderer named by id; refused for an id the list doesn't have. */
  async entry(repoId: string): Promise<ListedFolder> {
    const row = (await this.known()).find(({ id }) => id === repoId)
    if (!row) throw new GitError(`Unknown repository: ${repoId}`)
    return row
  }

  /** Every row of the repository a row is of: its own, then its worktrees'. */
  async rowsOf(repoId: string): Promise<ListedFolder[]> {
    const repository = repositoryIdOf(await this.entry(repoId))
    return (await this.known()).filter((row) => repositoryIdOf(row) === repository)
  }

  async listedIds(): Promise<ReadonlySet<string>> {
    return new Set((await this.known()).map(({ id }) => id))
  }

  /** The rows of these folders that are on the list. */
  async shownAt(folders: readonly string[]): Promise<ListedFolder[]> {
    const wanted = new Set(folders.map(folderKey))
    return (await this.known()).filter(({ path }) => wanted.has(folderKey(path)))
  }

  /**
   * The rows remembered, but those of a repository nothing saved belongs to any more, which a listing that was under way
   * when it was removed would bring back; then what is saved and hasn't been read yet, each by itself.
   */
  private async known(): Promise<ListedFolder[]> {
    const saved = await this.catalog.list()
    const kept = repositoriesWith(this.remembered, new Set(saved.map(({ id }) => id)))
    const rows = this.remembered.filter((row) => kept.has(repositoryIdOf(row)))
    const shown = new Set(rows.map(({ id }) => id))
    return [...rows, ...saved.filter(({ id }) => !shown.has(id)).map((entry) => ({ ...entry, worktreeOf: null, commonDir: null }))]
  }

  /**
   * The row's folder, checked to be one git may be run in: git would answer for a repository around a folder that has
   * lost its `.git`, and on Windows a missing working folder makes starting git fail exactly as if git weren't installed.
   */
  async folderOf(repoId: string): Promise<GitFolder> {
    const { path, worktreeOf } = await this.entry(repoId)
    const folder = this.at(path)
    const problem = await whyNotOpen(folder, { isWorktree: worktreeOf !== null })
    if (problem !== null) throw new GitError(`${problem}: ${path}`)
    return folder
  }

  /** A folder or file, on the host its repository's git would run on. */
  at(path: string): HostPath {
    return { host: this.chooseHost(path), path }
  }

  /** Takes a repository off the list, with every folder of it that is saved; refused for a worktree by itself. */
  async remove(repoId: string): Promise<StoredRepository> {
    const repo = await this.entry(repoId)
    if (repo.worktreeOf !== null) throw new GitError(WORKTREE_STAYS_LISTED)
    await this.catalog.remove((await this.rowsOf(repoId)).map(({ id }) => id))
    return repo
  }

  /**
   * Saves these folders, all or none of them, answered in the same order. One already on screen is answered as it is and
   * not saved: a repository shown because of a saved worktree would get another id.
   */
  async addRepositories(folders: readonly string[]): Promise<AddedRepository[]> {
    const shown = new Map((await this.shownAt(folders)).map((row) => [folderKey(row.path), row]))
    const unlisted = folders.filter((folder) => !shown.has(folderKey(folder)))
    const added = unlisted.length > 0 ? await this.catalog.addAll(unlisted) : []
    return folders.map((folder) => {
      const row = shown.get(folderKey(folder))
      return row ? { repository: row, added: false } : added.shift()!
    })
  }

  /** Asks for a repository, or a folder of repositories, to add; null when the user cancels. */
  chooseFolderToAdd(): Promise<string | null> {
    return this.chooseFolder('Choose a repository, or a folder of repositories')
  }

  /** Makes `folder` the one `findRepositories` searches, as the disk names it, and answers that name. */
  searchIn(folder: string): Promise<string> {
    return this.search.choose(folder)
  }

  findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    return this.search.find(onFound)
  }

  stopFinding(): void {
    this.search.stop()
  }

  /** Ends the search and answers the folders of the finds the renderer named by id. */
  foundFolders(ids: readonly string[]): string[] {
    this.search.stop()
    return this.search.foldersOf(ids)
  }

  async chooseCloneFolder(): Promise<string | null> {
    const chosen = await this.chooseFolder('Choose the folder to clone into')
    if (chosen !== null) this.cloneFolder = normalize(chosen)
    return chosen === null ? null : this.cloneFolder
  }

  /**
   * Runs `clone` into the folder chooseCloneFolder remembered, one clone at a time, with the signal cancelClone aborts;
   * adds the folder it answers to the list.
   */
  async clone(clone: (parent: GitFolder, signal: AbortSignal) => Promise<string>): Promise<StoredRepository> {
    const parent = this.cloneFolder
    if (parent === null) throw new GitError('Choose a folder to clone into first')
    if (this.stopRunningClone) throw new GitError('A clone is already running')
    const stop = new AbortController()
    this.stopRunningClone = stop
    try {
      const destination = await clone(this.at(parent), stop.signal)
      return (await this.catalog.add(destination)).repository
    } finally {
      this.stopRunningClone = null
    }
  }

  cancelClone(): void {
    this.stopRunningClone?.abort()
  }

  async chooseCompareFile(): Promise<PickedFile | null> {
    const chosen = await this.chooseFile()
    return chosen === null ? null : this.pickedFiles.add(normalize(chosen))
  }

  pickedFileOf(fileId: string): HostPath {
    return this.at(this.pickedFiles.pathOf(fileId))
  }
}

/** The ids of the repositories that have a row with one of these ids. */
function repositoriesWith(rows: readonly ListedFolder[], ids: ReadonlySet<string>): Set<string> {
  return new Set(rows.filter(({ id }) => ids.has(id)).map(repositoryIdOf))
}
