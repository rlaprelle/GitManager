import type { UnfinishedOperation } from '@/types/git'

// What git was left in the middle of outside the app, as every refusal and notice names it.

export const UNFINISHED_NAME: Record<UnfinishedOperation, string> = {
  merge: 'A merge',
  rebase: 'A rebase',
  'cherry-pick': 'A cherry-pick',
  revert: 'A revert',
  conflicts: 'Unresolved conflicts',
}

/** Why nothing is stashed, brought back or merged until conflicts left over are dealt with. */
export const CONFLICTS_LEFT = `${UNFINISHED_NAME.conflicts} are left from outside Git Manager: resolve or discard them first`

/** An operation git is still in the middle of, rather than conflicts left over from one that has ended. */
export type BlockingUnfinished = Exclude<UnfinishedOperation, 'conflicts'>

export function isBlockingUnfinished(operation: UnfinishedOperation | null): operation is BlockingUnfinished {
  return operation !== null && operation !== 'conflicts'
}

/** Why something must wait for that operation to end. */
export function unfinishedReason(operation: BlockingUnfinished): string {
  return `${UNFINISHED_NAME[operation]} is in progress here, started outside Git Manager: finish or abort it in a terminal first`
}
