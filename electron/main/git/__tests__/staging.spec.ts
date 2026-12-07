// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { changesInsideSubmodule } from '../../../../src/lib/staging'
import type { WorkingTreeChange } from '../../../../src/types/git'
import {
  createMergeRepository,
  createUncommittedRepository,
  createWorkingTreeRepository,
  fixtureGit,
  gitInFixture,
} from './fixtures'
import { fixtures, sourceFor, useRealGit } from './realGit'

// Staging and unstaging on real git: what the contract's staging subject doesn't have (a move, a deletion, a
// submodule, a conflict, no commit yet, names git could read as something else). The contract's own rules run in
// GitCliDataSource.contractChanges.spec.ts.
useRealGit()

let repositories = 0

async function workingTree() {
  const folder = await createWorkingTreeRepository(fixtures, `staging-tree-${++repositories}`)
  return { folder, source: sourceFor({ id: 'tree', path: folder }) }
}

const changeAt = (changes: WorkingTreeChange[], path: string) => changes.find((change) => change.path === path)

describe('GitCliDataSource staging and unstaging', () => {
  it('unstages a staged move whole: the old path deleted, the new one a file git doesn’t know', async () => {
    const { source } = await workingTree()
    expect(await source.unstage('tree', ['moved.txt'])).toEqual({ message: 'Unstaged moved.txt' })
    const changes = await source.getWorkingTreeFiles('tree')
    expect(changeAt(changes, 'to-move.txt')).toMatchObject({ status: 'D', untracked: false, stagedHalf: null, unstagedHalf: { status: 'D' } })
    expect(changeAt(changes, 'moved.txt')).toMatchObject({ status: 'A', untracked: true, stagedHalf: null, unstagedHalf: { status: 'A' } })
  })

  it('stages a deleted file’s deletion, and a move staged again is one change', async () => {
    const { source } = await workingTree()
    await source.unstage('tree', ['moved.txt'])
    expect(await source.stage('tree', ['removed.txt', 'to-move.txt', 'moved.txt'])).toEqual({ message: 'Staged 3 files' })
    const changes = await source.getWorkingTreeFiles('tree')
    expect(changeAt(changes, 'removed.txt')).toMatchObject({ status: 'D', staged: 'all', stagedHalf: { status: 'D' } })
    expect(changeAt(changes, 'moved.txt')).toMatchObject({ status: 'R', oldPath: 'to-move.txt', stagedHalf: { status: 'R', oldPath: 'to-move.txt' } })
    expect(changeAt(changes, 'to-move.txt')).toBeUndefined()
  })

  it('stages a submodule’s checked-out commit, leaving what changed inside it not staged, and refuses to stage that', async () => {
    const { folder, source } = await workingTree()
    const core = join(folder, 'libs', 'core')
    const [now, recorded] = [(await fixtureGit(core, 'rev-parse', 'HEAD')).trim(), (await fixtureGit(folder, 'rev-parse', 'HEAD:libs/core')).trim()]
    await source.stage('tree', ['libs/core'])
    expect(changeAt(await source.getWorkingTreeFiles('tree'), 'libs/core')).toMatchObject({
      staged: 'part',
      stagedHalf: { status: 'M' },
      unstagedHalf: { status: 'M', insideSubmodule: true },
    })
    // `git add` would pass over it saying nothing; the app says why instead, and changes nothing.
    const before = await source.getWorkingTreeFiles('tree')
    await expect(source.stage('tree', ['libs/core'])).rejects.toThrow(changesInsideSubmodule('libs/core'))
    expect(await source.getWorkingTreeFiles('tree')).toEqual(before)
    expect(await source.getWorkingTreeDiff('tree', 'libs/core', 'staged')).toEqual({ kind: 'submodule', from: recorded, to: now, changesInside: false })
    expect(await source.getWorkingTreeDiff('tree', 'libs/core', 'unstaged')).toEqual({ kind: 'submodule', from: now, to: now, changesInside: true })
    await source.unstage('tree', ['libs/core'])
    expect(changeAt(await source.getWorkingTreeFiles('tree'), 'libs/core')).toMatchObject({ staged: 'none', stagedHalf: null })
  })

  it('stages a file left with conflicts as it is, which resolves it', async () => {
    const merging = await createMergeRepository(fixtures, `staging-conflict-${++repositories}`)
    await gitInFixture(fixtures, merging, 'merge', 'feature/login').catch(() => {})
    const source = sourceFor({ id: 'merging', path: merging })
    await source.stage('merging', ['session.ts'])
    expect(changeAt(await source.getWorkingTreeFiles('merging'), 'session.ts')).toMatchObject({ conflicted: false, staged: 'all' })
  })

  it('stages and unstages before the first commit', async () => {
    const fresh = await createUncommittedRepository(fixtures, `staging-unborn-${++repositories}`)
    const source = sourceFor({ id: 'fresh', path: fresh })
    await source.stage('fresh', ['loose.txt'])
    await source.unstage('fresh', ['staged.txt'])
    const changes = await source.getWorkingTreeFiles('fresh')
    expect(changeAt(changes, 'loose.txt')).toMatchObject({ untracked: false, staged: 'all', stagedHalf: { status: 'A' } })
    expect(changeAt(changes, 'staged.txt')).toMatchObject({ untracked: true, staged: 'none', unstagedHalf: { status: 'A' } })
  })

  it('takes every name as a file’s name: never a wildcard or an option', async () => {
    const { folder, source } = await workingTree()
    const names = ['[id].txt', '-n.txt', 'a name with spaces é.txt']
    // A decoy: '[id].txt' as a wildcard would match it.
    for (const name of [...names, 'i.txt']) await writeFile(join(folder, name), `${name}\n`)
    await source.stage('tree', names)
    const staged = await source.getWorkingTreeFiles('tree')
    for (const name of names) expect(changeAt(staged, name), name).toMatchObject({ staged: 'all' })
    expect(changeAt(staged, 'i.txt')).toMatchObject({ untracked: true })
    await source.unstage('tree', names)
    const unstaged = await source.getWorkingTreeFiles('tree')
    for (const name of [...names, 'i.txt']) expect(changeAt(unstaged, name), name).toMatchObject({ untracked: true })
  })

  it('refuses a path whose change has gone since it was listed, staging none of the others', async () => {
    const { folder, source } = await workingTree()
    await rm(join(folder, 'new.txt'))
    await expect(source.stage('tree', ['changed.txt', 'new.txt'])).rejects.toThrow('new.txt has no uncommitted changes')
    expect(changeAt(await source.getWorkingTreeFiles('tree'), 'changed.txt')).toMatchObject({ staged: 'none' })
  })
})
