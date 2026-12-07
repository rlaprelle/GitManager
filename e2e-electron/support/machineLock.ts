import { open, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A lock shared by every test run on the machine, whichever worktree it comes from: for the little a run can't
// have of its own (the Windows clipboard). It is a file created only if it isn't there ('wx'), naming the
// process that holds it, so a run that crashed while holding it doesn't keep the others waiting for ever.

export interface MachineLockOptions {
  /** Where the lock file goes: the system's temporary folder unless a test says otherwise. */
  folder?: string
  /** Past this, a lock is taken to be left over whoever holds it: a process id can be reused. */
  staleAfterMs?: number
  /** How long to wait between attempts. */
  retryMs?: number
  /** Whether a process is still running: the real answer unless a test says otherwise. */
  isRunning?: (pid: number) => boolean
}

/** The section a lock guards takes a few seconds at most; this leaves room for a slow machine. */
const STALE_AFTER_MS = 60_000
const RETRY_MS = 100

interface Holder {
  pid: number
  since: number
}

/**
 * Runs `work` while holding the machine's lock of this name, waiting for any other process holding it to let go
 * first (or to have gone). The lock is released however `work` ends.
 */
export async function withMachineLock<T>(name: string, work: () => Promise<T>, options: MachineLockOptions = {}): Promise<T> {
  const path = join(options.folder ?? tmpdir(), `git-manager-${name}.lock`)
  const held = await acquire(path, options)
  try {
    return await work()
  } finally {
    await release(path, held)
  }
}

/** Whether a process with this id is running. Signal 0 only asks; EPERM means it is there but not ours. */
export function processIsRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function acquire(path: string, options: MachineLockOptions): Promise<Holder> {
  for (;;) {
    const held = await tryCreate(path)
    if (held) return held
    await breakIfStale(path, options)
    await new Promise((resolve) => setTimeout(resolve, options.retryMs ?? RETRY_MS))
  }
}

/** Creates the lock file if no one holds it, and answers what it says; answers null if another process has it. */
async function tryCreate(path: string): Promise<Holder | null> {
  const held: Holder = { pid: process.pid, since: Date.now() }
  try {
    const file = await open(path, 'wx')
    try {
      await file.writeFile(JSON.stringify(held))
    } finally {
      await file.close()
    }
    return held
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return null
    throw error
  }
}

/**
 * Removes a lock whose process has gone, or that is older than the limit. One that can't be read yet is being
 * written (created, not yet filled), and its file's age stands in for its own.
 */
async function breakIfStale(path: string, options: MachineLockOptions): Promise<void> {
  const holder = await readHolder(path)
  if (!holder) return
  const tooOld = Date.now() - holder.since > (options.staleAfterMs ?? STALE_AFTER_MS)
  const gone = holder.pid !== undefined && !(options.isRunning ?? processIsRunning)(holder.pid)
  if (tooOld || gone) await rm(path, { force: true })
}

/** What the lock file says, or null if it has gone meanwhile. */
async function readHolder(path: string): Promise<{ pid?: number; since: number } | null> {
  try {
    return parseHolder(await readFile(path, 'utf8')) ?? { since: (await stat(path)).mtimeMs }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** The holder a lock file names, or null if it isn't written yet. */
function parseHolder(text: string): Holder | null {
  try {
    const { pid, since } = JSON.parse(text) as Holder
    return Number.isInteger(pid) && Number.isFinite(since) ? { pid, since } : null
  } catch {
    return null
  }
}

/** Removes the lock if it is still this one's: one held too long may have been broken and taken by another run. */
async function release(path: string, held: Holder): Promise<void> {
  const holder = await readHolder(path)
  if (holder?.pid === held.pid && holder.since === held.since) await rm(path, { force: true })
}
