import { type Ref, nextTick, ref, watch } from 'vue'
import { isPressKey, rowAfterKey, rowsPerPage, stopAfterKey } from '@/lib/listKeys'

// Moves the keyboard's focus through a list of rows: the history, a commit's changed files, and the
// repository and branch lists. Which row a key goes to is `rowAfterKey`'s to say (`src/lib/listKeys.ts`);
// this finds the rows, puts the focus on the one it names, and tells the list.
//
// A row is one of two kinds, told apart by what takes the focus in it:
//   - the row itself (it has a `tabindex`): an option of a listbox, as in the history;
//   - its buttons, where a row has buttons of its own and so can't be one: a row of a grid, as in the
//     repository and branch lists. The first button is the row's own, and the focus goes there; Right and
//     Left go along the rest.

/**
 * Marks a row, on whatever element the list makes its rows of. The rows are found by it. Left empty, a
 * row's index is its place among them in the document. A list that draws only some of its rows (those in
 * sight: the changed files) gives each row its index as the value, and draws the selected row always, so
 * that the keys can go on from it: a key that leads to a row not drawn selects it, and the focus goes to
 * it once it is.
 */
export const LIST_ROW = 'data-list-row'

/** The row at the top of a list, under whatever heads it. */
const FIRST_ROW = 0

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
  /**
   * Enter or Space on this row: what a click on it does. Only for a row that takes the focus itself;
   * where the focus is on a row's button, the button answers its own Enter and Space.
   */
  press?: (index: number) => void
}

export interface ListKeys {
  /** For the keydown of the element that holds the rows. */
  onKeydown(event: KeyboardEvent): void
  /** The element the rows scroll in, whose height makes a page. Left unbound, the element that holds the rows. */
  scroller: Ref<HTMLElement | null>
  /**
   * The `tabindex` of a row, or of each button of a row whose buttons take the focus. The list is one
   * Tab stop: 0 for the selected row (the first, when none is), and -1 for the rest, which the arrow keys
   * and a click still reach. A row's buttons all share its tabindex, so Tab goes along the row it is on
   * before it leaves the list.
   */
  tabindexOf(index: number): 0 | -1
  /**
   * For the focusin and focusout of the element that holds the rows, in a list where the keys can rest
   * on a row without selecting it (a repository that can't be opened). While the focus is on such a row
   * it is the Tab stop, so that Tab still reaches its buttons; when the focus leaves the list, the
   * selected row is again. A list where a move always selects needs neither.
   */
  onFocusin(event: FocusEvent): void
  onFocusout(event: FocusEvent): void
}

