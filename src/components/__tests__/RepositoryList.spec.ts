import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { h, nextTick, ref } from 'vue'
import { sampleRepositories } from '@/data/sampleRepositories'
import { isFinding } from '@/lib/find'
import { type RepositoryFilter, filterCountsOf } from '@/lib/repositoryFilter'
import type { RepositoryView } from '@/lib/repositoryList'
import { foldedRows, narrowedRows } from '@/lib/repositoryRows'
import type { Repository } from '@/types/git'
import RepositoryList from '../RepositoryList.vue'

/** Five are enough to move through. */
const listed: Repository[] = sampleRepositories.slice(0, 5).map((repo) => ({
  ...repo,
  changedFileCount: repo.workingTree.length,
  stashCount: repo.stashes?.length ?? 0,
  latestCommit: null,
  sync: null,
  problem: null,
  worktreeOf: null,
  fetchProblem: null,
}))

/** The first, with two worktrees after it, one of them missing. */
const withWorktrees: Repository[] = [
  listed[0]!,
  { ...listed[0]!, id: 'fix', name: 'hotfix', worktreeOf: 'inventory', changedFileCount: 1 },
  { ...listed[0]!, id: 'old', name: 'old-spike', worktreeOf: 'inventory', currentBranch: null, problem: 'Folder not found' },
  ...listed.slice(1),
]

/** The rows the list is given for these, the worktrees of those in `unfolded` in sight. */
const rowsOf = (repositories: readonly Repository[], unfolded: string[] = [], openId?: string) => foldedRows(repositories, new Set(unfolded), openId)
const foundIn = (all: readonly Repository[], text: string) => narrowedRows(all, { text, filter: null, keptId: undefined })

function mountList(selectedId = 'inventory', repositories = listed, view: RepositoryView = 'detailed') {
  return mount(RepositoryList, { props: { rows: rowsOf(repositories), selectedId, view } })
}

function rows(wrapper: ReturnType<typeof mountList>) {
  return wrapper.findAll<HTMLButtonElement>('[role="grid"] button[aria-pressed]')
}

