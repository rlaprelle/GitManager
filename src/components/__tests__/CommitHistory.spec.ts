import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { sampleRepositories } from '@/data/sampleRepositories'
import { sampleHistoryPage } from '@/services/MockGitDataSource'
import type { Commit } from '@/types/git'
import CommitHistory from '../CommitHistory.vue'

const inventory = sampleRepositories[0]!
const inventoryCommits = sampleHistoryPage(inventory, 200).commits

function mountHistory(
  selectedIndex = 0,
  overrides: {
    hasMore?: boolean
    loadingMore?: boolean
    message?: string | null
    commits?: Commit[]
    remoteBranchNames?: string[]
    uncommitted?: { count: number; lane: number } | null
    uncommittedSelected?: boolean
  } = {},
) {
  const message = overrides.message ?? null
  return mount(CommitHistory, {
    props: {
      commits: message ? [] : (overrides.commits ?? inventoryCommits),
      hasMore: overrides.hasMore ?? false,
      loadingMore: overrides.loadingMore ?? false,
      message,
      selectedIndex,
      uncommitted: overrides.uncommitted ?? null,
      uncommittedSelected: overrides.uncommittedSelected ?? false,
      currentBranch: inventory.currentBranch!,
      remoteBranchNames: overrides.remoteBranchNames ?? inventory.remoteBranches.map((branch) => branch.name),
      now: new Date(),
    },
  })
}

function rows(wrapper: ReturnType<typeof mountHistory>) {
  return wrapper.findAll<HTMLElement>('[role="option"]')
}

