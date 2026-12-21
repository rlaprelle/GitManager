import type { BigIntStats, Dirent, Stats } from 'node:fs'
import type { NetworkAccess, RunGitOptions } from './runGit'

/**
 * Where git runs, and everything that depends on it: starting and stopping git, signing in, the repository's files,
 * temporary files, and how a path is written there. Git code reaches none of these any other way (a guard test checks:
 * `hostGuard.spec.ts`), so making the app reach git somewhere else (inside WSL, say) is writing one more host.
 *
 * Every path the app keeps or hands a host is an *app path*: one Node's own file functions open on this computer (for
 * a repository inside WSL, `\\wsl.localhost\Ubuntu\home\…`). Git on the host may name the same file otherwise
 * (`/home/…`), so a path git is given goes through `toGitPath` and one git prints goes through `fromGitPath`.
 */
export interface GitHost {
  /** Says which host this is in messages and tests. */
  readonly name: string
  /**
   * Runs git in `folder` with an argument list (never a shell), resolving with its stdout, as `runGit` describes:
   * aborting `options.signal` stops git and what it started, and the call settles on git's own exit.
   */
  run(folder: string, args: string[], options?: RunGitOptions): Promise<string>
  /** Runs git like `run`, resolving with stdout as bytes: file contents, which may be binary. */
  runBytes(folder: string, args: string[], options?: Pick<RunGitOptions, 'maxOutputBytes'>): Promise<Buffer>
  /**
   * How a command that talks to a remote runs in `folder` (fetch, pull, push, clone, deleting a remote branch):
   * where git and ssh may ask the user to sign in. Worked out once per host, since each host has its own git.
   * `quietly`: nothing may ask, so a remote that wants a sign-in fails (fetching every repository tries that first).
   */
  networkAccess(folder: string, options?: { quietly?: boolean }): Promise<NetworkAccess>
  /** An app path as git on this host names it: for an argument, an environment value, or git's input. */
  toGitPath(path: string): string
  /** An absolute path git printed (`--show-toplevel`, `--git-path`), as an app path. */
  fromGitPath(path: string): string
  /** The repository's files and the host's temporary ones, by app path. */
  readonly files: HostFiles
  /**
   * Makes a new, empty folder for a call's temporary files where git on this host can read and write them, and
   * answers its app path. The caller removes it (`files.rm`, recursive) when done.
   */
  temporaryFolder(prefix: string): Promise<string>
  /**
   * Puts a file or folder somewhere the user can get it back from (on Windows, the Recycle Bin), or rejects and
   * leaves it where it is. Discard never deletes what it couldn't put there. A host with nowhere to put things
   * always rejects, saying so: Discard then refuses, naming the file.
   */
  trash(path: string): Promise<void>
}

/** The file functions git code uses, as `node:fs/promises` has them. */
export interface HostFiles {
  readFile(path: string): Promise<Buffer>
  readText(path: string): Promise<string>
  writeFile(path: string, data: string | Buffer): Promise<void>
  stat(path: string): Promise<Stats>
  lstat(path: string): Promise<Stats>
  /** lstat with nanosecond times, to tell a file changed within the same millisecond. */
  lstatExactly(path: string): Promise<BigIntStats>
  readdir(path: string): Promise<string[]>
  readdirTyped(path: string): Promise<Dirent[]>
  rm(path: string, options?: { recursive?: boolean; force?: boolean; maxRetries?: number; retryDelay?: number }): Promise<void>
  rmdir(path: string): Promise<void>
  utimes(path: string, accessed: Date, modified: Date): Promise<void>
}

/** A file or folder on a host, by its app path. */
export interface HostPath {
  readonly host: GitHost
  readonly path: string
}

/** A repository's folder, and the host its git runs on. Git code is handed this, never a bare folder. */
export type GitFolder = HostPath

/** Whether there is a folder at `at`, on its host. */
export async function isFolderOn({ host, path }: HostPath): Promise<boolean> {
  return (await host.files.stat(path).catch(() => null))?.isDirectory() ?? false
}

/** Runs git in a repository's folder, on its host. */
export function runGitIn(folder: GitFolder, args: string[], options?: RunGitOptions): Promise<string> {
  return folder.host.run(folder.path, args, options)
}

/** Runs git in a repository's folder on its host, resolving with stdout as bytes. */
export function runGitBytesIn(folder: GitFolder, args: string[], options?: Pick<RunGitOptions, 'maxOutputBytes'>): Promise<Buffer> {
  return folder.host.runBytes(folder.path, args, options)
}

/** An absolute path git printed in `folder` (ask with `--path-format=absolute`), as an app path. */
export function appPathOf(folder: GitFolder, printed: string): string {
  return folder.host.fromGitPath(printed.trim())
}

/**
 * Answers the host a repository's git runs on, from where the repository is: chosen when it is found. Paths on one
 * host get the same object every time: two folders are on the same host only if their hosts are one object (Compare
 * copies a file across otherwise), and a host works out how to sign in once (`networkAccess`).
 */
export type ChooseHost = (path: string) => GitHost
