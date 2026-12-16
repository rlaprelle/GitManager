import { MAX_GIT_OUTPUT_BYTES } from '../../../src/lib/largeDiff'
import type { TrashItem } from './discard'
import { GitBranches } from './parts/GitBranches'
import { GitCompare } from './parts/GitCompare'
import { GitHistory } from './parts/GitHistory'
import { GitMerging } from './parts/GitMerging'
import { GitRemotes } from './parts/GitRemotes'
import { GitRepositories } from './parts/GitRepositories'
import { GitStashes } from './parts/GitStashes'
import { GitWorkingTree } from './parts/GitWorkingTree'

/** A part's calls without its private state, so a test or another backend can stand in for one with a plain object. */
type Calls<Part> = { [Call in keyof Part]: Part[Call] }

/**
 * What real git does, part by part (`src/services/parts/` has the same parts, as the renderer sees them). Each is given
 * a repository's folder, never an id. `GitCliDataSource` hands each call to its part, so any one part can be replaced on
 * its own.
 */
export interface GitParts {
  /** The git work of the Library part; the rest of that part is `RepositoryLibrary`'s. */
  repositories: Calls<GitRepositories>
  history: Calls<GitHistory>
  branches: Calls<GitBranches>
  workingTree: Calls<GitWorkingTree>
  stashes: Calls<GitStashes>
  merging: Calls<GitMerging>
  remotes: Calls<GitRemotes>
  compare: Calls<GitCompare>
}

export interface GitPartsOptions {
  /** Where a discard puts the files git has no copy of. */
  trashItem: TrashItem
  /** The most a diff may be before it is too large to show; tests give a small one rather than make git write 64 MB. */
  maxDiffBytes?: number
}

/** Every part on the user's installed git. */
export function gitParts({ trashItem, maxDiffBytes = MAX_GIT_OUTPUT_BYTES }: GitPartsOptions): GitParts {
  return {
    repositories: new GitRepositories(),
    history: new GitHistory(maxDiffBytes),
    branches: new GitBranches(),
    workingTree: new GitWorkingTree(trashItem, maxDiffBytes),
    stashes: new GitStashes(maxDiffBytes),
    merging: new GitMerging(),
    remotes: new GitRemotes(),
    compare: new GitCompare(maxDiffBytes),
  }
}
