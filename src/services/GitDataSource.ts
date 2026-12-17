import type { LibrarySource } from './parts/LibrarySource'
import type { HistorySource } from './parts/HistorySource'
import type { BranchesSource } from './parts/BranchesSource'
import type { WorkingTreeSource } from './parts/WorkingTreeSource'
import type { StashesSource } from './parts/StashesSource'
import type { MergingSource } from './parts/MergingSource'
import type { RemotesSource } from './parts/RemotesSource'
import type { CompareSource } from './parts/CompareSource'

/** The operations that change a repository; a host shows the buttons only for those it offers. */
export type RepositoryOperation =
  | 'checkout'
  | 'createBranch'
  | 'deleteBranch'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'clone'
  | 'merge'
  | 'stage'
  | 'commit'
  | 'discard'
  | 'stash'

/** What can be running: nothing else starts meanwhile. Adding repositories changes the list, not a repository, so every host offers it. */
export type RunningOperation = RepositoryOperation | 'addRepositories'

export const ALL_OPERATIONS: readonly RepositoryOperation[] = [
  'checkout',
  'createBranch',
  'deleteBranch',
  'fetch',
  'pull',
  'push',
  'clone',
  'merge',
  'stage',
  'commit',
  'discard',
  'stash',
]

/**
 * Everything the UI needs from git, one call per thing the screen shows, so a real
 * repository never has to be read in full. Every call that names a repository, commit
 * or file it doesn't know rejects.
 *
 * It is the sum of eight parts (`src/services/parts/`), one per area of the screen, so one part can be added to or
 * replaced without reading the rest. A call belongs to the part whose button starts it (ARCHITECTURE.md, "The parts
 * of a data source").
 */
export interface GitDataSource
  extends LibrarySource,
    HistorySource,
    BranchesSource,
    WorkingTreeSource,
    StashesSource,
    MergingSource,
    RemotesSource,
    CompareSource {}
