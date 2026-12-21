// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseSummaryStatus, parseWorkingTree, submoduleChange } from '../workingTree'

const NUL = '\0'
const HASH = 'a'.repeat(40)
const FILE = '100644'
const LINK = '160000'
const GONE = '000000'

/** An ordinary entry of `status --porcelain=v2`: `1 XY sub mH mI mW hH hI path`. */
const M = { status: 'M' }
const A = { status: 'A' }
const D = { status: 'D' }

const ordinary = (xy: string, path: string, modes = [FILE, FILE, FILE], sub = 'N...') => `1 ${xy} ${sub} ${modes.join(' ')} ${HASH} ${HASH} ${path}`

describe('parseWorkingTree', () => {
  it('reads nothing from a clean working tree', () => {
    expect(parseWorkingTree('')).toEqual([])
  })

  it('lists a changed file once, saying how much of it is staged', () => {
    const output = [ordinary('.M', 'not staged.txt'), ordinary('M.', 'staged.txt'), ordinary('MM', 'partly.txt'), ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      { path: 'not staged.txt', status: 'M', kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: M, conflicted: false },
      { path: 'staged.txt', status: 'M', kind: 'file', untracked: false, staged: 'all', stagedHalf: M, unstagedHalf: null, conflicted: false },
      { path: 'partly.txt', status: 'M', kind: 'file', untracked: false, staged: 'part', stagedHalf: M, unstagedHalf: M, conflicted: false },
    ])
  })

  it('tells added and deleted files by whether the last commit and the working tree have them', () => {
    const output = [
      ordinary('A.', 'added.txt', [GONE, FILE, FILE]),
      ordinary('.D', 'deleted.txt', [FILE, FILE, GONE]),
      ordinary('D.', 'removed.txt', [FILE, GONE, GONE]),
      ordinary('AD', 'added then deleted.txt', [GONE, FILE, GONE]),
      '',
    ].join(NUL)
    expect(parseWorkingTree(output).map(({ path, status }) => [path, status])).toEqual([
      ['added.txt', 'A'],
      ['deleted.txt', 'D'],
      ['removed.txt', 'D'],
      ['added then deleted.txt', 'D'],
    ])
  })

  it('reads a rename as one entry, with the path it had, from the field after it', () => {
    const output = [`2 RM N... ${FILE} ${FILE} ${FILE} ${HASH} ${HASH} R100 new name.txt`, 'old name.txt', ordinary('.M', 'next.txt'), ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      {
        path: 'new name.txt',
        oldPath: 'old name.txt',
        status: 'R',
        kind: 'file',
        untracked: false,
        staged: 'part',
        stagedHalf: { status: 'R', oldPath: 'old name.txt' },
        unstagedHalf: M,
        conflicted: false,
      },
      { path: 'next.txt', status: 'M', kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: M, conflicted: false },
    ])
  })

  it('marks a conflicted file, telling added from modified by our side, the last commit’s', () => {
    const conflicted = (xy: string, ours: string, path: string) => `u ${xy} N... ${FILE} ${ours} ${FILE} ${FILE} ${HASH} ${HASH} ${HASH} ${path}`
    const output = [conflicted('UU', FILE, 'both changed.ts'), conflicted('UA', GONE, 'added by them.ts'), ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      { path: 'both changed.ts', status: 'M', kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: M, conflicted: true },
      { path: 'added by them.ts', status: 'A', kind: 'file', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: A, conflicted: true },
    ])
  })

  it('lists an untracked file, and an untracked folder as one entry', () => {
    expect(parseWorkingTree(['? new.txt', '? build output/', ''].join(NUL))).toEqual([
      { path: 'new.txt', status: 'A', kind: 'file', untracked: true, staged: 'none', stagedHalf: null, unstagedHalf: A, conflicted: false },
      { path: 'build output/', status: 'A', kind: 'folder', untracked: true, staged: 'none', stagedHalf: null, unstagedHalf: A, conflicted: false },
    ])
  })

  it('marks a submodule, whose entry says what changed in it', () => {
    expect(parseWorkingTree([ordinary('.M', 'libs/core', [LINK, LINK, LINK], 'SC.U'), ''].join(NUL))).toEqual([
      { path: 'libs/core', status: 'M', kind: 'submodule', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: M, conflicted: false },
    ])
  })

  it('marks a submodule’s unstaged half that is only changes inside it: its commit is the one the index records', () => {
    const output = [ordinary('.M', 'libs/core', [LINK, LINK, LINK], 'S.M.'), ordinary('MM', 'libs/ui', [LINK, LINK, LINK], 'S..U'), ''].join(NUL)
    expect(parseWorkingTree(output).map(({ path, stagedHalf, unstagedHalf }) => ({ path, stagedHalf, unstagedHalf }))).toEqual([
      { path: 'libs/core', stagedHalf: null, unstagedHalf: { status: 'M', insideSubmodule: true } },
      { path: 'libs/ui', stagedHalf: M, unstagedHalf: { status: 'M', insideSubmodule: true } },
    ])
  })

  it('marks a conflicted submodule', () => {
    const output = [`u UU S... ${LINK} ${LINK} ${LINK} ${LINK} ${HASH} ${HASH} ${HASH} libs/core`, ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      { path: 'libs/core', status: 'M', kind: 'submodule', untracked: false, staged: 'none', stagedHalf: null, unstagedHalf: M, conflicted: true },
    ])
  })

  it('gives each of X and Y its half: added, deleted, modified (a type change too), or none', () => {
    const halves = (xy: string, modes = [FILE, FILE, FILE]) => {
      const [change] = parseWorkingTree(ordinary(xy, 'a.txt', modes) + NUL)
      return [change!.stagedHalf, change!.unstagedHalf, change!.staged]
    }
    expect(halves('A.', [GONE, FILE, FILE])).toEqual([A, null, 'all'])
    expect(halves('AM', [GONE, FILE, FILE])).toEqual([A, M, 'part'])
    expect(halves('AD', [GONE, FILE, GONE])).toEqual([A, D, 'part'])
    expect(halves('.A', [GONE, GONE, FILE])).toEqual([null, A, 'none'])
    expect(halves('D.', [FILE, GONE, GONE])).toEqual([D, null, 'all'])
    expect(halves('.D', [FILE, FILE, GONE])).toEqual([null, D, 'none'])
    expect(halves('MD', [FILE, FILE, GONE])).toEqual([M, D, 'part'])
    expect(halves('T.')).toEqual([M, null, 'all'])
    expect(halves('.T')).toEqual([null, M, 'none'])
  })

  it('puts a rename’s old path on the half that moved the file, and only there', () => {
    const rename = (xy: string) => `2 ${xy} N... ${FILE} ${FILE} ${FILE} ${HASH} ${HASH} R100 new.txt${NUL}old.txt${NUL}`
    const [staged] = parseWorkingTree(rename('R.'))
    expect([staged!.stagedHalf, staged!.unstagedHalf]).toEqual([{ status: 'R', oldPath: 'old.txt' }, null])
    const [stagedThenDeleted] = parseWorkingTree(rename('RD'))
    expect([stagedThenDeleted!.stagedHalf, stagedThenDeleted!.unstagedHalf]).toEqual([{ status: 'R', oldPath: 'old.txt' }, D])
    // Only a file added with --intent-to-add can be moved in the working tree alone.
    const [movedSinceIndex] = parseWorkingTree(rename('.R'))
    expect([movedSinceIndex!.stagedHalf, movedSinceIndex!.unstagedHalf]).toEqual([null, { status: 'R', oldPath: 'old.txt' }])
  })

  it('skips headers and ignored files, which it doesn’t ask for', () => {
    expect(parseWorkingTree(['# branch.oid ' + HASH, '! ignored.log', ordinary('.M', 'a.txt'), ''].join(NUL))).toHaveLength(1)
  })
})

