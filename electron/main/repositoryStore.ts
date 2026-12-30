import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, normalize } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { folderKey, withoutTrailingSlash } from './folders'
import type { AddedRepository, RepositoryCatalog, StoredRepository } from './library/RepositoryLibrary'

/**
 * How long a save keeps trying to rename its temporary file over the list while another program
 * has the list open, as graceful-fs does on Windows: the waits start short and grow by a step up to
 * the longest, and stop once they add up to the total. The total is a few seconds, not graceful-fs's
 * minute, since the user is waiting on Add or Remove.
 */
export const RENAME_FIRST_WAIT_MS = 10
export const RENAME_WAIT_STEP_MS = 10
export const RENAME_LONGEST_WAIT_MS = 100
export const RENAME_TOTAL_WAIT_MS = 3000

/**
 * What Windows answers a rename onto a file another handle has open: antivirus and the search
 * indexer open a freshly written file, and so does anything reading the list.
 */
const HELD_OPEN = new Set<unknown>(['EPERM', 'EACCES', 'EBUSY'])

export type Rename = (from: string, to: string) => Promise<void>
export type Wait = (ms: number) => Promise<unknown>

interface StoreFile {
  version: 1
  repositories: StoredRepository[]
}

/**
 * The repositories the user added, kept in `repositories.json` in the app's data folder,
 * in the order they were added. Ids are random, and stay the same for as long as the entry
 * exists.
 */
export class RepositoryStore implements RepositoryCatalog {
  /**
   * The last change to the file, or read of it; the next one waits for it, so two quick clicks
   * can't overwrite each other, and a read never holds the file open while a save renames over it
   * (which Windows refuses).
   */
  private lastChange: Promise<unknown> = Promise.resolve()

  /** `rename` and `wait` are the real ones but for tests, which hold the file "open" without Windows. */
  constructor(
    private readonly file: string,
    private readonly renameFile: Rename = rename,
    private readonly wait: Wait = sleep,
  ) {}

  async list(): Promise<StoredRepository[]> {
    return (await this.afterLastChange(() => this.read())).repositories
  }

  /** Adds a folder, or finds the existing entry when that folder is already in the list. */
  async add(path: string): Promise<AddedRepository> {
    const [added] = await this.addAll([path])
    return added!
  }

  /** The same for many folders, saved once: all of them are on the list afterwards, or, when the save fails, none. */
  addAll(paths: string[]): Promise<AddedRepository[]> {
    return this.afterLastChange(() => this.addNow(paths))
  }

  /** Forgets these entries, in one save; an id that isn't saved is let go. Never touches the folders themselves. */
  remove(ids: readonly string[]): Promise<void> {
    return this.afterLastChange(() => this.removeNow(ids))
  }

  private async addNow(paths: string[]): Promise<AddedRepository[]> {
    const contents = await this.read()
    const repositories = [...contents.repositories]
    const byFolder = new Map(repositories.map((repo) => [folderKey(repo.path), repo]))
    const results = paths.map((path): AddedRepository => {
      const listed = byFolder.get(folderKey(path))
      if (listed) return { repository: listed, added: false }
      const repository = { id: randomUUID(), path: withoutTrailingSlash(normalize(path)) }
      repositories.push(repository)
      byFolder.set(folderKey(path), repository)
      return { repository, added: true }
    })
    if (results.some(({ added }) => added)) await this.write({ ...contents, repositories })
    return results
  }

  private async removeNow(ids: readonly string[]): Promise<void> {
    const contents = await this.read()
    await this.write({ ...contents, repositories: contents.repositories.filter((repo) => !ids.includes(repo.id)) })
  }

  /** Runs `change` once the previous change or read has finished, whether or not that one failed. */
  private afterLastChange<T>(change: () => Promise<T>): Promise<T> {
    const result = this.lastChange.then(change, change)
    this.lastChange = result
    return result
  }

  private async read(): Promise<StoreFile> {
    const text = await this.readText()
    return text === null ? { version: 1, repositories: [] } : this.parse(text)
  }

  /** The file's text, or null before the first repository is added. */
  private async readText(): Promise<string | null> {
    try {
      return await readFile(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  private parse(text: string): StoreFile {
    try {
      return parseStoreFile(text)
    } catch {
      // Starting over would silently lose the user's list; make them look at the file instead.
      throw new Error(`Can’t read ${basename(this.file)} in ${dirname(this.file)}`)
    }
  }

  /**
   * Writes a temporary file and renames it over the old one, so a crash can't leave half a list.
   * Each save names its own, so one left behind by a copy of the app that was ended part-way is never
   * in another's way. (Only one copy at a time runs on a data folder; see startApp.)
   */
  private async write(contents: StoreFile): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, JSON.stringify(contents, null, 2) + '\n')
      await this.renameOver(temporary)
    } catch (error) {
      // A name is never used again, so nothing else would remove it. The failure to report is the
      // save's, so a failure to tidy up is let go.
      await Promise.allSettled([rm(temporary, { force: true })])
      throw error
    }
  }

  /** Renames `temporary` over the list, trying again while another program has the list open. */
  private async renameOver(temporary: string): Promise<void> {
    let waited = 0
    let nextWait = RENAME_FIRST_WAIT_MS
    for (;;) {
      const failure = await this.tryRename(temporary)
      if (!failure) return
      if (!isHeldOpen(failure.error) || waited + nextWait > RENAME_TOTAL_WAIT_MS) throw failure.error
      await this.wait(nextWait)
      waited += nextWait
      nextWait = Math.min(nextWait + RENAME_WAIT_STEP_MS, RENAME_LONGEST_WAIT_MS)
    }
  }

  /** Nothing when the rename succeeded, otherwise what it failed with. */
  private async tryRename(temporary: string): Promise<{ error: unknown } | undefined> {
    try {
      await this.renameFile(temporary, this.file)
      return undefined
    } catch (error) {
      return { error }
    }
  }
}

function isHeldOpen(error: unknown): boolean {
  return HELD_OPEN.has((error as NodeJS.ErrnoException).code)
}

function parseStoreFile(text: string): StoreFile {
  const parsed = JSON.parse(text) as StoreFile
  if (!Array.isArray(parsed.repositories)) throw new Error('no repository list')
  return parsed
}
