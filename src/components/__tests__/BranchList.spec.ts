import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { sampleRepositories } from '@/data/sampleRepositories'
import BranchList from '../BranchList.vue'

const inventory = sampleRepositories[0]!

function mountList(selectedBranch: string | null = 'feature/stock-reservations', props: Record<string, unknown> = {}) {
  return mount(BranchList, {
    props: {
      localBranches: inventory.localBranches,
      remoteBranches: inventory.remoteBranches,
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

/** A branch's own button, found by the name's tooltip (the button's text also holds HEAD, sync state and hash). */
const rowOf = (wrapper: ReturnType<typeof mountList>, name: string) =>
  wrapper.findAll('button[aria-pressed]').find((b) => b.find(`[title="${name}"]`).exists())!

const checkoutButtons = (wrapper: ReturnType<typeof mountList>) =>
  wrapper.findAll('button').filter((b) => ['Checkout', 'Switching…'].includes(b.text()))

describe('BranchList', () => {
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
    expect(mountList('main', { remoteBranches }).text()).toContain('Remote · upstream, origin')
  })

  it('tags the checked-out branch with HEAD and its sync state', () => {
    const current = branchButton(mountList(), 'feature/stock-reservations')
    expect(current.text()).toContain('HEAD')
    expect(current.text()).toContain('↑2')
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
      props: { localBranches: [], remoteBranches: [], currentBranch: 'main', selectedBranch: 'main' },
    })
    expect(wrapper.text()).not.toContain('Local')
    expect(wrapper.text()).not.toContain('Remote')
  })
})
