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

/** A folder to add to the list, and the git folder it has (null: git can't read it). */
export interface FolderToAdd {
  path: string
  commonDir: string | null
}

/** A reading of the list, whole or in part: which it is, in the order they begin, and what was saved then. */
export interface Reading {
  number: number
  saved: readonly StoredRepository[]
}

/** What a reading made of the repositories it read. */
interface FinishedReading {
  number: number
  /** It read the whole list, so that nothing read before it counts any more. */
  isWhole: boolean
  rows: readonly ListedFolder[]
}

type Families = ReadonlyMap<string, RepositoryFamily | null>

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
 * The app's own concerns about repositories, apart from git: the saved list and the rows it makes, the folder and file
 * pickers, the folder being searched for repositories, the files picked for Compare, the folder to clone into and the one
 * clone that may run. It runs no git. Everything the renderer names (a repository, a find, a picked file) arrives as an
 * id, and only this class turns an id into a folder, on the host its git runs on (`chooseHost`, from where the folder is).
 */
export class RepositoryLibrary {
  private readonly chooseFolder: ChooseFolder

  private readonly chooseFile: ChooseFile

  private readingsBegun = 0

  /**
   * The newest finished reading of the whole list and those begun after it, in the order they began: one that began
   * before another may end after it, and knows less.
   */
  private readings: readonly FinishedReading[] = []

  /**
   * The rows those readings make, so that a worktree, which isn't saved, is found by its id. Only `known` reads them: it
   * leaves out those of a repository that has been removed.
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
    this.search = new FolderSearch(() => this.known())
  }

  /** The folders the user added, and nothing else. */
  list(): Promise<StoredRepository[]> {
    return this.catalog.list()
  }

  /** Begins a reading of the list, or of some of it: git is to be asked about what is saved now. */
  async beginReading(): Promise<Reading> {
    const number = ++this.readingsBegun
    return { number, saved: await this.catalog.list() }
  }

  /**
   * Ends a reading of the whole list with what git says of each saved folder, and answers every row there is now: what
   * was read by one that began later stays.
   */
  showing(reading: Reading, families: Families): Promise<ListedFolder[]> {
    this.remember(reading, families, true)
    return this.known()
  }

  /** Ends a reading of the repositories the entries in `families` are of; the others' rows stay. */
  alsoShowing(reading: Reading, families: Families): void {
    this.remember(reading, families, false)
  }

  private remember({ number, saved }: Reading, families: Families, isWhole: boolean): void {
    const finished = { number, isWhole, rows: listedFolders(saved, families) }
    const inOrder = [...this.readings, finished].sort((a, b) => a.number - b.number)
    this.readings = inOrder.slice(Math.max(0, inOrder.map((one) => one.isWhole).lastIndexOf(true)))
    this.remembered = this.readings.map(({ rows }) => rows).reduce(withNewer, [])
  }

  /** The row the renderer named by id; refused for an id the list doesn't have. */
  async entry(repoId: string): Promise<ListedFolder> {
    const row = (await this.known()).find(({ id }) => id === repoId)
    if (!row) throw unknownRepository(repoId)
    return row
  }

  /** Every row of the repository a row is of: its own, then its worktrees'. */
  async rowsOf(repoId: string): Promise<ListedFolder[]> {
    const rows = await this.rowsIfListed(repoId)
    if (rows.length === 0) throw unknownRepository(repoId)
    return rows
  }

