import type {
  Branches,
  CreateBranchRequest,
  DeleteBranchRequest,
  DeletePreview,
  CheckoutOptions,
  CheckoutResult,
  CheckoutTarget,
  ListedBranch,
  OperationResult,
} from '@/types/git'

/** The Branches part of `GitDataSource`: the branches, and checking out, creating and deleting them. */
export interface BranchesSource {
  getBranches(repoId: string): Promise<Branches>
  /**
   * Switches to a branch the repository has, carrying uncommitted changes along as git does
   * (git refuses, and so does this, when they would be overwritten). A remote target creates
   * the local branch that tracks it, and is refused when a local branch of that name exists.
   */
  checkout(repoId: string, target: CheckoutTarget, options?: CheckoutOptions): Promise<CheckoutResult>
  /**
   * Creates a local branch at `start` (a branch the repository lists, or one of its commits) that tracks
   * nothing, and switches to it when `checkout` says so, carrying uncommitted changes along as git does.
   * Rejects, creating nothing, a name `branchNameProblem` refuses, an unknown start, a switch git refuses
   * (changes that would be overwritten), and a switch that would leave a detached HEAD's commits on no branch.
   */
  createBranch(repoId: string, request: CreateBranchRequest): Promise<OperationResult>
  /**
   * What deleting a branch would do: the commits it would leave on nothing, and for a remote branch its
   * local copy. Changes nothing and asks no remote. Rejects the checked-out branch. It doesn't reject a remote
   * branch this repository has as its remote's default: only the remote knows whether it still is.
   */
  previewDelete(repoId: string, branch: ListedBranch): Promise<DeletePreview>
  /**
   * Deletes the one branch a preview described. A remote branch is deleted on its remote; no other branch,
   * local or remote, is touched. Rejects, deleting nothing, what previewDelete rejects, a branch that has
   * moved since (on the remote too), and the branch its remote says is its default, whatever this repository
   * has recorded. A local branch that moves at the very last moment is deleted where it is, and the message
   * names that tip.
   */
  deleteBranch(repoId: string, request: DeleteBranchRequest): Promise<OperationResult>
}
