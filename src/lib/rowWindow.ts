// Which rows of a long list to draw: those in sight, and a few either side so that a short scroll shows
// rows already there. The list is drawn as tall as all its rows, with only these in it, each at its own
// place, so the scrollbar is the whole list's. Rows are all one height (`rowPitch` apart).

/** Rows drawn beyond each edge of the view. */
export const OVERSCAN_ROWS = 8

/** Rows drawn where the view can't be measured (jsdom; a list not laid out yet). */
export const UNMEASURED_ROWS = 50

export interface RowView {
  /** How far the scroller is scrolled. */
  scrollTop: number
  /** The scroller's height. */
  viewHeight: number
  /** How far down the scroller's content the list begins (under its heading). */
  listTop: number
  /** From the top of one row to the top of the next. */
  rowPitch: number
  count: number
  overscan?: number
}

/** The rows to draw: from `first` up to, not including, `end`. */
export interface RowRange {
  first: number
  end: number
}

export function rowWindow({ scrollTop, viewHeight, listTop, rowPitch, count, overscan = OVERSCAN_ROWS }: RowView): RowRange {
  if (viewHeight <= 0 || rowPitch <= 0) return { first: 0, end: Math.min(count, UNMEASURED_ROWS) }
  const top = scrollTop - listTop
  const first = Math.max(0, Math.floor(top / rowPitch) - overscan)
  const end = Math.min(count, Math.ceil((top + viewHeight) / rowPitch) + overscan)
  return { first: Math.min(first, end), end }
}

/**
 * The indexes of the rows to draw, in order: the window's, and the selected row wherever it is in a list of
 * `count`. The
 * selected row is the list's Tab stop and may have the focus, which it would lose if it went from the page
 * when scrolled out of sight.
 */
export function rowsToDraw({ first, end }: RowRange, selected: number, count: number): number[] {
  const rows = Array.from({ length: end - first }, (_, i) => first + i)
  if (selected < 0 || selected >= count || (selected >= first && selected < end)) return rows
  return selected < first ? [selected, ...rows] : [...rows, selected]
}
