import { type GitFolder, type HostFiles, appPathOf, runGitIn } from './host/GitHost'

interface FileSnapshot {
  content: Buffer
  accessed: Date
  modified: Date
}

/** When FETCH_HEAD was last written, which git does on every fetch; null if never. */
export async function lastFetchTime(folder: GitFolder): Promise<string | null> {
  const found = await folder.host.files.stat(await fetchHeadPath(folder)).catch(() => null)
  return found ? found.mtime.toISOString() : null
}

/**
 * Runs `fetch`, leaving FETCH_HEAD as it was when the fetch fails. Git empties FETCH_HEAD
 * before it connects, so a fetch that fails would otherwise look like one that succeeded just
 * now (the last fetch time is FETCH_HEAD's), and lose what the last good fetch recorded. When
 * some remotes answered (`--all`), git keeps what they sent, and so does this.
 */
export async function preservingFetchHead(folder: GitFolder, fetch: () => Promise<unknown>): Promise<void> {
  const { files } = folder.host
  const fetchHead = await fetchHeadPath(folder)
  const before = await snapshotOf(files, fetchHead)
  await fetch().catch(async (error: unknown) => {
    await restoreIfEmptied(files, fetchHead, before)
    throw error
  })
}

async function fetchHeadPath(folder: GitFolder): Promise<string> {
  return appPathOf(folder, await runGitIn(folder, ['rev-parse', '--path-format=absolute', '--git-path', 'FETCH_HEAD']))
}

async function snapshotOf(files: HostFiles, path: string): Promise<FileSnapshot | null> {
  const found = await files.stat(path).catch(() => null)
  if (!found) return null
  return { content: await files.readFile(path), accessed: found.atime, modified: found.mtime }
}

async function restoreIfEmptied(files: HostFiles, path: string, snapshot: FileSnapshot | null): Promise<void> {
  const after = await files.stat(path).catch(() => null)
  if (after?.size === 0) await restore(files, path, snapshot)
}

/** Puts a file back as `snapshot` recorded it, or removes it if there was none. */
async function restore(files: HostFiles, path: string, snapshot: FileSnapshot | null): Promise<void> {
  if (!snapshot) {
    await files.rm(path, { force: true })
    return
  }
  await files.writeFile(path, snapshot.content)
  await files.utimes(path, snapshot.accessed, snapshot.modified)
}
