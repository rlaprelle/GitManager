import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { sampleRepositories } from '@/data/sampleRepositories'
import { checkoutHeldRefusal, deleteHeldRefusal } from '@/lib/worktrees'
import type { LocalBranch, TrackedBranch } from '@/types/git'
import BranchList from '../BranchList.vue'

const inventory = sampleRepositories[0]!

function mountList(selectedBranch: string | null = 'feature/stock-reservations', props: Record<string, unknown> = {}) {
  return mount(BranchList, {
    props: {
      localBranches: inventory.localBranches,
      remoteBranches: inventory.remoteBranches,
      remotes: ['origin'],
      currentBranch: 'feature/stock-reservations',
      selectedBranch,
      checkoutableRemotes: ['origin/release/2.4'],
      ...props,
    },
  })
}

function branchButton(wrapper: ReturnType<typeof mountList>, name: string) {
  return wrapper.findAll('button[aria-pressed]').find((b) => b.text().includes(name) && !b.text().includes(`origin/${name}`))!
}

/** A branch's own button, found by the name it shows (the button's text also holds HEAD, sync state and hash). */
const rowOf = (wrapper: ReturnType<typeof mountList>, name: string) =>
  wrapper.findAll<HTMLButtonElement>('button[aria-pressed]').find((b) => b.get('span.font-mono').text() === name)!

const checkoutButtons = (wrapper: ReturnType<typeof mountList>) =>
  wrapper.findAll('button').filter((b) => ['Checkout', 'Switching…'].includes(b.text()))

