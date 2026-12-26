import { computed, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { NO_LIST_RECORD } from '@/lib/repositoryList'
import type { Repository } from '@/types/git'
import { useRepositoryFinder } from '../repositoryFinder'

function repository(id: string, more: Partial<Repository> = {}): Repository {
  return { id, worktreeOf: null, name: id, path: `C:\\dev\\${id}`, currentBranch: 'main', changedFileCount: 0, stashCount: 0, sync: null, lastFetch: null, latestCommit: null, problem: null, fetchProblem: null, ...more }
}

/** Four repositories, 'api' and 'web' with changes, 'web' pinned; 'web' open. */
function finder() {
  const repositories = ref([repository('web', { changedFileCount: 2 }), repository('api', { changedFileCount: 1 }), repository('docs'), repository('gone', { problem: 'Folder not found' })])
  const openId = ref<string | undefined>('web')
  const open = computed(() => repositories.value.find((repo) => repo.id === openId.value))
  const found = useRepositoryFinder({ repositories, open, record: ref({ ...NO_LIST_RECORD, pinned: ['web'] }) })
  const change = (id: string, more: Partial<Repository>) => {
    repositories.value = repositories.value.map((repo) => (repo.id === id ? { ...repo, ...more } : repo))
  }
  return { ...found, repositories, openId, change, names: () => found.rows.value.map((row) => row.repository.id) }
}

describe('useRepositoryFinder', () => {
  it('lists every repository, the pinned ones first, until something is looked for', () => {
    const { names } = finder()
    expect(names()).toEqual(['web', 'api', 'docs', 'gone'])
  })

  it('narrows the list by the filter in the list’s own order, by the text, which no pin lifts, and by the two together', () => {
    const { names, repositoryFilter, findText } = finder()
    repositoryFilter.value = 'changes'
    expect(names()).toEqual(['web', 'api'])
    repositoryFilter.value = 'any'
    expect(names()).toEqual(['web', 'api', 'gone'])
    findText.value = 'dev'
    expect(names()).toEqual(['api', 'gone', 'web'])
    findText.value = 'we'
    expect(names()).toEqual(['web'])
    repositoryFilter.value = 'problem'
    expect(names()).toEqual([])
    repositoryFilter.value = null
    expect(names()).toEqual(['web'])
  })

  it('counts every repository, whatever the list is narrowed to', () => {
    const { filterCounts, repositoryFilter, findText, change } = finder()
    repositoryFilter.value = 'problem'
    findText.value = 'docs'
    expect(filterCounts.value).toEqual({ any: 3, changes: 2, push: 0, pull: 0, problem: 1 })
    change('api', { changedFileCount: 0 })
    expect(filterCounts.value.changes).toBe(1)
  })

  it('keeps the open repository’s row once it no longer matches, uncounted, until another is opened', () => {
    const { names, repositoryFilter, filterCounts, openId, change, repositories } = finder()
    repositoryFilter.value = 'changes'
    change('web', { changedFileCount: 0 })
    expect(names()).toEqual(['web', 'api'])
    expect(filterCounts.value.changes).toBe(1)
    // Read again, as a refresh does.
    repositories.value = repositories.value.map((repo) => ({ ...repo }))
    expect(names()).toEqual(['web', 'api'])
    openId.value = 'api'
    expect(names()).toEqual(['api'])
    openId.value = 'web'
    expect(names()).toEqual(['api'])
  })

  it('keeps it also when the change is made in place, as a checkout makes it', () => {
    const { names, repositoryFilter, repositories } = finder()
    repositoryFilter.value = 'changes'
    repositories.value[0]!.changedFileCount = 0
    expect(names()).toEqual(['web', 'api'])
  })

  it('keeps no row for an open repository that never matched the filter', () => {
    const { names, repositoryFilter, openId, change } = finder()
    openId.value = 'docs'
    repositoryFilter.value = 'changes'
    expect(names()).toEqual(['web', 'api'])
    // Once it has matched, it has a row to keep.
    change('docs', { changedFileCount: 1 })
    change('docs', { changedFileCount: 0 })
    expect(names()).toEqual(['web', 'api', 'docs'])
  })

  it('keeps it only for the filter it matched, and lets the text hide it', () => {
    const { names, repositoryFilter, findText, change } = finder()
    repositoryFilter.value = 'changes'
    change('web', { changedFileCount: 0 })
    findText.value = 'api'
    expect(names()).toEqual(['api'])
    findText.value = ''
    expect(names()).toEqual(['web', 'api'])
    repositoryFilter.value = 'any'
    expect(names()).toEqual(['api', 'gone'])
  })

  it('keeps nothing for an open repository that leaves the list', () => {
    const { names, repositoryFilter, repositories } = finder()
    repositoryFilter.value = 'changes'
    repositories.value = repositories.value.filter((repo) => repo.id !== 'web')
    expect(names()).toEqual(['api'])
  })

  it('shows everything again when asked: the text and the filter both go', () => {
    const { names, repositoryFilter, findText, showEverything } = finder()
    repositoryFilter.value = 'changes'
    findText.value = 'api'
    showEverything()
    expect([findText.value, repositoryFilter.value]).toEqual(['', null])
    expect(names()).toHaveLength(4)
  })

  describe('with worktrees', () => {
    const withWorktrees = () => {
      const found = finder()
      const worktrees = [repository('web-fix', { worktreeOf: 'web', changedFileCount: 1 }), repository('web-old', { worktreeOf: 'web' })]
      found.repositories.value = [...worktrees, ...found.repositories.value]
      return found
    }

    it('folds them away at first, and shows and folds them again as asked, the open one keeping its row', () => {
      const { names, toggleFold, openId, arrangedRepositories } = withWorktrees()
      expect(names()).toEqual(['web', 'api', 'docs', 'gone'])
      expect(arrangedRepositories.value.map((repo) => repo.id)).toEqual(['web', 'web-fix', 'web-old', 'api', 'docs', 'gone'])
      toggleFold('web')
      expect(names()).toEqual(['web', 'web-fix', 'web-old', 'api', 'docs', 'gone'])
      openId.value = 'web-old'
      toggleFold('web')
      expect(names()).toEqual(['web', 'web-old', 'api', 'docs', 'gone'])
      openId.value = 'api'
      expect(names()).toEqual(['web', 'api', 'docs', 'gone'])
    })

    it('finds and filters those folded away, counting them, and leaves the folding as it was', () => {
      const { names, repositoryFilter, findText, filterCounts, showEverything } = withWorktrees()
      expect(filterCounts.value.changes).toBe(3)
      findText.value = 'old'
      expect(names()).toEqual(['web', 'web-old'])
      findText.value = ''
      repositoryFilter.value = 'changes'
      expect(names()).toEqual(['web', 'web-fix', 'api'])
      showEverything()
      expect(names()).toEqual(['web', 'api', 'docs', 'gone'])
    })

    it('keeps the row of the open worktree that no longer matches, and its repository’s', () => {
      const { rows, names, repositoryFilter, openId, change } = withWorktrees()
      change('web', { changedFileCount: 0 })
      openId.value = 'web-fix'
      repositoryFilter.value = 'changes'
      change('web-fix', { changedFileCount: 0 })
      expect(names()).toEqual(['web', 'web-fix', 'api'])
      expect(rows.value.map((row) => row.matches)).toEqual([false, false, true])
      openId.value = 'api'
      expect(names()).toEqual(['api'])
    })
  })
})
