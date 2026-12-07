// IPC channel names, shared by the main process (handlers) and the preload (callers)
// so the two can't disagree. Every handler answers with an IpcResult.
export const IpcChannel = {
  GetAppVersion: 'app:get-version',
  GetGitStatus: 'app:get-git-status',
  ListRepositories: 'git:list-repositories',
  GetBranches: 'git:get-branches',
  GetHistory: 'git:get-history',
  LocateCommit: 'git:locate-commit',
  GetCommitDetails: 'git:get-commit-details',
  GetCommitFiles: 'git:get-commit-files',
  GetFileDiff: 'git:get-file-diff',
  GetWorkingTreeFiles: 'git:get-working-tree-files',
  GetWorkingTreeDiff: 'git:get-working-tree-diff',
  Stage: 'git:stage',
  Unstage: 'git:unstage',
  StageRun: 'git:stage-run',
  UnstageRun: 'git:unstage-run',
  GetCommitIdentity: 'git:get-commit-identity',
  SetCommitIdentity: 'git:set-commit-identity',
  Commit: 'git:commit',
  PreviewAmend: 'git:preview-amend',
  CompareFiles: 'git:compare-files',
  ChooseCompareFile: 'compare:choose-file',
  ListBranchFiles: 'git:list-branch-files',
  AddRepository: 'repositories:add',
  RemoveRepository: 'repositories:remove',
  ChooseCloneFolder: 'clone:choose-folder',
  CloneRepository: 'clone:run',
  CancelClone: 'clone:cancel',
  GetReadyUpdate: 'update:ready-version',
  InstallUpdate: 'update:install',
  Checkout: 'git:checkout',
  CreateBranch: 'git:create-branch',
  PreviewDelete: 'git:preview-delete',
  DeleteBranch: 'git:delete-branch',
  Fetch: 'git:fetch',
  Pull: 'git:pull',
  Push: 'git:push',
  GetUnfinishedOperation: 'git:get-unfinished-operation',
  PreviewMerge: 'git:preview-merge',
  GetMergeConflicts: 'git:get-merge-conflicts',
  Merge: 'git:merge',
} as const

/** Messages the main process sends the window unasked (no handler, no answer). */
export const IpcEvent = {
  /** A running clone's progress: a CloneProgress, sent to the window that asked for the clone. */
  CloneProgress: 'clone:progress',
  /** An update has downloaded and waits for a restart: its version. */
  UpdateReady: 'update:ready',
} as const
