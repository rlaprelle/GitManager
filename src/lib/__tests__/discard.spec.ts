import { describe, expect, it } from 'vitest'
import type { WorkingTreeChange } from '@/types/git'
import type { StagingRow } from '../staging'
import {
  canDiscard,
  canDiscardRun,
  cannotDiscardSubmodule,
  discardQuestion,
  discardRunQuestion,
  discardWouldOverwrite,
  discardedMessage,
  notMovedToRecycleBin,
  refusalToDiscard,
  runDiscardedMessage,
} from '../discard'

const file = (overrides: Partial<WorkingTreeChange> = {}): WorkingTreeChange => ({
  path: 'src/app.ts',
  status: 'M',
  kind: 'file',
  untracked: false,
  staged: 'none',
  stagedHalf: null,
  unstagedHalf: { status: 'M' },
  conflicted: false,
  ...overrides,
})

const row = (overrides: Partial<StagingRow> = {}): StagingRow => ({
  ...file(),
  group: 'unstaged',
  ...overrides,
})

describe('discard rules', () => {
  it('allows discarding files and untracked folders, and refuses submodules and missing paths', () => {
    const tracked = file()
    const folder = file({ path: 'docs/', kind: 'folder', untracked: true, status: 'A' })
    const sub = file({ path: 'vendor/tokens', kind: 'submodule' })

    expect(canDiscard(tracked)).toBe(true)
    expect(canDiscard(folder)).toBe(true)
    expect(canDiscard(sub)).toBe(false)

    expect(refusalToDiscard(undefined, 'a.ts')).toBe('a.ts has no uncommitted changes')
    expect(refusalToDiscard(sub, 'vendor/tokens')).toBe(cannotDiscardSubmodule('vendor/tokens'))
    expect(refusalToDiscard(tracked, 'src/app.ts')).toBeNull()
  })

  it('allows discarding a single block only on a tracked, non-conflicted file’s unstaged half', () => {
    expect(canDiscardRun(undefined)).toBe(false)
    expect(canDiscardRun(row())).toBe(true)
    expect(canDiscardRun(row({ group: 'staged' }))).toBe(false)
    expect(canDiscardRun(row({ untracked: true }))).toBe(false)
    expect(canDiscardRun(row({ conflicted: true }))).toBe(false)
    expect(canDiscardRun(row({ kind: 'folder' }))).toBe(false)
    expect(canDiscardRun(row({ kind: 'submodule' }))).toBe(false)
    expect(canDiscardRun(row({ insideSubmodule: true }))).toBe(false)
  })

  it('names what was discarded: the file, or how many', () => {
    expect(discardedMessage(['a.ts'])).toBe('Discarded a.ts')
    expect(discardedMessage(['a.ts', 'b.ts'])).toBe('Discarded 2 files')
    expect(runDiscardedMessage('a.ts')).toBe('Discarded a block of a.ts')
  })
})

