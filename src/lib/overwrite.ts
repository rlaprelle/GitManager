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

/** What is in the way of something. */
export interface OverwrittenFiles {
  /** Files with uncommitted changes. */
  changed: string[]
  /** Files git doesn't track; a name ending in '/' is a folder with some in it. */
  untracked: string[]
}

/** Whether these untracked paths are more than one file, as a folder's are. */
export function severalFiles(untracked: string[]): boolean {
  return untracked.length !== 1 || isFolder(untracked[0]!)
}

function isFolder(path: string): boolean {
  return path.endsWith('/')
}

/** 'untracked file a', 'untracked files a and docs/' or 'untracked files in docs/'. */
function untrackedFiles(untracked: string[]): string {
  if (!severalFiles(untracked)) return `untracked file ${untracked[0]!}`
  return `untracked files ${untracked.every(isFolder) ? 'in ' : ''}${fileList(untracked)}`
}

/** Why `doing` ('switching to main') didn't happen, worded to follow "Failed: ". */
export function overwriteRefusal({ changed, untracked }: OverwrittenFiles, doing: string): string {
  if (changed.length === 0) {
    return `${untrackedFiles(untracked)} would be overwritten by ${doing}. Move or remove ${severalFiles(untracked) ? 'them' : 'it'} first.`
  }
  const also = untracked.length > 0 ? `, and ${untrackedFiles(untracked)},` : ''
  return `your changes to ${fileList(changed)}${also} would be overwritten by ${doing}. Commit or stash them first.`
}
