import type { SampleCommit, SampleRepository, SampleReturn, SampleStash, SampleWorkingTreeChange } from '@/data/sampleTypes'
import type { MergeResolution, StashPreview, StashReturn } from '@/types/git'
import { changeFromTexts } from './mockWorkingTree'

// What bringing a stash back does to a sample repository, as git and the app work it out together. The samples store no
// file contents, so what a stash clashes with is written out beside it (`SampleReturn`) rather than worked out.

/** What bringing a sample stash back comes to, as a preview says it. */
export function sampleReturn({ conflicts = [], unresolvable = [], unsurePlaces = [] }: SampleReturn = {}): StashReturn {
  return structuredClone({ conflicts: conflicts.map((file) => file.path), unresolvable, unsurePlaces })
}

/** Which uncommitted changes the stash would overwrite, as they are now. */
export function inTheWayOf(repo: SampleRepository, incoming: SampleWorkingTreeChange[]): StashPreview['blockedBy'] {
  const overlapping = incoming.filter((change) => repo.workingTree.some((existing) => existing.path === change.path))
  const paths = (untracked: boolean) => overlapping.filter((change) => change.untracked === untracked).map((change) => change.path)
  return { changed: paths(false), untracked: paths(true) }
}

/** The stash's changes, each where it will go; a file it conflicts in as it is in the stash. */
export function stashedChanges(stash: SampleStash): SampleWorkingTreeChange[] {
  const places = stash.onReturn?.unsurePlaces ?? []
  const changes = stash.workingTree ? structuredClone(stash.workingTree) : stash.files.map(changeFromStashFile)
  return changes.map((change) => ({ ...change, path: places.find((place) => place.path === change.path)?.goesTo ?? change.path }))
}

/**
 * The stash's changes with the user's text in the files it conflicts in, which come back not staged, measured from
 * the file as it is now. One that ends up as it is now is no change at all.
 */
export function settledChanges(stash: SampleStash, resolutions: MergeResolution[]): SampleWorkingTreeChange[] {
  const conflicts = stash.onReturn?.conflicts ?? []
  const untouched = stashedChanges(stash).filter((change) => !conflicts.some((file) => file.path === change.path))
  const settled = conflicts.flatMap(({ path, ours }) => {
    const { text } = resolutions.find((resolution) => resolution.path === path)!
    return text === ours ? [] : [changeFromTexts(path, { head: ours, index: ours, workingTree: text })]
  })
  return [...settled, ...untouched]
}

/**
 * The commit a folder has checked out: its branch's last one, as a repository's other folders commit on theirs. For a
 * detached HEAD, which the samples don't give a commit, the newest; undefined before the first.
 */
export function checkedOutCommit({ currentBranch, localBranches, commits }: SampleRepository): SampleCommit | undefined {
  const tip = localBranches.find(({ name }) => name === currentBranch)?.tipHash
  return commits.find(({ hash }) => hash === tip) ?? commits[0]
}

/** What stands for the files as they are now: it changes with the branch, its last commit and what is staged, as git's does. */
export function filesNow(repo: SampleRepository): string {
  const { currentBranch, workingTree } = repo
  const staged = workingTree.filter((change) => change.stagedHalf).map(({ path, stagedHalf, stagedDiff, diff }) => [path, stagedHalf, stagedDiff ?? diff])
  return hashOf(JSON.stringify([currentBranch, checkedOutCommit(repo)?.hash, staged]))
}

/** A made-up hash of this text, as long as git's (FNV-1a, five times over). */
function hashOf(text: string): string {
  const part = (seed: number) => {
    let hash = 0x811c9dc5 ^ seed
    for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193)
    return (hash >>> 0).toString(16).padStart(8, '0')
  }
  return [0, 1, 2, 3, 4].map(part).join('')
}

function changeFromStashFile(file: SampleStash['files'][number]): SampleWorkingTreeChange {
  const untracked = file.status === 'A'
  return {
    path: file.path,
    status: file.status,
    ...(file.oldPath === undefined ? {} : { oldPath: file.oldPath }),
    kind: 'file',
    untracked,
    staged: 'none',
    stagedHalf: null,
    unstagedHalf: { status: file.status, ...(file.oldPath === undefined ? {} : { oldPath: file.oldPath }) },
    conflicted: false,
    diff: { kind: 'hunks', hunks: structuredClone(file.hunks) },
  }
}
