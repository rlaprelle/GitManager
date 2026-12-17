import { execFile } from 'node:child_process'

/** The part of a child process that stopping it needs. */
export interface StoppableProcess {
  /** Undefined when the process never started. */
  readonly pid?: number | undefined
  /** Null while the process is still running. */
  readonly exitCode: number | null
  /** The signal that ended it; null while it runs, or when it exited by itself. */
  readonly signalCode: NodeJS.Signals | null
  kill(): boolean
}

/** Starts a program with an argument list (no shell), not waiting for it: Windows' taskkill. */
export type StartProgram = (file: string, args: string[]) => void

const startHidden: StartProgram = (file, args) => {
  execFile(file, args, { windowsHide: true }, () => {})
}

/**
 * Ends a process and the processes it started. On Windows, killing git alone would leave
 * git-remote-https or ssh running, holding the half-made clone's folder open so it can't be deleted;
 * `taskkill /T` ends the whole tree. Elsewhere only the process itself is killed: the app ships for
 * Windows, and other platforms are only where its tests may run.
 *
 * `platform` and `start` are parameters so that both ways can be tested on any machine.
 */
export function stopProcessTree(
  child: StoppableProcess,
  platform: NodeJS.Platform = process.platform,
  start: StartProgram = startHidden,
): void {
  // An ended process's ID may already belong to another program.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return
  if (platform !== 'win32') {
    child.kill()
    return
  }
  start('taskkill', ['/pid', String(child.pid), '/T', '/F'])
}
