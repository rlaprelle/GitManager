import type { TextStorage } from '../browserStorage'

/** What the browser keeps, for as long as a test wants to keep it: pass the same one to play a restart. */
export function memoryStorage(): TextStorage {
  const kept = new Map<string, string>()
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
  }
}

/** Storage the browser refuses: private mode, or a full quota. */
export const refusingStorage: TextStorage = {
  getItem: () => {
    throw new DOMException('denied', 'SecurityError')
  },
  setItem: () => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  },
}
