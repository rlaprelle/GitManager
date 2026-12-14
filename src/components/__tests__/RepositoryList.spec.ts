import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { sampleRepositories } from '@/data/sampleRepositories'
import type { RepositoryView } from '@/lib/repositoryList'
import type { Repository } from '@/types/git'
import RepositoryList from '../RepositoryList.vue'

const listed: Repository[] = sampleRepositories.map((repo) => ({
  ...repo,
  changedFileCount: repo.workingTree.length,
  stashCount: repo.stashes?.length ?? 0,
  problem: null,
}))

function mountList(selectedId = 'inventory', repositories = listed, view: RepositoryView = 'detailed') {
  return mount(RepositoryList, { props: { repositories, selectedId, view } })
}

function rows(wrapper: ReturnType<typeof mountList>) {
  return wrapper.findAll<HTMLButtonElement>('button[aria-pressed]')
}

describe('RepositoryList', () => {
  it('scrolls its rows under the heading, which keeps its buttons out of what scrolls', () => {
    const wrapper = mount(RepositoryList, { props: { repositories: listed, selectedId: 'inventory', canClone: true } })
    const scroller = wrapper.get('[role="grid"]').element.closest('.overflow-auto')
    expect(scroller).not.toBeNull()
    for (const fixed of ['h2', 'button[aria-label="Add repository"]', 'button[aria-label="Clone repository"]']) {
      expect(scroller!.contains(wrapper.get(fixed).element), fixed).toBe(false)
    }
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
    const noClone = mount(RepositoryList, { props: { repositories: listed, selectedId: 'inventory', canClone: false } })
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
    await wrapper.setProps({ order: 'recent' })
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

  it('stays where the user scrolled it when a refresh reads the repositories again, or the order is settled', async () => {
    const shown = recordScrolling()
    const wrapper = mountList('dotfiles')
    await vi.waitFor(() => expect(shown).toHaveLength(1))
    await wrapper.setProps({ repositories: listed.map((repo) => ({ ...repo })).reverse() })
    await wrapper.vm.$nextTick()
    await wrapper.vm.$nextTick()
    expect(shown).toHaveLength(1)
  })
})

describe('RepositoryList view', () => {
  it('is compact unless told otherwise, and passes on the view picked in its menu', async () => {
    const wrapper = mount(RepositoryList, { props: { repositories: listed, selectedId: 'inventory' } })
    expect(wrapper.get('[role="grid"]').text()).not.toContain('C:\\dev')
    await wrapper.get('button[aria-label="List options"]').trigger('click')
    await wrapper.findAll('[role="menuitemradio"]').find((item) => item.text() === 'Detailed')!.trigger('click')
    expect(wrapper.emitted('view')).toEqual([['detailed']])
    await wrapper.get('button[aria-label="List options"]').trigger('click')
    await wrapper.findAll('[role="menuitemradio"]').find((item) => item.text() === 'Recently opened')!.trigger('click')
    expect(wrapper.emitted('order')).toEqual([['recent']])
  })

  it('draws a line between the pinned repositories and the rest, only when there are both', () => {
    const lines = (pinned: string[]) =>
      mount(RepositoryList, { props: { repositories: listed, selectedId: 'inventory', pinned } })
        .findAll('[role="row"]')
        .map((row) => row.classes().some((name) => name.startsWith('before:')))
    expect(lines(['inventory', 'pricing'])).toEqual([false, false, true, false, false])
    expect(lines([])).not.toContain(true)
    expect(lines(listed.map((repo) => repo.id))).not.toContain(true)
  })
})

describe('RepositoryList with the keyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** Mounted in the document, where focus is real. The third repository's folder has gone. */
  function mountInDocument(selectedId = 'inventory') {
    const repositories = listed.map((repo, index) => (index === 2 ? { ...repo, problem: 'Folder not found' } : repo))
    return mount(RepositoryList, { props: { repositories, selectedId }, attachTo: document.body })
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
      await wrapper.setProps({ repositories: order.map((id) => listed.find((repo) => repo.id === id)!) })
      expect(document.activeElement).toBe(pin)
      expect(tabStops(wrapper)).toEqual(['row', 'Pin dotfiles', 'Remove dotfiles from the list'])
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