describe('BranchList', () => {
  it('scrolls its rows under the heading, which keeps New branch out of what scrolls', () => {
    const wrapper = mountList('main', { canCreateBranch: true })
    const scroller = wrapper.get('[role="grid"]').element.closest('.overflow-auto')
    expect(scroller).not.toBeNull()
    for (const grid of wrapper.findAll('[role="grid"]')) expect(scroller!.contains(grid.element)).toBe(true)
    for (const fixed of ['h2', 'button[aria-label="New branch…"]']) {
      expect(scroller!.contains(wrapper.get(fixed).element), fixed).toBe(false)
    }
  })

  it('offers no Checkout when the host can’t switch branches', () => {
    expect(checkoutButtons(mountList('main', { canCheckout: false }))).toHaveLength(0)
    expect(checkoutButtons(mountList('origin/release/2.4', { canCheckout: false }))).toHaveLength(0)
    expect(checkoutButtons(mountList('main'))).toHaveLength(1)
  })

  describe('Delete', () => {
    /** The bins: "Delete x", or "Deleting x…" while x is being deleted. */
    const deleteButtons = (wrapper: ReturnType<typeof mountList>) =>
      wrapper.findAll('button').filter((b) => /^Delet(e|ing) /.test(b.attributes('aria-label') ?? ''))

    it('shows on the selected branch only, and emits it with its kind', async () => {
      for (const [name, kind] of [
        ['main', 'local'],
        ['origin/release/2.4', 'remote'],
      ] as const) {
        const wrapper = mountList(name)
        const [button, ...others] = deleteButtons(wrapper)
        expect(others).toEqual([])
        expect(button!.attributes()).toMatchObject({ 'aria-label': `Delete ${name}`, title: `Delete ${name}` })
        await button!.trigger('click')
        expect(wrapper.emitted('delete')).toEqual([[{ kind, name }]])
      }
      expect(deleteButtons(mountList(null))).toHaveLength(0)
    })

    it('can’t delete the checked-out branch, but stays reachable by keyboard and says why when pressed', async () => {
      const why = 'feature/stock-reservations is checked out: check out another branch to delete it'
      const wrapper = mountList()
      const [button] = deleteButtons(wrapper)
      // aria-disabled, not disabled: a disabled button can't be focused, so only a mouse could find the reason.
      expect(button!.attributes()).toMatchObject({ 'aria-label': 'Delete feature/stock-reservations', 'aria-disabled': 'true', title: why })
      expect(button!.attributes('disabled')).toBeUndefined()
      await button!.trigger('click')
      expect(wrapper.emitted('delete')).toBeUndefined()
      expect(wrapper.emitted('deleteRefused')).toEqual([[why]])
    })

    it('offers a remote’s default branch like any other: the remote is asked when it is deleted', async () => {
      const wrapper = mountList('origin/main')
      const [button] = deleteButtons(wrapper)
      expect(button!.attributes()).toMatchObject({ 'aria-label': 'Delete origin/main', title: 'Delete origin/main' })
      expect(button!.attributes('disabled')).toBeUndefined()
      expect(button!.attributes('aria-disabled')).toBeUndefined()
      await button!.trigger('click')
      expect(wrapper.emitted('delete')).toEqual([[{ kind: 'remote', name: 'origin/main' }]])
    })

    it('says so on the branch being deleted, and on no other row selected meanwhile', () => {
      const deletingMain = { busy: true, deleting: { kind: 'local', name: 'main' } }
      const button = mountList('main', deletingMain).get('button[aria-label="Deleting main…"]')
      expect(button.attributes()).toMatchObject({ title: 'Deleting main…', disabled: '' })
      expect(deleteButtons(mountList('bugfix/sku-null-check', deletingMain))[0]!.attributes('aria-label')).toBe('Delete bugfix/sku-null-check')
      expect(deleteButtons(mountList(undefined, deletingMain))[0]!.attributes('title')).toContain('is checked out')
    })

    it('tells a remote branch from a local one of the same name when one of them is being deleted', () => {
      const name = 'origin/release/2.4'
      const labelOf = (kind: 'local' | 'remote') => deleteButtons(mountList(name, { busy: true, deleting: { kind, name } }))[0]!.attributes('aria-label')
      expect(labelOf('remote')).toBe(`Deleting ${name}…`)
      expect(labelOf('local')).toBe(`Delete ${name}`)
    })

    it('is disabled while an operation runs, the checked-out branch’s too, and hidden where the host can’t delete', async () => {
      expect(deleteButtons(mountList('main', { busy: true }))[0]!.attributes('disabled')).toBeDefined()
      const waiting = mountList(undefined, { busy: true })
      expect(deleteButtons(waiting)[0]!.attributes('disabled')).toBeDefined()
      await deleteButtons(waiting)[0]!.trigger('click')
      expect(waiting.emitted('deleteRefused')).toBeUndefined()
      expect(deleteButtons(mountList('main', { canDelete: false }))).toHaveLength(0)
    })
  })

  describe('a branch another worktree has checked out', () => {
    const FOLDER = 'C:\\dev\\inventory-hotfix'
    const HELD = 'bugfix/sku-null-check'
    /** The sample's branches, with this one checked out in the other folder. */
    const holding = (held = HELD, upstream?: null) =>
      inventory.localBranches.map((branch) => (branch.name === held ? { ...branch, checkedOutIn: FOLDER, ...(upstream === null && { upstream }) } : branch))
    const heldIcons = (wrapper: ReturnType<typeof mountList>) => wrapper.findAll('[data-testid="branch-held"]')

    it('says why it can be neither checked out nor deleted here, when either is pressed too', async () => {
      const wrapper = mountList(HELD, { localBranches: holding() })
      const [checkout] = checkoutButtons(wrapper)
      const bin = wrapper.get(`button[aria-label="Delete ${HELD}"]`)
      expect(checkout!.attributes()).toMatchObject({ 'aria-disabled': 'true', title: checkoutHeldRefusal(HELD, FOLDER) })
      expect(bin.attributes()).toMatchObject({ 'aria-disabled': 'true', title: deleteHeldRefusal(HELD, FOLDER) })
      for (const button of [checkout!, bin]) {
        expect(button.attributes('disabled')).toBeUndefined()
        await button.trigger('click')
      }
      expect(wrapper.emitted('checkoutRefused')).toEqual([[checkoutHeldRefusal(HELD, FOLDER)]])
      expect(wrapper.emitted('deleteRefused')).toEqual([[deleteHeldRefusal(HELD, FOLDER)]])
      expect(wrapper.emitted('checkout')).toBeUndefined()
      expect(wrapper.emitted('delete')).toBeUndefined()
    })

    it('is marked after its name, and says where it is checked out in its tooltip and its name', () => {
      const wrapper = mountList('main', { localBranches: holding() })
      expect(heldIcons(wrapper)).toHaveLength(1)
      const row = rowOf(wrapper, HELD)
      const icon = row.get('[data-testid="branch-held"]')
      expect(icon.attributes('aria-hidden')).toBe('true')
      expect(icon.element.previousElementSibling!.textContent).toBe(HELD)
      expect(row.text().startsWith(HELD)).toBe(true)
      expect(row.get('.sr-only').text()).toBe(`Checked out in ${FOLDER}`)
      expect(row.attributes('title')).toBe(`${HELD}\nChecked out in ${FOLDER}`)
      expect(heldIcons(mountList())).toHaveLength(0)
    })

    it('says that after what it says about tracking', () => {
      const row = rowOf(mountList('main', { localBranches: holding(HELD, null), remoteBranches: [] }), HELD)
      const tracking = 'This branch is local only: it tracks no branch on a remote'
      expect(row.get('.sr-only').text()).toBe(`${tracking}. Checked out in ${FOLDER}`)
      expect(row.attributes('title')).toBe(`${HELD}\n${tracking}\nChecked out in ${FOLDER}`)
    })

    it('leaves the checked-out branch, and a branch nothing holds, as they were', async () => {
      const current = mountList(undefined, { localBranches: holding() })
      const why = 'feature/stock-reservations is checked out: check out another branch to delete it'
      expect(current.get('button[aria-label="Delete feature/stock-reservations"]').attributes('title')).toBe(why)
      const [checkout] = checkoutButtons(mountList('main', { localBranches: holding() }))
      expect(checkout!.attributes('aria-disabled')).toBeUndefined()
      expect(checkout!.attributes('title')).toBeUndefined()
    })
  })

  it('lists local and remote branches', () => {
    const text = mountList().text()
    expect(text).toContain('bugfix/sku-null-check')
    expect(text).toContain('origin/release/2.4')
  })

  it('names the remote section after the remotes the branches come from', () => {
    expect(mountList().text()).toContain('Remote · origin')
    const remoteBranches = [
      { name: 'upstream/main', tipHash: 'a'.repeat(40) },
      { name: 'origin/main', tipHash: 'b'.repeat(40) },
    ]
    expect(mountList('main', { remoteBranches, remotes: ['origin', 'upstream'] }).text()).toContain('Remote · upstream, origin')
  })

  it('names a remote whose name has a slash in it whole, and leaves out a remote with no branches here', () => {
    const remoteBranches = [{ name: 'team/sub/feature', tipHash: 'a'.repeat(40) }]
    const heading = mountList('main', { remoteBranches, remotes: ['origin', 'team/sub'] }).get('h3:last-of-type')
    expect(heading.text()).toBe('Remote · team/sub')
  })

  it('heads the remote branches Remote alone when no listed remote owns them', () => {
    // A ref left behind by a remote that has since been removed.
    const remoteBranches = [{ name: 'gone/main', tipHash: 'a'.repeat(40) }]
    expect(mountList('main', { remoteBranches, remotes: ['origin'] }).get('h3:last-of-type').text()).toBe('Remote')
  })

  it('tags the checked-out branch with HEAD and its sync state', () => {
    const current = branchButton(mountList(), 'feature/stock-reservations')
    expect(current.text()).toContain('HEAD')
    expect(current.text()).toContain('↑2')
  })

  describe('what a local branch tracks', () => {
    const onRemote = (name: string, gone = false): TrackedBranch => ({ name, kind: 'remote', gone })
    const local = (name: string, upstream: TrackedBranch | null, ahead = 0): LocalBranch => ({
      name,
      ahead,
      behind: 0,
      tipHash: 'a1b2c3d4e5f6',
      upstream,
    })

    /** A list of one local branch, in a repository with these remote branches and remotes. */
    function rowFor(branch: LocalBranch, remoteBranches: string[], remotes: string[]) {
      const wrapper = mountList(null, {
        localBranches: [branch],
        remoteBranches: remoteBranches.map((name) => ({ name, tipHash: 'b2' })),
        remotes,
        currentBranch: 'main',
      })
      return rowOf(wrapper, branch.name)
    }

    const words = (row: ReturnType<typeof rowFor>) => row.find('[data-testid="branch-tracking"]')
    const sentence = (row: ReturnType<typeof rowFor>) => row.find('.sr-only')

    it('says nothing more of a branch that tracks its own name on the usual remote: its counts, as before', () => {
      const row = rowFor(local('topic', onRemote('origin/topic'), 2), ['origin/topic'], ['origin'])
      expect(words(row).exists()).toBe(false)
      expect(sentence(row).exists()).toBe(false)
      expect(row.attributes('title')).toBeUndefined()
      expect(row.text()).toContain('↑2')
    })

    it('marks a branch that tracks nothing as local only, quietly, beside its name where there is room', () => {
      const row = rowFor(local('topic', null), ['origin/main'], ['origin'])
      expect(words(row).text()).toBe('local only')
      expect(words(row).classes()).toContain('text-gm-muted')
      // Not a line of its own: it only goes under the name where the two don't fit side by side (checked in Playwright).
      expect(words(row).classes()).not.toContain('basis-full')
    })

    it('marks a branch whose remote branch was deleted, in the warning colour', () => {
      const row = rowFor(local('topic', onRemote('origin/topic', true)), ['origin/main'], ['origin'])
      expect(words(row).text()).toBe('remote deleted')
      expect(words(row).classes()).toContain('text-gm-warn')
      expect(words(row).classes()).not.toContain('text-gm-muted')
    })

    it('names what a branch tracks on a second line when that isn’t the usual branch, and keeps its counts', () => {
      const row = rowFor(local('topic', onRemote('team/main'), 2), ['origin/main', 'team/main'], ['origin', 'team'])
      expect(words(row).text()).toBe('tracks team/main')
      expect(words(row).classes()).toContain('basis-full')
      expect(row.text()).toContain('↑2')
    })

    it('says a branch isn’t tracking the branch of its name on the usual remote, which isn’t local only', () => {
      const row = rowFor(local('topic', null), ['origin/topic'], ['origin'])
      expect(words(row).text()).toBe('not tracking origin/topic')
      expect(row.text()).not.toContain('local only')
    })

    it('marks no branch in a repository with no remote', () => {
      const row = rowFor(local('topic', null), [], [])
      expect(words(row).exists()).toBe(false)
      expect(sentence(row).exists()).toBe(false)
    })

    it('gives the words as a whole sentence in the row’s tooltip and its name, where the words themselves are left out', () => {
      const said = 'This branch is local only: it tracks no branch on a remote'
      const row = rowFor(local('topic', null), ['origin/main'], ['origin'])
      // The row's tooltip is the name, which may be cut short, then the sentence; the name has none of its
      // own, which would be the one shown over the name and hide the sentence there.
      expect(row.attributes('title')).toBe(`topic\n${said}`)
      expect(row.get('span.font-mono').attributes('title')).toBeUndefined()
      expect(sentence(row).text()).toBe(said)
      expect(words(row).attributes('aria-hidden')).toBe('true')

      const elsewhere = rowFor(local('topic', onRemote('team/main')), ['team/main'], ['origin', 'team'])
      expect(elsewhere.attributes('title')).toBe('topic\nThis branch tracks team/main')
      expect(sentence(elsewhere).text()).toBe('This branch tracks team/main')
      expect(words(elsewhere).attributes('aria-hidden')).toBe('true')
    })
  })

  it('offers Checkout only for a selected local branch that is not checked out', () => {
    expect(checkoutButtons(mountList('feature/stock-reservations'))).toHaveLength(0)
    expect(checkoutButtons(mountList('main'))).toHaveLength(1)
  })

  it('offers Checkout on a selected remote branch only when it has no local branch', () => {
    expect(checkoutButtons(mountList('origin/release/2.4'))).toHaveLength(1)
    expect(checkoutButtons(mountList('origin/main'))).toHaveLength(0)
    expect(checkoutButtons(mountList('origin/feature/stock-reservations'))).toHaveLength(0)
  })

  it('shows each branch’s full name as a tooltip, since long names are cut short', () => {
    const titles = mountList().findAll('span.font-mono').map((span) => span.attributes('title'))
    expect(titles).toContain('bugfix/sku-null-check')
    expect(titles).toContain('origin/feature/stock-reservations')
  })

  it('shows the short hash of each branch’s tip, local and remote, with the full hash as its tooltip', () => {
    const wrapper = mountList()
    for (const branch of [...inventory.localBranches, ...inventory.remoteBranches]) {
      const hash = rowOf(wrapper, branch.name).get('[data-testid="branch-hash"]')
      expect(hash.text()).toBe(branch.tipHash.slice(0, 7))
      expect(hash.attributes('title')).toBe(branch.tipHash)
    }
  })

  it('makes the hash each branch button’s description, leaving the branch as its name', () => {
    const wrapper = mountList()
    const ids = new Set<string>()
    for (const branch of [...inventory.localBranches, ...inventory.remoteBranches]) {
      const row = rowOf(wrapper, branch.name)
      const hash = row.get('[data-testid="branch-hash"]')
      expect(hash.attributes('aria-hidden')).toBe('true')
      expect(row.attributes('aria-describedby')).toBe(hash.attributes('id'))
      ids.add(hash.attributes('id')!)
    }
    expect(ids.size).toBe(inventory.localBranches.length + inventory.remoteBranches.length)
  })

  it('emits select for local and remote branches', async () => {
    const wrapper = mountList()
    await branchButton(wrapper, 'main').trigger('click')
    await rowOf(wrapper, 'origin/release/2.4').trigger('click')
    expect(wrapper.emitted('select')).toEqual([['main'], ['origin/release/2.4']])
  })

  it('emits checkout with the selected local branch', async () => {
    const wrapper = mountList('main')
    await checkoutButtons(wrapper)[0]!.trigger('click')
    expect(wrapper.emitted('checkout')).toEqual([['main']])
    expect(wrapper.emitted('checkoutRemote')).toBeUndefined()
  })

  it('emits checkoutRemote with the selected remote branch', async () => {
    const wrapper = mountList('origin/release/2.4')
    await checkoutButtons(wrapper)[0]!.trigger('click')
    expect(wrapper.emitted('checkoutRemote')).toEqual([['origin/release/2.4']])
    expect(wrapper.emitted('checkout')).toBeUndefined()
  })

  it('disables Checkout while an operation runs', async () => {
    for (const selected of ['main', 'origin/release/2.4']) {
      const wrapper = mountList(selected, { busy: true })
      const [button] = checkoutButtons(wrapper)
      expect(button!.text()).toBe('Checkout')
      expect(button!.attributes('disabled')).toBeDefined()
      await button!.trigger('click')
      expect(wrapper.emitted('checkout')).toBeUndefined()
      expect(wrapper.emitted('checkoutRemote')).toBeUndefined()
    }
  })

  it('says it’s switching while a checkout runs', () => {
    for (const selected of ['main', 'origin/release/2.4']) {
      const [button] = checkoutButtons(mountList(selected, { busy: true, switching: true }))
      expect(button!.text()).toBe('Switching…')
    }
  })
})