describe('RepositoryList', () => {
  it('scrolls its rows under the heading, which keeps its buttons out of what scrolls', () => {
    const wrapper = mount(RepositoryList, { props: { rows: rowsOf(listed), selectedId: 'inventory', canClone: true } })
    const scroller = wrapper.get('[role="grid"]').element.closest('.overflow-auto')
    expect(scroller).not.toBeNull()
    for (const fixed of ['h2', 'button[aria-label="Add repository"]', 'button[aria-label="Clone repository"]']) {
      expect(scroller!.contains(wrapper.get(fixed).element), fixed).toBe(false)
    }
  })

  it('has one button that fetches every repository and, while that runs, cancels it', async () => {
    const wrapper = mountList()
    const button = wrapper.get('button[aria-label="Fetch every repository"]')
    await button.trigger('click')
    expect(wrapper.emitted('fetchAll')).toHaveLength(1)
    await wrapper.setProps({ fetchingAll: true })
    // The same button, so the keyboard that was on it still is.
    expect(wrapper.get('button[aria-label="Cancel fetching every repository"]').element).toBe(button.element)
    expect(button.attributes('title')).toBe('Cancel fetching every repository')
    await button.trigger('click')
    expect(wrapper.emitted('cancelFetchAll')).toHaveLength(1)
    expect(wrapper.emitted('fetchAll')).toHaveLength(1)
    await wrapper.setProps({ canFetch: false })
    expect(button.element.isConnected).toBe(false)
  })

  it('counts in its heading, and aloud, while every repository is fetched, and says on each row where it is', async () => {
    vi.useFakeTimers()
    const wrapper = mountList()
    expect(wrapper.get('h2').text()).toBe('Repositories')
    await wrapper.setProps({ fetchingAll: true, fetchAllProgress: { done: 2, total: 7 }, fetchSteps: { pricing: 'waiting' } })
    expect(wrapper.get('h2').text()).toBe('2 of 7')
    // The pane keeps its name.
    expect(wrapper.get('h2').attributes('aria-label')).toBe('Repositories')
    expect(wrapper.get('button[aria-label^="pricing-api on"]').attributes('aria-label')).toContain('waiting')
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('[data-testid="fetch-all-announced"]').text()).toBe('Fetching every repository: 2 of 7 done')
    vi.useRealTimers()
  })

  it('lists every repository with its path and current branch', () => {
    const [first] = rows(mountList())
    expect(rows(mountList())).toHaveLength(5)
    expect(first!.text()).toContain('inventory-service')
    expect(first!.text()).toContain('C:\\dev\\inventory-service')
    expect(first!.text()).toContain('on feature/stock-reservations')
  })

  it('says "on detached HEAD" when a commit is checked out instead of a branch', () => {
    const wrapper = mountList('inventory', [{ ...listed[0]!, currentBranch: null }])
    expect(rows(wrapper)[0]!.text()).toContain('on detached HEAD')
  })

  it('shows why a repository can’t be read in place of its branch', () => {
    const wrapper = mountList('inventory', [{ ...listed[0]!, currentBranch: null, problem: 'Folder not found' }])
    expect(rows(wrapper)[0]!.text()).toContain('Folder not found')
    expect(rows(wrapper)[0]!.text()).not.toContain('on detached HEAD')
  })

  it('removes a repository from the list with its own button, without selecting it', async () => {
    const wrapper = mountList()
    await wrapper.get('button[aria-label="Remove pricing-api from the list"]').trigger('click')
    expect(wrapper.emitted('remove')).toEqual([['pricing']])
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('shows a changed-files badge only for repositories with local changes', () => {
    const texts = rows(mountList()).map((r) => r.text())
    expect(texts[2]).toContain('7 changed')
    expect(texts[0]).not.toContain('changed')
    expect(texts[1]).not.toContain('changed')
  })

  it('shows a stash count beside the branch only for repositories that hold stashes', () => {
    const wrapper = mountList('inventory', [
      { ...listed[0]!, stashCount: 0 },
      { ...listed[1]!, stashCount: 1 },
      { ...listed[2]!, stashCount: 3 },
    ])
    const texts = rows(wrapper).map((r) => r.text())
    expect(texts[0]).not.toContain('stash')
    expect(texts[1]).toContain('· 1 stash')
    expect(texts[2]).toContain('· 3 stashes')
  })

  it('marks only the selected repository as pressed', () => {
    const pressed = rows(mountList('pricing')).map((r) => r.attributes('aria-pressed'))
    expect(pressed).toEqual(['false', 'true', 'false', 'false', 'false'])
  })

  it('emits the repository id when a row is clicked', async () => {
    const wrapper = mountList()
    await rows(wrapper)[2]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([['storefront']])
  })

  it('emits add from the add-repository button', async () => {
    const wrapper = mountList()
    await wrapper.get('button[aria-label="Add repository"]').trigger('click')
    expect(wrapper.emitted('add')).toHaveLength(1)
  })

  it('emits clone from the clone-repository button, which a host that can’t clone hides', async () => {
    const wrapper = mountList()
    await wrapper.get('button[aria-label="Clone repository"]').trigger('click')
    expect(wrapper.emitted('clone')).toHaveLength(1)
    const noClone = mount(RepositoryList, { props: { rows: rowsOf(listed), selectedId: 'inventory', canClone: false } })
    expect(noClone.find('button[aria-label="Clone repository"]').exists()).toBe(false)
  })
})

describe('RepositoryList in sight', () => {
  afterEach(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  /** jsdom has no scrollIntoView: records the rows it is asked for. */
  function recordScrolling(): string[] {
    const shown: string[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      shown.push(this.querySelector('[aria-pressed]')!.getAttribute('aria-label')!.split(' ')[0]!)
    }
    return shown
  }

  it('shows the open repository when the list appears, when another opens, and when the view changes', async () => {
    const shown = recordScrolling()
    const wrapper = mountList('dotfiles')
    await vi.waitFor(() => expect(shown).toEqual(['dotfiles']))
    await wrapper.setProps({ selectedId: 'pricing' })
    await vi.waitFor(() => expect(shown).toEqual(['dotfiles', 'pricing-api']))
    await wrapper.setProps({ view: 'compact' })
    await vi.waitFor(() => expect(shown).toEqual(['dotfiles', 'pricing-api', 'pricing-api']))
    await wrapper.setProps({ order: 'commit' })
    await vi.waitFor(() => expect(shown).toHaveLength(4))
  })

  it('shows the row that was pinned, not the open one', async () => {
    const shown = recordScrolling()
    const wrapper = mountList('dotfiles')
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    await wrapper.get('button[aria-label="Pin storefront-web"]').trigger('click')
    expect(wrapper.emitted('togglePin')).toEqual([['storefront']])
    await vi.waitFor(() => expect(shown).toEqual(['dotfiles', 'storefront-web']))
  })

  it('stays where the user scrolled it when a refresh reads the repositories again, even in another order', async () => {
    const shown = recordScrolling()
    const wrapper = mountList('dotfiles')
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    await wrapper.setProps({ rows: rowsOf(listed.map((repo) => ({ ...repo })).reverse()) })
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(shown).toHaveLength(1)
  })
})

describe('RepositoryList view', () => {
  it('is compact unless told otherwise, and passes on the view picked in its menu', async () => {
    const wrapper = mount(RepositoryList, { props: { rows: rowsOf(listed), selectedId: 'inventory' } })
    expect(wrapper.get('[role="grid"]').text()).not.toContain('C:\\dev')
    await wrapper.get('button[aria-label="List options"]').trigger('click')
    await wrapper.findAll('[role="menuitemradio"]').find((item) => item.text() === 'Detailed')!.trigger('click')
    expect(wrapper.emitted('view')).toEqual([['detailed']])
    await wrapper.get('button[aria-label="List options"]').trigger('click')
    await wrapper.findAll('[role="menuitemradio"]').find((item) => item.text() === 'Latest commit')!.trigger('click')
    expect(wrapper.emitted('order')).toEqual([['commit']])
  })

  it('draws a line between the pinned repositories and the rest, only when there are both', () => {
    const lines = (pinned: string[]) =>
      mount(RepositoryList, { props: { rows: rowsOf(listed), selectedId: 'inventory', pinned } })
        .findAll('[role="row"]')
        .map((row) => row.classes().some((name) => name.startsWith('before:')))
    expect(lines(['inventory', 'pricing'])).toEqual([false, false, true, false, false])
    expect(lines([])).not.toContain(true)
    expect(lines(listed.map((repo) => repo.id))).not.toContain(true)
  })
})

describe('RepositoryList with worktrees', () => {
  const FOLD = 'button[aria-label="Worktrees of inventory-service"]'
  const mountWorktrees = (props: { unfolded?: string[]; openId?: string; pinned?: string[] } = {}) => {
    const { unfolded = [], openId = 'inventory', pinned = [] } = props
    return mount(RepositoryList, { props: { rows: rowsOf(withWorktrees, unfolded, openId), selectedId: openId, pinned }, attachTo: document.body })
  }

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('has a button on a repository with worktrees that folds them away and shows them, without opening it', async () => {
    const wrapper = mountWorktrees()
    expect(wrapper.findAll('button[aria-expanded][aria-label^="Worktrees of"]')).toHaveLength(1)
    const fold = wrapper.get<HTMLElement>(FOLD)
    fold.element.focus()
    await fold.trigger('click')
    expect(wrapper.emitted('toggleFold')).toEqual([['inventory']])
    expect(wrapper.emitted('select')).toBeUndefined()

    await wrapper.setProps({ rows: rowsOf(withWorktrees, ['inventory'], 'inventory') })
    expect(rows(wrapper)).toHaveLength(7)
    expect(fold.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(fold.element)
    await wrapper.setProps({ rows: rowsOf(withWorktrees, [], 'inventory') })
    expect(rows(wrapper)).toHaveLength(5)
    expect(document.activeElement).toBe(fold.element)
  })

  it('says whose a worktree is, with neither Pin nor Remove of its own', () => {
    const wrapper = mountWorktrees({ unfolded: ['inventory'] })
    const worktree = wrapper.findAll('[role="row"]')[1]!
    expect(worktree.findAll('button')).toHaveLength(1)
    expect(worktree.get('button').attributes('aria-label')).toBe('hotfix on feature/stock-reservations, 1 changed, worktree of inventory-service')
  })

  it('draws the line under the pinned repositories after the worktrees of the last', () => {
    const lines = (pinned: string[]) =>
      mountWorktrees({ unfolded: ['inventory'], pinned })
        .findAll('[role="row"]')
        .map((row) => row.classes().includes('mt-3'))
    expect(lines(['inventory'])).toEqual([false, false, false, true, false, false, false])
    expect(lines(['inventory', 'pricing'])).toEqual([false, false, false, false, true, false, false])
  })

  describe('when a refresh takes away the row with the focus', () => {
    /** The missing worktree has the focus, and a refresh no longer finds it: git was told to forget it. */
    async function pruneFocused(openId?: string) {
      const wrapper = mountWorktrees({ unfolded: ['inventory'], openId: 'pricing' })
      const missing = rows(wrapper)[2]!.element
      missing.focus()
      await wrapper.vm.$nextTick()
      expect(missing.tabIndex).toBe(0)
      const left = withWorktrees.filter(({ id }) => id !== 'old')
      return { wrapper, prune: () => wrapper.setProps({ rows: rowsOf(left, ['inventory'], openId), selectedId: openId }) }
    }

    it('goes on from the open repository’s row, which is the Tab stop', async () => {
      const { wrapper, prune } = await pruneFocused('pricing')
      await prune()
      await wrapper.vm.$nextTick()
      const open = rows(wrapper)[2]!
      expect(open.attributes('aria-pressed')).toBe('true')
      expect(document.activeElement).toBe(open.element)
      expect(wrapper.findAll('[role="grid"] button[tabindex="0"]')[0]!.element).toBe(open.element)
    })

    it('leaves the focus on what took it as the row went, such as a dialog', async () => {
      const asked = ref(false)
      const wrapper = mount(
        () => [
          // By its ref, which is set before the list's own `onUpdated` runs.
          asked.value && h('input', { ref: (input) => (input as HTMLElement | null)?.focus() }),
          h(RepositoryList, { rows: rowsOf(withWorktrees, asked.value ? [] : ['inventory'], 'pricing'), selectedId: 'pricing' }),
        ],
        { attachTo: document.body },
      )
      wrapper.findAll<HTMLElement>('[role="grid"] button[aria-pressed]')[2]!.element.focus()
      await nextTick()
      asked.value = true
      await nextTick()
      expect(document.activeElement).toBe(wrapper.get('input').element)
      await nextTick()
      expect(document.activeElement).toBe(wrapper.get('input').element)
    })

    it('goes to the first row with no repository open, or with the open one hidden by what is typed', async () => {
      const { wrapper, prune } = await pruneFocused()
      await prune()
      expect(document.activeElement).toBe(rows(wrapper)[0]!.element)

      const hidden = await pruneFocused('pricing')
      await hidden.wrapper.setProps({ rows: foundIn(withWorktrees, 'hotfix'), findText: 'hotfix' })
      expect(rows(hidden.wrapper)).toHaveLength(2)
      expect(document.activeElement).toBe(rows(hidden.wrapper)[0]!.element)
    })

    it('has nowhere to go when no row is left', async () => {
      const { wrapper } = await pruneFocused('pricing')
      await wrapper.setProps({ rows: [] })
      expect(document.activeElement).toBe(document.body)
    })

    it('stays on the row of a repository whose last worktree went, with the button that showed them', async () => {
      const wrapper = mountWorktrees({ openId: 'pricing' })
      wrapper.get<HTMLElement>(FOLD).element.focus()
      await wrapper.vm.$nextTick()
      await wrapper.setProps({ rows: rowsOf(listed, [], 'pricing') })
      expect(wrapper.find(FOLD).exists()).toBe(false)
      expect(document.activeElement).toBe(rows(wrapper)[0]!.element)
      expect(rows(wrapper)[0]!.attributes('aria-pressed')).toBe('false')
    })
  })
})

describe('RepositoryList with the keyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** Mounted in the document, where focus is real. The third repository's folder has gone. */
  function mountInDocument(selectedId = 'inventory') {
    const repositories = listed.map((repo, index) => (index === 2 ? { ...repo, problem: 'Folder not found' } : repo))
    return mount(RepositoryList, { props: { rows: rowsOf(repositories), selectedId }, attachTo: document.body })
  }

  const removeOf = (wrapper: ReturnType<typeof mountList>, name: string) =>
    wrapper.get<HTMLElement>(`button[aria-label="Remove ${name} from the list"]`)
  const tabStops = (wrapper: ReturnType<typeof mountList>) =>
    wrapper.findAll('[role="grid"] button[tabindex="0"]').map((button) => {
      const label = button.attributes('aria-label')!
      return /^(Pin|Remove) /.test(label) ? label : 'row'
    })
  const focusedLabel = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent

  it('is a grid: a row for each repository, with its own button, Pin and Remove as its cells', () => {
    const wrapper = mountList()
    const grid = wrapper.get('[role="grid"]')
    expect(grid.attributes('aria-label')).toBe('Repositories')
    const gridRows = grid.findAll('[role="row"]')
    expect(gridRows).toHaveLength(5)
    for (const row of gridRows) {
      const cells = row.findAll('[role="gridcell"]')
      expect(cells).toHaveLength(3)
      expect(cells.map((cell) => cell.findAll('button')).map((buttons) => buttons.length)).toEqual([1, 1, 1])
    }
  })

  it('has no grid when there are no repositories: a grid with no rows says nothing', () => {
    expect(mountList('inventory', []).find('[role="grid"]').exists()).toBe(false)
  })

  it('is one Tab stop and its row’s Pin and Remove: the selected repository’s', () => {
    expect(tabStops(mountList('pricing'))).toEqual(['row', 'Pin pricing-api', 'Remove pricing-api from the list'])
  })

  it('moves between repositories with the arrow keys, asking for each to be opened when the keys stop', async () => {
    const wrapper = mountInDocument()
    await rows(wrapper)[0]!.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('move')).toEqual([['pricing']])
    expect(document.activeElement).toBe(rows(wrapper)[1]!.element)

    await rows(wrapper)[1]!.trigger('keydown', { key: 'End' })
    await rows(wrapper)[4]!.trigger('keydown', { key: 'Home' })
    // Home goes to the selected repository, which is open already: there is nothing to ask for.
    expect(wrapper.emitted('move')).toEqual([['pricing'], ['dotfiles']])
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(document.activeElement).toBe(rows(wrapper)[0]!.element)
  })

  it('goes from a repository to its Pin and its Remove with Right, and back with Left', async () => {
    const wrapper = mountInDocument()
    rows(wrapper)[0]!.element.focus()
    await rows(wrapper)[0]!.trigger('keydown', { key: 'ArrowRight' })
    expect(focusedLabel()).toBe('Pin inventory-service')
    await wrapper.get(':focus').trigger('keydown', { key: 'ArrowRight' })
    expect(focusedLabel()).toBe('Remove inventory-service from the list')
    await removeOf(wrapper, 'inventory-service').trigger('keydown', { key: 'ArrowLeft' })
    await wrapper.get(':focus').trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(rows(wrapper)[0]!.element)
    expect(wrapper.emitted('move')).toBeUndefined()
  })

  it('makes a repository the keys rest on the Tab stop while they are there, though another is the open one', async () => {
    const wrapper = mountInDocument()
    // The parent passes over a repository whose folder has gone, so the selection stays where it was.
    await rows(wrapper)[1]!.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('move')).toEqual([['storefront']])
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
    expect(rows(wrapper)[0]!.attributes('aria-pressed')).toBe('true')
    expect(tabStops(wrapper)).toEqual(['row', 'Pin storefront-web', 'Remove storefront-web from the list'])
    expect(rows(wrapper)[2]!.attributes('tabindex')).toBe('0')

    // Once the focus is somewhere else, Tab comes back in at the open repository.
    wrapper.get<HTMLElement>('button[aria-label="Add repository"]').element.focus()
    await wrapper.vm.$nextTick()
    expect(tabStops(wrapper)).toEqual(['row', 'Pin inventory-service', 'Remove inventory-service from the list'])
    expect(rows(wrapper)[0]!.attributes('tabindex')).toBe('0')
  })

  it('keeps the focus on the same button of a repository whose row moves', async () => {
    const wrapper = mountInDocument()
    const pin = wrapper.get<HTMLElement>('button[aria-label="Pin dotfiles"]').element
    for (const order of [['dotfiles', 'inventory', 'pricing', 'storefront', 'buildtools'], ['buildtools', 'pricing', 'storefront', 'inventory', 'dotfiles']]) {
      pin.focus()
      await wrapper.setProps({ rows: rowsOf(order.map((id) => listed.find((repo) => repo.id === id)!)) })
      expect(document.activeElement).toBe(pin)
      expect(tabStops(wrapper)).toEqual(['row', 'Pin dotfiles', 'Remove dotfiles from the list'])
    }
  })

  it('keeps the Tab stop on the row with the focus when another row moves past it', async () => {
    const wrapper = mountInDocument()
    const inOrder = (...ids: string[]) => rowsOf(ids.map((id) => listed.find((repo) => repo.id === id)!))
    await wrapper.setProps({ rows: inOrder('pricing', 'dotfiles'), selectedId: 'dotfiles' })
    for (const order of [['dotfiles', 'pricing'], ['pricing', 'dotfiles']]) {
      wrapper.get<HTMLElement>('button[aria-label="Pin pricing-api"]').element.focus()
      await wrapper.setProps({ rows: inOrder(...order) })
      await wrapper.vm.$nextTick()
      expect(focusedLabel()).toBe('Pin pricing-api')
      expect(tabStops(wrapper), order.join()).toEqual(['row', 'Pin pricing-api', 'Remove pricing-api from the list'])
    }
  })

  it('leaves Enter on a repository to its button, which is a click', async () => {
    const wrapper = mountInDocument()
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    rows(wrapper)[2]!.element.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(false)
    await rows(wrapper)[2]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([['storefront']])
  })
})

