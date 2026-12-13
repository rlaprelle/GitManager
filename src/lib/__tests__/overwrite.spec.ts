import { describe, expect, it } from 'vitest'
import { fileList, overwriteRefusal } from '../overwrite'

describe('fileList', () => {
  it('names up to three files, and counts the rest', () => {
    expect(fileList(['a'])).toBe('a')
    expect(fileList(['a', 'b', 'c'])).toBe('a, b and c')
    expect(fileList(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more')
  })
})

describe('overwriteRefusal', () => {
  it('says what would overwrite uncommitted changes, and what to do with them first', () => {
    expect(overwriteRefusal({ changed: ['a'], untracked: [] }, 'switching to main')).toBe(
      'your changes to a would be overwritten by switching to main. Commit or stash them first.',
    )
  })

  it('says untracked files are in the way, since git has no other copy of them', () => {
    expect(overwriteRefusal({ changed: [], untracked: ['a'] }, 'pulling origin/main')).toBe(
      'untracked file a would be overwritten by pulling origin/main. Move or remove it first.',
    )
    expect(overwriteRefusal({ changed: [], untracked: ['a', 'b'] }, 'pulling origin/main')).toBe(
      'untracked files a and b would be overwritten by pulling origin/main. Move or remove them first.',
    )
  })

  it('speaks of the files in a folder when all of it is in the way', () => {
    expect(overwriteRefusal({ changed: [], untracked: ['docs/'] }, 'switching to main')).toBe(
      'untracked files in docs/ would be overwritten by switching to main. Move or remove them first.',
    )
  })

  it('names both when changes and untracked files are in the way', () => {
    expect(overwriteRefusal({ changed: ['a', 'b'], untracked: ['c'] }, 'switching to main')).toBe(
      'your changes to a and b, and untracked file c, would be overwritten by switching to main. Commit or stash them first.',
    )
  })
})
