import { layoutLanes, primaryBranchTip } from '../../../../src/lib/laneLayout'
import { parseUnifiedDiff } from '../../../../src/lib/parseDiff'
import type { CommitDetails, CommitLocation, FileChange, HistoryPage, Hunk } from '../../../../src/types/git'
import { BRANCH_REFS, DETAILS_FORMAT, LOG_FORMAT, parseCommitDetails, parseCommitLog, parseNameStatus } from '../parse'
import { GitError } from '../host/runGit'
import { branchesAt, git, hasCommits } from '../refs'
import { checkedHash, checkedPath, sayingDiffTooLarge } from '../checks'
import { type GitFolder, runGitIn } from '../host/GitHost'

/** The History part on real git: the history, a commit's place in it, and a commit's details, files and diffs. */
export class GitHistory {
  constructor(
    private readonly maxDiffBytes: number,
  ) {}

  async getHistory(folder: GitFolder, limit: number): Promise<HistoryPage> {
    if (!(await hasCommits(folder))) return { commits: [], hasMore: false }

    const count = Math.max(1, Math.floor(limit))
    const [log, branches] = await Promise.all([
      git(folder, [
        'log',
        ...HISTORY_REVISIONS,
        ...BRANCH_LABELS_ONLY,
        '-z',
        `--format=${LOG_FORMAT}`,
        `--max-count=${count + 1}`,
      ]),
      branchesAt(folder),
    ])
    const logged = parseCommitLog(log)
    const page = logged.slice(0, count)
    const rows = layoutLanes(page, primaryBranchTip(branches))
    const localNames = new Set(branches.local.map((branch) => branch.name))
    return {
      commits: page.map(({ hash, message, author, date, refs }, index) => ({
        hash,
        message,
        author,
        date,
        refs: localFirst(refs, localNames),
        graph: rows[index]!,
      })),
      hasMore: logged.length > count,
    }
  }

  /** Lists hashes only (rev-list), which is cheap even for thousands of commits. */
  async locateCommit(folder: GitFolder, hash: string, within: number | null): Promise<CommitLocation> {
    const wanted = checkedHash(hash).toLowerCase()
    if (!(await hasCommits(folder))) return { kind: 'absent' }
    const count = within === null ? Infinity : Math.max(1, Math.floor(within))
    // One more than it looks through, which says whether the history goes on beyond them.
    const limit = within === null ? [] : [`--max-count=${count + 1}`]
    const listed = (await git(folder, ['rev-list', ...HISTORY_REVISIONS, ...limit])).split('\n').filter(Boolean)
    const index = listed.slice(0, count).indexOf(wanted)
    if (index >= 0) return { kind: 'found', index }
    return listed.length > count ? { kind: 'further' } : { kind: 'absent' }
  }

  async getCommitDetails(folder: GitFolder, hash: string): Promise<CommitDetails> {
    const revision = `${checkedHash(hash)}^{commit}`
    // In UTF-8 whatever i18n.logOutputEncoding says, since that is how runGit reads git's output.
    const output = await git(folder, ['log', '-1', '--no-walk', '--encoding=UTF-8', `--format=${DETAILS_FORMAT}`, revision, '--']).catch(
      () => {
        throw new GitError(`Unknown commit: ${hash}`)
      },
    )
    return parseCommitDetails(output)
  }

  async getCommitFiles(folder: GitFolder, hash: string): Promise<FileChange[]> {
    const range = await comparedRange(folder, hash)
    return this.changedFiles(folder, range)
  }

  /**
   * Renames are detected (-M, git's default 50% similarity) so a moved file is one change, not
   * a deletion plus an addition. --no-commit-id: with one commit (a root), diff-tree otherwise
   * prints its hash first.
   */
  private async changedFiles(folder: GitFolder, range: string[]): Promise<FileChange[]> {
    return parseNameStatus(await git(folder, ['diff-tree', '-r', '-z', '--no-commit-id', '--name-status', '-M', ...range]))
  }

  async getFileDiff(folder: GitFolder, hash: string, path: string): Promise<Hunk[]> {
    const range = await comparedRange(folder, hash)
    const changed = (await this.changedFiles(folder, range)).find((file) => file.path === checkedPath(path))
    if (!changed) throw new GitError(`${path} is not changed in ${hash.slice(0, 7)}`)
    // A renamed file needs both paths in the pathspec, or git sees a deletion and an addition.
    const paths = changed.oldPath ? [changed.oldPath, changed.path] : [changed.path]
    // Literal, so a name like '[id].txt' or ':!a.txt' is a file name, not a wildcard or pathspec magic.
    const diffArgs = ['--literal-pathspecs', 'diff-tree', '-p', '--no-ext-diff', '-M', ...range, '--', ...paths]
    const diff = await runGitIn(folder, diffArgs, { maxOutputBytes: this.maxDiffBytes }).catch(sayingDiffTooLarge)
    return parseUnifiedDiff(diff)
  }
}

/**
 * Commit labels name branches only, as the branch list does. Explicit patterns override the
 * user's log.excludeDecoration (which could hide remote branches) and log.initialDecorationSet=all,
 * and git before 2.39, which labels every ref (refs/prefetch, refs/notes, ...). Not
 * --clear-decorations: it needs 2.39, and the app supports older git.
 */
const BRANCH_LABELS_ONLY = BRANCH_REFS.map((prefix) => `--decorate-refs=${prefix}`)

/**
 * The commits the history shows, in its order: HEAD as well as every branch, so a detached HEAD's commits
 * show too. getHistory and locateCommit share it, so a commit's place is the same in both.
 */
const HISTORY_REVISIONS = ['HEAD', '--branches', '--remotes', '--date-order']

/** Local branches before remote ones, as the design shows them; git's own order otherwise. */
function localFirst(refs: string[], localNames: Set<string>): string[] {
  return [...refs.filter((ref) => localNames.has(ref)), ...refs.filter((ref) => !localNames.has(ref))]
}

/**
 * What diff-tree compares for a commit: its first parent and the commit, or the commit alone
 * (`--root`) for a root commit. A merge therefore shows what it brought into its first parent.
 */
async function comparedRange(folder: GitFolder, hash: string): Promise<string[]> {
  const line = await git(folder, ['rev-list', '--parents', '--max-count=1', `${checkedHash(hash)}^{commit}`]).catch(() => {
    throw new GitError(`Unknown commit: ${hash}`)
  })
  const [commit = '', firstParent] = line.trim().split(' ')
  return firstParent ? [firstParent, commit] : ['--root', commit]
}
