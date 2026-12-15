import { nextTick, ref } from 'vue'

/** What a list's find box offers to whoever shows it: the keyboard put in it. */
export interface FindBoxHandle {
  focus(): void
}

/**
 * Whether a list's find box is on screen. It starts hidden, and hiding it always clears its text, so a hidden box never
 * leaves its list narrowed. A list drawn again while text is still typed (it was off screen while the merge screen had
 * its place) starts with the box shown instead, for the same reason. Where the keyboard goes as the box hides is for
 * whoever hid it: the button that hid it keeps it.
 */
export function useFindBox(options: { clear: () => void; startsShown?: boolean }) {
  const shown = ref(options.startsShown ?? false)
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
  }

  async function toggle(): Promise<void> {
    if (shown.value) close()
    else await open()
  }

  return { shown, box, open, close, toggle }
}
