/**
 * The browser's localStorage (the desktop app's lives in its data folder), or null where there is
 * none or the browser refuses it: in private mode or a sandboxed page, even reading the property
 * can throw. What the app keeps there is a convenience, so callers carry on without it.
 */
export function browserStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** The part of Web Storage a remembered text needs; tests pass an in-memory one. */
export type TextStorage = Pick<Storage, 'getItem' | 'setItem'>

/** One text kept across restarts. Storage that is missing, full or refused costs the remembering, and nothing else. */
export interface KeptText {
  load(): string | null
  save(text: string): void
}

export function keptText(key: string, storage: TextStorage | null): KeptText {
  return {
    load() {
      try {
        return storage?.getItem(key) ?? null
      } catch {
        return null
      }
    },
    save(text) {
      try {
        storage?.setItem(key, text)
      } catch {
        // What it holds still applies until the app closes.
      }
    },
  }
}
