import type {
  CompareSide,
  Hunk,
  PickedFile,
} from '@/types/git'

/** The Compare part of `GitDataSource`: comparing two files from anywhere: a repository's working tree, a branch, or a file picked on disk. */
export interface CompareSource {
  /**
   * Diff of two files, each in a listed repository (working tree or a branch; paths relative to the
   * repository) or picked on disk. Rejects an unknown repository, branch or picked file, and a
   * working-tree path outside its repository.
   */
  compareFiles(left: CompareSide, right: CompareSide): Promise<Hunk[]>
  /** Asks for any file on disk to compare (the desktop app's file picker); null when cancelled. */
  chooseCompareFile(): Promise<PickedFile | null>
  /** Every file on a branch, for picking one to compare. Rejects a branch the repository doesn't have. */
  listBranchFiles(repoId: string, branch: string): Promise<string[]>
}
