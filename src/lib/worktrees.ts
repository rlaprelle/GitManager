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

/** What folds a repository's worktrees away, and shows them. */
export const worktreesLabel = (name: string) => `Worktrees of ${name}`

/** What to do about a worktree whose folder has gone, which git goes on listing. */
export const missingWorktreeHint = 'If it isn’t coming back, run “git worktree prune” in its repository to clear it.'

/** A repository's name where it stands apart from the list: a worktree's says whose it is, 'hotfix (storefront-web)'. */
export function nameAmong(repo: Repository, all: readonly Repository[]): string {
  const owner = all.find(({ id }) => id === repo.worktreeOf)
  return owner ? `${repo.name} (${owner.name})` : repo.name
}

/** What a branch another folder has checked out says of itself. */
export const heldSentence = (folder: string) => `Checked out in ${folder}`

/** Why a branch another folder has checked out can't be checked out here; follows "Failed: ". */
export const checkoutHeldRefusal = (branch: string, folder: string) =>
  `${branch} is checked out in ${folder}, and a branch can be checked out in only one folder at a time`

/** Why a branch another folder has checked out can't be deleted; follows "Failed: ". */
export const deleteHeldRefusal = (branch: string, folder: string) =>
  `${branch} is checked out in ${folder}: check out another branch there to delete it, or run “git worktree prune” if that folder has gone`
