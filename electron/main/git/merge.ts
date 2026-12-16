import { resolve } from 'node:path'
import {
  MOVED_SINCE,
  mergeCommitMessage,
  mergeRefusal,
  mergedMessage,
  movedForwardMessage,
  unfinishedMergeReason,
} from '../../../src/lib/merge'
import type {
  BranchLists,
  ConflictFile,
  MergeOutcome,
  MergePreview,
  MergeRequest,
  MergeResolution,
  OperationResult,
  UnfinishedOperation,
} from '../../../src/types/git'
import { conflictFiles, sortConflicts, treeWithResolutions } from './conflicts'
import { LOCAL_BRANCH_PREFIX, REMOTE_BRANCH_PREFIX, branchNamedBy, mergeOverwriteRefusal } from './parse'
import { GitError } from './host/runGit'
import { unsurePlacesIn } from './unsurePlaces'
import { type GitFolder, appPathOf, runGitIn } from './host/GitHost'

/*
 * Merging without touching the working tree until the very end, for people who find git's
 * half-merged working folders frightening:
 *
 *  1. `git merge-tree --write-tree` works the merge out in memory: a tree, plus each conflicted
 *     file's stages (1 base, 2 ours, 3 theirs). Needs git 2.38.
 *  2. The user resolves the conflicts in the app, from those stages.
 *  3. Their text goes in as blobs (`hash-object -w --no-filters`: it is already in the form git
 *     stores), a private index file swaps them into the merged tree (`read-tree`, `update-index`,
 *     `write-tree`), and `commit-tree` makes the merge commit with both parents.
 *  4. `git merge --ff-only <commit>` moves the branch: the only step that writes files, and git
 *     refuses it, changing nothing, if it would overwrite uncommitted changes or ignored files.
 */

/** A full commit hash (SHA-1 or SHA-256): what a preview hands out and later calls must give back. */
export const FULL_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** The mode git gives a submodule's entry in a tree: a commit of another repository, not a file. */
const SUBMODULE_MODE = '160000'

/** One stage of a conflicted file, as merge-tree lists it. */
export interface Stage {
  mode: string
  oid: string
  stage: 1 | 2 | 3
  path: string
}

/** Something merge-tree said about the merge. */
export interface MergeMessage {
  /** What it is about: the file or folder itself, then any others involved. */
  paths: string[]
  /** Which message it is ('CONFLICT (contents)', 'Auto-merging'), the same whatever language git speaks. */
  type: string
}

/** merge-tree's answer: the merged tree (conflicted files hold conflict markers) and the conflicted files' stages. */
export interface MergedTree {
  tree: string
  stages: Stage[]
  /** Only when something conflicts. */
  messages: MergeMessage[]
  /** False with no stages when the conflict is in no one file (a folder each of whose files moved somewhere else). */
  clean: boolean
}

/** Everything a preview and a merge both need, worked out the same way for each. */
interface MergePlan {
  preview: MergePreview
  /** The merged tree, for a merge commit. */
  tree: string | null
  stages: Stage[]
}

export async function previewMerge(folder: GitFolder, branches: BranchLists, branch: string): Promise<MergePreview> {
  return (await planMerge(folder, branches, branch)).preview
}

/** The three versions of each file the user can resolve. */
export async function mergeConflicts(folder: GitFolder, branches: BranchLists, request: MergeRequest): Promise<ConflictFile[]> {
  const plan = await plannedFor(folder, branches, request)
  return conflictFiles(folder, plan.stages, plan.preview.conflicts)
}

export async function merge(
  folder: GitFolder,
  branches: BranchLists,
  request: MergeRequest,
  resolutions: MergeResolution[],
): Promise<OperationResult> {
  const { preview, tree, stages } = await plannedFor(folder, branches, request)
  const refusal = mergeRefusal(preview)
  if (refusal) throw new GitError(refusal)
  if (preview.outcome === 'fast-forward') {
    if (resolutions.length > 0) throw new GitError('a fast-forward has nothing to resolve')
    await moveBranchTo(folder, preview.theirs, preview)
    return { message: movedForwardMessage(preview.into, preview.branch, preview.commits) }
  }
  const resolvedTree = await treeWithResolutions(folder, tree!, stages, preview.conflicts, resolutions)
  const commit = await commitMerge(folder, resolvedTree, preview, isRemoteBranch(branches, preview.branch))
  await moveBranchTo(folder, commit, preview)
  return { message: mergedMessage(preview.branch, preview.into, preview.commits) }
}

