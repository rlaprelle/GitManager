import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import StashDialog from '../StashDialog.vue'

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

function mountDialog(props: Partial<InstanceType<typeof StashDialog>['$props']> = {}) {
  return mount(StashDialog, {
    props: { open: true, stashing: false, error: null, hasUntracked: true, ...props },
  })
}

describe('StashDialog', () => {
  it('submits the optional message and includeUntracked choice, resetting on reopen', async () => {
    const wrapper = mountDialog()
    await wrapper.get('input[aria-label="Stash message"]').setValue('Before switching')
    await wrapper.get('[data-testid="stash-include-untracked"]').setValue(false)
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('stash')).toEqual([[{ message: 'Before switching', includeUntracked: false }]])

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect((wrapper.get('input[aria-label="Stash message"]').element as HTMLInputElement).value).toBe('')
    expect((wrapper.get('[data-testid="stash-include-untracked"]').element as HTMLInputElement).checked).toBe(true)
  })

  it('notes when there are no untracked files, displays errors, and ignores submit while stashing', async () => {
    const wrapper = mountDialog({ hasUntracked: false, error: 'Nothing to stash', stashing: true })
    expect(wrapper.text()).toContain('(none right now)')
    expect(wrapper.get('[role="alert"]').text()).toBe('Nothing to stash')
    expect(wrapper.get('button[type="submit"]').text()).toBe('Stashing…')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('stash')).toBeUndefined()
  })

  it('emits close on Cancel and Escape, and keeps modal open on unexpected close', async () => {
    const wrapper = mountDialog()
    await wrapper.get('button[type="button"]').trigger('click')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('close')).toEqual([[], []])

    const dialog = wrapper.get('dialog').element as HTMLDialogElement
    dialog.close()
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(true)

    await wrapper.setProps({ open: false })
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(false)
  })
})
