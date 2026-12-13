import { describe, expect, it } from 'vitest'
import { type MergeSession, type StashSession, resolvingWords, savedResolutionOf } from '../resolving'

const merge: MergeSession = {
  kind: 'merge',
  request: { branch: 'topic', into: 'main', ours: 'a'.repeat(40), theirs: 'b'.repeat(40) },
  into: 'main',
  commits: 1,
  files: [],
  path: '',
}
const stash: StashSession = {
  kind: 'stash',
  stash: { hash: 'c'.repeat(40), message: 'Cart cleanup' },
  onto: 'd'.repeat(40),
  pop: true,
  into: 'main',
  files: [],
  path: '',
}

describe('what the resolver calls what it is resolving', () => {
  it('says a merge commits, and a stash comes back uncommitted', () => {
    expect(resolvingWords(merge)).toMatchObject({
      heading: { doing: 'Merging', what: 'topic', joiner: 'into', target: 'main' },
      ours: { label: 'main (HEAD)', hash: 'a'.repeat(40) },
      theirs: { label: 'topic', hash: 'b'.repeat(40) },
      result: 'what will be committed',
      complete: 'Complete merge',
      leave: 'Discard merge',
    })
    expect(resolvingWords(stash)).toMatchObject({
      heading: { doing: 'Bringing back', what: 'Cart cleanup', joiner: 'onto', target: 'main' },
      ours: { label: 'main, as your files are now', hash: null },
      theirs: { label: 'your stashed changes', hash: 'c'.repeat(40) },
      result: 'what your file will have, uncommitted',
      complete: 'Pop stash',
      leave: 'Leave stashed',
    })
  })

  it('says whether the stash is kept', () => {
    expect(resolvingWords(stash).completeTitle).toContain('remove the stash')
    expect(resolvingWords({ ...stash, pop: false })).toMatchObject({ complete: 'Apply stash', completing: 'Applying…', completeTitle: expect.stringContaining('keep the stash') })
  })

  it('names the user’s files where no branch is checked out', () => {
    expect(resolvingWords({ ...stash, into: null })).toMatchObject({ oursName: 'your files', ours: { label: 'your files as they are now' } })
  })
})

describe('what is saved, as a dialog names it', () => {
  it('is a merge by its branches, and a stash by its message', () => {
    expect(savedResolutionOf(merge)).toEqual({ kind: 'merge', branch: 'topic', into: 'main' })
    expect(savedResolutionOf(stash)).toEqual({ kind: 'stash', message: 'Cart cleanup' })
  })
})
