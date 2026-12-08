import { describe, expect, it } from 'vitest'
import type { Commit, WorkingTreeChange } from '@/types/git'
import { changeMarks, entryName, hasSecondLine, isWorkingTreeChange, noUncommittedChanges, statusLetter, uncommittedLane } from '../workingTree'

const change = (fields: Partial<WorkingTreeChange>): WorkingTreeChange => ({
  path: 'a.txt',
  status: 'M',
  kind: 'file',
  untracked: false,
  staged: 'none',
  stagedHalf: null,
  unstagedHalf: { status: 'M' },
  conflicted: false,
  ...fields,
})

describe('noUncommittedChanges', () => {
  it('names the path', () => {
    expect(noUncommittedChanges('src/a.ts')).toBe('src/a.ts has no uncommitted changes')
  })
})

describe('isWorkingTreeChange', () => {
  it('tells an uncommitted change from a commit’s file', () => {
    expect(isWorkingTreeChange(change({}))).toBe(true)
    expect(isWorkingTreeChange({ path: 'a.txt', status: 'M' })).toBe(false)
  })
})

describe('entryName', () => {
  it('splits a file’s path, and keeps a folder’s slash on its name', () => {
    expect(entryName('src/cart/useCart.ts')).toEqual({ name: 'useCart.ts', dir: 'src/cart/' })
    expect(entryName('docs/checkout/')).toEqual({ name: 'checkout/', dir: 'docs/' })
    expect(entryName('build/')).toEqual({ name: 'build/', dir: '' })
  })
})

describe('hasSecondLine', () => {
  it('is there for a folder, a rename or a mark, and not for a plain file at the top', () => {
    expect(hasSecondLine({ path: 'README.md', status: 'M' })).toBe(false)
    expect(hasSecondLine({ path: 'src/a.ts', status: 'M' })).toBe(true)
    expect(hasSecondLine({ path: 'b.ts', status: 'R', oldPath: 'a.ts' })).toBe(true)
    expect(hasSecondLine(change({ path: 'new.txt', untracked: true }))).toBe(true)
  })
})

describe('statusLetter', () => {
  it('is git’s ? for an untracked path, and the status otherwise', () => {
    expect(statusLetter(change({ path: 'new.txt', status: 'A', untracked: true }))).toBe('?')
    expect(statusLetter(change({ path: 'new.txt', status: 'A' }))).toBe('A')
    expect(statusLetter({ path: 'a.ts', status: 'D' })).toBe('D')
  })
})

describe('changeMarks', () => {
  it('says nothing about a commit’s file, or a change that is only in the working tree', () => {
    expect(changeMarks({ path: 'a.txt', status: 'M' })).toEqual([])
    expect(changeMarks(change({}))).toEqual([])
  })

  it('says a change is partly staged, which puts it in both groups, and leaves the rest to its group', () => {
    expect(changeMarks(change({ staged: 'all' }))).toEqual([])
    expect(changeMarks(change({ staged: 'part' }))).toEqual([{ label: 'partly staged', tone: 'staged' }])
  })

  it('puts a conflict first, and says what kind of path it is', () => {
    expect(changeMarks(change({ conflicted: true }))).toEqual([{ label: 'conflict', tone: 'conflict' }])
    expect(changeMarks(change({ untracked: true, kind: 'folder' }))).toEqual([{ label: 'untracked', tone: 'plain' }])
    expect(changeMarks(change({ kind: 'submodule', staged: 'part' }))).toEqual([
      { label: 'partly staged', tone: 'staged' },
      { label: 'submodule', tone: 'plain' },
    ])
  })
})

describe('uncommittedLane', () => {
  const commit = (hash: string, refs: string[], lane: number): Commit => ({
    hash,
    message: hash,
    author: 'You',
    date: '2026-12-01T09:00:00Z',
    refs,
    graph: { lane, top: [], bottom: [], curvesIn: [], curvesOut: [] },
  })

  it('is the checked-out branch’s tip’s lane', () => {
    expect(uncommittedLane([commit('a', ['main'], 0), commit('b', ['topic'], 2)], 'topic')).toBe(2)
  })

  it('is the first lane when the tip isn’t loaded, or HEAD is detached', () => {
    expect(uncommittedLane([commit('a', ['main'], 1)], 'topic')).toBe(0)
    expect(uncommittedLane([commit('a', [], 1)], '')).toBe(0)
  })
})
