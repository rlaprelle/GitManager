import { readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import type { GitFolder } from '../host/GitHost'
import { filesThrough, isUnder } from './madeUpHost'
import { onThisComputer } from './realGit'

/**
 * `root` on a disk that finds a file by its name in any capitals, as Windows' and macOS' do, whatever this computer's
 * disk does: so that what the app does about such names is tested on Linux too. It is only the app's view of the disk.
 * Git runs on the real one, where Linux keeps the two names apart, so use it for what the app works out before git
 * writes.
 */
export function anyCapitalsDisk(root: string): GitFolder {
  const { host, path } = onThisComputer(root)
  return { host: { ...host, files: filesThrough((asked) => asSpeltOnDisk(root, asked)) }, path }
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
