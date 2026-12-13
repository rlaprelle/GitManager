import { createServer, type Server } from 'node:net'

// A lock shared by every test run on the machine, whichever worktree it comes from: for the little a run can't
// have of its own (the Windows clipboard). It is a local socket listened on under the lock's name: a named pipe
// on Windows, an abstract socket on Linux. The OS lets only one process listen on a name, and lets go of it when
// that process ends, however it ends, so a run that crashed while holding the lock can't keep the others waiting,
// and nothing is ever left over to be judged stale.

const RETRY_MS = 100

/**
 * Runs `work` while holding the machine's lock of this name, waiting for any other process holding it to let go
 * first (or to end). The lock is released however `work` ends.
 */
export async function withMachineLock<T>(name: string, work: () => Promise<T>, addressOf = lockAddress): Promise<T> {
  const server = await acquire(addressOf(name))
  try {
    return await work()
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

/**
 * Where the lock of this name is listened on. An abstract socket (the leading NUL) has no file, so it can't be
 * left behind; Windows has none, but its named pipes are the same: they live only while a process holds them.
 */
export function lockAddress(name: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `\\\\.\\pipe\\git-manager-${name}` : `\0git-manager-${name}`
}

async function acquire(address: string): Promise<Server> {
  for (;;) {
    const server = await tryListen(address)
    if (server) return server
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS))
  }
}

/** Listens on the lock's address if no one holds it; answers null if another process has it. */
function tryListen(address: string): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    // No one has reason to connect, but a connection left open would keep close() waiting, and on Windows the
    // pipe's name alive, for as long as whoever made it pleased.
    const server = createServer((connection) => connection.destroy())
    server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(null) : reject(error)))
    server.listen(address, () => resolve(server))
  })
}
