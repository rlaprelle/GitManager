import { nextTick, ref } from 'vue'

/** What a list's find box offers to whoever shows it: the keyboard put in it. */
export interface FindBoxHandle {
  focus(): void
}

/**
 * Whether a list's find box is on screen. It starts hidden, and hiding it always clears its text first, so a hidden box
 * never leaves its list narrowed. `afterClose` says where the keyboard goes once it has gone.
 */
export function useFindBox(options: { clear: () => void; afterClose: () => void }) {
  const shown = ref(false)
  /** The box itself, once it is drawn: bound with `ref` on the list's `FindBox`. */
  const box = ref<FindBoxHandle | null>(null)

  /** Shows the box with the keyboard in it; on a box already shown, selects what is typed so that typing starts over. */
  async function open(): Promise<void> {
    shown.value = true
    await nextTick()
    box.value?.focus()
  }

  function close(): void {
    options.clear()
    shown.value = false
    options.afterClose()
  }

  async function toggle(): Promise<void> {
    if (shown.value) close()
    else await open()
  }

  return { shown, box, open, close, toggle }
}
