import { DIFF_TOO_LARGE } from '../../../src/lib/largeDiff'
import { GitError, GitOutputTooLarge } from './host/runGit'

// Checks every part makes: of what the renderer sent before it reaches git, and of how git failed.

/** Full or abbreviated commit hash. Checked so a "hash" can never be read as a git option. */
export const COMMIT_HASH = /^[0-9a-f]{4,64}$/i

/** A hash as the renderer sent it, once it can't be read as anything but a hash (an option, a range, a ref). */
export function checkedHash(hash: string): string {
  if (!COMMIT_HASH.test(hash)) throw new GitError(`Not a commit hash: ${hash}`)
  return hash
}

export function checkedPath(path: string): string {
  if (!path || path.includes('\0')) throw new GitError('Not a file path')
  return path
}

/** A `.catch` handler for a failure git itself reported; anything else is rethrown unchanged. */
export function whenGitFails<Outcome>(handle: (error: GitError) => Outcome): (error: unknown) => Outcome {
  return (error) => {
    if (!(error instanceof GitError)) throw error
    return handle(error)
  }
}

/**
 * A `.catch` handler that turns a refusal git explains in its output into one readable line.
 * `explain` returns null for failures it doesn't recognise, which are rethrown unchanged.
 */
export function explainRefusal(explain: (error: GitError) => string | null): (error: unknown) => never {
  return whenGitFails((error) => {
    const refusal = explain(error)
    throw refusal === null ? error : new GitError(refusal, error.stderr, error.stdout)
  })
}

/** A diff, or a file read to be diffed, too large for git's output to be read: said as a diff too large to show. */
export function sayingDiffTooLarge(error: unknown): never {
  throw error instanceof GitOutputTooLarge ? new GitError(DIFF_TOO_LARGE) : error
}
