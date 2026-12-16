import { stat } from 'node:fs/promises'
import { normalize } from 'node:path'

/** What a repository whose folder has gone says, in its row and in the refusal of anything asked of it. */
export const FOLDER_NOT_FOUND = 'Folder not found'

/** Whether `path` is a folder that is there now. */
export async function isFolder(path: string): Promise<boolean> {
  const found = await stat(path).catch(() => null)
  return found?.isDirectory() ?? false
}

/** The same text for every way of writing one folder on Windows (capitals, either slash, trailing ones), to look it up by. */
export function folderKey(path: string): string {
  return withoutTrailingSlash(normalize(path)).toLowerCase()
}

/** A drive root keeps its backslash: 'D:' alone means the current folder on drive D, not its root. */
const DRIVE_ROOT = /^[a-zA-Z]:[\\/]+$/

export function withoutTrailingSlash(path: string): string {
  if (DRIVE_ROOT.test(path)) return `${path.slice(0, 2)}\\`
  return path.replace(/[\\/]+$/, '')
}
