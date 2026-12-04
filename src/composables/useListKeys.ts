import { type Ref, ref } from 'vue'
import { isPressKey, rowAfterKey, rowsPerPage } from '@/lib/listKeys'

// Moves the keyboard's focus through a list of rows: the history, a commit's changed files, and the
// repository and branch lists. Which row a key goes to is `rowAfterKey`'s to say (`src/lib/listKeys.ts`);
// this finds the rows, puts the focus on the one it names, and tells the list.

/**
 * Marks a row, on whatever element the list makes its rows of. The rows are found by it, in the order
 * they are in the document, so a row's place among them is its index.
 */
export const LIST_ROW = 'data-list-row'

export interface ListKeysOptions {
  /** How many rows the list has. */
  count: () => number
  /** The selected row's index: the one Tab stops at. */
  selected: () => number
  /**
   * A key moved to this row. The list selects it at once; whatever it then loads for the row can
   * wait until the keys stop.
   */
  move: (index: number) => void
  /** Enter or Space on this row: what a click on it does. */
  press: (index: number) => void
}

export interface ListKeys {
  /** For the keydown of the element that holds the rows. */
  onKeydown(event: KeyboardEvent): void
  /** The element the rows scroll in, whose height makes a page. Left unbound, the element that holds the rows. */
  scroller: Ref<HTMLElement | null>
  /**
   * A row's `tabindex`. The list is one Tab stop: 0 for the selected row (the first, when none is), and
   * -1 for the rest, which the arrow keys and a click still reach.
   */
  tabindexOf(index: number): 0 | -1
}

export function useListKeys(options: ListKeysOptions): ListKeys {
  const scroller = ref<HTMLElement | null>(null)

  function onKeydown(event: KeyboardEvent): void {
    // Combinations belong to the browser and the window (Alt+Left, Ctrl+Home): the list takes plain keys.
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const list = event.currentTarget as HTMLElement
    const rows = Array.from(list.querySelectorAll<HTMLElement>(`[${LIST_ROW}]`))
    const [firstRow] = rows
    if (!firstRow) return
    const focused = rows.findIndex((row) => row.contains(event.target as Node))
    if (isPressKey(event.key)) {
      // Only on the row itself: a button inside a row has its own Enter and Space.
      if (event.target === rows[focused]) press(event, focused)
      return
    }
    const from = focused >= 0 ? focused : options.selected()
    const pageSize = rowsPerPage((scroller.value ?? list).clientHeight, firstRow.offsetHeight)
    const target = rowAfterKey(event.key, { from, count: rows.length, pageSize })
    if (target !== null) moveTo(event, rows[target]!, target)
  }

  function press(event: KeyboardEvent, index: number): void {
    // Space would scroll the list.
    event.preventDefault()
    options.press(index)
  }

  /** Keeps the key from scrolling the list by itself, selects the row unless it is selected already, and focuses it. */
  function moveTo(event: KeyboardEvent, row: HTMLElement, index: number): void {
    event.preventDefault()
    if (index !== options.selected()) options.move(index)
    // Scrolled only as far as it takes to show the row ("nearest"): a focus that scrolls by itself may
    // centre it, and the list would jump half a page each time the keys reached its edge.
    row.scrollIntoView?.({ block: 'nearest' })
    row.focus({ preventScroll: true })
  }

  function tabindexOf(index: number): 0 | -1 {
    const selected = options.selected()
    const tabStop = selected >= 0 && selected < options.count() ? selected : 0
    return index === tabStop ? 0 : -1
  }

  return { onKeydown, scroller, tabindexOf }
}
