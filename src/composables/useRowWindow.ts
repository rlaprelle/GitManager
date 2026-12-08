import { type Ref, computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { rowWindow, rowsToDraw } from '@/lib/rowWindow'

// Draws only the rows of a long list that are in sight (the changed files of a commit that touched
// thousands), so that drawing it, and every selection in it, stays quick. Which rows those are is
// `rowWindow`'s to say; this follows the scroller and tells the component. The component draws the list
// as tall as all its rows (`height`), and each row at its own place, `index × (height + gap)` down it.

export interface RowWindowOptions {
  count: () => number
  /** The selected row, drawn wherever it is: it is the list's Tab stop, and may have the focus. */
  selected: () => number
  /** Every row is this tall, with this gap after it. */
  row: { height: number; gap: number }
  /** What the rows scroll in. */
  scroller: Ref<HTMLElement | null>
  /** What holds the rows, somewhere down the scroller (under a heading). */
  list: Ref<HTMLElement | null>
  /**
   * What else moves the list down the scroller, where something above it changes height: a second list under a
   * first (Not staged under Staged). Its rows' count is always watched.
   */
  above?: () => unknown
}

export interface RowWindow {
  /** The indexes of the rows to draw, in order. */
  rows: Ref<number[]>
  /** The list's height: all its rows and the gaps between them. */
  height: Ref<number>
  /** For the scroller's scroll. */
  onScroll(): void
}

export function useRowWindow(options: RowWindowOptions): RowWindow {
  const pitch = options.row.height + options.row.gap
  const scrollTop = ref(0)
  const viewHeight = ref(0)
  const listTop = ref(0)

  function measure(): void {
    const scroller = options.scroller.value
    if (!scroller) return
    scrollTop.value = scroller.scrollTop
    viewHeight.value = scroller.clientHeight
    listTop.value = options.list.value?.offsetTop ?? 0
  }

  // A pane dragged wider or taller, or the window resized, shows more rows or fewer.
  const resizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
  onMounted(() => {
    measure()
    if (options.scroller.value) resizes?.observe(options.scroller.value)
  })
  onBeforeUnmount(() => resizes?.disconnect())
  // Another commit's files: the heading over them, and how far the browser lets the scroller stay scrolled, may change.
  watch(options.count, measure, { flush: 'post' })
  if (options.above) watch(options.above, measure, { flush: 'post' })

  const rows = computed(() => {
    const count = options.count()
    const range = rowWindow({ scrollTop: scrollTop.value, viewHeight: viewHeight.value, listTop: listTop.value, rowPitch: pitch, count })
    return rowsToDraw(range, options.selected(), count)
  })

  const height = computed(() => Math.max(0, options.count() * pitch - options.row.gap))

  return { rows, height, onScroll: measure }
}