/** The plan for a request, refused if either branch has moved, or another is checked out, since its preview. */
async function plannedFor(folder: GitFolder, branches: BranchLists, request: MergeRequest): Promise<MergePlan> {
  if (!FULL_HASH.test(request.ours) || !FULL_HASH.test(request.theirs)) throw new GitError('Not a merge this app worked out')
  const plan = await planMerge(folder, branches, request.branch)
  const { into, ours, theirs } = plan.preview
  if (into !== request.into || ours !== request.ours || theirs !== request.theirs) throw new GitError(MOVED_SINCE)
  return plan
}

async function planMerge(folder: GitFolder, branches: BranchLists, branch: string): Promise<MergePlan> {
  const into = await checkedOutBranch(folder)
  if (into === null) throw new GitError('no branch is checked out: check out the branch to merge into first')
  const unfinished = await unfinishedOperation(folder)
  if (unfinished !== null) throw new GitError(unfinishedMergeReason(unfinished))
  const ref = refOf(branches, branch, into)
  const [ours, theirs] = await Promise.all([commitOf(folder, 'HEAD'), commitOf(folder, ref)])
  const commits = await commitCount(folder, `${ours}..${theirs}`)
  const outcome = commits === 0 ? 'up-to-date' : await outcomeOf(folder, ours, theirs)
  const merged = outcome === 'merge-commit' ? await mergeTree(folder, ours, theirs) : null
  const target = merged?.tree ?? (outcome === 'fast-forward' ? theirs : null)
  const { conflicts, unresolvable } = merged ? await sortConflicts(folder, merged) : { conflicts: [], unresolvable: [] }
  const unsurePlaces = merged ? await unsurePlacesIn(folder, merged) : []
  const blockedBy = target === null ? [] : await filesInTheWay(folder, ours, target)
  return {
    preview: { branch, into, ours, theirs, commits, outcome, conflicts, unresolvable, unsurePlaces, blockedBy },
    tree: merged?.tree ?? null,
    stages: merged?.stages ?? [],
  }
}

/** The checked-out branch, read as a full ref; null when HEAD is detached. */
export async function checkedOutBranch(folder: GitFolder): Promise<string | null> {
  return branchNamedBy(await git(folder, ['symbolic-ref', '--quiet', 'HEAD'], [1]))
}

/** What git leaves in its folder while each operation is under way. */
const UNFINISHED_MARKERS: [string, UnfinishedOperation][] = [
  ['MERGE_HEAD', 'merge'],
  ['rebase-merge', 'rebase'],
  ['rebase-apply', 'rebase'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert'],
]

/** An operation someone started (in a terminal) and hasn't finished. Runs on every refresh, so it asks git little. */
export async function unfinishedOperation(folder: GitFolder): Promise<UnfinishedOperation | null> {
  const output = await git(folder, ['rev-parse', ...UNFINISHED_MARKERS.flatMap(([name]) => ['--git-path', name])])
  // Each path is relative to the folder, or absolute (in a linked worktree, say).
  const paths = output.split('\n').map((line) => line.trim()).filter(Boolean)
  const found = await Promise.all(paths.map((path) => exists(folder, appPathOf(folder, path))))
  const marker = found.indexOf(true)
  if (marker >= 0) return UNFINISHED_MARKERS[marker]![1]
  // Unmerged files with none of the above: a `stash pop` that stopped on conflicts.
  return (await git(folder, ['ls-files', '--unmerged'])).trim() === '' ? null : 'conflicts'
}

async function exists(folder: GitFolder, path: string): Promise<boolean> {
  return (await folder.host.files.stat(path).catch(() => null)) !== null
}

/**
 * The full ref of a branch the repository lists, so a name never reaches git unchecked. A name that
 * is both a local branch and a remote one ('origin/main' made by hand) means the local branch, as it
 * does to git; the dialog offers it once and says which it means (`sharedNameNote`), and Pull
 * doesn't offer an upstream that is shadowed so.
 */
function refOf(branches: BranchLists, branch: string, into: string): string {
  if (branches.local.some((candidate) => candidate.name === branch)) {
    if (branch === into) throw new GitError(`${branch} is the branch you’re on: pick another to merge into it`)
    return `${LOCAL_BRANCH_PREFIX}${branch}`
  }
  if (branches.remote.some((candidate) => candidate.name === branch)) return `${REMOTE_BRANCH_PREFIX}${branch}`
  throw new GitError(`Unknown branch: ${branch}`)
}

function isRemoteBranch(branches: BranchLists, branch: string): boolean {
  return !branches.local.some((candidate) => candidate.name === branch)
}

async function commitOf(folder: GitFolder, ref: string): Promise<string> {
  return (await git(folder, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])).trim()
}

