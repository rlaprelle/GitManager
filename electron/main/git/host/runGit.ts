import { type ChildProcess, type ExecFileException, execFile } from 'node:child_process'
import { MAX_GIT_OUTPUT_BYTES } from '../../../../src/lib/largeDiff'
import { withoutCredentials } from '../../../../src/lib/signIn'
import { type StoppableProcess, stopProcessTree } from './processTree'

/** A git command failed; the message is git's own explanation, without its "fatal:" prefix. */
export class GitError extends Error {
  override name = 'GitError'

  /** All git wrote to stderr, for callers that turn a known failure into a better message. */
  readonly stderr: string

  /** What git wrote to stdout before failing (`push --porcelain` reports a rejection there). */
  readonly stdout: string

  constructor(message: string, stderr = '', stdout = '') {
    super(message)
    this.stderr = stderr
    this.stdout = stdout
  }
}

/**
 * Git wrote more than MAX_GIT_OUTPUT_BYTES, and was stopped. Said in general words: a caller that
 * knows what the output was (a diff) says it in its own.
 */
export class GitOutputTooLarge extends GitError {
  override name = 'GitOutputTooLarge'

  constructor() {
    super('Git’s output was too large to read')
  }
}

/**
 * An aborted call's git was asked to stop and still hadn't exited `Stopping.exitWaitMs` later. It may still be
 * running, and writing: a caller that would tidy up after it can't know it has finished.
 */
export class GitDidntStop extends GitError {
  override name = 'GitDidntStop'

  constructor() {
    super('Git didn’t stop when asked')
  }
}

/** Node's code for a child process that wrote more than `maxBuffer`, which it then stops. */
const OUTPUT_TOO_LARGE = 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'

export interface RunGitOptions {
  /** Exit codes that mean success for this command (`diff --no-index` exits 1 when files differ). */
  okExitCodes?: number[]
  /** For commands that talk to a remote (fetch, pull, push, clone, deleting a remote branch); see `network.ts`. Others never sign in. */
  network?: NetworkAccess
  /** Hears stderr as it arrives (clone's progress); the whole of it still comes with a failure. */
  onStderr?: (chunk: string) => void
  /**
   * Aborting stops git and everything it started (a transfer's helpers, ssh). The call rejects once git
   * itself has exited, without waiting for what it started: on Windows a process can escape the stop
   * and hold git's output open. If git hasn't exited `STOPPING.exitWaitMs` after the stop, it rejects
   * with GitDidntStop. An abort that comes after git has finished by itself changes nothing: the call
   * settles with git's own result.
   */
  signal?: AbortSignal
  /** Extra environment for this command only (a merge builds its tree in a private index: GIT_INDEX_FILE). */
  env?: Record<string, string>
  /**
   * The most stdout git may write before it is stopped and the call rejects with GitOutputTooLarge.
   * MAX_GIT_OUTPUT_BYTES unless given: tests give a small one rather than make git write 64 MB.
   */
  maxOutputBytes?: number
  /**
   * Written to git's standard input, which is then closed: a commit message for `-F -`, paths for
   * `--pathspec-from-file=-`, which no command line could be too long for, or a patch, as bytes.
   */
  input?: string | Buffer
  /** How an abort stops git, when a caller (a test) wants other than the host's way. */
  stopping?: Stopping
}

/** How a command that talks to a remote runs: where git and ssh ask for sign-in, and when a stalled transfer fails. */
export interface NetworkAccess {
  env: Record<string, string>
  /** `-c name=value` pairs. */
  settings: string[]
}

/**
 * Settings that keep output machine-readable whatever the user's git config says. The user's
 * config otherwise still applies, so their credential helper and SSH setup keep working later.
 */
const FIXED_SETTINGS = [
  ...['-c', 'color.ui=never'],
  ...['-c', 'core.quotepath=false'],
  ...['-c', 'log.showSignature=false'],
  // 'full' would label commits 'refs/heads/main' instead of 'main'.
  ...['-c', 'log.decorate=short'],
  // 'true' would print a blank context line as an empty line, without its leading space.
  ...['-c', 'diff.suppressBlankEmpty=false'],
]

const ENVIRONMENT = {
  // Never wait for a username/password prompt in a terminal nobody can see.
  GIT_TERMINAL_PROMPT: '0',
  // Reading never takes the index lock, so it can't block the user's own git commands.
  GIT_OPTIONAL_LOCKS: '0',
}

/** Commands that don't talk to a remote never need to sign in, so Git Credential Manager never shows a window for them. */
const NO_SIGN_IN = { GCM_INTERACTIVE: 'never' }

/** How an aborted call stops git, and how long it then waits for git itself to exit before giving up on it. */
export interface Stopping {
  stop: (child: StoppableProcess) => void
  exitWaitMs: number
  /** Hands a test git's process as it starts, so it can wait for git to exit before aborting. */
  started?: (child: ChildProcess) => void
}

export const STOPPING: Stopping = { stop: (child) => stopProcessTree(child), exitWaitMs: 5_000 }

/** Why an aborted call rejects once git has exited after the stop (GitDidntStop when it never does). */
const STOPPED = 'Git was stopped'

/**
 * Runs the installed git with an argument list (no shell) in `cwd`, resolving with its stdout.
 * `stopping` is a parameter so tests can stop git alone, or not at all, and wait less.
 */
