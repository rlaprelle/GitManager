import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join, relative, sep } from 'node:path'
import type { GitFolder } from '../host/GitHost'
import { filesThrough, isUnder } from './madeUpHost'
import { onThisComputer } from './realGit'

/**
 * `root` on a disk that finds a file by its name in any capitals: the real one where it does that (Windows, macOS), so
 * that what it answers is tested too, and a stand-in where it doesn't (Linux), so that what the app does about such
 * names is tested there as well. The stand-in is only the app's view of the disk. Git runs on the real one, which keeps
 * the two names apart, so it is only for what the app works out before git writes.
 */
export function anyCapitalsDisk(root: string): GitFolder {
  const folder = onThisComputer(root)
  if (findsAnyCapitals(root)) return folder
  return { ...folder, host: { ...folder.host, files: filesThrough((asked) => asSpeltOnDisk(root, asked)) } }
}

/** Whether the real disk does it, asked by `root`'s own name (which must have a small letter in it). */
function findsAnyCapitals(root: string): boolean {
  return existsSync(join(dirname(root), basename(root).toUpperCase()))
}

/** A path in `root` with each name as the disk has it; a name that isn't there in any capitals stays as it is. */
function asSpeltOnDisk(root: string, path: string): string {
  if (!isUnder(path, root)) return path
  return relative(root, path)
    .split(sep)
    .reduce((folder, name) => join(folder, spellingIn(folder, name)), root)
}

function spellingIn(folder: string, name: string): string {
  const names = namesIn(folder)
  if (names.includes(name)) return name
  return names.find((other) => other.toLowerCase() === name.toLowerCase()) ?? name
}

/** Nothing is in a folder that isn't there, or in a file. */
function namesIn(folder: string): string[] {
  try {
    return readdirSync(folder)
  } catch {
    return []
  }
}
