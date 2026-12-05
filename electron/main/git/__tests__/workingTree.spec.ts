// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseWorkingTree, submoduleChange } from '../workingTree'

const NUL = '\0'
const HASH = 'a'.repeat(40)
const FILE = '100644'
const LINK = '160000'
const GONE = '000000'

/** An ordinary entry of `status --porcelain=v2`: `1 XY sub mH mI mW hH hI path`. */
const ordinary = (xy: string, path: string, modes = [FILE, FILE, FILE], sub = 'N...') => `1 ${xy} ${sub} ${modes.join(' ')} ${HASH} ${HASH} ${path}`

describe('parseWorkingTree', () => {
  it('reads nothing from a clean working tree', () => {
    expect(parseWorkingTree('')).toEqual([])
  })

  it('lists a changed file once, saying how much of it is staged', () => {
    const output = [ordinary('.M', 'not staged.txt'), ordinary('M.', 'staged.txt'), ordinary('MM', 'partly.txt'), ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      { path: 'not staged.txt', status: 'M', kind: 'file', untracked: false, staged: 'none', conflicted: false },
      { path: 'staged.txt', status: 'M', kind: 'file', untracked: false, staged: 'all', conflicted: false },
      { path: 'partly.txt', status: 'M', kind: 'file', untracked: false, staged: 'part', conflicted: false },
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
      { path: 'new name.txt', oldPath: 'old name.txt', status: 'R', kind: 'file', untracked: false, staged: 'part', conflicted: false },
      { path: 'next.txt', status: 'M', kind: 'file', untracked: false, staged: 'none', conflicted: false },
    ])
  })

  it('marks a conflicted file, telling added from modified by our side, the last commit’s', () => {
    const conflicted = (xy: string, ours: string, path: string) => `u ${xy} N... ${FILE} ${ours} ${FILE} ${FILE} ${HASH} ${HASH} ${HASH} ${path}`
    const output = [conflicted('UU', FILE, 'both changed.ts'), conflicted('UA', GONE, 'added by them.ts'), ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      { path: 'both changed.ts', status: 'M', kind: 'file', untracked: false, staged: 'none', conflicted: true },
      { path: 'added by them.ts', status: 'A', kind: 'file', untracked: false, staged: 'none', conflicted: true },
    ])
  })

  it('lists an untracked file, and an untracked folder as one entry', () => {
    expect(parseWorkingTree(['? new.txt', '? build output/', ''].join(NUL))).toEqual([
      { path: 'new.txt', status: 'A', kind: 'file', untracked: true, staged: 'none', conflicted: false },
      { path: 'build output/', status: 'A', kind: 'folder', untracked: true, staged: 'none', conflicted: false },
    ])
  })

  it('marks a submodule, whose entry says what changed in it', () => {
    expect(parseWorkingTree([ordinary('.M', 'libs/core', [LINK, LINK, LINK], 'SC.U'), ''].join(NUL))).toEqual([
      { path: 'libs/core', status: 'M', kind: 'submodule', untracked: false, staged: 'none', conflicted: false },
    ])
  })

  it('marks a conflicted submodule', () => {
    const output = [`u UU S... ${LINK} ${LINK} ${LINK} ${LINK} ${HASH} ${HASH} ${HASH} libs/core`, ''].join(NUL)
    expect(parseWorkingTree(output)).toEqual([
      { path: 'libs/core', status: 'M', kind: 'submodule', untracked: false, staged: 'none', conflicted: true },
    ])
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

  const there = (sub: string, inHead: string | null = OLD) => ({ sub, inHead, inWorkingTree: true })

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
    expect(submoduleChange(diff(`-Subproject commit ${OLD}`), { sub: 'S...', inHead: OLD, inWorkingTree: false })).toMatchObject({
      from: OLD,
      to: null,
    })
  })
})