async function commitCount(folder: GitFolder, range: string): Promise<number> {
  return Number((await git(folder, ['rev-list', '--count', range])).trim())
}

/** Fast-forward when git's defaults and the user's merge.ff allow it; otherwise a merge commit, unless merge.ff=only. */
async function outcomeOf(folder: GitFolder, ours: string, theirs: string): Promise<MergeOutcome> {
  // The checked-out branch can move forward when it has no commits the other lacks.
  const [oursOnly, setting] = await Promise.all([commitCount(folder, `${theirs}..${ours}`), mergeFfSetting(folder)])
  if (oursOnly === 0) return setting === 'false' ? 'merge-commit' : 'fast-forward'
  return setting === 'only' ? 'fast-forward-only' : 'merge-commit'
}

/** merge.ff as git reads it: 'false', 'only', or (unset or true) 'true'. */
async function mergeFfSetting(folder: GitFolder): Promise<'true' | 'false' | 'only'> {
  const value = (await git(folder, ['config', '--get', 'merge.ff'], [1])).trim().toLowerCase()
  if (value === 'only') return 'only'
  return ['false', 'no', 'off', '0'].includes(value) ? 'false' : 'true'
}

/** `git merge-tree --write-tree`: exits 1 when there are conflicts, which is an answer (on stdout), not a failure. */
export async function mergeTree(folder: GitFolder, ours: string, theirs: string): Promise<MergedTree> {
  let clean = true
  const output = await git(folder, ['merge-tree', '--write-tree', '-z', ours, theirs]).catch((error: unknown) => {
    if (!(error instanceof GitError) || error.stdout === '') throw error
    clean = false
    return error.stdout
  })
  return { ...parseMergeTree(output), clean }
}

/**
 * The tree, then one `<mode> <oid> <stage>\t<path>` entry per stage of each conflicted file, then (after an empty
 * entry) what git said about them; all NUL-terminated.
 */
export function parseMergeTree(output: string): Omit<MergedTree, 'clean'> {
  const [tree = '', ...entries] = output.split('\0')
  const end = entries.indexOf('')
  const stages = entries.slice(0, end).map((entry) => {
    const match = /^(\d+) ([0-9a-f]+) ([123])\t([\s\S]+)$/.exec(entry)
    if (!match) throw new GitError(`git merge-tree said something unexpected: ${entry}`)
    return { mode: match[1]!, oid: match[2]!, stage: Number(match[3]) as 1 | 2 | 3, path: match[4]! }
  })
  if (!FULL_HASH.test(tree)) throw new GitError('git merge-tree gave no merged tree')
  return { tree, stages, messages: parseMergeMessages(entries.slice(end + 1)) }
}

/** Each message is the number of paths it is about, those paths, its type, and the sentence git would print. */
function parseMergeMessages(fields: string[]): MergeMessage[] {
  const messages: MergeMessage[] = []
  for (let start = 0; fields[start]; ) {
    const count = Number(fields[start])
    if (!Number.isInteger(count) || fields.length < start + count + 3) throw new GitError(`git merge-tree said something unexpected: ${fields[start]}`)
    const type = start + 1 + count
    messages.push({ paths: fields.slice(start + 1, type), type: fields[type]! })
    start = type + 2
  }
  return messages
}

/**
 * What moving from `from` to `to` would overwrite: files the move changes that have uncommitted
 * changes, and files it adds that already exist on disk. That second check is what catches ignored
 * files, which `git status` doesn't list.
 *
 * A submodule is never in the way. Git moves its pointer and leaves its checkout as it is, whatever
 * state that is in (as on a switch), so nothing of the user's is overwritten; `git status` calls it
 * modified all the same whenever that checkout is out of step.
 */
