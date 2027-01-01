import { describe, expect, it } from 'vitest'
import type { BranchSync, Repository, Tracking } from '@/types/git'
import { FILTERS, attentionOf, filterCountsOf, filterName, matchesFilter, noMatchMessage } from '../repositoryFilter'
import { repositoryMark } from '../tracking'

function repository(more: Partial<Repository> = {}): Repository {
  return { id: 'a', worktreeOf: null, name: 'a', path: 'C:\\dev\\a', currentBranch: 'main', changedFileCount: 0, stashCount: 0, sync: null, lastFetch: null, latestCommit: null, problem: null, fetchProblem: null, ...more }
}

const usual: Tracking = { kind: 'usual', upstream: 'origin/main' }
const deleted: Tracking = { kind: 'deleted', upstream: 'origin/main', onRemote: true }
const sync = (tracking: Tracking, ahead = 0, behind = 0): BranchSync => ({ tracking, ahead, behind })

describe('attentionOf', () => {
  it.each<[string, Partial<Repository>, string[]]>([
    ['uncommitted changes', { changedFileCount: 3 }, ['changes']],
    ['commits to push', { sync: sync(usual, 2) }, ['push']],
    ['commits to pull', { sync: sync(usual, 0, 1) }, ['pull']],
    ['a folder that can’t be read', { problem: 'Folder not found' }, ['problem']],
    ['a remote branch that was deleted', { sync: sync(deleted) }, ['problem']],
    ['a fetch that failed', { fetchProblem: 'no such host', sync: sync(usual, 1) }, ['push', 'problem']],
    ['two problems as one', { fetchProblem: 'no such host', sync: sync(deleted) }, ['problem']],
    ['several at once', { changedFileCount: 1, sync: sync(usual, 2, 1) }, ['changes', 'push', 'pull']],
    ['counts against an unusual upstream', { sync: sync({ kind: 'other', upstream: 'team/main' }, 1) }, ['push']],
  ])('finds %s', (_what, has, kinds) => {
    expect(attentionOf(repository(has))).toEqual(kinds)
  })

  it.each<[string, Partial<Repository>]>([
    ['nothing at all', {}],
    ['a branch level with its remote', { sync: sync(usual) }],
    ['a branch that is local only', { sync: sync({ kind: 'local-only' }) }],
    ['no remote', { sync: sync({ kind: 'no-remote' }) }],
    ['stashes', { stashCount: 4 }],
  ])('leaves out %s', (_what, has) => {
    expect(attentionOf(repository(has))).toEqual([])
  })

  it('says that a repository needs attention exactly when the mark on its row is amber', () => {
    const trackings: Tracking[] = [usual, deleted, { kind: 'other', upstream: 'team/main' }, { kind: 'local-only' }, { kind: 'no-remote' }, { kind: 'not-tracking', candidate: 'origin/main' }]
    for (const tracking of trackings) {
      for (const [ahead, behind] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const stands = sync(tracking, ahead, behind)
        expect(attentionOf(repository({ sync: stands })).length > 0, JSON.stringify(stands)).toBe(repositoryMark(stands)?.tone === 'warning')
      }
    }
  })
})

describe('the filters', () => {
  const changed = repository({ changedFileCount: 1, sync: sync(usual, 1) })
  const behind = repository({ sync: sync(usual, 0, 2) })
  const gone = repository({ problem: 'Folder not found' })
  const quiet = repository({ stashCount: 1, sync: sync({ kind: 'local-only' }) })

  it('are any, and each kind on its own', () => {
    expect(FILTERS).toEqual(['any', 'changes', 'push', 'pull', 'problem'])
    const matches = (repo: Repository) => FILTERS.filter((filter) => matchesFilter(repo, filter))
    expect(matches(changed)).toEqual(['any', 'changes', 'push'])
    expect(matches(behind)).toEqual(['any', 'pull'])
    expect(matches(gone)).toEqual(['any', 'problem'])
    expect(matches(quiet)).toEqual([])
  })

  it('leave every repository in when none is on', () => {
    expect([changed, behind, gone, quiet].every((repo) => matchesFilter(repo, null))).toBe(true)
  })

  it('count the repositories each would show', () => {
    expect(filterCountsOf([changed, behind, gone, quiet, changed])).toEqual({ any: 4, changes: 2, push: 2, pull: 1, problem: 1 })
    expect(filterCountsOf([])).toEqual({ any: 0, changes: 0, push: 0, pull: 0, problem: 0 })
  })

  it('are named in full, with how many match', () => {
    expect(filterName('any', 5)).toBe('Anything that needs attention: 5 repositories')
    expect(filterName('changes', 1)).toBe('Uncommitted changes: 1 repository')
    expect(filterName('push', 12)).toBe('Commits to push: 12 repositories')
    expect(filterName('pull', 0)).toBe('Commits to pull: no repositories')
    expect(filterName('problem', 2)).toBe('Problems: 2 repositories')
  })
})

describe('noMatchMessage', () => {
  it('names what was looked for: the text, the filter, or both', () => {
    expect(noMatchMessage(' foo ', null)).toBe('No repositories match “foo”')
    expect(noMatchMessage('', 'push')).toBe('No repositories with commits to push')
    expect(noMatchMessage('foo', 'push')).toBe('No repositories with commits to push match “foo”')
    expect(noMatchMessage('  ', 'any')).toBe('No repositories that need attention')
    expect(noMatchMessage('', 'changes')).toBe('No repositories with uncommitted changes')
    expect(noMatchMessage('', 'pull')).toBe('No repositories with commits to pull')
    expect(noMatchMessage('', 'problem')).toBe('No repositories with a problem')
  })
})
