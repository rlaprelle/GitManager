import { afterEach, describe, expect, it } from 'vitest'
import { EMPTY_DRAFT, commitDraftKey, commitDrafts } from '../commitDrafts'
import type { DraftStorage } from '../mergeDrafts'

function memory(): { kept: Map<string, string>; storage: DraftStorage } {
  const kept = new Map<string, string>()
  return {
    kept,
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    },
  }
}

const refusing: DraftStorage = {
  getItem: () => {
    throw new DOMException('denied', 'SecurityError')
  },
  setItem: () => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
  },
  removeItem: () => {
    throw new DOMException('denied', 'SecurityError')
  },
}

describe('commitDrafts', () => {
  afterEach(() => localStorage.clear())

  it('keeps a message per repository, and gives it back', () => {
    const drafts = commitDrafts(memory().storage)
    drafts.save('storefront', { summary: 'Show the empty cart', description: 'With a way back.' })
    drafts.save('inventory', { summary: 'Reserve stock', description: '' })
    expect(drafts.load('storefront')).toEqual({ summary: 'Show the empty cart', description: 'With a way back.' })
    expect(drafts.load('inventory')).toEqual({ summary: 'Reserve stock', description: '' })
    expect(drafts.load('pricing')).toEqual(EMPTY_DRAFT)
  })

  it('keeps nothing for an empty message, and forgets one when asked', () => {
    const { kept, storage } = memory()
    const drafts = commitDrafts(storage)
    drafts.save('storefront', { summary: 'Draft', description: '' })
    drafts.save('storefront', EMPTY_DRAFT)
    expect(kept.has(commitDraftKey('storefront'))).toBe(false)
    drafts.save('storefront', { summary: '', description: 'Only this' })
    drafts.clear('storefront')
    expect(kept.size).toBe(0)
  })

  it('ignores what isn’t a draft, and storage that refuses or isn’t there', () => {
    const { kept, storage } = memory()
    kept.set(commitDraftKey('a'), 'not json')
    kept.set(commitDraftKey('b'), JSON.stringify({ summary: 3 }))
    const drafts = commitDrafts(storage)
    expect(drafts.load('a')).toEqual(EMPTY_DRAFT)
    expect(drafts.load('b')).toEqual(EMPTY_DRAFT)
    for (const broken of [commitDrafts(refusing), commitDrafts(null)]) {
      expect(() => broken.save('a', { summary: 'x', description: '' })).not.toThrow()
      expect(() => broken.clear('a')).not.toThrow()
      expect(broken.load('a')).toEqual(EMPTY_DRAFT)
    }
  })

  it('keeps drafts in the browser’s localStorage unless it is given somewhere else', () => {
    commitDrafts().save('storefront', { summary: 'Draft', description: '' })
    expect(JSON.parse(localStorage.getItem(commitDraftKey('storefront'))!)).toEqual({ summary: 'Draft', description: '' })
  })
})
