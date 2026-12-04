import { type Ref, ref, shallowRef } from 'vue'

/**
 * One area of the screen that loads asynchronously (history, a commit's files, a diff).
 * Only the most recent load may change it: a response that arrives after a newer load
 * started, or after `clear`, is dropped, so a slow answer can't overwrite a newer selection.
 */
export interface LatestLoad<T> {
  /** The loaded value, or the empty value while loading, after a failure, or after `clear`. */
  value: Ref<T>
  loading: Ref<boolean>
  /** The latest load failed (so an empty value means "couldn't load", not "nothing there"). */
  failed: Ref<boolean>
  /** Resolves true if this load's result was applied. `onError` runs only for the latest load. */
  run(load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean>
  /**
   * Like `run`, but the current value stays on screen (and `loading` stays false) until the new
   * one arrives: for reloading what the user is already looking at. A failure empties it as `run` does.
   */
  refresh(load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean>
  /**
   * Like `run`, but `load` starts only once `delayMs` has passed with no newer load: for a selection
   * that follows the arrow keys, where only the row the keys stop on is worth reading. The area
   * empties and says it is loading at once, as with `run`.
   */
  runAfter(delayMs: number, load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean>
  clear(): void
}

export function latestLoad<T>(empty: T): LatestLoad<T> {
  const value = shallowRef<T>(empty) as Ref<T>
  const loading = ref(false)
  const failed = ref(false)
  let latest = 0
  /** Ends the wait of a `runAfter` that hasn't started its load yet; null when none is waiting. */
  let endWait: (() => void) | null = null

  async function run(load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean> {
    return settle(startFromEmpty(), load, onError)
  }

  async function refresh(load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean> {
    failed.value = false
    return settle(takeOver(), load, onError)
  }

  async function runAfter(delayMs: number, load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean> {
    const request = startFromEmpty()
    await wait(delayMs)
    // A newer load, or `clear`, has taken the area over: this one was never worth starting.
    if (request !== latest) return false
    return settle(request, load, onError)
  }

  /**
   * Waits `delayMs`, or until the area is taken over, whichever comes first: a wait that has been
   * superseded ends at once and leaves no timer behind, so a key held down through a list keeps one
   * timer running, not one for every row it passed.
   */
  function wait(delayMs: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(end, delayMs)
      function end(): void {
        clearTimeout(timer)
        endWait = null
        resolve()
      }
      endWait = end
    })
  }

  /** Makes the next load the latest, ending the wait of one that hadn't started; answers the load's number. */
  function takeOver(): number {
    endWait?.()
    return ++latest
  }

  /** Empties the area and marks it loading, for a load that replaces what it showed; answers the load's number. */
  function startFromEmpty(): number {
    value.value = empty
    loading.value = true
    failed.value = false
    return takeOver()
  }

  async function settle(request: number, load: () => Promise<T>, onError: (error: unknown) => void): Promise<boolean> {
    try {
      const result = await load()
      if (request !== latest) return false
      value.value = result
      return true
    } catch (error) {
      if (request === latest) {
        value.value = empty
        failed.value = true
        onError(error)
      }
      return false
    } finally {
      if (request === latest) loading.value = false
    }
  }

  function clear(): void {
    takeOver()
    value.value = empty
    loading.value = false
    failed.value = false
  }

  return { value, loading, failed, run, refresh, runAfter, clear }
}