export function runGit(cwd: string, args: string[], options: RunGitOptions = {}, hostStopping: Stopping = STOPPING): Promise<string> {
  const stopping = options.stopping ?? hostStopping
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...FIXED_SETTINGS, ...(options.network?.settings ?? []), ...args],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: options.maxOutputBytes ?? MAX_GIT_OUTPUT_BYTES,
        windowsHide: true,
        env: { ...environmentFor(options.network), ...options.env },
      },
      (error, stdout, stderr) => {
        // Git has finished: a later abort has nothing to stop, and the signal may outlive this call.
        options.signal?.removeEventListener('abort', stopAndSettle)
        if (!error) return resolve(stdout)
        if (error.code === OUTPUT_TOO_LARGE) return reject(new GitOutputTooLarge())
        if (typeof error.code === 'number' && options.okExitCodes?.includes(error.code)) return resolve(stdout)
        if (error.code === 'ENOENT') return reject(new GitError('Git is not installed, or not on the PATH'))
        reject(new GitError(gitMessage(stderr) || silentFailure(error), stderr, stdout))
      },
    )
    stopping.started?.(child)
    if (options.onStderr) child.stderr?.on('data', (chunk: string) => options.onStderr!(chunk))
    if (options.input !== undefined) writeInput(child, options.input)
    const stopAndSettle = () => {
      stopping.stop(child)
      settleWhenStopped(child, stopping.exitWaitMs, reject)
    }
    if (options.signal?.aborted) stopAndSettle()
    else options.signal?.addEventListener('abort', stopAndSettle, { once: true })
  })
}

/**
 * Hands git its input and closes it. Git may exit without reading it all (a command that fails first): the pipe's
 * error then says only that, and the call settles with git's own result.
 */
function writeInput(child: ChildProcess, input: string | Buffer): void {
  child.stdin?.on('error', ignoreClosedInput)
  child.stdin?.end(input)
}

function ignoreClosedInput(): void {}

/**
 * Rejects an aborted call once git itself has exited, letting go of its pipes so that nothing it started
 * can hold the call open; or, if git hasn't exited after `exitWaitMs`, rejects with GitDidntStop.
 */
function settleWhenStopped(child: ChildProcess, exitWaitMs: number, reject: (reason: GitError) => void): void {
  const letGoOfOutput = () => {
    for (const pipe of [child.stdin, child.stdout, child.stderr]) pipe?.destroy()
  }
  if (child.exitCode !== null || child.signalCode !== null) return letGitsOwnResultStand(child, exitWaitMs, letGoOfOutput)
  const giveUp = setTimeout(() => {
    letGoOfOutput()
    reject(new GitDidntStop())
  }, exitWaitMs)
  giveUp.unref()
  child.once('exit', () => {
    clearTimeout(giveUp)
    letGoOfOutput()
    reject(new GitError(STOPPED))
  })
}

/**
 * Git had finished by itself before the stop: only its output was still to arrive. execFile's callback
 * settles the call with git's own result once the output ends; if something git started still holds it
 * after `exitWaitMs`, letting go of it ends it. By then git's own output has long been read.
 */
function letGitsOwnResultStand(child: ChildProcess, exitWaitMs: number, letGoOfOutput: () => void): void {
  const giveUp = setTimeout(letGoOfOutput, exitWaitMs)
  giveUp.unref()
  child.once('close', () => clearTimeout(giveUp))
}

/** Runs git like runGit, resolving with stdout as bytes: file contents, which may be binary. */
export function runGitBytes(cwd: string, args: string[], options: Pick<RunGitOptions, 'maxOutputBytes'> = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...FIXED_SETTINGS, ...args],
      { cwd, encoding: 'buffer', maxBuffer: options.maxOutputBytes ?? MAX_GIT_OUTPUT_BYTES, windowsHide: true, env: environmentFor(undefined) },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout)
        if (error.code === OUTPUT_TOO_LARGE) return reject(new GitOutputTooLarge())
        const message = stderr.toString('utf8')
        reject(new GitError(gitMessage(message) || silentFailure(error), message))
      },
    )
  })
}

/** What can be said of a git that failed without explaining itself: which command it was, and how it ended. */
function silentFailure({ message, code, signal }: ExecFileException): string {
  if (typeof code === 'number') return `${message.trim()} (exit code ${code})`
  return signal ? `${message.trim()} (stopped by ${signal})` : message
}

function environmentFor(network: NetworkAccess | undefined): NodeJS.ProcessEnv {
  if (!network) return { ...process.env, ...ENVIRONMENT, ...NO_SIGN_IN }
  // Started from a shell that sets GCM_INTERACTIVE=never, the app would pass it on and sign-in could never show.
  const { GCM_INTERACTIVE: _inherited, ...inherited } = process.env
  return { ...inherited, ...ENVIRONMENT, ...network.env }
}

/**
 * The first line git wrote to stderr, without its 'fatal: ' / 'error: ' prefix. Advice lines
 * ('hint: ...') are skipped: git prints them before the error they explain. Git leaves a password out of an address it
 * names, but not a token given as the user name.
 */
export function gitMessage(stderr: string): string {
  const line = stderr.split(/\r?\n/).find((candidate) => candidate.trim() && !candidate.startsWith('hint:')) ?? ''
  return withoutCredentials(line.replace(/^(fatal|error): /, '').trim())
}