describe('BranchList’s New branch button', () => {
  const newBranchButton = (wrapper: ReturnType<typeof mountList>) => wrapper.find('button[aria-label="New branch…"]')

  it('asks for a new branch', async () => {
    const wrapper = mountList()
    await newBranchButton(wrapper).trigger('click')
    expect(wrapper.emitted('newBranch')).toEqual([[]])
  })

  it('is disabled while an operation runs', async () => {
    const wrapper = mountList('main', { busy: true })
    expect(newBranchButton(wrapper).attributes('disabled')).toBeDefined()
    await newBranchButton(wrapper).trigger('click')
    expect(wrapper.emitted('newBranch')).toBeUndefined()
  })

  it('isn’t there when the host can’t create a branch, or there is nothing to start one from', () => {
    expect(newBranchButton(mountList('main', { canCreateBranch: false })).exists()).toBe(false)
  })
})

describe('BranchList with no branches yet', () => {
  it('leaves out the Local and Remote headings when there is nothing under them', () => {
    const wrapper = mount(BranchList, {
      props: { localBranches: [], remoteBranches: [], remotes: [], currentBranch: 'main', selectedBranch: 'main' },
    })
    expect(wrapper.text()).not.toContain('Local')
    expect(wrapper.text()).not.toContain('Remote')
  })
})