describe('RepositoryList finding a repository', () => {
  /** One with changes and commits to push, another with changes, and one that can't be read; the first and the fifth want nothing. */
  const wanting: Repository[] = listed.map((repo) => ({
    ...repo,
    changedFileCount: ['pricing', 'storefront'].includes(repo.id) ? 2 : 0,
    sync: repo.id === 'storefront' ? { tracking: { kind: 'usual', upstream: 'origin/develop' }, ahead: 1, behind: 0 } : null,
    problem: repo.id === 'buildtools' ? 'Folder not found' : null,
  }))

  afterEach(() => {
    document.body.innerHTML = ''
  })

  /**
   * The list as App has it: what it emits about the text and the filter comes back as them and the rows they find. `kept`
   * is the open repository's, whose row stays though it doesn't match the filter.
   */
  function mountFinding(selectedId = 'inventory', all = listed, { kept, filter = null }: { kept?: string; filter?: RepositoryFilter | null } = {}) {
    // Kept here, as App keeps them: hiding the box changes both before the list is given either.
    const looked = { text: '', on: filter }
    const found = () =>
      isFinding(looked.text) || looked.on !== null ? narrowedRows(all, { text: looked.text, filter: looked.on, keptId: kept }) : rowsOf(all, [], selectedId)
    const look = (change: Partial<typeof looked>): void => {
      Object.assign(looked, change)
      void wrapper.setProps({ findText: looked.text, filter: looked.on, rows: found() })
    }
    const wrapper = mount(RepositoryList, {
      props: {
        rows: found(),
        selectedId,
        pinned: ['inventory'],
        filter,
        filterCounts: filterCountsOf(all),
        onFind: (text: string) => look({ text }),
        onFilter: (on: RepositoryFilter | null) => look({ on }),
        onSelect: (id: string) => wrapper.setProps({ selectedId: id }),
        onMove: (id: string) => wrapper.setProps({ selectedId: id }),
      },
      attachTo: document.body,
    })
    return wrapper
  }
  type Finding = ReturnType<typeof mountFinding>

  const box = (wrapper: Finding) => wrapper.get<HTMLInputElement>('input[aria-label="Find a repository"]')
  const hasBox = (wrapper: Finding) => wrapper.find('input[aria-label="Find a repository"]').exists()
  const searchButton = (wrapper: Finding) => wrapper.get('button[aria-label="Find or filter repositories"]')
  async function openBox(wrapper: Finding) {
    if (!hasBox(wrapper)) await searchButton(wrapper).trigger('click')
    await settled(wrapper)
  }
  const names = (wrapper: Finding) => rows(wrapper).map((row) => row.attributes('aria-label')!.split(' ')[0])
  const settled = async (wrapper: Finding) => {
    for (let tick = 0; tick < 4; tick++) await wrapper.vm.$nextTick()
  }
  async function press(wrapper: Finding, key: string, init: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
    document.activeElement!.dispatchEvent(event)
    await settled(wrapper)
    return event
  }
  async function find(wrapper: Finding, text: string) {
    await openBox(wrapper)
    box(wrapper).element.focus()
    await box(wrapper).setValue(text)
    await settled(wrapper)
  }

  it('is a region named by its heading, so what it says about a search is found in it alone', () => {
    const wrapper = mountFinding()
    const section = wrapper.get('section')
    const heading = wrapper.get(`#${section.attributes('aria-labelledby')}`)
    expect(heading.element.tagName).toBe('H2')
    expect(heading.text()).toBe('Repositories')
  })

  it('shows what matches, with no line for the pins, and says in words when nothing does', async () => {
    const wrapper = mountFinding()
    const said = () => wrapper.get('[data-testid="find-result"]').text()
    await find(wrapper, 'o')
    expect(names(wrapper).length).toBeLessThan(5)
    expect(wrapper.html()).not.toContain('before:')
    expect(said()).toBe('')
    await find(wrapper, ' foo ')
    expect(wrapper.find('[role="grid"]').exists()).toBe(false)
    expect(said()).toBe('No repositories match “foo”')
    expect(wrapper.get('[data-testid="find-result"]').attributes('role')).toBe('status')
  })

  it('has no box until its button shows it, with the keyboard in it, and hides it again, clearing the text', async () => {
    const wrapper = mountFinding()
    expect(hasBox(wrapper)).toBe(false)
    expect(searchButton(wrapper).attributes()).toMatchObject({
      'aria-expanded': 'false',
      'aria-keyshortcuts': 'Control+K',
      title: 'Find or filter repositories (Ctrl+K)',
    })
    await find(wrapper, 'front')
    expect(searchButton(wrapper).attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(box(wrapper).element)
    await searchButton(wrapper).trigger('click')
    await settled(wrapper)
    expect(hasBox(wrapper)).toBe(false)
    expect(wrapper.emitted('find')!.at(-1)).toEqual([''])
    expect(names(wrapper)).toHaveLength(5)
  })

  it('shows its box with the text still typed when it is drawn again (after the merge screen), never a hidden box narrowing it', () => {
    const wrapper = mount(RepositoryList, { props: { rows: foundIn(listed, 'front'), selectedId: 'inventory', findText: 'front' } })
    expect(wrapper.get<HTMLInputElement>('input[aria-label="Find a repository"]').element.value).toBe('front')
  })

  it('keeps the keyboard on the search button that hid the box', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'front')
    ;(searchButton(wrapper).element as HTMLElement).focus()
    await searchButton(wrapper).trigger('click')
    await settled(wrapper)
    expect(document.activeElement).toBe(searchButton(wrapper).element)
  })

  it('shows the box, or selects what is typed in it, when asked to (Ctrl+K)', async () => {
    const wrapper = mountFinding()
    await (wrapper.vm as unknown as { openFind(): Promise<void> }).openFind()
    expect(document.activeElement).toBe(box(wrapper).element)
    await find(wrapper, 'front')
    box(wrapper).element.setSelectionRange(5, 5)
    await (wrapper.vm as unknown as { openFind(): Promise<void> }).openFind()
    expect([box(wrapper).element.selectionStart, box(wrapper).element.selectionEnd]).toEqual([0, 5])
  })

  it('opens the first match with Enter, closes the box, and puts the keyboard on its row', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'front')
    expect((await press(wrapper, 'Enter')).defaultPrevented).toBe(true)
    expect(wrapper.emitted('select')).toEqual([['storefront']])
    expect(wrapper.emitted('find')!.at(-1)).toEqual([''])
    expect(hasBox(wrapper)).toBe(false)
    expect(names(wrapper)).toHaveLength(5)
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
  })

  it('does nothing with Enter when there is no match or no text, or while a character is being composed', async () => {
    const wrapper = mountFinding()
    await find(wrapper, '')
    await press(wrapper, 'Enter')
    await find(wrapper, 'foo')
    await press(wrapper, 'Enter')
    await press(wrapper, 'ArrowDown')
    await find(wrapper, 'front')
    await press(wrapper, 'Enter', { isComposing: true })
    await press(wrapper, 'Escape', { isComposing: true })
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(box(wrapper).element.value).toBe('front')
    expect(document.activeElement).toBe(box(wrapper).element)
  })

  it('goes down through the matches with Down, keeping the text', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'i')
    const [first, second] = names(wrapper)
    await press(wrapper, 'ArrowDown')
    expect(first).toBe('inventory-service')
    // The open one already: there is nothing to ask for.
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(document.activeElement).toBe(rows(wrapper)[0]!.element)
    await press(wrapper, 'ArrowDown')
    expect(wrapper.emitted('move')).toEqual([[listed.find((repo) => repo.name === second)!.id]])
    expect(document.activeElement).toBe(rows(wrapper)[1]!.element)
    expect(box(wrapper).element.value).toBe('i')

    await find(wrapper, 'front')
    await press(wrapper, 'ArrowDown')
    expect(wrapper.emitted('move')!.at(-1)).toEqual(['storefront'])
  })

  it('goes to the open repository with Down when nothing is typed, opening nothing', async () => {
    const wrapper = mountFinding('storefront')
    await openBox(wrapper)
    box(wrapper).element.focus()
    await press(wrapper, 'ArrowDown')
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
    expect(wrapper.emitted('move')).toBeUndefined()
    await press(wrapper, 'x')
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
  })

  it('clears the text with Esc in the box or on a row, and closes the box with a second one from the box', async () => {
    const wrapper = mountFinding('storefront')
    await find(wrapper, 'front')
    await press(wrapper, 'ArrowDown')
    await press(wrapper, 'Escape')
    expect(names(wrapper)).toHaveLength(5)
    expect(hasBox(wrapper)).toBe(true)
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
    // On a row with nothing typed, Esc has nothing to do.
    await press(wrapper, 'Escape')
    expect(wrapper.emitted('find')).toHaveLength(2)

    await find(wrapper, 'api')
    await press(wrapper, 'Escape')
    expect(document.activeElement).toBe(box(wrapper).element)
    await press(wrapper, 'Escape')
    expect(hasBox(wrapper)).toBe(false)
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
  })

  it('has a button that clears the text in place of the shortcut’s name, and leaves the keyboard in the box', async () => {
    const wrapper = mountFinding()
    await openBox(wrapper)
    expect(wrapper.get('kbd').text()).toBe('Ctrl K')
    await find(wrapper, 'api')
    expect(wrapper.find('kbd').exists()).toBe(false)
    await wrapper.get('button[aria-label="Clear the text"]').trigger('click')
    await settled(wrapper)
    expect(box(wrapper).element.value).toBe('')
    expect(document.activeElement).toBe(box(wrapper).element)
  })

  it('leaves the keyboard in the box when Esc is pressed on that button, which goes with the text', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'api')
    const clear = wrapper.get<HTMLElement>('button[aria-label="Clear the text"]')
    clear.element.focus()
    await clear.trigger('keydown', { key: 'Escape' })
    await settled(wrapper)
    expect(box(wrapper).element.value).toBe('')
    expect(document.activeElement).toBe(box(wrapper).element)
  })

  it('shows the first match at the top, and the open repository again once the text is gone', async () => {
    const wrapper = mountFinding('storefront')
    const scroller = wrapper.get('.overflow-auto').element
    scroller.scrollTop = 40
    await find(wrapper, 'i')
    expect(scroller.scrollTop).toBe(0)
    const shown = vi.fn()
    Element.prototype.scrollIntoView = shown
    await find(wrapper, '')
    expect(shown).toHaveBeenCalled()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('keeps the pane as tall as it was while something is being found', async () => {
    const wrapper = mountFinding()
    Object.defineProperty(wrapper.element, 'offsetHeight', { value: 240 })
    await find(wrapper, 'api')
    expect((wrapper.element as HTMLElement).style.flexBasis).toBe('240px')
    await find(wrapper, '')
    expect((wrapper.element as HTMLElement).style.flexBasis).toBe('')
  })

  const filterButton = (wrapper: Finding, name: string) => wrapper.findAll<HTMLElement>('[role="group"] button').find((button) => button.attributes('aria-label')!.startsWith(name))!
  async function choose(wrapper: Finding, name: string) {
    await openBox(wrapper)
    filterButton(wrapper, name).element.focus()
    await filterButton(wrapper, name).trigger('click')
    await settled(wrapper)
  }
  const said = (wrapper: Finding) => wrapper.get('[data-testid="find-result"]').text()

  it('shows the filters with the box, with no filter on and nothing counted until told', async () => {
    const wrapper = mount(RepositoryList, { props: { rows: rowsOf(listed), selectedId: 'inventory' } })
    expect(wrapper.find('[role="group"]').exists()).toBe(false)
    await wrapper.get('button[aria-label="Find or filter repositories"]').trigger('click')
    const filters = wrapper.get('[role="group"]')
    expect(filters.findAll('button').map((button) => button.text())).toEqual(['Any 0', '0', '0', '0', '0'])
    expect(filters.findAll('[aria-pressed="true"]')).toHaveLength(0)
    // Under the box, and over what is said when nothing matches.
    const after = (one: Element, other: Element) => Boolean(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after(wrapper.get('input').element, filters.element)).toBe(true)
    expect(after(filters.element, wrapper.get('[data-testid="find-result"]').element)).toBe(true)
  })

  it('narrows the list by a filter, by the text too, and by neither once the filter is chosen again', async () => {
    const wrapper = mountFinding('inventory', wanting)
    await choose(wrapper, 'Uncommitted changes')
    expect(names(wrapper)).toEqual(['pricing-api', 'storefront-web'])
    expect(document.activeElement).toBe(filterButton(wrapper, 'Uncommitted changes').element)
    await find(wrapper, 'web')
    expect(names(wrapper)).toEqual(['storefront-web'])
    await find(wrapper, '')
    await choose(wrapper, 'Uncommitted changes')
    expect(names(wrapper)).toHaveLength(5)
    expect(hasBox(wrapper)).toBe(true)
  })

  it('says in words when a filter, or a filter and the text, find nothing', async () => {
    const wrapper = mountFinding('inventory', wanting)
    await choose(wrapper, 'Commits to pull')
    expect(wrapper.find('[role="grid"]').exists()).toBe(false)
    expect(said(wrapper)).toBe('No repositories with commits to pull')
    await choose(wrapper, 'Commits to push')
    expect(said(wrapper)).toBe('')
    await find(wrapper, 'pricing')
    expect(said(wrapper)).toBe('No repositories with commits to push match “pricing”')
  })

  it('says so too when only the open repository’s row is left, which no longer matches, and Enter opens nothing then', async () => {
    const wrapper = mountFinding('inventory', wanting, { kept: 'inventory', filter: 'pull' })
    await openBox(wrapper)
    box(wrapper).element.focus()
    expect(names(wrapper)).toEqual(['inventory-service'])
    expect(said(wrapper)).toBe('No repositories with commits to pull')
    await press(wrapper, 'Enter')
    expect(wrapper.emitted('select')).toBeUndefined()
    await press(wrapper, 'ArrowDown')
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(document.activeElement).toBe(rows(wrapper)[0]!.element)
  })

  it('opens the first match with Enter while a filter is on, clearing the text, and keeps the box and the filter', async () => {
    const wrapper = mountFinding('inventory', wanting)
    await choose(wrapper, 'Uncommitted changes')
    await find(wrapper, 'front')
    await press(wrapper, 'Enter')
    expect(wrapper.emitted('select')).toEqual([['storefront']])
    expect(box(wrapper).element.value).toBe('')
    expect(names(wrapper)).toEqual(['pricing-api', 'storefront-web'])
    expect(wrapper.props('filter')).toBe('changes')
    expect(document.activeElement).toBe(rows(wrapper)[1]!.element)
  })

  it('opens the first that matches with Enter, or goes to it with Down, when nothing is typed, past a row only kept', async () => {
    for (const [key, event] of [['Enter', 'select'], ['ArrowDown', 'move']] as const) {
      const wrapper = mountFinding('inventory', wanting, { kept: 'inventory', filter: 'changes' })
      expect(names(wrapper)[0]).toBe('inventory-service')
      box(wrapper).element.focus()
      await press(wrapper, key)
      expect(wrapper.emitted(event)).toEqual([['pricing']])
      expect(hasBox(wrapper)).toBe(true)
      expect(document.activeElement).toBe(rows(wrapper)[1]!.element)
      wrapper.unmount()
    }
  })

  it('opens the worktree that matches with Enter, or goes to it with Down, not its repository above it', async () => {
    for (const [key, event] of [['Enter', 'select'], ['ArrowDown', 'move']] as const) {
      const wrapper = mountFinding('pricing', withWorktrees)
      await find(wrapper, 'hotfix')
      expect(names(wrapper)).toEqual(['inventory-service', 'hotfix'])
      await press(wrapper, key)
      expect(wrapper.emitted(event)).toEqual([['fix']])
      wrapper.unmount()
    }
  })

  it('goes to the open repository when Esc on a row folds that row away', async () => {
    const wrapper = mountFinding('pricing', withWorktrees)
    await find(wrapper, 'old-spike')
    rows(wrapper)[1]!.element.focus()
    await press(wrapper, 'Escape')
    expect(names(wrapper)).toHaveLength(5)
    expect(document.activeElement).toBe(rows(wrapper)[1]!.element)
    expect(names(wrapper)[1]).toBe('pricing-api')
  })

  it('takes away the text, then the filter, then the box, with Esc in the box or on a filter', async () => {
    for (const where of ['box', 'filter']) {
      const wrapper = mountFinding('storefront', wanting)
      await choose(wrapper, 'Uncommitted changes')
      await find(wrapper, 'front')
      if (where === 'filter') filterButton(wrapper, 'Problems').element.focus()
      const focused = document.activeElement
      await press(wrapper, 'Escape')
      expect([box(wrapper).element.value, wrapper.props('filter')]).toEqual(['', 'changes'])
      await press(wrapper, 'Escape')
      expect(wrapper.props('filter')).toBeNull()
      expect(hasBox(wrapper)).toBe(true)
      expect(document.activeElement).toBe(focused)
      await press(wrapper, 'Escape')
      expect(hasBox(wrapper)).toBe(false)
      expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
      wrapper.unmount()
    }
  })

  it('takes away the text, then the filter, with Esc on a row, which keeps the keyboard and the box', async () => {
    const wrapper = mountFinding('storefront', wanting)
    await choose(wrapper, 'Uncommitted changes')
    await find(wrapper, 'front')
    const row = rows(wrapper)[0]!.element
    row.focus()
    await press(wrapper, 'Escape')
    expect(names(wrapper)).toEqual(['pricing-api', 'storefront-web'])
    await press(wrapper, 'Escape')
    expect(names(wrapper)).toHaveLength(5)
    await press(wrapper, 'Escape')
    expect(hasBox(wrapper)).toBe(true)
    expect(document.activeElement).toBe(row)
  })

  it('takes the filter off as the button hides the box, and shows the box when drawn again with a filter on', async () => {
    const wrapper = mountFinding('inventory', wanting, { filter: 'changes' })
    expect(hasBox(wrapper)).toBe(true)
    await searchButton(wrapper).trigger('click')
    await settled(wrapper)
    expect(hasBox(wrapper)).toBe(false)
    expect(wrapper.props('filter')).toBeNull()
    expect(names(wrapper)).toHaveLength(5)
  })

  it('keeps the pane as tall as it was while a filter is on, typing or not', async () => {
    const wrapper = mountFinding('inventory', wanting)
    const height = () => (wrapper.element as HTMLElement).style.flexBasis
    Object.defineProperty(wrapper.element, 'offsetHeight', { value: 240, configurable: true })
    await choose(wrapper, 'Problems')
    Object.defineProperty(wrapper.element, 'offsetHeight', { value: 100 })
    await find(wrapper, 'tools')
    await find(wrapper, '')
    expect(height()).toBe('240px')
    await choose(wrapper, 'Problems')
    expect(height()).toBe('')
  })

  it('starts at the top when a filter is chosen, and shows the open repository when it goes', async () => {
    const wrapper = mountFinding('storefront', wanting)
    await openBox(wrapper)
    const scroller = wrapper.get('.overflow-auto').element
    const shown = vi.fn()
    Element.prototype.scrollIntoView = shown
    scroller.scrollTop = 40
    await choose(wrapper, 'Uncommitted changes')
    expect(scroller.scrollTop).toBe(0)
    expect(shown).not.toHaveBeenCalled()
    await choose(wrapper, 'Uncommitted changes')
    expect(shown).toHaveBeenCalled()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })
})
