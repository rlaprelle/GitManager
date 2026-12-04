// Which row a key moves to in a list the keyboard can move through: the history, a commit's changed
// files, and the repository and branch lists. Written once, here, so that every list answers the same
// keys in the same way; `useListKeys` is what moves the focus there.

/** The row to stay on when a list has rows but none is selected or focused; the first stop of a row, likewise. */
const FIRST_ROW = 0

/** How many rows Page Up and Page Down move by where the rows can't be measured. */
export const DEFAULT_PAGE_SIZE = 10

/** Where the keys are in a list: the row they are on, how many rows there are, and how many make a page. */
export interface ListPosition {
  /** The row the keys are on; -1 when they are on none. */
  from: number
  count: number
  /** How many rows Page Up and Page Down move by. */
  pageSize: number
}

/**
 * The row `key` moves to, or null when it isn't a key that moves through a list, or the list is empty.
 * Up and Down move by a row, Page Up and Page Down by a page, Home and End to the ends. Nothing wraps
 * round: at either end a key stays where it is, so holding one down stops at the end of the list.
 */
export function rowAfterKey(key: string, { from, count, pageSize }: ListPosition): number | null {
  if (count <= 0) return null
  const last = count - 1
  const on = Math.min(Math.max(from, FIRST_ROW), last)
  switch (key) {
    case 'ArrowDown':
      return from < FIRST_ROW ? FIRST_ROW : Math.min(on + 1, last)
    case 'ArrowUp':
      return Math.max(on - 1, FIRST_ROW)
    case 'PageDown':
      return Math.min(on + pageSize, last)
    case 'PageUp':
      return Math.max(on - pageSize, FIRST_ROW)
    case 'Home':
      return FIRST_ROW
    case 'End':
      return last
    default:
      return null
  }
}

/**
 * How many rows a page is, for a list whose rows are `rowHeight` tall in a view `viewHeight` tall: one
 * fewer than fit, so that the row a page ends on is still in sight as the next begins. Where there is
 * nothing to measure (a list that isn't laid out), `DEFAULT_PAGE_SIZE`.
 */
export function rowsPerPage(viewHeight: number, rowHeight: number): number {
  if (viewHeight <= 0 || rowHeight <= 0) return DEFAULT_PAGE_SIZE
  return Math.max(1, Math.floor(viewHeight / rowHeight) - 1)
}

/**
 * Which of a row's stops `key` moves to, or null when it isn't a key that moves along a row. A row's
 * stops are what takes the focus in it, in order: the row's own button, then its further buttons
 * (Checkout and Delete on a branch). Right and Left move by one and stay at the ends.
 */
export function stopAfterKey(key: string, { from, count }: { from: number; count: number }): number | null {
  if (count <= 0) return null
  const last = count - 1
  const on = Math.min(Math.max(from, FIRST_ROW), last)
  switch (key) {
    case 'ArrowRight':
      return Math.min(on + 1, last)
    case 'ArrowLeft':
      return Math.max(on - 1, FIRST_ROW)
    default:
      return null
  }
}

/** The keys that press a row, doing what a click on it does. */
export function isPressKey(key: string): boolean {
  return key === 'Enter' || key === ' '
}
