import type { MergePreview, MergeResolution, UnfinishedOperation, UnsurePlace } from '@/types/git'
import { pluralize, splitPath } from './format'
import { fileList } from './overwrite'
import { CONFLICTS_LEFT, UNFINISHED_NAME } from './unfinished'

// Merge wording shared by both data sources, so the browser and the desktop app say the same.

/** The commit message git itself would write for this merge. */
export function mergeCommitMessage(branch: string, into: string, remote: boolean): string {
  const merged = remote ? `Merge remote-tracking branch '${branch}'` : `Merge branch '${branch}'`
  // git leaves out the destination when merging into main or master (merge.suppressDest's default).
  return into === 'main' || into === 'master' ? merged : `${merged} into ${into}`
}

export function mergedMessage(branch: string, into: string, commits: number): string {
  return `Merged ${branch} into ${into} (${pluralize(commits, 'commit', 'commits')})`
}

export function movedForwardMessage(into: string, branch: string, commits: number): string {
  return `Moved ${into} forward to ${branch} (${pluralize(commits, 'commit', 'commits')})`
}

/** Pull couldn't fast-forward: what the status bar says while the merge dialog offers to merge. */
export function divergedMessage(branch: string, upstream: string): string {
  return `${branch} and ${upstream} both have new commits, so Pull can’t just move ${branch} forward`
}

/**
 * The same, for a Pull that finished after the user had opened another repository: the merge dialog
 * would be about the wrong one, so they are told how to get to it.
 */
export function divergedElsewhereMessage(repoName: string, diverged: string): string {
  return `${diverged}. Open ${repoName} and press Pull again to merge them.`
}

/**
 * What the Merge dialog adds when the picked name is a local branch's and a remote one's at once (a
 * local branch someone called 'origin/main'). The local branch is merged, as in git, which warns
 * that the name is ambiguous; the dialog says which before anything is merged.
 */
export function sharedNameNote(branch: string): string {
  return `${branch} is the name of a local branch and of a remote one. This merges the local branch. To merge the remote one, rename or delete the local branch first.`
}

export function upToDateMessage(into: string, branch: string): string {
  return `${into} already has every commit on ${branch}`
}

/** Why nothing can be merged while git is in the middle of an operation, or conflicts are left; follows "Failed: ". */
export function unfinishedMergeReason(operation: UnfinishedOperation): string {
  if (operation === 'conflicts') return CONFLICTS_LEFT
  return 'a merge, rebase or cherry-pick is already in progress here (started outside Git Manager): finish or abort it in a terminal first'
}

/** The notice above the panes. The app doesn't resolve these: in a rebase, git's "ours" and "theirs" swap meaning. */
export function unfinishedMessage(operation: UnfinishedOperation): string {
  if (operation === 'conflicts') return 'Some files have unresolved conflicts from outside Git Manager. Edit each one and stage it, or discard it.'
  return `${UNFINISHED_NAME[operation]} is in progress here, started outside Git Manager. Finish or abort it in a terminal.`
}

export function fastForwardOnlyMessage(into: string, branch: string): string {
  return `${into} has commits ${branch} doesn’t, and your git settings (merge.ff=only) allow only fast-forward merges`
}

export function blockedMessage(files: string[]): string {
  return `${pluralize(files.length, 'file has', 'files have')} uncommitted changes this merge would overwrite (${files.join(', ')}). Commit or stash ${files.length === 1 ? 'it' : 'them'} first`
}

export function unresolvableMessage(files: string[]): string {
  return `${files.join(', ')} can’t be resolved here (deleted on one side, binary, not a plain file, or executable on one side only). Merge in a terminal instead`
}

/**
 * Why these resolutions can't be used, or null: there must be exactly one per conflicted file, since one missing would
 * write conflict markers.
 */
export function resolutionsProblem(conflicts: string[], resolutions: MergeResolution[]): string | null {
  const resolved = resolutions.map((resolution) => resolution.path)
  const missing = conflicts.filter((path) => !resolved.includes(path))
  if (missing.length > 0) return `${missing.join(', ')} still ${missing.length === 1 ? 'has' : 'have'} conflicts to resolve`
  const extra = resolved.filter((path, index) => !conflicts.includes(path) || resolved.indexOf(path) !== index)
  return extra.length > 0 ? `Not a conflicted file: ${extra.join(', ')}` : null
}

export const MOVED_SINCE = 'a branch has moved since this merge was worked out. Start the merge again'

/** What the Merge dialog says a merge will do: the commits and the result, then any conflicts. */
export function mergeSummary({ branch, into, commits, outcome, conflicts }: MergePreview): { effect: string; conflicts: string } {
  const brings = `${branch} has ${pluralize(commits, 'commit', 'commits')} that ${into} doesn’t.`
  const result = outcome === 'fast-forward' ? `${into} moves forward to ${branch}; no merge commit.` : `Makes a merge commit on ${into}.`
  return {
    effect: `${brings} ${result}`,
    conflicts: conflicts.length === 0 ? 'No conflicts.' : conflictsNote(conflicts),
  }
}

/** What a dialog says of the files that clash, before the resolver opens. */
export function conflictsNote(files: string[]): string {
  return `Conflicts in ${pluralize(files.length, 'file', 'files')}: ${files.join(', ')}. You’ll choose what to keep before anything changes on disk.`
}

/** Where the merge puts each file git wasn't sure of, in as few sentences as will say it. */
export function placeNotes(places: UnsurePlace[]): string[] {
  const following = new Map<string, { from: string; to: string; files: string[] }>()
  const staying: string[] = []
  for (const { path, goesTo } of places) {
    if (goesTo === null) {
      staying.push(path)
      continue
    }
    const [from, to] = [folderOf(path), folderOf(goesTo)]
    const key = JSON.stringify([from, to])
    const together = following.get(key) ?? { from, to, files: [] }
    following.set(key, { ...together, files: [...together.files, path] })
  }
  return [
    ...[...following.values()].map(({ from, to, files }) => `${from} was moved to ${to}, so ${fileList(files)} will go in ${to} too.`),
    ...(staying.length > 0 ? [stayingNote(staying)] : []),
  ]
}

function stayingNote(files: string[]): string {
  if (files.length === 1) {
    return `Git couldn’t tell where ${files[0]!} belongs, now that the files around it have moved. It will stay where it is.`
  }
  return `Git couldn’t tell where ${fileList(files)} belong, now that the files around them have moved. They will stay where they are.`
}

function folderOf(path: string): string {
  return splitPath(path).dir || 'the top folder'
}

/** Why a preview can't go ahead, or null when it can. */
export function mergeRefusal(preview: MergePreview): string | null {
  if (preview.outcome === 'up-to-date') return upToDateMessage(preview.into, preview.branch)
  if (preview.outcome === 'fast-forward-only') return fastForwardOnlyMessage(preview.into, preview.branch)
  if (preview.unresolvable.length > 0) return unresolvableMessage(preview.unresolvable)
  if (preview.blockedBy.length > 0) return blockedMessage(preview.blockedBy)
  return null
}