describe('CommitHistory', () => {
  it('shows the commit count and one row per commit', () => {
    const wrapper = mountHistory()
    expect(wrapper.text()).toContain('10 commits · all branches')
    expect(rows(wrapper)).toHaveLength(10)
  })

  it('says when only the newest commits are shown', () => {
    expect(mountHistory(0, { hasMore: true }).text()).toContain('Showing the latest 10 commits · all branches')
  })

  it.each(['Loading history…', 'No commits yet', 'Couldn’t load history'])('shows "%s" instead of rows and a count', (message) => {
    const wrapper = mountHistory(0, { message })
    expect(wrapper.text()).toContain(message)
    expect(wrapper.text()).not.toContain('0 commits')
    expect(rows(wrapper)).toHaveLength(0)
  })

  it('shows message, author, date and hash in each row', () => {
    const text = rows(mountHistory())[2]!.text()
    expect(text).toContain("Merge branch 'bugfix/sku-null-check'")
    expect(text).toContain('M. Okafor')
    expect(text).toContain('Yesterday 16:20')
    expect(text).toContain('c81f5a3')
  })

  it('marks the checked-out branch ref as HEAD and leaves others plain', () => {
    const wrapper = mountHistory()
    expect(rows(wrapper)[0]!.text()).toContain('HEAD → feature/stock-reservations')
    expect(rows(wrapper)[2]!.text()).not.toContain('HEAD')
    expect(rows(wrapper)[2]!.text()).toContain('origin/main')
  })

  it('styles a remote branch as remote whatever its remote is called, and a local one as local', () => {
    const [newest, ...rest] = inventoryCommits
    const commits = [{ ...newest!, refs: ['upstream/main', 'feature/x'] }, ...rest]
    const badges = rows(mountHistory(0, { commits, remoteBranchNames: ['upstream/main'] }))[0]!.findAll('[data-kind]')
    expect(badges.map((badge) => [badge.text(), badge.attributes('data-kind')])).toEqual([
      ['upstream/main', 'remote'],
      ['feature/x', 'local'],
    ])
  })

  it('gives every ref badge its full name as a tooltip, since narrow rows truncate it', () => {
    const titles = rows(mountHistory())[3]!.findAll('[title]').map((badge) => badge.attributes('title'))
    expect(titles).toEqual(['bugfix/sku-null-check', 'origin/bugfix/sku-null-check'])
    expect(rows(mountHistory())[0]!.find('[title]').attributes('title')).toBe('HEAD → feature/stock-reservations')
  })

  it('draws a graph dot in every row', () => {
    expect(mountHistory().findAll('svg circle')).toHaveLength(10)
  })

  it('keeps the design’s 64px graph column for three lanes and widens it for more', () => {
    const graphWidth = (wrapper: ReturnType<typeof mountHistory>) => wrapper.get('svg').attributes('width')
    expect(graphWidth(mountHistory())).toBe('64')
    const wide = inventoryCommits.map((commit, index) => (index === 0 ? { ...commit, graph: { ...commit.graph, lane: 5 } } : commit))
    expect(graphWidth(mountHistory(0, { commits: wide }))).toBe('118')
  })

  it('shows a full hash as its first seven characters', () => {
    const full = inventoryCommits.map((commit) => ({ ...commit, hash: commit.hash.padEnd(40, '0') }))
    const text = rows(mountHistory(0, { commits: full }))[0]!.text()
    expect(text).toContain('9f3a1c2')
    expect(text).not.toContain('9f3a1c20')
  })

  it('offers more commits at the end of the list when the repository has more', async () => {
    const wrapper = mountHistory(0, { hasMore: true })
    await wrapper.get('button[data-testid="show-more-history"]').trigger('click')
    expect(wrapper.emitted('showMore')).toHaveLength(1)
    expect(mountHistory().find('[data-testid="show-more-history"]').exists()).toBe(false)
  })

  it('says it is loading more, and can’t be clicked again meanwhile', () => {
    const button = mountHistory(0, { hasMore: true, loadingMore: true }).get('button[data-testid="show-more-history"]')
    expect(button.text()).toBe('Loading more commits…')
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('marks the selected commit and emits the clicked index', async () => {
    const wrapper = mountHistory(3)
    expect(rows(wrapper).map((row) => row.attributes('aria-selected')).filter((selected) => selected === 'true')).toHaveLength(1)
    expect(rows(wrapper)[3]!.attributes('aria-selected')).toBe('true')
    await rows(wrapper)[5]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[5]])
    expect(wrapper.emitted('move')).toBeUndefined()
  })

  it('is a listbox of options, so a screen reader says each commit’s place and leaves the arrow keys to the list', () => {
    const wrapper = mountHistory()
    const list = wrapper.get('[role="listbox"]')
    expect(list.attributes('aria-label')).toBe('Commits')
    expect(list.findAll('[role="option"]')).toHaveLength(10)
    // Rows are no longer buttons; without commits there is no list to be empty.
    expect(wrapper.findAll('button')).toHaveLength(0)
    expect(mountHistory(0, { message: 'No commits yet' }).find('[role="listbox"]').exists()).toBe(false)
  })

  it('is one Tab stop: the selected commit', async () => {
    const wrapper = mountHistory(3)
    const tabStops = () => rows(wrapper).filter((row) => row.attributes('tabindex') === '0')
    expect(tabStops()).toHaveLength(1)
    expect(tabStops()[0]!.element).toBe(rows(wrapper)[3]!.element)
    expect(rows(wrapper).filter((row) => row.attributes('tabindex') === '-1')).toHaveLength(9)

    await wrapper.setProps({ selectedIndex: 6 })
    expect(tabStops()[0]!.element).toBe(rows(wrapper)[6]!.element)
  })

  it('moves with the arrow keys, Home, End, Page Up and Page Down, saying where to rather than selecting', async () => {
    const wrapper = mountHistory(3)
    const from = async (index: number, key: string) => {
      await wrapper.setProps({ selectedIndex: index })
      await rows(wrapper)[index]!.trigger('keydown', { key })
    }
    await from(3, 'ArrowDown')
    await from(4, 'ArrowUp')
    await from(3, 'End')
    await from(9, 'Home')
    await from(0, 'PageDown')
    await from(9, 'PageUp')
    expect(wrapper.emitted('move')).toEqual([[4], [3], [9], [0], [9], [0]])
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('puts the focus on the commit a key moves to', async () => {
    const wrapper = mount(CommitHistory, {
      attachTo: document.body,
      props: {
        commits: inventoryCommits,
        hasMore: false,
        loadingMore: false,
        message: null,
        selectedIndex: 0,
        currentBranch: inventory.currentBranch!,
        remoteBranchNames: [],
        now: new Date(),
      },
    })
    rows(wrapper)[0]!.element.focus()
    await rows(wrapper)[0]!.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows(wrapper)[1]!.element)
    wrapper.unmount()
  })

  it('takes Enter and Space on a commit for a click on it', async () => {
    const wrapper = mountHistory(2)
    await rows(wrapper)[2]!.trigger('keydown', { key: 'Enter' })
    await rows(wrapper)[2]!.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('select')).toEqual([[2], [2]])
  })

  it('keeps Show more commits outside the list, as a button of its own after it', () => {
    const wrapper = mountHistory(0, { hasMore: true })
    const more = wrapper.get('button[data-testid="show-more-history"]')
    expect(wrapper.get('[role="listbox"]').element.contains(more.element)).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(1)
  })

  describe('the Uncommitted changes row', () => {
    const withRow = (selected: boolean, more: { commits?: Commit[]; message?: string | null } = {}) =>
      mountHistory(selected ? 0 : 2, { uncommitted: { count: 7, lane: 1 }, uncommittedSelected: selected, ...more })
    const row = (wrapper: ReturnType<typeof mountHistory>) => wrapper.get('[data-testid="uncommitted-row"]')

    it('isn’t there when nothing is uncommitted', () => {
      expect(mountHistory(0).find('[data-testid="uncommitted-row"]').exists()).toBe(false)
    })

    it('comes first in the list, saying how many files changed, with no author, date or hash', () => {
      const wrapper = withRow(false)
      expect(rows(wrapper)).toHaveLength(inventoryCommits.length + 1)
      expect(rows(wrapper)[0]!.element).toBe(row(wrapper).element)
      expect(row(wrapper).attributes('aria-label')).toBe('Uncommitted changes, 7 files, not committed yet')
      expect(row(wrapper).text()).toMatch(/^Uncommitted changes\s*7 files\s*Not committed yet$/)
      expect(row(wrapper).find('[data-testid="commit-description"]').exists()).toBe(false)
    })

    it('draws a hollow ring in the checked-out branch’s lane, not a commit’s dot', () => {
      const ring = withRow(false).get('[data-testid="uncommitted-row"] circle')
      expect(ring.attributes()).toMatchObject({ cx: '32', fill: 'none', 'stroke-dasharray': '2.7 2.3' })
    })

    it('is selected instead of a commit, and is then the Tab stop', () => {
      const wrapper = withRow(true)
      const only = (attribute: string, value: string) =>
        rows(wrapper)
          .filter((option) => option.attributes(attribute) === value)
          .map((option) => option.element)
      expect(only('aria-selected', 'true')).toEqual([row(wrapper).element])
      expect(only('tabindex', '0')).toEqual([row(wrapper).element])
    })

    it('stands out from the commits at rest, and looks selected when it is', () => {
      expect(row(withRow(false)).classes()).toContain('bg-gm-uncommitted')
      expect(row(withRow(true)).classes()).toContain('bg-gm-selected')
    })

    it('says a click or Enter on it, and a click on a commit, by which one it was', async () => {
      const wrapper = withRow(true)
      await row(wrapper).trigger('click')
      await row(wrapper).trigger('keydown', { key: 'Enter' })
      await rows(wrapper)[3]!.trigger('click')
      expect(wrapper.emitted('selectUncommitted')).toEqual([[], []])
      expect(wrapper.emitted('select')).toEqual([[2]])
    })

    it('takes the arrow keys from it to the newest commit and back', async () => {
      const wrapper = withRow(true)
      await row(wrapper).trigger('keydown', { key: 'ArrowDown' })
      await wrapper.setProps({ uncommittedSelected: false, selectedIndex: 0 })
      await rows(wrapper)[1]!.trigger('keydown', { key: 'ArrowUp' })
      await rows(wrapper)[1]!.trigger('keydown', { key: 'Home' })
      expect(wrapper.emitted('move')).toEqual([[0]])
      expect(wrapper.emitted('moveToUncommitted')).toEqual([[], []])
    })

    it('is there before the first commit, above the history’s message', () => {
      const wrapper = withRow(true, { message: 'No commits yet' })
      expect(rows(wrapper)).toHaveLength(1)
      expect(wrapper.text()).toContain('No commits yet')
      expect(wrapper.html().indexOf('uncommitted-row')).toBeLessThan(wrapper.html().indexOf('No commits yet'))
    })
  })
})
