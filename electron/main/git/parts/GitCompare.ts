import { isAbsolute, relative, resolve, sep } from 'node:path'
import { parseUnifiedDiff } from '../../../../src/lib/parseDiff'
import type { CompareSide, Hunk } from '../../../../src/types/git'
import { type CompareLookup, compareSides, requireBranch } from '../compareSides'
import { GitError } from '../runGit'
import { branchesAt, git } from '../refs'
import { checkedPath, sayingDiffTooLarge } from '../checks'

/** The Compare part on real git: comparing two files from anywhere, and a branch's files. */
export class GitCompare {
  constructor(
    private readonly maxDiffBytes: number,
  ) {}

  /** See `compareSides.ts`: each side is put on disk (a branch's version as a temporary copy), then diffed. */
  async compareFiles(left: CompareSide, right: CompareSide, sources: CompareSources): Promise<Hunk[]> {
    return parseUnifiedDiff(await compareSides(this.compareLookup(sources), left, right).catch(sayingDiffTooLarge))
  }

  async listBranchFiles(folder: string, branch: string): Promise<string[]> {
    await requireBranch((name) => this.branchNamesOf(name), folder, branch)
    const listing = await git(folder, ['ls-tree', '-r', '-z', '--name-only', branch])
    return listing.split('\0').filter(Boolean)
  }

  private compareLookup({ folderOf, pickedPathOf }: CompareSources): CompareLookup {
    return {
      folderOf,
      pickedPathOf,
      branchNamesOf: (folder) => this.branchNamesOf(folder),
      insideFolder: (folder, path) => insideFolder(folder, path),
      maxOutputBytes: this.maxDiffBytes,
    }
  }

  private async branchNamesOf(folder: string): Promise<string[]> {
    const { local, remote } = await branchesAt(folder)
    return [...local, ...remote].map((branch) => branch.name)
  }
}

/** What comparing needs from outside git: the folder of a repository named by id, and the path of a picked file. */
export interface CompareSources {
  folderOf(repoId: string): Promise<string>
  pickedPathOf(fileId: string): string
}

/** Resolves a path typed by the user against the repository, refusing anything outside its folder. */
function insideFolder(folder: string, path: string): string {
  const absolute = resolve(folder, checkedPath(path.trim()))
  if (!isInside(relative(folder, absolute))) throw new GitError(`${path} is outside the repository`)
  return absolute
}

/** A path relative to the repository names something in it: not the folder itself, and not above it ('..foo' is a file). */
function isInside(fromFolder: string): boolean {
  const goesUp = fromFolder === '..' || fromFolder.startsWith(`..${sep}`)
  return fromFolder !== '' && !goesUp && !isAbsolute(fromFolder)
}
