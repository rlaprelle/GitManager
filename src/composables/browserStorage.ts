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