describe('BranchList with the keyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** Mounted in the document, where focus is real. */
  const mountInDocument = (selectedBranch: string | null = 'feature/stock-reservations', props: Record<string, unknown> = {}) =>
    mount(BranchList, {
      props: {
        localBranches: inventory.localBranches,
        remoteBranches: inventory.remoteBranches,
        remotes: ['origin'],
        currentBranch: 'feature/stock-reservations',
        selectedBranch,
        checkoutableRemotes: ['origin/release/2.4'],
        ...props,
      },
      attachTo: document.body,
    })

  /** The buttons Tab stops at among the branches, each by what it is: a branch's name, Checkout, or its label. */
  const tabStops = (wrapper: ReturnType<typeof mountList>) =>
    wrapper
      .findAll('[role="grid"] button')
      .filter((button) => button.attributes('tabindex') === '0')
      .map((button) => {
        const name = button.find('span.font-mono')
        return button.attributes('aria-label') ?? (name.exists() ? name.text() : button.text())
      })
  const focusedText = () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim()

  it('is a grid under each heading, a row for each branch, with a cell for each of the row’s buttons', () => {
    const wrapper = mountList('main')
    const grids = wrapper.findAll('[role="grid"]')
    expect(grids.map((grid) => grid.attributes('aria-label'))).toEqual(['Local branches', 'Remote branches'])
    expect(grids.map((grid) => grid.findAll('[role="row"]').length)).toEqual([3, 4])

    const cellsOf = (name: string) => rowOf(wrapper, name).element.closest('[role="row"]')!.querySelectorAll('[role="gridcell"] > button')
    // The selected branch has Checkout and Delete beside its own button; another has its own button alone.
    expect(cellsOf('main')).toHaveLength(3)
    expect(cellsOf('bugfix/sku-null-check')).toHaveLength(1)
    expect(wrapper.findAll('[role="row"] > :not([role="gridcell"])')).toHaveLength(0)
  })

  it('is one Tab stop for both kinds of branch: the selected branch and its buttons', () => {
    expect(tabStops(mountList('main'))).toEqual(['main', 'Checkout', 'Delete main'])
    expect(tabStops(mountList('origin/release/2.4'))).toEqual(['origin/release/2.4', 'Checkout', 'Delete origin/release/2.4'])
  })

  it('makes the first branch the Tab stop when none is selected, or the selected one isn’t listed', () => {
    expect(tabStops(mountList(null))).toEqual(['feature/stock-reservations'])
    expect(tabStops(mountList('gone-since'))).toEqual(['feature/stock-reservations'])
  })

  it('moves between branches with the arrow keys, asking for each to be selected', async () => {
    const wrapper = mountInDocument()
    await rowOf(wrapper, 'feature/stock-reservations').trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('move')).toEqual([['main']])
    expect(document.activeElement).toBe(rowOf(wrapper, 'main').element)
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('runs from the local branches into the remote ones: they are one list for the keys', async () => {
    const wrapper = mountInDocument('bugfix/sku-null-check')
    await rowOf(wrapper, 'bugfix/sku-null-check').trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('move')).toEqual([['origin/main']])
    expect(document.activeElement).toBe(rowOf(wrapper, 'origin/main').element)

    await rowOf(wrapper, 'origin/main').trigger('keydown', { key: 'End' })
    await rowOf(wrapper, 'origin/release/2.4').trigger('keydown', { key: 'Home' })
    expect(wrapper.emitted('move')).toEqual([['origin/main'], ['origin/release/2.4'], ['feature/stock-reservations']])
  })

  it('goes along the selected branch’s row with Right and Left: Checkout, then Delete', async () => {
    const wrapper = mountInDocument('main')
    rowOf(wrapper, 'main').element.focus()
    await rowOf(wrapper, 'main').trigger('keydown', { key: 'ArrowRight' })
    expect(focusedText()).toBe('Checkout')
    await checkoutButtons(wrapper)[0]!.trigger('keydown', { key: 'ArrowRight' })
    expect(focusedText()).toBe('Delete main')
    await wrapper.get('button[aria-label="Delete main"]').trigger('keydown', { key: 'ArrowLeft' })
    expect(focusedText()).toBe('Checkout')
    expect(wrapper.emitted('move')).toBeUndefined()
  })

  it('reaches the bin of the checked-out branch, which says why it stays, but not a button an operation has disabled', async () => {
    const wrapper = mountInDocument('feature/stock-reservations')
    rowOf(wrapper, 'feature/stock-reservations').element.focus()
    await rowOf(wrapper, 'feature/stock-reservations').trigger('keydown', { key: 'ArrowRight' })
    expect(focusedText()).toBe('Delete feature/stock-reservations')

    const busy = mountInDocument('main', { busy: true })
    rowOf(busy, 'main').element.focus()
    await rowOf(busy, 'main').trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(rowOf(busy, 'main').element)
  })
})