describe('the question before a discard', () => {
  const added = file({ path: 'new.ts', status: 'A', untracked: true, unstagedHalf: { status: 'A' } })
  const addedStaged = file({ path: 'staged.ts', status: 'A', staged: 'all', stagedHalf: { status: 'A' }, unstagedHalf: null })
  const edited = file()
  const editedStaged = file({ path: 'b.ts', staged: 'part', stagedHalf: { status: 'M' } })
  const effects = (...changes: WorkingTreeChange[]) => discardQuestion(changes, false).effects

  it('says a tracked file goes back to the last commit for good, staged changes included when it has some', () => {
    expect(effects(edited)).toEqual(['The file goes back to how it was in the last commit. This can’t be undone.'])
    expect(effects(editedStaged)).toEqual(['The file goes back to how it was in the last commit, its staged changes included. This can’t be undone.'])
    expect(effects(edited, editedStaged)).toEqual([
      '2 files go back to how they were in the last commit, their staged changes included. This can’t be undone.',
    ])
  })

  it('says a file no commit has goes to the Recycle Bin, staged or not, and not that this can’t be undone', () => {
    expect(effects(added)).toEqual(['The new file will be moved to the Recycle Bin.'])
    expect(effects(addedStaged)).toEqual(['The new file will be moved to the Recycle Bin.'])
    expect(effects(added, addedStaged)).toEqual(['2 new files will be moved to the Recycle Bin.'])
    expect(effects(file({ path: 'docs/', kind: 'folder', status: 'A', untracked: true }))).toEqual(['The new folder will be moved to the Recycle Bin.'])
  })

  it('counts new files and new folders apart', () => {
    const folder = file({ path: 'docs/', kind: 'folder', status: 'A', untracked: true })
    expect(effects(added, folder)).toEqual(['1 new file and 1 new folder will be moved to the Recycle Bin.'])
    expect(effects(folder, { ...folder, path: 'notes/' })).toEqual(['2 new folders will be moved to the Recycle Bin.'])
  })

  it('says a renamed file goes back to its old name, and the one now at the new name to the Recycle Bin', () => {
    const renamed = file({ path: 'b.ts', oldPath: 'a.ts', status: 'R', staged: 'all', stagedHalf: { status: 'R', oldPath: 'a.ts' }, unstagedHalf: null })
    expect(effects(renamed)).toEqual([
      'The file goes back to a.ts, as it was in the last commit. The one now at b.ts will be moved to the Recycle Bin.',
    ])
    expect(effects(edited, renamed)).toEqual([
      '1 file goes back to how it was in the last commit. This can’t be undone.',
      '1 renamed file goes back to its old name, as it was in the last commit. The one now at the new name will be moved to the Recycle Bin.',
    ])
    expect(effects(renamed, { ...renamed, path: 'c.ts', oldPath: 'd.ts' })).toEqual([
      '2 renamed files go back to their old names, as they were in the last commit. The ones now at the new names will be moved to the Recycle Bin.',
    ])
  })

  it('says both when there are both', () => {
    expect(effects(edited, added)).toEqual([
      '1 file goes back to how it was in the last commit. This can’t be undone.',
      '1 new file will be moved to the Recycle Bin.',
    ])
  })

  it('asks about the file by name, or about how many, and names the first five', () => {
    expect(discardQuestion([edited], false)).toMatchObject({ title: 'Discard src/app.ts?', confirmLabel: 'Discard', names: ['src/app.ts'], more: 0 })
    const many = ['1', '2', '3', '4', '5', '6', '7'].map((n) => file({ path: `f${n}.ts` }))
    expect(discardQuestion(many, true)).toMatchObject({
      title: 'Discard all 7 changed files?',
      confirmLabel: 'Discard all',
      names: ['f1.ts', 'f2.ts', 'f3.ts', 'f4.ts', 'f5.ts'],
      more: 2,
    })
  })

  it('names once a path that has two changes: forgotten by git, and still there', () => {
    const forgotten = file({ status: 'D', staged: 'all', stagedHalf: { status: 'D' }, unstagedHalf: null })
    const stillThere = file({ status: 'A', untracked: true, unstagedHalf: { status: 'A' } })
    expect(discardQuestion([forgotten, stillThere], false)).toMatchObject({ title: 'Discard src/app.ts?', names: ['src/app.ts'], more: 0 })
  })

  it('asks about one block by its line', () => {
    expect(discardRunQuestion('a.ts', 12)).toEqual({
      title: 'Discard block at line 12?',
      confirmLabel: 'Discard block',
      effects: ['The block’s unstaged changes will be reverted. This can’t be undone.'],
      names: ['a.ts'],
      more: 0,
    })
  })
})

describe('what stops a discard', () => {
  it('names what putting the file back would overwrite, and what to do with it', () => {
    expect(discardWouldOverwrite('new.ts', 'old.ts')).toBe('discarding new.ts would overwrite old.ts: discard or move it first')
    expect(discardWouldOverwrite('old.ts', 'old.ts')).toBe(
      'discarding old.ts would overwrite the file that is there now, which git doesn’t track: move it first',
    )
  })

  it('names the file the Recycle Bin refused, and why', () => {
    expect(notMovedToRecycleBin('a.ts', 'in use')).toBe('couldn’t move a.ts to the Recycle Bin: in use')
  })
})
