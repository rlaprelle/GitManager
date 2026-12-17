import type {
  CommitDetails,
  CommitLocation,
  FileChange,
  HistoryPage,
  Hunk,
} from '@/types/git'

/** The History part of `GitDataSource`: the history and what each commit holds. */
export interface HistorySource {
  /** The newest `limit` commits, newest first. */
  getHistory(repoId: string, limit: number): Promise<HistoryPage>
  /**
   * Where a commit is in the history, in getHistory's order, looking through no more than `within`
   * commits from the newest (null: the whole history). Rejects what doesn't look like a hash.
   */
  locateCommit(repoId: string, hash: string, within: number | null): Promise<CommitLocation>
  /** A commit's whole message, author, committer and parents. */
  getCommitDetails(repoId: string, hash: string): Promise<CommitDetails>
  getCommitFiles(repoId: string, hash: string): Promise<FileChange[]>
  getFileDiff(repoId: string, hash: string, path: string): Promise<Hunk[]>
}
