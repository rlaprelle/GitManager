// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { fetchLineOf, refspecLeadsTo } from '../fetchRefspecs'

// Adding and taking out the line, on real git, is GitCliDataSource.branches.spec's (checking out a remote branch).

describe('fetchLineOf', () => {
  it('is the line `git remote set-branches --add` writes', () => {
    expect(fetchLineOf({ remote: 'team/sub', branch: 'release.v2.nightly-build' })).toBe(
      '+refs/heads/release.v2.nightly-build:refs/remotes/team/sub/release.v2.nightly-build',
    )
  })
})

describe('refspecLeadsTo', () => {
  const ref = 'refs/remotes/origin/feature/x'

  it('takes a destination that is the ref, forced or not', () => {
    expect(refspecLeadsTo('+refs/heads/feature/x:refs/remotes/origin/feature/x', ref)).toBe(true)
    expect(refspecLeadsTo('refs/heads/feature/x:refs/remotes/origin/feature/x', ref)).toBe(true)
    expect(refspecLeadsTo('+refs/heads/main:refs/remotes/origin/main', ref)).toBe(false)
  })

  it('takes a pattern whose star stands for any text, slashes included', () => {
    expect(refspecLeadsTo('+refs/heads/*:refs/remotes/origin/*', ref)).toBe(true)
    expect(refspecLeadsTo('+refs/heads/feature/*:refs/remotes/origin/feature/*', ref)).toBe(true)
    expect(refspecLeadsTo('+refs/heads/*-x:refs/remotes/origin/*/x', ref)).toBe(true)
    expect(refspecLeadsTo('+refs/heads/*:refs/remotes/upstream/*', ref)).toBe(false)
    expect(refspecLeadsTo('+refs/heads/*:refs/remotes/origin/*/y', ref)).toBe(false)
  })

  it('doesn’t let the text before and after the star overlap', () => {
    expect(refspecLeadsTo('+refs/heads/*:refs/remotes/origin/feature/*/feature/x', ref)).toBe(false)
  })

  it('takes nothing from a negative refspec or one with no destination', () => {
    expect(refspecLeadsTo('^refs/heads/feature/x', ref)).toBe(false)
    expect(refspecLeadsTo('refs/heads/feature/x', ref)).toBe(false)
  })
})
