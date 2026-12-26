import type {
  AddRepositoryResult,
  CloneProgress,
  CloneRequest,
  FolderSearchResult,
  FoundRepository,
  OperationResult,
  Repository,
} from '@/types/git'

/** The Library part of `GitDataSource`: the repository list: listing, adding (by picking a folder, searching one or cloning) and removing repositories. */
export interface LibrarySource {
  listRepositories(): Promise<Repository[]>
  /**
   * Adds the repository the folder the user chooses is in (the desktop app shows a folder picker). For a worktree's
   * folder that is the repository it is of, and `repository` is the worktree's row. Adding
   * one that's already listed returns it again; `repository` is null when nothing was added. A folder in no
   * repository adds nothing: it comes back as `folderToSearch`, for findRepositories. Rejects, with the reason,
   * a repository git won't open.
   */
  addRepository(): Promise<AddRepositoryResult>
  /**
   * Finds the repositories under the folder addRepository last answered to search, at any depth but not inside one
   * another. `onFound` hears them as they are found, some at a time; those already listed and worktrees are
   * among them, and say so. Resolves when the whole folder has been searched, or the search was stopped. A new
   * search ends one still running. Rejects when no folder was chosen, or it can't be read.
   */
  findRepositories(onFound: (found: FoundRepository[]) => void): Promise<FolderSearchResult>
  /** Ends the running search, if any; what it found can still be added. */
  stopFinding(): Promise<void>
  /**
   * Adds repositories the latest search found, by their ids, ending it if it is still running: all of them, or none when
   * it rejects (an id the search didn't give, or a list that can't be saved). Answers each repository once, in the order asked, with
   * its worktrees after it; a worktree found stands for its repository.
   */
  addFoundRepositories(ids: string[]): Promise<Repository[]>
  /**
   * Asks for the folder to clone into (the desktop app shows a folder picker) and remembers it for
   * cloneRepository, so the renderer never names a folder. Null when the user cancelled.
   */
  chooseCloneFolder(): Promise<string | null>
  /**
   * Clones `url` into a new folder `name` inside the chosen folder, adds it to the list and returns
   * it. Rejects, before git runs, a URL `cloneUrlProblem` refuses, a name `folderNameProblem` refuses,
   * a folder of that name that isn't empty, no chosen folder yet, and a second clone while one runs.
   * `onProgress` hears git's progress as it goes.
   */
  cloneRepository(request: CloneRequest, onProgress?: (progress: CloneProgress) => void): Promise<AddRepositoryResult>
  /**
   * Stops the running clone, if any, and removes what it made (the folder, when the clone created
   * it). The clone then rejects with CLONE_CANCELLED.
   */
  cancelClone(): Promise<void>
  /** Takes a repository off the list, and its worktrees with it. Never touches its folders. Refuses a worktree. */
  removeRepository(repoId: string): Promise<OperationResult>
}
