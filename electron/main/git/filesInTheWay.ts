import type { Dirent } from 'node:fs'
import { join } from 'node:path'
import { type GitFolder } from './host/GitHost'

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
 * The first thing on disk that putting one of `restoring` back would overwrite, or null. `leaving` are the paths that
 * will have been moved out of the way by then, as git lists them: a folder's ends in '/', and takes all that is in it.
 */
export async function firstInTheWay(
  folder: GitFolder,
  restoring: PathToRestore[],
  leaving: string[],
): Promise<{ change: string; inTheWay: string } | null> {
  const listFolder = folderLister(folder)
  const leavingDisk = new Set(await Promise.all(leaving.map(asOnDisk)))
  const foldersLeaving = [...leavingDisk].filter((path) => path.endsWith('/'))
  const isLeaving = (path: string) => leavingDisk.has(path) || foldersLeaving.some((parent) => path.startsWith(parent))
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
      return isTheFile || isLeaving(here) ? null : here
    }
    return firstStayingIn(here)
  }

  /** A listed path with its names as the disk has them: renaming a file in case alone leaves git listing the old one. */
  async function asOnDisk(path: string): Promise<string> {
    let here = ''
    for (const name of path.split('/')) {
      const onDisk = name === '' ? name : ((await entryNamed(here, name))?.name ?? name)
      here = here === '' ? onDisk : `${here}/${onDisk}`
    }
    return here
  }

  /** The name may differ from the one on disk in case alone, where the disk takes the two for one. */
  async function entryNamed(parent: string, name: string): Promise<Dirent | undefined> {
    const entries = await listFolder(parent)
    const exact = entries.find((entry) => entry.name === name)
    if (exact) return exact
    const isThere = (await folder.host.files.lstat(join(folder.path, parent, name)).catch(() => null)) !== null
    return isThere ? entries.find((entry) => entry.name.toLowerCase() === name.toLowerCase()) : undefined
  }

  async function firstStayingIn(parent: string): Promise<string | null> {
    for (const entry of await listFolder(parent)) {
      const path = `${parent}/${entry.name}`
      const staying = entry.isDirectory() ? await firstStayingIn(path) : isLeaving(path) ? null : path
      if (staying !== null) return staying
    }
    return null
  }
}

/** Reads each folder once, however many paths are looked up in it; one that isn't there has nothing in it. */
function folderLister(folder: GitFolder): (path: string) => Promise<Dirent[]> {
  const listed = new Map<string, Promise<Dirent[]>>()
  return (path) => {
    const known = listed.get(path) ?? folder.host.files.readdirTyped(join(folder.path, path)).catch(() => [])
    listed.set(path, known)
    return known
  }
}
