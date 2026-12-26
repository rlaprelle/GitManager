import type { Repository } from '@/types/git'

// What both data sources, and the list, say of a repository's worktrees.

/** What a repository whose folder has gone says, in its row and in the refusal of anything asked of it. */
export const FOLDER_NOT_FOUND = 'Folder not found'

/** The same for one whose folder is there without a `.git`: git run in it could answer for a repository around it. */
export const NOT_A_REPOSITORY = 'No longer a git repository'

/** Why a worktree isn't taken off the list. */
export const WORKTREE_STAYS_LISTED = 'a worktree is listed with its repository, and can’t be removed from the list by itself'

/** The repository a row belongs to: itself, or the one it is a worktree of. */
export function repositoryIdOf({ id, worktreeOf }: Pick<Repository, 'id' | 'worktreeOf'>): string {
  return worktreeOf ?? id
}

/** What a branch another folder has checked out says of itself. */
export const heldSentence = (folder: string) => `Checked out in ${folder}`

/** Why a branch another folder has checked out can't be checked out here; follows "Failed: ". */
export const checkoutHeldRefusal = (branch: string, folder: string) =>
  `${branch} is checked out in ${folder}, and a branch can be checked out in only one folder at a time`

/** Why a branch another folder has checked out can't be deleted; follows "Failed: ". */
export const deleteHeldRefusal = (branch: string, folder: string) =>
  `${branch} is checked out in ${folder}: check out another branch there to delete it`
