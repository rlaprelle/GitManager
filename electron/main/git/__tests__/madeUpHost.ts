import { mkdtemp } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import type { GitHost, HostFiles } from '../host/GitHost'
import { NODE_FILES, type TrashItem, thisComputer } from '../host/thisComputer'

/**
 * A made-up second host, for tests: git runs on this computer, but the app knows the host's files by other paths, as it
 * knows a WSL repository's (`\\wsl.localhost\…` to the app, `/home/…` to git). Its app paths are a folder's real paths
 * with the folder renamed: `<root>-elsewhere\repo` is the file git and the disk call `<root>\repo`. Nothing is ever at
 * an app path on this computer's disk, so code that opens one without the host fails, and so does git handed one
 * without `toGitPath` or a path git printed used without `fromGitPath`.
 */
export interface MadeUpHost extends GitHost {
  /** The app path of a real path under the root: where the app finds a repository of this host's. */
  appPathOf(realPath: string): string
}

export function madeUpHost(root: string, trashItem: TrashItem): MadeUpHost {
  const appRoot = join(dirname(root), `${basename(root)}-elsewhere`)
  const local = thisComputer({ trashItem })
  const toGitPath = (path: string) => swapRoot(path, appRoot, root)
  const fromGitPath = (path: string) => swapRoot(path, root, appRoot)
  const files = filesThrough(toGitPath)
  return {
    name: 'a made-up host',
    run: (folder, args, options) => local.run(toGitPath(folder), args, options),
    runBytes: (folder, args, options) => local.runBytes(toGitPath(folder), args, options),
    networkAccess: (folder) => local.networkAccess(toGitPath(folder)),
    toGitPath,
    fromGitPath,
    files,
    // Under the root, so git is handed them, and the app opens them, by their own paths too.
    temporaryFolder: async (prefix) => fromGitPath(await mkdtemp(join(root, prefix))),
    trash: (path) => trashItem(toGitPath(path)),
    appPathOf: fromGitPath,
  }
}

/** `path` with `from` at its start replaced by `to`; any other path as it is. Git prints `/` on Windows too. */
function swapRoot(path: string, from: string, to: string): string {
  const native = path.replaceAll('/', sep)
  const startsWithRoot = native === from || native.toLowerCase().startsWith(`${from}${sep}`.toLowerCase())
  return startsWithRoot ? to + native.slice(from.length) : path
}

/** Node's file functions, each given the real path of the app path it is asked about. */
function filesThrough(real: (path: string) => string): HostFiles {
  return {
    readFile: (path) => NODE_FILES.readFile(real(path)),
    readText: (path) => NODE_FILES.readText(real(path)),
    writeFile: (path, data) => NODE_FILES.writeFile(real(path), data),
    stat: (path) => NODE_FILES.stat(real(path)),
    lstat: (path) => NODE_FILES.lstat(real(path)),
    lstatExactly: (path) => NODE_FILES.lstatExactly(real(path)),
    readdir: (path) => NODE_FILES.readdir(real(path)),
    readdirTyped: (path) => NODE_FILES.readdirTyped(real(path)),
    rm: (path, options) => NODE_FILES.rm(real(path), options),
    rmdir: (path) => NODE_FILES.rmdir(real(path)),
    utimes: (path, accessed, modified) => NODE_FILES.utimes(real(path), accessed, modified),
  }
}
