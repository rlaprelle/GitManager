import { basename, join, normalize } from 'node:path'
import { errorMessage } from '../../../../src/lib/errorMessage'
import type { CloneProgress, CloneRequest, Repository } from '../../../../src/types/git'
import { FOLDER_NOT_FOUND } from '../../folders'
import { cloneInto, planClone } from '../cloneInto'
import { lastFetchTime } from '../fetchHead'
import { readSummaryStatus } from '../workingTree'
import { GitError } from '../host/runGit'
import { checkedOutSync, git, remotesOf } from '../refs'
import { whenGitFails } from '../checks'
import { type GitFolder, isFolderOn, runGitIn } from '../host/GitHost'

/** The git work of the Library part: a repository's list entry, the top folder of a chosen folder, and cloning. */
export class GitRepositories {
  /** The list entry of the repository in `folder`. A repository git can't read is still listed, with the problem. */
  async summarize(folder: GitFolder): Promise<RepositorySummary> {
    try {
      return await readSummary(folder)
    } catch (error) {
      return unreadableRepository(folder, errorMessage(error))
    }
  }

  /**
   * The top folder of the repository a folder is in; null when it is in none. Any other answer git gives is a repository
   * it won't open (another Windows user's, a bare one, a damaged one), which is said rather than searched.
   */
  topFolderOf(folder: GitFolder): Promise<string | null> {
    return topFolderOf(folder)
  }

  /** Clones as `cloneInto.ts` says, into `parent`, and answers the new repository's folder. */
  async clone(parent: GitFolder, request: CloneRequest, signal: AbortSignal, onProgress?: (progress: CloneProgress) => void): Promise<string> {
    const plan = await planClone(parent, request)
    await cloneInto(parent, plan, signal, onProgress)
    return normalize(plan.destination)
  }
}

/**
 * What a repository's list entry says, as git reads it; `GitCliDataSource` adds the id the renderer knows it by, and
 * why it wasn't fetched with the others, which git doesn't know.
 */
export type RepositorySummary = Omit<Repository, 'id' | 'fetchProblem'>

/**
 * The top folder of the repository a folder is in; null when it is in none. Any other answer git gives is a repository it
 * won't open (another Windows user's, a bare one, a damaged one), which is said rather than searched.
 */
async function topFolderOf(folder: GitFolder): Promise<string | null> {
  // In English, whatever git's language is: the refusal is recognised by its words.
  const asked = runGitIn(folder, ['rev-parse', '--show-toplevel'], { env: { LC_ALL: 'C' } })
  return asked.then(
    (topFolder) => normalize(folder.host.fromGitPath(topFolder.trim())),
    whenGitFails(async (error) => {
      if (!error.stderr.includes('not a git repository')) throw new GitError(`Git can’t open ${folder.path}: ${error.message}`)
      if (await hasDotGit(folder)) throw new GitError(`${folder.path} has a .git folder, but git can’t read it as a repository`)
      return null
    }),
  )
}

async function hasDotGit(folder: GitFolder): Promise<boolean> {
  return folder.host.files.stat(join(folder.path, '.git')).then(
    () => true,
    () => false,
  )
}

/** Four processes, and a fifth only for a branch that isn't on its usual upstream: the list may hold many repositories. */
async function readSummary(folder: GitFolder): Promise<RepositorySummary> {
  if (!(await isFolderOn(folder))) throw new GitError(FOLDER_NOT_FOUND)
  const [status, remotes, lastFetch, latestCommit] = await Promise.all([
    readSummaryStatus(folder),
    remotesOf(folder),
    lastFetchTime(folder),
    latestCommitTime(folder),
  ])
  const { branch: currentBranch, changedFileCount, stashCount } = status
  const sync = await checkedOutSync(folder, status, remotes)
  const { path } = folder
  return { name: basename(path), path, currentBranch, changedFileCount, stashCount, sync, lastFetch, latestCommit, problem: null }
}

function unreadableRepository({ path }: GitFolder, problem: string): RepositorySummary {
  return { name: basename(path), path, currentBranch: null, changedFileCount: 0, stashCount: 0, sync: null, lastFetch: null, latestCommit: null, problem }
}

/**
 * When the newest commit on a local branch or a detached HEAD was committed; null in a repository with none. Git starts
 * from every tip and shows the newest first. `--ignore-missing` lets a HEAD with no commit yet (a new branch) be passed over,
 * and `--` a file called HEAD.
 */
async function latestCommitTime(folder: GitFolder): Promise<string | null> {
  const time = await git(folder, ['log', '-1', '--format=%cI', '--branches', '--ignore-missing', 'HEAD', '--'])
  return time.trim() || null
}
