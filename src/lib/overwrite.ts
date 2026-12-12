import { pluralWord } from './format'

// Files that git, or the app, won't overwrite: how a refusal names them, whatever was about to overwrite them.

/** How many file names a refusal lists before "and N more": it has to fit the status bar. */
const NAMED_FILES = 3

/** 'a, b and c', or 'a, b, c and 4 more'. */
export function fileList(files: string[]): string {
  if (files.length <= NAMED_FILES) {
    return files.length === 1 ? files[0]! : `${files.slice(0, -1).join(', ')} and ${files.at(-1)}`
  }
  return `${files.slice(0, NAMED_FILES).join(', ')} and ${files.length - NAMED_FILES} more`
}

/** The files in the way of something, and whether they're untracked files rather than uncommitted changes. */
export interface OverwrittenFiles {
  files: string[]
  untracked: boolean
}

/** Why `doing` ('switching to main') didn't happen, worded to follow "Failed: ". */
export function overwriteRefusal({ files, untracked }: OverwrittenFiles, doing: string): string {
  if (!untracked) return `your changes to ${fileList(files)} would be overwritten by ${doing}. Commit or stash them first.`
  const count = files.length
  return `untracked ${pluralWord(count, 'file', 'files')} ${fileList(files)} would be overwritten by ${doing}. Move or remove ${pluralWord(count, 'it', 'them')} first.`
}
