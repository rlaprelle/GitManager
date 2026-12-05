import { describe, expect, it } from 'vitest'
import type { CommitDetails, Signature } from '@/types/git'
import { PREVIEW_CHARACTERS, committedApart, committedBySomeoneElse, messagePreview } from '../commitDetails'

describe('messagePreview', () => {
  it('shows a short body whole, with nothing more to show', () => {
    expect(messagePreview('')).toEqual({ text: '', more: false })
    expect(messagePreview('one\n\nthree')).toEqual({ text: 'one\n\nthree', more: false })
  })

  it('shows the first three lines of a longer body, and says there is more', () => {
    expect(messagePreview('one\ntwo\nthree\nfour')).toEqual({ text: 'one\ntwo\nthree', more: true })
  })

  it('doesn’t end the preview on the blank line between two paragraphs', () => {
    expect(messagePreview('one\ntwo\n\nfour')).toEqual({ text: 'one\ntwo', more: true })
  })

  it('cuts a long paragraph short, whatever its line count', () => {
    const paragraph = 'word '.repeat(100).trim()
    const { text, more } = messagePreview(paragraph)
    expect(more).toBe(true)
    expect(text.endsWith('…')).toBe(true)
    expect(text.length).toBeLessThanOrEqual(PREVIEW_CHARACTERS + 1)
    expect(paragraph.startsWith(text.slice(0, -1))).toBe(true)
  })
})

describe('when the committer is worth showing', () => {
  const ada: Signature = { name: 'Ada', email: 'ada@example.com', date: '2026-01-02T03:04:05Z' }
  const details = (committer: Signature): CommitDetails => ({ hash: 'a', subject: 's', body: '', author: ada, committer, parents: [] })

  it('isn’t when the author committed it as they wrote it, however the time is written', () => {
    expect(committedApart(details({ ...ada, date: '2026-01-02T04:04:05+01:00' }))).toBe(false)
  })

  it('is when it was committed later, or by someone else', () => {
    expect(committedApart(details({ ...ada, date: '2026-01-03T00:00:00Z' }))).toBe(true)
    expect(committedApart(details({ ...ada, name: 'Linus' }))).toBe(true)
    expect(committedApart(details({ ...ada, email: 'ada@work.example' }))).toBe(true)
  })

  it('names the committer only when it is someone else', () => {
    expect(committedBySomeoneElse(details({ ...ada, date: '2026-01-03T00:00:00Z' }))).toBe(false)
    expect(committedBySomeoneElse(details({ ...ada, name: 'Linus' }))).toBe(true)
  })
})