describe('submoduleChange', () => {
  const OLD = '3'.repeat(40)
  const NEW = '4'.repeat(40)
  const diff = (...lines: string[]) =>
    ['diff --git a/libs/core b/libs/core', '--- a/libs/core', '+++ b/libs/core', '@@ -1 +1 @@', ...lines, ''].join('\n')

  const there = (sub: string, from: string | null = OLD) => ({ sub, from, inWorkingTree: true })

  it('takes the last commit’s side from status and the checked-out one from the diff, with what its sub field says changed inside', () => {
    expect(submoduleChange(diff(`-Subproject commit ${OLD}`, `+Subproject commit ${NEW}-dirty`), there('SC.U'))).toEqual({
      kind: 'submodule',
      from: OLD,
      to: NEW,
      changesInside: true,
    })
    expect(submoduleChange(diff(`-Subproject commit ${OLD}`, `+Subproject commit ${NEW}`), there('SC..'))).toMatchObject({ changesInside: false })
    expect(submoduleChange(diff(`-Subproject commit ${OLD}`, `+Subproject commit ${OLD}-dirty`), there('S.M.'))).toMatchObject({ changesInside: true })
  })

  it('is at the last commit’s commit when the diff has no checked-out line: only its own files changed, or it was staged elsewhere and checked out back', () => {
    expect(submoduleChange('', there('S..U'))).toEqual({ kind: 'submodule', from: OLD, to: OLD, changesInside: true })
    expect(submoduleChange('', there('SC..'))).toEqual({ kind: 'submodule', from: OLD, to: OLD, changesInside: false })
  })

  it('has no commit on a side the submodule isn’t on: added since the last commit, or removed', () => {
    expect(submoduleChange(diff(`+Subproject commit ${NEW}`), there('SC..', null))).toMatchObject({ from: null, to: NEW })
    expect(submoduleChange(diff(`-Subproject commit ${OLD}`), { sub: 'S...', from: OLD, inWorkingTree: false })).toMatchObject({
      from: OLD,
      to: null,
    })
  })
})