describe('BranchList finding a branch', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** The list as App has it: the text it emits comes back as the text it narrows by. */
  function mountFinding(selectedBranch = 'feature/stock-reservations', props: Record<string, unknown> = {}) {
    const wrapper = mount(BranchList, {
      props: {
        localBranches: inventory.localBranches,
        remoteBranches: inventory.remoteBranches,
        remotes: ['origin'],
        currentBranch: 'feature/stock-reservations',
        selectedBranch,
        onFind: (text: string) => wrapper.setProps({ findText: text }),
        onSelect: (name: string) => wrapper.setProps({ selectedBranch: name }),
        onMove: (name: string) => wrapper.setProps({ selectedBranch: name }),
        ...props,
      },
      attachTo: document.body,
    })
    return wrapper
  }
  type Finding = ReturnType<typeof mountFinding>

  const hasBox = (wrapper: Finding) => wrapper.find('input[aria-label="Find a branch"]').exists()
  const box = (wrapper: Finding) => wrapper.get<HTMLInputElement>('input[aria-label="Find a branch"]')
  const searchButton = (wrapper: Finding) => wrapper.get('button[aria-label="Find a branch"]')
  const shownNames = (wrapper: Finding) => wrapper.findAll('button[aria-pressed]').map((b) => b.get('span.font-mono').text())
  const settled = async (wrapper: Finding) => {
    for (let tick = 0; tick < 4; tick++) await wrapper.vm.$nextTick()
  }
  async function press(wrapper: Finding, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    document.activeElement!.dispatchEvent(event)
    await settled(wrapper)
    return event
  }
  async function find(wrapper: Finding, text: string) {
    if (!hasBox(wrapper)) await searchButton(wrapper).trigger('click')
    await settled(wrapper)
    await box(wrapper).setValue(text)
    await settled(wrapper)
  }

  it('is a region named by its heading, so what it says about a search is found in it alone', () => {
    const wrapper = mountFinding()
    const section = wrapper.get('section')
    const heading = wrapper.get(`#${section.attributes('aria-labelledby')}`)
    expect(heading.element.tagName).toBe('H2')
    expect(heading.text()).toBe('Branches')
  })

  it('has no box until its button shows it, with the keyboard in it, and hides it again, every branch back', async () => {
    const wrapper = mountFinding()
    expect(hasBox(wrapper)).toBe(false)
    expect(searchButton(wrapper).attributes()).toMatchObject({
      'aria-expanded': 'false',
      'aria-keyshortcuts': 'Control+B',
      title: 'Find a branch (Ctrl+B)',
    })
    await find(wrapper, '')
    expect(document.activeElement).toBe(box(wrapper).element)
    expect(searchButton(wrapper).attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('kbd').text()).toBe('Ctrl B')
    await find(wrapper, 'stock')
    expect(shownNames(wrapper)).toHaveLength(2)
    await searchButton(wrapper).trigger('click')
    await settled(wrapper)
    expect(hasBox(wrapper)).toBe(false)
    expect(wrapper.emitted('find')!.at(-1)).toEqual([''])
    expect(shownNames(wrapper)).toHaveLength(7)
  })

  it('keeps the search button out of what scrolls, beside New branch', () => {
    const wrapper = mountFinding('main', { canCreateBranch: true })
    const scroller = wrapper.get('[role="grid"]').element.closest('.overflow-auto')!
    expect(scroller.contains(searchButton(wrapper).element)).toBe(false)
  })

  it('shows the local and the remote branches that match, each under its heading, local first', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'stock')
    expect(shownNames(wrapper)).toEqual(['feature/stock-reservations', 'origin/feature/stock-reservations'])
    expect(wrapper.findAll('h3').map((h) => h.text())).toEqual(['Local', 'Remote · origin'])
    await find(wrapper, 'release')
    expect(wrapper.findAll('h3').map((h) => h.text())).toEqual(['Remote · origin'])
    expect(wrapper.find('[aria-label="Local branches"]').exists()).toBe(false)
  })

  it('says in words when no branch matches', async () => {
    const wrapper = mountFinding()
    await find(wrapper, ' zzz ')
    expect(wrapper.get('[data-testid="find-result"]').text()).toBe('No branches match “zzz”')
    expect(wrapper.find('[role="grid"]').exists()).toBe(false)
    await find(wrapper, '   ')
    expect(wrapper.get('[data-testid="find-result"]').text()).toBe('')
    expect(shownNames(wrapper)).toHaveLength(7)
  })

  it('selects the first match with Enter, never checking it out, and closes the box with the keyboard on its row', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'sku')
    expect((await press(wrapper, 'Enter')).defaultPrevented).toBe(true)
    expect(wrapper.emitted('select')).toEqual([['bugfix/sku-null-check']])
    expect(wrapper.emitted('checkout')).toBeUndefined()
    expect(hasBox(wrapper)).toBe(false)
    expect(shownNames(wrapper)).toHaveLength(7)
    expect(document.activeElement).toBe(rowOf(wrapper, 'bugfix/sku-null-check').element)
  })

  it('selects the first remote match with Enter when no local branch matches, and does nothing with no match', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'zzz')
    await press(wrapper, 'Enter')
    expect(wrapper.emitted('select')).toBeUndefined()
    expect(hasBox(wrapper)).toBe(true)
    await find(wrapper, 'release')
    await press(wrapper, 'Enter')
    expect(wrapper.emitted('select')).toEqual([['origin/release/2.4']])
  })

  it('goes to the first match with Down, selecting it, and keeps the text', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'main')
    await press(wrapper, 'ArrowDown')
    expect(wrapper.emitted('move')).toEqual([['main']])
    expect(document.activeElement).toBe(rowOf(wrapper, 'main').element)
    expect(box(wrapper).element.value).toBe('main')
  })

  it('goes to the selected branch with Down when nothing is typed, selecting nothing', async () => {
    const wrapper = mountFinding('main')
    await find(wrapper, '')
    await press(wrapper, 'ArrowDown')
    expect(wrapper.emitted('move')).toBeUndefined()
    expect(document.activeElement).toBe(rowOf(wrapper, 'main').element)
  })

  it('clears the text with Esc on a row, keeping the box, and closes the box with Esc in it when it is empty', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'main')
    await press(wrapper, 'ArrowDown')
    await press(wrapper, 'Escape')
    expect(shownNames(wrapper)).toHaveLength(7)
    expect(hasBox(wrapper)).toBe(true)
    box(wrapper).element.focus()
    await press(wrapper, 'Escape')
    expect(hasBox(wrapper)).toBe(false)
    expect(document.activeElement).toBe(rowOf(wrapper, 'main').element)
  })

  it('leaves Esc on a row alone while a character is being composed, or when nothing is typed', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'main')
    await press(wrapper, 'ArrowDown')
    const composing = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true })
    document.activeElement!.dispatchEvent(composing)
    await settled(wrapper)
    expect(shownNames(wrapper)).toEqual(['main', 'origin/main'])
    await press(wrapper, 'Escape')
    await press(wrapper, 'Escape')
    expect(wrapper.emitted('find')!.filter(([text]) => text === '')).toHaveLength(1)
  })

  it('with no branch selected (a detached HEAD), Down and Esc go to the first branch, or to the search button when there is none', async () => {
    const wrapper = mountFinding()
    await wrapper.setProps({ selectedBranch: null })
    await find(wrapper, '')
    await press(wrapper, 'ArrowDown')
    expect(document.activeElement).toBe(rowOf(wrapper, 'feature/stock-reservations').element)
    box(wrapper).element.focus()
    await press(wrapper, 'Escape')
    expect(hasBox(wrapper)).toBe(false)
    expect(document.activeElement).toBe(rowOf(wrapper, 'feature/stock-reservations').element)

    await wrapper.setProps({ localBranches: [], remoteBranches: [] })
    await find(wrapper, '')
    await press(wrapper, 'Escape')
    expect(document.activeElement).toBe(searchButton(wrapper).element)
  })

  it('keeps the keyboard on the search button that hid the box', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'main')
    ;(searchButton(wrapper).element as HTMLElement).focus()
    await searchButton(wrapper).trigger('click')
    await settled(wrapper)
    expect(document.activeElement).toBe(searchButton(wrapper).element)
  })

  it('focuses only the branch Enter selected, never the one selected before', async () => {
    const wrapper = mountFinding('main')
    const focused: string[] = []
    wrapper.element.addEventListener('focusin', (event: Event) => focused.push((event.target as HTMLElement).textContent ?? ''))
    await find(wrapper, 'sku')
    focused.length = 0
    await press(wrapper, 'Enter')
    expect(focused).toHaveLength(1)
    expect(focused[0]).toContain('bugfix/sku-null-check')
  })

  it('shows its box with the text still typed when it is drawn again (after the merge screen), never a hidden box narrowing it', () => {
    const wrapper = mountFinding('main', { findText: 'sku' })
    expect(box(wrapper).element.value).toBe('sku')
    expect(searchButton(wrapper).attributes('aria-expanded')).toBe('true')
  })

  it('starts at its first match as it narrows, and shows the selected branch again once the text is gone', async () => {
    const wrapper = mountFinding('origin/release/2.4')
    const scroller = wrapper.get('.overflow-auto').element
    scroller.scrollTop = 40
    await find(wrapper, 'o')
    expect(scroller.scrollTop).toBe(0)
    const shown = vi.fn()
    Element.prototype.scrollIntoView = shown
    await find(wrapper, '')
    expect(shown).toHaveBeenCalled()
    expect(shown.mock.contexts.at(-1)).toBe(rowOf(wrapper, 'origin/release/2.4').element)
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  it('keeps one Tab stop in the list when the selected branch doesn’t match', async () => {
    const wrapper = mountFinding('feature/stock-reservations')
    await find(wrapper, 'main')
    expect(wrapper.findAll('[role="grid"] button[tabindex="0"]')).toHaveLength(1)
  })

  it('shows an empty box, saying nothing, when the text is cleared from outside (another repository opened)', async () => {
    const wrapper = mountFinding()
    await find(wrapper, 'zzz')
    await wrapper.setProps({ findText: '' })
    expect(hasBox(wrapper)).toBe(true)
    expect(box(wrapper).element.value).toBe('')
    expect(wrapper.get('[data-testid="find-result"]').text()).toBe('')
  })

  it('shows the box, or selects what is typed in it, when asked to (Ctrl+B)', async () => {
    const wrapper = mountFinding()
    await (wrapper.vm as unknown as { openFind(): Promise<void> }).openFind()
    expect(document.activeElement).toBe(box(wrapper).element)
  })
})
