import { normalize } from 'node:path'
import type { FolderSearchResult, FoundRepository, PickedFile } from '../../../src/types/git'
import { FOLDER_NOT_FOUND } from '../folders'
import { type ChooseHost, type GitFolder, type HostPath, isFolderOn } from '../git/host/GitHost'
import { GitError } from '../git/host/runGit'
import { FolderSearch } from './folderSearch'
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
  remove(id: string): Promise<void>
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
 * The app's own concerns about repositories, apart from git: the saved list, the folder and file pickers, the folder
 * being searched for repositories, the files picked for Compare, the folder to clone into and the one clone that may
 * run. It runs no git. Everything the renderer names (a repository, a find, a picked file) arrives as an id, and only
 * this class turns an id into a folder, on the host its git runs on (`chooseHost`, from where the folder is).
 */
export class RepositoryLibrary {
  private readonly chooseFolder: ChooseFolder

  private readonly chooseFile: ChooseFile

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
    this.search = new FolderSearch(async () => (await this.catalog.list()).map((repo) => repo.path))
  }

  list(): Promise<StoredRepository[]> {
    return this.catalog.list()
  }

  add(folder: string): Promise<AddedRepository> {
    return this.catalog.add(folder)
  }

  /** The entry the renderer named by id; refused for an id the list doesn't have. */
  async stored(repoId: string): Promise<StoredRepository> {
    const repo = (await this.catalog.list()).find((candidate) => candidate.id === repoId)
    if (!repo) throw new GitError(`Unknown repository: ${repoId}`)
    return repo
  }

  /**
   * The repository's folder, checked to exist: on Windows a missing working folder makes starting git fail exactly as if
   * git weren't installed.
   */
  async folderOf(repoId: string): Promise<GitFolder> {
    const folder = this.at((await this.stored(repoId)).path)
    if (!(await isFolderOn(folder))) throw new GitError(`${FOLDER_NOT_FOUND}: ${folder.path}`)
    return folder
  }

  /** A folder or file, on the host its repository's git would run on. */
  at(path: string): HostPath {
    return { host: this.chooseHost(path), path }
  }

  async remove(repoId: string): Promise<StoredRepository> {
    const repo = await this.stored(repoId)
    await this.catalog.remove(repoId)
    return repo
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

  /** Ends the search and adds the finds the renderer named by id, all or none of them. */
  addFound(ids: string[]): Promise<AddedRepository[]> {
    this.search.stop()
    return this.catalog.addAll(this.search.foldersOf(ids))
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