describe('parseSummaryStatus', () => {
  const output = (...fields: string[]) => [...fields, ''].join('\0')

  it('reads the branch, its upstream and counts, the stashes and the changes from one status', () => {
    const read = parseSummaryStatus(
      output('# branch.oid 1a2b', '# branch.head feature/x', '# branch.upstream origin/feature/x', '# branch.ab +2 -13', '# stash 3', '? # branch.head no', '? b'),
    )
    expect(read).toEqual({
      branch: 'feature/x',
      hasCommit: true,
      upstream: 'origin/feature/x',
      counts: { ahead: 2, behind: 13 },
      changedFileCount: 2,
      stashCount: 3,
    })
  })

  it('takes no file’s name for a header, though a rename’s old path is a field of its own', () => {
    const renamedFrom = (old: string) => [`2 R. N... ${FILE} ${FILE} ${FILE} ${HASH} ${HASH} R100 moved ${old.length}.txt`, old]
    const names = ['# stash 3', '# branch.upstream origin/main', '# branch.ab +4 -5']
    expect(parseSummaryStatus(output('# branch.oid 1a2b', '# branch.head main', ...names.flatMap(renamedFrom)))).toEqual({
      branch: 'main',
      hasCommit: true,
      upstream: null,
      counts: null,
      changedFileCount: 3,
      stashCount: 0,
    })
  })

  it('has no upstream, counts or stashes when git gives none, and no counts for an upstream that has gone', () => {
    expect(parseSummaryStatus(output('# branch.oid 1a2b', '# branch.head main'))).toEqual({
      branch: 'main',
      hasCommit: true,
      upstream: null,
      counts: null,
      changedFileCount: 0,
      stashCount: 0,
    })
    expect(parseSummaryStatus(output('# branch.oid 1a2b', '# branch.head main', '# branch.upstream origin/main'))).toMatchObject({
      upstream: 'origin/main',
      counts: null,
    })
  })

  it('tells a detached HEAD, and a branch with no commit', () => {
    expect(parseSummaryStatus(output('# branch.oid 1a2b', '# branch.head (detached)')).branch).toBeNull()
    expect(parseSummaryStatus(output('# branch.oid (initial)', '# branch.head main'))).toMatchObject({ branch: 'main', hasCommit: false })
  })
})
