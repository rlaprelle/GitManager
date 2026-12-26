import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { FetchStep } from '@/lib/fetchAllWords'
import { attentionOf } from '@/lib/repositoryFilter'
import type { RepositoryView } from '@/lib/repositoryList'
import type { BranchSync, Repository, Tracking } from '@/types/git'
import RepositoryRow from '../RepositoryRow.vue'

const WEB: Repository = {
  id: 'web',
  name: 'storefront-web',
  path: 'C:\\dev\\storefront-web',
  currentBranch: 'develop',
  changedFileCount: 7,
  stashCount: 1,
  sync: { tracking: { kind: 'usual', upstream: 'origin/develop' }, ahead: 2, behind: 1 },
  lastFetch: new Date(2026, 11, 15, 9, 5).toISOString(),
  latestCommit: new Date(2026, 11, 14, 6, 15).toISOString(),
  problem: null,
  worktreeOf: null,
  fetchProblem: null,
}
const GONE: Repository = { ...WEB, currentBranch: null, changedFileCount: 0, stashCount: 0, sync: null, lastFetch: null, latestCommit: null, problem: 'Folder not found' }

function mountRow(repository: Repository = WEB, view: RepositoryView = 'compact', pinned = false) {
  return mount(RepositoryRow, { props: { repository, view, pinned, selected: false, tabindex: 0 } })
}

const own = (row: ReturnType<typeof mountRow>) => row.get('button[aria-pressed]')
const remove = (row: ReturnType<typeof mountRow>) => row.get('button[aria-label="Remove storefront-web from the list"]')

/** The row's texts, in order: those of the spans that hold nothing but text. */
const shownIn = (row: ReturnType<typeof mountRow>) =>
  own(row).findAll('span').filter((span) => span.element.childElementCount === 0).map((span) => span.text())

