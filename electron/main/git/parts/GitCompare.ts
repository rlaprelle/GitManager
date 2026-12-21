import { isAbsolute, relative, resolve, sep } from 'node:path'
import { parseUnifiedDiff } from '../../../../src/lib/parseDiff'
import type { CompareSide, Hunk } from '../../../../src/types/git'
import { type CompareLookup, compareSides, requireBranch } from '../compareSides'
import { GitError } from '../host/runGit'
import { branchesAt, git } from '../refs'
import { checkedPath, sayingDiffTooLarge } from '../checks'
import type { GitFolder, HostPath } from '../host/GitHost'

/** The Compare part on real git: comparing two files from anywhere, and a branch's files. */
export class GitCompare {
  constructor(
    private readonly maxDiffBytes: number,
  ) {}

  /** See `compareSides.ts`: each side is put on disk (a branch's version as a temporary copy), then diffed. */
  async compareFiles(left: CompareSide, right: CompareSide, sources: CompareSources): Promise<Hunk[]> {
    return parseUnifiedDiff(await compareSides(this.compareLookup(sources), left, right).catch(sayingDiffTooLarge))
  }

  async listBranchFiles(folder: GitFolder, branch: string): Promise<string[]> {
    await requireBranch((name) => this.branchNamesOf(name), folder, branch)
    const listing = await git(folder, ['ls-tree', '-r', '-z', '--name-only', branch])
    return listing.split('\0').filter(Boolean)
  }

  private compareLookup({ folderOf, pickedFileOf }: CompareSources): CompareLookup {
    return {
      folderOf,
      pickedFileOf,
      branchNamesOf: (folder) => this.branchNamesOf(folder),
      insideFolder: (folder, path) => insideFolder(folder, path),
      maxOutputBytes: this.maxDiffBytes,
    }
  }

  private async branchNamesOf(folder: GitFolder): Promise<string[]> {
    const { local, remote } = await branchesAt(folder)
    return [...local, ...remote].map((branch) => branch.name)
  }
}

/** What comparing needs from outside git: the folder of a repository named by id, and a picked file, each on its host. */
export interface CompareSources {
  folderOf(repoId: string): Promise<GitFolder>
  pickedFileOf(fileId: string): HostPath
}

/** Resolves a path typed by the user against the repository, refusing anything outside its folder. */
function insideFolder(folder: GitFolder, path: string): string {
  const absolute = resolve(folder.path, checkedPath(path.trim()))
  if (!isInside(relative(folder.path, absolute))) throw new GitError(`${path} is outside the repository`)
  return absolute
}

/** A path relative to the repository names something in it: not the folder itself, and not above it ('..foo' is a file). */
function isInside(fromFolder: string): boolean {
  const goesUp = fromFolder === '..' || fromFolder.startsWith(`..${sep}`)
  return fromFolder !== '' && !goesUp && !isAbsolute(fromFolder)
}
