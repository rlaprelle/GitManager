import { type Ref, onScopeDispose, ref, watch } from 'vue'

/**
 * Text for a screen reader to announce, changed at most once every `everyMs`: text that changes many times a second,
 * such as a running count, would otherwise be read out on top of itself. What it says last is always announced.
 */
export function useAnnouncement(text: () => string, everyMs = 1000): Readonly<Ref<string>> {
  const announced = ref(text())
  let waiting: ReturnType<typeof setTimeout> | null = null

  watch(text, () => {
    waiting ??= setTimeout(() => {
      waiting = null
      announced.value = text()
    }, everyMs)
  })
  onScopeDispose(() => {
    if (waiting !== null) clearTimeout(waiting)
  })
  return announced
}
