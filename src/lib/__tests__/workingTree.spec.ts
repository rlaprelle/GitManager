import { describe, expect, it } from 'vitest'
import type { Commit, WorkingTreeChange } from '@/types/git'
import { changeMarks, entryName, isWorkingTreeChange, noUncommittedChanges, uncommittedLane } from '../workingTree'

const change = (fields: Partial<WorkingTreeChange>): WorkingTreeChange => ({
  path: 'a.txt',
  status: 'M',
  kind: 'file',
  untracked: false,
  staged: 'none',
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

describe('changeMarks', () => {
  it('says nothing about a commit’s file, or a change that is only in the working tree', () => {
    expect(changeMarks({ path: 'a.txt', status: 'M' })).toEqual([])
    expect(changeMarks(change({}))).toEqual([])
  })

  it('says how much is staged', () => {
    expect(changeMarks(change({ staged: 'all' }))).toEqual([{ label: 'staged', tone: 'staged' }])
    expect(changeMarks(change({ staged: 'part' }))).toEqual([{ label: 'partly staged', tone: 'staged' }])
  })

  it('puts a conflict first, and says what kind of path it is', () => {
    expect(changeMarks(change({ conflicted: true }))).toEqual([{ label: 'conflict', tone: 'conflict' }])
    expect(changeMarks(change({ untracked: true, kind: 'folder' }))).toEqual([{ label: 'untracked', tone: 'plain' }])
    expect(changeMarks(change({ kind: 'submodule', staged: 'all' }))).toEqual([
      { label: 'staged', tone: 'staged' },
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