describe('RepositoryRow', () => {
  it('keeps to the name, the branch, how it stands with its remote and the number of changed files when compact', () => {
    const row = mountRow()
    expect(shownIn(row)).toEqual(['storefront-web', 'develop', '↑2 ↓1', '7'])
    expect(own(row).find('svg').exists()).toBe(false)
    expect(mountRow({ ...WEB, changedFileCount: 0 }).find('[data-testid="changed-count"]').exists()).toBe(false)
  })

  it('has the folder and the stashes on lines of their own when detailed', () => {
    const text = own(mountRow(WEB, 'detailed')).text()
    for (const part of ['C:\\dev\\storefront-web', 'on develop', '1 stash', '↑2 ↓1', '7 changed']) expect(text).toContain(part)
  })

  it('has one name in both views, and says the rest in its title, which describes it too', () => {
    for (const view of ['compact', 'detailed'] as const) {
      const row = own(mountRow(WEB, view))
      expect(row.attributes('aria-label')).toBe('storefront-web on develop, 2 ahead, 1 behind, 7 changed')
      expect(row.attributes('title')).toBe(
        [
          'C:\\dev\\storefront-web',
          'On develop',
          '2 commits ahead of origin/develop, 1 behind',
          '7 changed files, 1 stash',
          'Last commit Dec 14, 2026, 06:15',
          'Last fetched Dec 15, 2026, 09:05',
        ].join('\n'),
      )
    }
  })

  it('marks facts quietly and what wants a look as a warning, the same in both views', () => {
    const marked = (sync: BranchSync | null, view: RepositoryView) => {
      const mark = mountRow({ ...WEB, sync }, view).find('[data-testid="sync-mark"]')
      return mark.exists() ? `${mark.attributes('data-kind')}: ${mark.text()}` : null
    }
    const level = (tracking: BranchSync['tracking']): BranchSync => ({ tracking, ahead: 0, behind: 0 })
    for (const view of ['compact', 'detailed'] as const) {
      expect(marked(WEB.sync, view)).toBe('warning: ↑2 ↓1')
      expect(marked(level({ kind: 'deleted', upstream: 'origin/develop', onRemote: true }), view)).toBe('warning: remote deleted')
      expect(marked(level({ kind: 'local-only' }), view)).toBe('muted: local only')
      expect(marked(level({ kind: 'no-remote' }), view)).toBe('muted: no remote')
      expect(marked(level({ kind: 'usual', upstream: 'origin/develop' }), view)).toBeNull()
      expect(marked(null, view)).toBeNull()
    }
  })

  it('shows where it is while every repository is fetched, instead of its marks, and says it in its name', async () => {
    for (const view of ['compact', 'detailed'] as const) {
      const row = mountRow({ ...WEB, fetchProblem: 'no such host' }, view)
      const at = async (fetchStep: FetchStep) => {
        await row.setProps({ fetchStep })
        const step = row.get('[data-testid="fetch-step"]')
        expect(row.find('[data-testid="sync-mark"]').exists()).toBe(false)
        expect(row.find('[data-testid="not-fetched"]').exists()).toBe(false)
        return [own(row).attributes('aria-label'), step.text(), step.find('svg').exists()]
      }
      expect(await at('waiting')).toEqual(['storefront-web on develop, waiting, 7 changed', 'waiting', false])
      expect(await at('fetching')).toEqual(['storefront-web on develop, fetching, 7 changed', '', true])
      expect(await at('signing-in')).toEqual(['storefront-web on develop, signing in, 7 changed', 'signing in', false])
    }
  })

  it('warns, before its marks, of one that couldn’t be fetched, and gives the reason in its title', () => {
    for (const view of ['compact', 'detailed'] as const) {
      const row = mountRow({ ...WEB, fetchProblem: 'no such host' }, view)
      const warning = row.get('[data-testid="not-fetched"]')
      expect(warning.element.nextElementSibling).toBe(row.get('[data-testid="sync-mark"]').element)
      expect(own(row).attributes('aria-label')).toBe('storefront-web on develop, couldn’t be fetched, 2 ahead, 1 behind, 7 changed')
      expect(own(row).attributes('title')).toContain('no such host')
      expect(mountRow({ ...WEB, sync: null, fetchProblem: 'no such host' }, view).find('[data-testid="not-fetched"]').exists()).toBe(true)
      expect(mountRow(WEB, view).find('[data-testid="not-fetched"]').exists()).toBe(false)
    }
  })

  it('shows what is wrong in the branch’s place, with Remove always in sight', () => {
    const row = mountRow(GONE)
    expect(shownIn(row)).toEqual(['storefront-web', 'Folder not found'])
    expect(remove(row).classes()).toContain('opacity-100')
    expect(remove(row).classes()).not.toContain('opacity-0')
    expect(remove(mountRow()).classes()).toContain('opacity-0')
  })

  it('shows what is wrong in the branch’s place when detailed too, and a pin in place of the folder on a pinned one', () => {
    const text = own(mountRow(GONE, 'detailed')).text()
    expect(text).toContain('Folder not found')
    expect(text).not.toContain('on ')
    const icon = (pinned: boolean) => own(mountRow(WEB, 'detailed', pinned)).get('svg').html()
    expect(icon(true)).not.toBe(icon(false))
  })

  it('has a button that pins the repository, or unpins one that is pinned', async () => {
    const row = mountRow()
    await row.get('button[aria-label="Pin storefront-web"]').trigger('click')
    expect(row.emitted('togglePin')).toHaveLength(1)
    const pinned = mountRow(WEB, 'compact', true)
    await pinned.get('button[aria-label="Unpin storefront-web"]').trigger('click')
    expect(pinned.emitted('togglePin')).toHaveLength(1)
  })

  it('emits select and remove, each from its own button', async () => {
    const row = mountRow()
    await own(row).trigger('click')
    expect(row.emitted()).toMatchObject({ select: [[]] })
    expect(row.emitted('remove')).toBeUndefined()
    await remove(row).trigger('click')
    expect(row.emitted('remove')).toHaveLength(1)
    expect(row.emitted('select')).toHaveLength(1)
  })

  it('has something in amber exactly when the filters count it as needing attention', () => {
    const quiet = { ...WEB, changedFileCount: 0, sync: null }
    const stands = (tracking: Tracking, ahead = 0, behind = 0) => ({ ...quiet, sync: { tracking, ahead, behind } })
    const usual: Tracking = { kind: 'usual', upstream: 'origin/develop' }
    const deleted: Tracking = { kind: 'deleted', upstream: 'origin/develop', onRemote: true }
    const wanting = [{ ...quiet, changedFileCount: 1 }, stands(usual, 1), stands(usual, 0, 1), stands(deleted), GONE]
    const content = [quiet, stands(usual), stands({ kind: 'local-only' }), stands({ kind: 'no-remote' })]
    expect([...wanting, ...content].map((repo) => attentionOf(repo).length > 0)).toEqual([...wanting.map(() => true), ...content.map(() => false)])
    for (const view of ['compact', 'detailed'] as const) {
      for (const repo of [...wanting, ...content]) {
        expect(own(mountRow(repo, view)).find('.text-gm-warn').exists(), JSON.stringify(repo.sync)).toBe(attentionOf(repo).length > 0)
      }
    }
  })
})
