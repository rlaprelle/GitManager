import { describe, expect, it } from 'vitest'
import type { MergeSession, StashSession } from '@/lib/resolving'
import { type DraftStorage, mergeDraftKey, mergeDrafts } from '../mergeDrafts'

const merging = (branch: string): MergeSession => ({
  kind: 'merge',
  request: { branch, into: 'main', ours: 'a'.repeat(40), theirs: 'b'.repeat(40) },
  into: 'main',
  commits: 1,
  files: [{ path: 'session.ts', chunks: [], marked: false }],
  path: 'session.ts',
})

const bringingBack = (message: string): StashSession => ({
  kind: 'stash',
  stash: { hash: 'c'.repeat(40), message },
  onto: 'd'.repeat(40),
  pop: true,
  into: 'main',
  files: [{ path: 'session.ts', chunks: [], marked: false }],
  path: 'session.ts',
})

/** Storage in memory; `room` is how many saves it takes before refusing, as a full quota does. */
function memory(room = Infinity): { kept: Map<string, string>; storage: DraftStorage } {
  const kept = new Map<string, string>()
  let saves = 0
  return {
    kept,
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => {
        if (++saves > room) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        kept.set(key, value)
      },
      removeItem: (key) => void kept.delete(key),
    },
  }
}

describe('mergeDrafts', () => {
  it('keeps one merge per repository, and gives it back', () => {
    const drafts = mergeDrafts(memory().storage)
    expect(drafts.save('inventory', merging('feature/login'))).toBe(true)
    expect(drafts.save('pricing', merging('release/2.4'))).toBe(true)
    expect(drafts.load('inventory')).toEqual(merging('feature/login'))
    expect(drafts.load('pricing')).toEqual(merging('release/2.4'))
    expect(drafts.load('billing')).toBeNull()
  })

  it('keeps a stash’s conflicts too, on a branch or a detached HEAD, in place of a merge saved before', () => {
    const drafts = mergeDrafts(memory().storage)
    drafts.save('inventory', merging('feature/login'))
    drafts.save('inventory', bringingBack('Cart cleanup'))
    expect(drafts.load('inventory')).toEqual(bringingBack('Cart cleanup'))
    const detached = { ...bringingBack('Cart cleanup'), into: null }
    drafts.save('inventory', detached)
    expect(drafts.load('inventory')).toEqual(detached)
  })

  it('reads a merge saved by a version that kept nothing else, which doesn’t say what it is', () => {
    const { kept, storage } = memory()
    const { kind: _kind, ...older } = merging('feature/login')
    kept.set(mergeDraftKey('inventory'), JSON.stringify(older))
    expect(mergeDrafts(storage).load('inventory')).toEqual(merging('feature/login'))
  })

  it.each<[string, object]>([
    ['which stash', { stash: undefined }],
    ['the stash’s message', { stash: { hash: 'c'.repeat(40) } }],
    ['the files it was worked out against', { onto: undefined }],
    ['whether the stash is kept', { pop: undefined }],
    ['the branch', { into: undefined }],
  ])('reads nothing from a saved stash that doesn’t say %s', (_what, without) => {
    const { kept, storage } = memory()
    kept.set(mergeDraftKey('inventory'), JSON.stringify({ ...bringingBack('Cart cleanup'), ...without }))
    expect(mergeDrafts(storage).load('inventory')).toBeNull()
  })

  it.each<[string, object]>([
    ['which merge', { request: undefined }],
    ['the branch it goes into', { into: undefined }],
    ['how many commits come in', { commits: undefined }],
  ])('reads nothing from a saved merge that doesn’t say %s', (_what, without) => {
    const { kept, storage } = memory()
    kept.set(mergeDraftKey('inventory'), JSON.stringify({ ...merging('feature/login'), ...without }))
    expect(mergeDrafts(storage).load('inventory')).toBeNull()
  })

  it('keeps merges in the browser’s localStorage unless it is given somewhere else', () => {
    const drafts = mergeDrafts()
    try {
      expect(drafts.save('inventory', merging('feature/login'))).toBe(true)
      expect(JSON.parse(localStorage.getItem(mergeDraftKey('inventory'))!).request.branch).toBe('feature/login')
    } finally {
      drafts.clear('inventory')
    }
    expect(localStorage.getItem(mergeDraftKey('inventory'))).toBeNull()
  })

  it('forgets a merge once it is cleared', () => {
    const drafts = mergeDrafts(memory().storage)
    drafts.save('inventory', merging('feature/login'))
    drafts.clear('inventory')
    expect(drafts.load('inventory')).toBeNull()
  })

  it('says when a merge couldn’t be saved, and leaves no older copy to come back in its place', () => {
    const { kept, storage } = memory(1)
    const drafts = mergeDrafts(storage)
    expect(drafts.save('inventory', merging('feature/login'))).toBe(true)
    expect(drafts.save('inventory', merging('feature/login'))).toBe(false)
    expect(kept.has(mergeDraftKey('inventory'))).toBe(false)
    expect(drafts.load('inventory')).toBeNull()
  })

  it('saves nothing, and says so, where there is no storage at all', () => {
    const drafts = mergeDrafts(null)
    expect(drafts.save('inventory', merging('feature/login'))).toBe(false)
    expect(drafts.load('inventory')).toBeNull()
    expect(() => drafts.clear('inventory')).not.toThrow()
  })

  it('reads nothing from what isn’t a saved merge', () => {
    const { kept, storage } = memory()
    const drafts = mergeDrafts(storage)
    kept.set(mergeDraftKey('inventory'), '{not json')
    expect(drafts.load('inventory')).toBeNull()
    kept.set(mergeDraftKey('inventory'), JSON.stringify({ request: { branch: 'main' } }))
    expect(drafts.load('inventory')).toBeNull()
  })

  it('reads nothing from a merge with no file to show: the resolver would have nothing to open, or to discard', () => {
    const { kept, storage } = memory()
    const drafts = mergeDrafts(storage)
    const file = { path: 'a.ts', chunks: [], marked: false }
    kept.set(mergeDraftKey('inventory'), JSON.stringify({ ...merging('main'), files: [], path: '' }))
    expect(drafts.load('inventory')).toBeNull()
    kept.set(mergeDraftKey('inventory'), JSON.stringify({ ...merging('main'), files: [file], path: 'gone.ts' }))
    expect(drafts.load('inventory')).toBeNull()
    kept.set(mergeDraftKey('inventory'), JSON.stringify({ ...merging('main'), files: [file], path: 'a.ts' }))
    expect(drafts.load('inventory')?.path).toBe('a.ts')
  })
})
