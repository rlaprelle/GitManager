import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { PendingBlockedChanges } from '@/composables/useGitManager'
import BlockedChangesDialog from '../BlockedChangesDialog.vue'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

const CHECKOUT_PENDING: PendingBlockedChanges = {
  kind: 'checkout',
  target: { local: 'release/1.8' },
  branch: 'release/1.8',
  destination: 'release/1.8',
  leaveCommits: false,
  changed: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'],
  untracked: [],
  conflictsOnReturn: null,
}

const PULL_PENDING: PendingBlockedChanges = {
  kind: 'pull',
  branch: 'main',
  changed: ['notes.txt'],
  untracked: [],
  conflictsOnReturn: null,
}
const UNTRACKED = { changed: [], untracked: ['draft.txt'] }

const open = (pending: PendingBlockedChanges | null, running = false) =>
  mount(BlockedChangesDialog, { props: { pending, running } })
const buttons = (wrapper: ReturnType<typeof open>) => wrapper.findAll('button').map((button) => button.text())

describe('BlockedChangesDialog', () => {
  it('names the files in the way of a switch, and counts those it has no room for', () => {
    const wrapper = open(CHECKOUT_PENDING)
    expect(wrapper.get('h2').text()).toBe('Stash changes before switching to release/1.8?')
    expect(wrapper.text()).toContain('Switching to release/1.8 would overwrite uncommitted changes in:')
    expect(wrapper.findAll('li').map((item) => item.text())).toEqual(['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'and 1 more'])
  })

  it('offers to bring the changes back or to leave them stashed, with Cancel as the button the keyboard is on', async () => {
    const wrapper = open(CHECKOUT_PENDING)
    expect(buttons(wrapper)).toEqual(['Cancel', 'Stash and leave stashed', 'Stash, switch, and bring back'])
    expect(wrapper.text()).toContain('Your changes can come back afterwards without conflicts.')
    expect(wrapper.get('[autofocus]').text()).toBe('Cancel')

    await wrapper.get('[data-testid="blocked-stash-carry"]').trigger('click')
    await wrapper.get('[data-testid="blocked-stash-keep"]').trigger('click')
    expect(wrapper.emitted('choose')).toEqual([['carry'], ['keep']])
    await wrapper.get('[autofocus]').trigger('click')
    expect(wrapper.emitted('cancel')).toEqual([[]])
  })

  it('speaks of pulling when a pull is what is blocked', () => {
    const wrapper = open(PULL_PENDING)
    expect(wrapper.get('h2').text()).toBe('Stash changes before pulling main?')
    expect(wrapper.text()).toContain('Pulling main would overwrite uncommitted changes in:')
    expect(buttons(wrapper)).toContain('Stash, pull, and bring back')
  })

  it('doesn’t offer to bring an untracked file back, which git couldn’t do, and says why', async () => {
    const pull = open({ ...PULL_PENDING, ...UNTRACKED })
    expect(pull.text()).toContain('Pulling main would overwrite an untracked file:')
    expect(pull.text()).not.toContain('uncommitted changes in')
    expect(buttons(pull)).toEqual(['Cancel', 'Stash and pull'])
    expect(pull.text()).toContain('Your changes will stay in the stash: an untracked file can’t go back where there is now something else.')
    await pull.get('[data-testid="blocked-stash-keep"]').trigger('click')
    expect(pull.emitted('choose')).toEqual([['keep']])

    const checkout = open({ ...CHECKOUT_PENDING, changed: [], untracked: ['draft.txt', 'ideas.txt'] })
    expect(checkout.text()).toContain('Switching to release/1.8 would overwrite untracked files:')
    expect(buttons(checkout)).toEqual(['Cancel', 'Stash and switch'])

    // A folder there is more than one file.
    expect(open({ ...PULL_PENDING, changed: [], untracked: ['docs/'] }).text()).toContain('Pulling main would overwrite untracked files:')
  })

  it('names changes and an untracked file apart when both are in the way, and doesn’t promise that they can come back', () => {
    const wrapper = open({ ...CHECKOUT_PENDING, changed: ['a.ts'], untracked: ['draft.txt'] })
    expect(wrapper.findAll('[data-testid="blocked-files"]').map((group) => group.text().replace(/\s+/g, ' '))).toEqual([
      'Switching to release/1.8 would overwrite uncommitted changes in: a.ts',
      'It would also overwrite an untracked file: draft.txt',
    ])
    expect(wrapper.text()).not.toContain('can come back afterwards')
    expect(buttons(wrapper)).toEqual(['Cancel', 'Stash and switch'])
  })

  it('doesn’t offer to bring back changes that would conflict, and says in which files', async () => {
    const checkout = open({ ...CHECKOUT_PENDING, conflictsOnReturn: ['a.ts', 'b.ts'] })
    expect(buttons(checkout)).toEqual(['Cancel', 'Stash and switch'])
    expect(checkout.text()).toContain('Switching to release/1.8 would overwrite uncommitted changes in:')
    expect(checkout.text()).toContain('Your changes will stay in the stash: bringing them back would conflict in a.ts and b.ts.')
    await checkout.get('[data-testid="blocked-stash-keep"]').trigger('click')
    expect(checkout.emitted('choose')).toEqual([['keep']])

    // Git can find a conflict it puts in no file.
    const pull = open({ ...PULL_PENDING, conflictsOnReturn: [] })
    expect(buttons(pull)).toEqual(['Cancel', 'Stash and pull'])
    expect(pull.text()).toContain('bringing them back would conflict with the files there.')
  })

  it('closes on Escape, unless the operation is running', async () => {
    const wrapper = open(PULL_PENDING, true)
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toBeUndefined()

    await wrapper.setProps({ running: false })
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toEqual([[]])
  })

  it('opens again when the browser closes it by itself, and stays closed once nothing is pending', async () => {
    const wrapper = open(PULL_PENDING)
    const dialog = wrapper.get('dialog').element as HTMLDialogElement
    dialog.close()
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(true)

    await wrapper.setProps({ pending: null })
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(false)
  })
})
