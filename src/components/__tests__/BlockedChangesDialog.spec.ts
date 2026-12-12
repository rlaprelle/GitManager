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
  files: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'],
  untracked: false,
}

const PULL_PENDING: PendingBlockedChanges = {
  kind: 'pull',
  branch: 'main',
  files: ['notes.txt'],
  untracked: true,
}

describe('BlockedChangesDialog', () => {
  it('lists blocked files (summarising overflow) and offers carry, keep, and cancel for checkout', async () => {
    const wrapper = mount(BlockedChangesDialog, { props: { pending: CHECKOUT_PENDING, running: false } })
    expect(wrapper.text()).toContain('Stash changes before switching to release/1.8?')
    expect(wrapper.text()).toContain('uncommitted changes')
    expect(wrapper.text()).toContain('a.ts')
    expect(wrapper.text()).toContain('and 1 more')
    expect(wrapper.get('[data-testid="blocked-stash-carry"]').text()).toBe('Stash, switch, and bring back')

    await wrapper.get('[data-testid="blocked-stash-carry"]').trigger('click')
    await wrapper.get('[data-testid="blocked-stash-keep"]').trigger('click')
    await wrapper.get('button:not([data-testid])').trigger('click')
    expect(wrapper.emitted('choose')).toEqual([['carry'], ['keep']])
    expect(wrapper.emitted('cancel')).toEqual([[]])
  })

  it('adapts wording for pull and untracked files, ignores Escape while running, and re-opens on browser close', async () => {
    const wrapper = mount(BlockedChangesDialog, { props: { pending: PULL_PENDING, running: true } })
    expect(wrapper.text()).toContain('Stash changes before pulling main?')
    expect(wrapper.text()).toContain('untracked files')
    expect(wrapper.get('[data-testid="blocked-stash-carry"]').text()).toBe('Stash, pull, and bring back')

    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toBeUndefined()

    await wrapper.setProps({ running: false })
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toEqual([[]])

    const dialog = wrapper.get('dialog').element as HTMLDialogElement
    dialog.close()
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(true)

    await wrapper.setProps({ pending: { ...CHECKOUT_PENDING, untracked: true }, running: false })
    expect(wrapper.text()).toContain('untracked files')

    await wrapper.setProps({ pending: { ...PULL_PENDING, untracked: false }, running: false })
    expect(wrapper.text()).toContain('uncommitted changes')

    await wrapper.setProps({ pending: null })
    expect(dialog.open).toBe(false)
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(false)
  })
})
