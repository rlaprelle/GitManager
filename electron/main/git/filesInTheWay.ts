import type { Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'

// What on disk putting a file back from the last commit would overwrite. `git restore` asks about nothing: it
// removes a file, or a whole folder, that is where the one it restores goes, though git has no copy of it.

export interface PathToRestore {
  path: string
  /** The change this undoes: a move's is listed under its new path. */
  change: string
  /** Git knows the file that is there now: its changes are what is being discarded. */
  known: boolean
}

/**
 * The first thing on disk that putting one of `restoring` back would overwrite, or null. `leaving` says whether a
 * path will have been moved out of the way by then.
 */
export async function firstInTheWay(
  folder: string,
  restoring: PathToRestore[],
  leaving: (path: string) => boolean,
): Promise<{ change: string; inTheWay: string } | null> {
  const listFolder = folderLister(folder)
  for (const { path, change, known } of restoring) {
    const inTheWay = await inTheWayOf(path, known)
    if (inTheWay !== null) return { change, inTheWay }
  }
  return null

  async function inTheWayOf(path: string, known: boolean): Promise<string | null> {
    const names = path.split('/')
    let here = ''
    for (const [depth, name] of names.entries()) {
      const entry = await entryNamed(here, name)
      if (!entry) return null
      here = here === '' ? entry.name : `${here}/${entry.name}`
      if (entry.isDirectory()) continue
      const isTheFile = depth === names.length - 1 && known
      return isTheFile || leaving(here) ? null : here
    }
    return firstStayingIn(here)
  }

  /** The name may differ from the one on disk in case alone, where the disk takes the two for one. */
  async function entryNamed(parent: string, name: string): Promise<Dirent | undefined> {
    const entries = await listFolder(parent)
    const exact = entries.find((entry) => entry.name === name)
    if (exact) return exact
    const isThere = (await lstat(join(folder, parent, name)).catch(() => null)) !== null
    return isThere ? entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase()) : undefined
  }

  async function firstStayingIn(parent: string): Promise<string | null> {
    for (const entry of await listFolder(parent)) {
      const path = `${parent}/${entry.name}`
      const staying = entry.isDirectory() ? await firstStayingIn(path) : leaving(path) ? null : path
      if (staying !== null) return staying
    }
    return null
  }
}

/** Reads each folder once, however many paths are looked up in it; one that isn't there has nothing in it. */
function folderLister(folder: string): (path: string) => Promise<Dirent[]> {
  const listed = new Map<string, Promise<Dirent[]>>()
  return (path) => {
    const known = listed.get(path) ?? readdir(join(folder, path), { withFileTypes: true }).catch(() => [])
    listed.set(path, known)
    return known
  }
}
