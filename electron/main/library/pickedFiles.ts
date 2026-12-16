import { randomUUID } from 'node:crypto'
import type { PickedFile } from '../../../src/types/git'
import { GitError } from '../git/host/runGit'

/**
 * Files the user picked with the file picker, by the id handed to the renderer. The renderer only ever
 * sends an id back, so it can't make git read a file the user didn't choose.
 */
export class PickedFiles {
  private readonly paths = new Map<string, string>()

  add(path: string): PickedFile {
    const fileId = randomUUID()
    this.paths.set(fileId, path)
    return { fileId, path }
  }

  pathOf(fileId: string): string {
    const path = this.paths.get(fileId)
    if (path === undefined) throw new GitError('That file is no longer chosen; choose it again')
    return path
  }
}
