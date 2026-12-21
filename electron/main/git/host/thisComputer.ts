import { lstat, mkdtemp, readFile, readdir, rm, rmdir, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GitHost, HostFiles } from './GitHost'
import { networkAccessOf } from './network'
import { type Stopping, STOPPING, runGit, runGitBytes } from './runGit'

/** Puts a file or folder in the Recycle Bin (Electron's `shell.trashItem`; tests pass a stand-in). */
export type TrashItem = (path: string) => Promise<void>

/** Node's own file functions: on this computer, an app path is the path itself. */
export const NODE_FILES: HostFiles = {
  readFile: (path) => readFile(path),
  readText: (path) => readFile(path, 'utf8'),
  writeFile: (path, data) => writeFile(path, data),
  stat: (path) => stat(path),
  lstat: (path) => lstat(path),
  lstatExactly: (path) => lstat(path, { bigint: true }),
  readdir: (path) => readdir(path),
  readdirTyped: (path) => readdir(path, { withFileTypes: true }),
  rm: (path, options) => rm(path, options),
  rmdir: (path) => rmdir(path),
  utimes: (path, accessed, modified) => utimes(path, accessed, modified),
}

export interface ThisComputerOptions {
  /** The Recycle Bin. Required, with no fallback that deletes. */
  trashItem: TrashItem
  /** How an aborted call stops git; tests stop git alone, or wait less. */
  stopping?: Stopping
}

/** Git installed on this computer, run on its own folders: the only host the app has today. */
export function thisComputer({ trashItem, stopping = STOPPING }: ThisComputerOptions): GitHost {
  const run: GitHost['run'] = (folder, args, options) => runGit(folder, args, options, stopping)
  return {
    name: 'this computer',
    run,
    runBytes: (folder, args, options) => runGitBytes(folder, args, options),
    networkAccess: networkAccessOf(run),
    toGitPath: (path) => path,
    fromGitPath: (path) => path,
    files: NODE_FILES,
    temporaryFolder: (prefix) => mkdtemp(join(tmpdir(), prefix)),
    trash: trashItem,
  }
}
