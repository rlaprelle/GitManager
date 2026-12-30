import { realpath } from 'node:fs/promises'
import { basename, dirname, relative } from 'node:path'
import { NO_FOLDER_CHOSEN, NOT_FOUND_BY_SEARCH } from '../../../src/lib/addFolder'
import type { FolderSearchResult, FoundRepository } from '../../../src/types/git'
import { folderKey } from '../folders'
import { type FoundFolder, findRepositories } from './findRepositories'
import type { ListedFolder } from './listedFolders'

/**
 * The folder picked to be searched for repositories, and what was found in it. The renderer never names a folder: it
 * asks for what was found by id. One search at a time, and only the latest one's finds are known.
 */
export class FolderSearch {
  private folder: string | null = null
  private running: AbortController | null = null
  private found = new Map<string, string>()
  /** Counts on through every search, so an id from an earlier one never means something in a later one. */
  private finds = 0

  /** `listed` answers the rows already on the list. */
  constructor(private readonly listed: () => Promise<ListedFolder[]>) {}

  /** Remembers the folder to search, as the disk names it: git names repositories that way, and so does the list. */
  async choose(folder: string): Promise<string> {
    this.stop()
    this.folder = await ownNameOf(folder)
    return this.folder
  }

  /** Searches the folder chosen last, ending any search still running. Resolves when it ends, stopped or not. */
  async find(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult> {
    const { folder } = this
    if (folder === null) throw new Error(NO_FOLDER_CHOSEN)
    this.stop()
    const search = new AbortController()
    this.running = search
    this.found = new Map()
    const rows = new Map((await this.listed()).map((row) => [folderKey(row.path), row]))
    // A repository of its own where another's worktree used to be is listed only as that worktree, and can be added.
    const isListed = ({ path, worktreeOf }: FoundFolder) => {
      const row = rows.get(folderKey(path))
      return row !== undefined && (row.worktreeOf === null || worktreeOf !== null)
    }
    return findRepositories(folder, {
      signal: search.signal,
      onFound: (folders) =>
        onFound(
          folders.map((one) => ({
            id: this.remember(one.path),
            name: basename(one.path),
            path: one.path,
            inside: relative(folder, dirname(one.path)),
            listed: isListed(one),
            worktreeOf: one.worktreeOf,
          })),
        ),
    })
  }

  stop(): void {
    this.running?.abort()
    this.running = null
  }

  /** The folders of these finds. Refuses an id that isn't one of the latest search's. */
  foldersOf(ids: readonly string[]): string[] {
    return ids.map((id) => {
      const folder = this.found.get(id)
      if (folder === undefined) throw new Error(NOT_FOUND_BY_SEARCH)
      return folder
    })
  }

  private remember(path: string): string {
    const id = `found-${++this.finds}`
    this.found.set(id, path)
    return id
  }
}

/**
 * A folder reached through a link, or by its short name, under its own name; otherwise the repositories in it would look
 * like others than those on the list. A mapped drive keeps its letter: its own name is a network path, which git treats
 * as somebody else's.
 */
export async function ownNameOf(folder: string, resolveLinks: (path: string) => Promise<string> = realpath): Promise<string> {
  const real = await resolveLinks(folder).catch(() => folder)
  return real.startsWith('\\\\') ? folder : real
}
