import type { GitStatus } from '../../../src/types/bridge'
import type { GitHost } from './host/GitHost'

/**
 * Oldest git the app supports: 2.38 (Oct 2022), the first with `merge-tree --write-tree`, which
 * the app's merging works a merge out with. Everything else it runs works from 2.18. One minimum
 * for the whole app means every operation is always there: nothing is hidden for older git. The
 * app is tested on current Git for Windows.
 */
export const MINIMUM_GIT_VERSION = '2.38'

/** 'git version 2.46.1.windows.1' → '2.46.1'. */
export function parseGitVersion(output: string): string | null {
  return /git version (\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? null
}

/** What `git --version` printed (null if git didn't run) → whether the app can use it. */
export function gitStatusFrom(output: string | null): GitStatus {
  const version = output === null ? null : parseGitVersion(output)
  if (version === null) return { state: 'missing', minimum: MINIMUM_GIT_VERSION }
  if (compareVersions(version, MINIMUM_GIT_VERSION) < 0) return { state: 'too-old', version, minimum: MINIMUM_GIT_VERSION }
  return { state: 'ready', version }
}

/** Whether the host's git is one the app can use. Asked in a folder of the host's own, where no repository's config applies. */
export async function checkGit(host: GitHost): Promise<GitStatus> {
  const output = await host
    .temporaryFolder('git-manager-version-')
    .then((folder) => host.run(folder, ['--version']).finally(() => host.files.rm(folder, { recursive: true, force: true })))
    .catch(() => null)
  return gitStatusFrom(output)
}

/** Negative when version `a` is older than `b`, positive when newer, 0 when the same; a part that isn't given counts as 0. */
export function compareVersions(a: string, b: string): number {
  const partsA = a.split('.').map(Number)
  const partsB = b.split('.').map(Number)
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const difference = (partsA[i] ?? 0) - (partsB[i] ?? 0)
    if (difference !== 0) return difference
  }
  return 0
}
