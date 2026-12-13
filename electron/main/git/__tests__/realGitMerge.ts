import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { GitCliDataSource } from '../GitCliDataSource'
import { createMergeRepository, createScratchRepository, fixtureGit, gitInFixture } from './fixtures'
import { fixtures, trashItem } from './realGit'

// What the merge specs on real git share (merge.<area>.spec.ts, split so that they run side by side).
// Each file calls useRealGit() for fixtures of its own.

let repositories = 0

/** A name no other repository of this file has. */
export function repositoryName(prefix: string): string {
  return `${prefix}-${++repositories}`
}

/** A source whose only repository, 'repo', is `folder`. */
export function sourceOver(folder: string): GitCliDataSource {
  const stored = { id: 'repo', path: folder }
  return new GitCliDataSource(
    { list: async () => [stored], add: async () => ({ repository: stored, added: false }), remove: async () => {} },
    async () => null,
    trashItem,
  )
}

/** A fresh merge repository (see createMergeRepository) and a source over it. */
export async function mergeRepository() {
  const folder = await createMergeRepository(fixtures, repositoryName('merge'))
  return { folder, source: sourceOver(folder) }
}

export const git = (folder: string, ...args: string[]) => fixtureGit(folder, ...args).then((out) => out.trim())

/** What a test checks hasn't moved: the branch, the index and the working tree. */
export async function snapshot(folder: string) {
  return {
    head: await git(folder, 'rev-parse', 'HEAD'),
    status: await git(folder, 'status', '--porcelain=v1'),
    session: await readFile(join(folder, 'session.ts'), 'utf8'),
  }
}

export type Content = string | Buffer
type Side = (folder: string) => Promise<void>

export const put = (folder: string, path: string, content: Content) => writeFile(join(folder, path), content)

export const commitAll = async (folder: string, message: string) => {
  await gitInFixture(fixtures, folder, 'add', '--all')
  await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', message)
}

/** A repository where main and `theirs` each changed a common start; main is checked out. */
export async function diverged(start: Side, ours: Side, theirs: Side) {
  const folder = await createScratchRepository(fixtures, repositoryName('merge-kinds'))
  await gitInFixture(fixtures, folder, 'config', 'user.name', 'Grace Hopper')
  await gitInFixture(fixtures, folder, 'config', 'user.email', 'grace@example.com')
  await start(folder)
  await commitAll(folder, 'Start')
  await gitInFixture(fixtures, folder, 'switch', '--quiet', '-c', 'theirs')
  await theirs(folder)
  await commitAll(folder, 'Theirs')
  await gitInFixture(fixtures, folder, 'switch', '--quiet', 'main')
  await ours(folder)
  await commitAll(folder, 'Ours')
  return { folder, source: sourceOver(folder) }
}

/**
 * Commits `path` as executable. The bit is set in the index, the only place Windows has for it,
 * and core.filemode is switched off (as it already is there) so that git elsewhere doesn't put
 * back the mode it sees on disk when the file is added again.
 */
export const putExecutable = async (repo: string, path: string, content: Content) => {
  await put(repo, path, content)
  await gitInFixture(fixtures, repo, 'config', 'core.filemode', 'false')
  await gitInFixture(fixtures, repo, 'add', path)
  await gitInFixture(fixtures, repo, 'update-index', '--chmod=+x', path)
}

/** A repository where main and `theirs` each changed `path` from `base`. */
export const clash = (path: string, base: Content, ours: Content, theirs: Content) =>
  diverged(
    (folder) => put(folder, path, base),
    (folder) => put(folder, path, ours),
    (folder) => put(folder, path, theirs),
  )