export function useListKeys(options: ListKeysOptions): ListKeys {
  const scroller = ref<HTMLElement | null>(null)
  /** The row the focus is on, in a list that follows it (`onFocusin`); null when it is on none. */
  const focusedRow = ref<number | null>(null)
  /** The element whose focusin said so: what holds the rows. */
  let followed: HTMLElement | null = null

  function onKeydown(event: KeyboardEvent): void {
    // Combinations belong to the browser and the window (Alt+Left, Ctrl+Home): the list takes plain keys.
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const list = event.currentTarget as HTMLElement
    const rows = rowsOf(list)
    const [firstRow] = rows
    if (!firstRow) return
    const focusedRow = rows.find((row) => row.row.contains(event.target as Node))
    if (isPressKey(event.key)) {
      // Only on the row itself: a button has its own Enter and Space.
      if (focusedRow && event.target === focusedRow.row) press(event, focusedRow.index)
      return
    }
    if (focusedRow && movedAlong(event, focusedRow.row)) return
    const from = focusedRow ? focusedRow.index : options.selected()
    const pageSize = rowsPerPage((scroller.value ?? list).clientHeight, firstRow.row.offsetHeight)
    // A list that draws only some of its rows knows how many it has; any other has drawn them all.
    const count = drawsSome(firstRow.row) ? options.count() : rows.length
    const target = rowAfterKey(event.key, { from, count, pageSize })
    if (target !== null) moveTo(event, list, target)
  }

  function press(event: KeyboardEvent, index: number): void {
    // Space would scroll the list.
    event.preventDefault()
    options.press?.(index)
  }

  /**
   * Right and Left, in a row with more than one stop: the focus goes along the row, and the key is
   * taken. Answers whether it was. A row with a single stop leaves both keys to the browser, which
   * scrolls a wide list sideways with them.
   */
  function movedAlong(event: KeyboardEvent, row: HTMLElement): boolean {
    const stops = stopsOf(row)
    const on = stops.indexOf(event.target as HTMLElement)
    if (stops.length < 2 || on < 0) return false
    const target = stopAfterKey(event.key, { from: on, count: stops.length })
    if (target === null) return false
    event.preventDefault()
    stops[target]!.focus()
    return true
  }

  /**
   * Keeps the key from scrolling the list by itself, selects the row unless it is selected already, and
   * focuses it: at once, or where the row isn't drawn, once the list has drawn it as the one selected.
   */
  function moveTo(event: KeyboardEvent, list: HTMLElement, index: number): void {
    event.preventDefault()
    if (index !== options.selected()) options.move(index)
    const row = rowAt(list, index)
    if (row) return show(event, row, index)
    void nextTick(() => {
      const drawn = rowAt(list, index)
      if (drawn) show(event, drawn, index)
    })
  }

  /** Scrolls a row into sight, and puts the focus on it. */
  function show(event: KeyboardEvent, row: HTMLElement, index: number): void {
    // The first row brings back what heads it inside the scroller (Local above the branches, the count
    // above the changed files): showing the row alone would leave that scrolled out of sight, where the
    // keys went down the list and came back. A pane's own heading is outside the scroller and never goes.
    if (index === FIRST_ROW && scroller.value) scroller.value.scrollTop = 0
    // Scrolled only as far as it takes to show the row ("nearest"): a focus that scrolls by itself may
    // centre it, and the list would jump half a page each time the keys reached its edge.
    row.scrollIntoView?.({ block: 'nearest' })
    // At an end of the list a key leads to the row it was pressed in: the focus stays on whichever of
    // the row's buttons has it, rather than going back to the first.
    if (!row.contains(event.target as Node)) stopsOf(row)[0]?.focus({ preventScroll: true })
  }

  function onFocusin(event: FocusEvent): void {
    followed = event.currentTarget as HTMLElement
    focusedRow.value = rowHolding(event.target as Node, followed)
  }

  // Whenever the number of rows changes, the focus is looked for again among the rows as they are now.
  // A row removed with the focus on it takes the focus with it, and not every browser says so with a
  // focusout: without one, the row that moved into its place would be taken for the focused one. And a
  // row added or removed above the focused one moves it to another place in the list.
  watch(
    options.count,
    () => {
      focusedRow.value = followed ? rowHolding(document.activeElement, followed) : null
    },
    { flush: 'post' },
  )

  function onFocusout(event: FocusEvent): void {
    // Going from one row, or one button, to another is not leaving: the focusin that follows says where to.
    const list = event.currentTarget as HTMLElement
    if (!(event.relatedTarget instanceof Node && list.contains(event.relatedTarget))) focusedRow.value = null
  }

  function tabindexOf(index: number): 0 | -1 {
    const selected = options.selected()
    const count = options.count()
    const inList = (row: number | null): row is number => row !== null && row >= 0 && row < count
    const tabStop = inList(focusedRow.value) ? focusedRow.value : inList(selected) ? selected : 0
    return index === tabStop ? 0 : -1
  }

  return { onKeydown, scroller, tabindexOf, onFocusin, onFocusout }
}

/** The index of the row of a list that holds `element`, or null when none does. */
function rowHolding(element: Node | null, list: HTMLElement): number | null {
  return rowsOf(list).find(({ row }) => row.contains(element))?.index ?? null
}

/** A row in the page, and its index in the list. */
interface DrawnRow {
  row: HTMLElement
  index: number
}

/** The rows in the page, in document order, each with its index: its LIST_ROW value, or else its place. */
function rowsOf(list: HTMLElement): DrawnRow[] {
  return Array.from(list.querySelectorAll<HTMLElement>(`[${LIST_ROW}]`), (row, place) => ({
    row,
    index: drawsSome(row) ? Number(row.getAttribute(LIST_ROW)) : place,
  }))
}

/** Whether a row carries its own index, as the rows of a list that draws only some of them do. */
function drawsSome(row: HTMLElement): boolean {
  return row.getAttribute(LIST_ROW) !== ''
}

function rowAt(list: HTMLElement, index: number): HTMLElement | undefined {
  return rowsOf(list).find((drawn) => drawn.index === index)?.row
}

/**
 * What takes the focus in a row, in order: the row itself where it can, otherwise its buttons. A
 * disabled button is passed over, since it can't be focused; one that is only `aria-disabled` is not.
 */
function stopsOf(row: HTMLElement): HTMLElement[] {
  if (row.hasAttribute('tabindex')) return [row]
  return Array.from(row.querySelectorAll<HTMLElement>('button:not(:disabled)'))
}