async function filesInTheWay(folder: GitFolder, from: string, to: string): Promise<string[]> {
  const [changes, status] = await Promise.all([
    git(folder, ['diff-tree', '-r', '-z', '--no-renames', from, to]),
    git(folder, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']),
  ])
  const files = parseTreeChanges(changes).filter((change) => !change.submodule)
  const changed = files.map((change) => change.path)
  const added = files.filter((change) => change.added).map((change) => change.path)
  const dirty = new Set(status.split('\0').filter(Boolean).map((entry) => entry.slice(3)))
  const onDisk = await Promise.all(added.map((path) => exists(folder, resolve(folder.path, path))))
  const inTheWay = new Set([...changed.filter((path) => dirty.has(path)), ...added.filter((_, index) => onDisk[index])])
  return [...inTheWay]
}

/** One path that differs between two trees. */
interface TreeChange {
  path: string
  /** The path is new: nothing was there before. */
  added: boolean
  /** A submodule's pointer, before or after, rather than a file. */
  submodule: boolean
}

/** `git diff-tree -r -z`: `:<mode before> <mode after> <oid> <oid> <status>`, then the path, each NUL-terminated. */
export function parseTreeChanges(output: string): TreeChange[] {
  const fields = output.split('\0').filter(Boolean)
  const changes: TreeChange[] = []
  for (let index = 0; index < fields.length; index += 2) {
    const match = /^:(\d+) (\d+) [0-9a-f]+ [0-9a-f]+ ([A-Z])/.exec(fields[index]!)
    const path = fields[index + 1]
    if (!match || path === undefined) throw new GitError(`git diff-tree said something unexpected: ${fields[index]}`)
    changes.push({ path, added: match[3] === 'A', submodule: match[1] === SUBMODULE_MODE || match[2] === SUBMODULE_MODE })
  }
  return changes
}

/** commit-tree ignores commit.gpgsign, so a user who signs their commits has to be honoured here. */
async function signingOption(folder: GitFolder): Promise<string[]> {
  const setting = await git(folder, ['config', '--type=bool', '--get', 'commit.gpgsign'], [1])
  return setting.trim() === 'true' ? ['-S'] : []
}

async function commitMerge(folder: GitFolder, tree: string, preview: MergePreview, remote: boolean): Promise<string> {
  const message = mergeCommitMessage(preview.branch, preview.into, remote)
  const signing = await signingOption(folder)
  const commit = await git(folder, ['commit-tree', ...signing, tree, '-p', preview.ours, '-p', preview.theirs, '-m', message]).catch(
    (error: unknown) => {
      if (error instanceof GitError && /tell me who you are|unable to auto-detect email/i.test(error.stderr)) {
        throw new GitError('git doesn’t know your name and email yet: set user.name and user.email (git config --global), then merge again')
      }
      throw error
    },
  )
  return commit.trim()
}

/**
 * The one step that writes files: git refuses it, changing nothing, when it would overwrite
 * uncommitted changes or (by default it wouldn't care) ignored files. The user's merge settings for
 * this branch and autostash are switched off for it, since `--squash` from
 * `branch.<name>.mergeoptions` would leave the branch where it was while reporting success.
 */
async function moveBranchTo(folder: GitFolder, commit: string, { branch, into }: MergePreview): Promise<void> {
  const settings = settingsForOneCommand([
    [`branch.${into}.mergeoptions`, ''],
    ['merge.autoStash', 'false'],
  ])
  await runGitIn(folder, ['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', commit], { env: settings }).catch((error: unknown) => {
    if (!(error instanceof GitError)) throw error
    const refusal = mergeOverwriteRefusal(error.stderr, branch)
    throw refusal === null ? error : new GitError(refusal, error.stderr, error.stdout)
  })
  if ((await commitOf(folder, 'HEAD')) !== commit) throw new GitError(`git didn’t move ${into} to the merge`)
}

/**
 * Git settings for one command, as environment variables: GIT_CONFIG_COUNT and its numbered pairs
 * take any key, where `-c name=value` can't take one that holds '=' (a branch name may). They are
 * numbered after any pairs the app itself was started with, so those still reach this command, and
 * these win where both set the same thing (git reads the pairs in order).
 */
function settingsForOneCommand(settings: [key: string, value: string][]): Record<string, string> {
  const first = inheritedSettingCount()
  const variables: Record<string, string> = { GIT_CONFIG_COUNT: String(first + settings.length) }
  settings.forEach(([key, value], index) => {
    variables[`GIT_CONFIG_KEY_${first + index}`] = key
    variables[`GIT_CONFIG_VALUE_${first + index}`] = value
  })
  return variables
}

/** How many settings the app's own environment carries this way; none when the count isn't a number. */
function inheritedSettingCount(): number {
  const count = Number.parseInt(process.env['GIT_CONFIG_COUNT'] ?? '', 10)
  return Number.isInteger(count) && count > 0 ? count : 0
}

function git(folder: GitFolder, args: string[], okExitCodes?: number[]): Promise<string> {
  return runGitIn(folder, args, { okExitCodes })
}