  /** The same, and none for an id the list doesn't have: for work that goes on without what was removed meanwhile. */
  async rowsIfListed(repoId: string): Promise<ListedFolder[]> {
    const known = await this.known()
    const asked = known.find(({ id }) => id === repoId)
    return asked ? known.filter((row) => repositoryIdOf(row) === repositoryIdOf(asked)) : []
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
   * The rows of each repository something saved belongs to, where the first of its folders was saved; what hasn't been
   * read yet is a row by itself. A listing under way when a repository was removed thus can't bring it back.
   */
  async known(): Promise<ListedFolder[]> {
    const saved = await this.catalog.list()
    const rows = this.remembered
    const repositoryOf = new Map(rows.map((row) => [row.id, repositoryIdOf(row)]))
    const placed = new Set<string>()
    return saved.flatMap((entry) => {
      const repository = repositoryOf.get(entry.id)
      if (repository === undefined) return [{ ...entry, worktreeOf: null, commonDir: null }]
      if (placed.has(repository)) return []
      placed.add(repository)
      return rows.filter((row) => repositoryIdOf(row) === repository)
    })
  }

  /**
   * The row's folder, checked to be one git may be run in: git would answer for a repository around a folder that has
   * lost its `.git`, and on Windows a missing working folder makes starting git fail exactly as if git weren't installed.
   */
  async folderOf(repoId: string): Promise<GitFolder> {
    return (await this.openRow(repoId)).folder
  }

  /** The same, with the git folder it shares with its repository's other folders; null when that isn't known. */
  async openRow(repoId: string): Promise<{ folder: GitFolder; commonDir: string | null }> {
    const { path, worktreeOf, commonDir } = await this.entry(repoId)
    const folder = this.at(path)
    const problem = await whyNotOpen(folder, { isWorktree: worktreeOf !== null })
    if (problem !== null) throw new GitError(`${problem}: ${path}`)
    return { folder, commonDir }
  }

  /** A folder or file, on the host its repository's git would run on. */
  at(path: string): HostPath {
    return { host: this.chooseHost(path), path }
  }

  /** Takes a repository off the list, with every folder of it that is saved; refused for a worktree by itself. */
  async remove(repoId: string): Promise<StoredRepository> {
    const repo = await this.entry(repoId)
    if (repo.worktreeOf !== null) throw new GitError(WORKTREE_STAYS_LISTED)
    await this.catalog.remove((await this.rowsIfListed(repoId)).map(({ id }) => id))
    return repo
  }

  /**
   * Saves these folders, all or none of them, answered in the same order. One already on screen is answered as it is and
   * not saved: a repository shown because of a saved worktree would get another id. But a repository made where another's
   * worktree used to be is on screen only as that worktree, which it isn't.
   */
  async addRepositories(folders: readonly FolderToAdd[]): Promise<AddedRepository[]> {
    const rows = new Map((await this.shownAt(folders.map(({ path }) => path))).map((row) => [folderKey(row.path), row]))
    const shown = folders.map((folder) => {
      const row = rows.get(folderKey(folder.path))
      return row && !isAnothersWorktree(row, folder) ? row : null
    })
    const unlisted = folders.filter((_folder, index) => shown[index] === null).map(({ path }) => path)
    const added = unlisted.length > 0 ? await this.catalog.addAll(unlisted) : []
    return shown.map((row) => (row ? { repository: row, added: false } : added.shift()!))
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

const unknownRepository = (repoId: string) => new GitError(`Unknown repository: ${repoId}`)

/** Whether the row is another repository's worktree, by the git folder the folder has now. */
function isAnothersWorktree(row: ListedFolder, { commonDir }: FolderToAdd): boolean {
  if (row.worktreeOf === null || row.commonDir === null || commonDir === null) return false
  return folderKey(row.commonDir) !== folderKey(commonDir)
}

/**
 * The rows of two readings: each repository as the newer has it, or else the older. A folder the newer has a row for is
 * no longer a worktree of a repository only the older has.
 */
function withNewer(older: readonly ListedFolder[], newer: readonly ListedFolder[]): readonly ListedFolder[] {
  const ids = new Set(newer.map(({ id }) => id))
  const folders = new Set(newer.map(({ path }) => folderKey(path)))
  const readAgain = new Set(older.filter(({ id }) => ids.has(id)).map(repositoryIdOf))
  return [...older.filter((row) => !readAgain.has(repositoryIdOf(row)) && !folders.has(folderKey(row.path))), ...newer]
}
