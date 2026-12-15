import { beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { FolderSearch } from '@/composables/folderSearchFlow'
import AddFolderDialog from '../AddFolderDialog.vue'

// jsdom has no showModal/close; the real modal behaviour is covered in Playwright.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

const FOUND = [
  { id: '1', name: 'api', path: 'C:\\dev\\api', inside: '', listed: false, worktreeOf: null },
  { id: '2', name: 'web', path: 'C:\\dev\\web', inside: '', listed: true, worktreeOf: null },
  { id: '3', name: 'api-hotfix', path: 'C:\\dev\\api-hotfix', inside: '', listed: false, worktreeOf: 'api' },
  { id: '4', name: 'index', path: 'C:\\dev\\work\\old\\index', inside: 'work\\old', listed: false, worktreeOf: null },
]

const searchOf = (search: Partial<FolderSearch> = {}): FolderSearch => ({
  folder: 'C:\\dev',
  found: FOUND,
  ticked: new Set(['1', '4']),
  state: 'finished',
  unreadable: 0,
  adding: false,
  error: null,
  ...search,
})

const mountDialog = (search: Partial<FolderSearch> = {}, busy = false) =>
  mount(AddFolderDialog, { props: { search: searchOf(search), busy }, attachTo: document.body })

type Wrapper = ReturnType<typeof mountDialog>
const button = (wrapper: Wrapper, text: string) => wrapper.findAll('button').find((b) => b.text() === text)
const summary = (wrapper: Wrapper) => wrapper.get('[data-testid="folder-search-summary"]').text()

describe('AddFolderDialog', () => {
  it('opens on a search and closes when there is none', async () => {
    const wrapper = mount(AddFolderDialog, { props: { search: null, busy: false } })
    const dialog = wrapper.get('dialog').element
    expect(dialog.open).toBe(false)
    await wrapper.setProps({ search: searchOf() })
    expect(dialog.open).toBe(true)
    expect(wrapper.get('[data-testid="folder-searched"]').text()).toBe('C:\\dev')
    await wrapper.setProps({ search: null })
    expect(dialog.open).toBe(false)
  })

  it('lists each with where it is, and marks those in the list and the worktrees', () => {
    const wrapper = mountDialog()
    const rows = wrapper.findAll('label').map((label) => label.findAll('span').map((part) => part.text()).filter(Boolean).join(' '))
    expect(rows).toEqual(['api', 'web In your list', 'api-hotfix Worktree of api', 'index work\\old'])
    const boxes = wrapper.findAll('input').map(({ element }) => [element.checked, element.disabled])
    expect(boxes).toEqual([
      [true, false],
      [true, true],
      [false, false],
      [true, false],
    ])
    expect(wrapper.findAll('label')[3]!.attributes('title')).toBe('C:\\dev\\work\\old\\index')
    expect(summary(wrapper)).toBe('4 found, 1 already in your list')
  })

  it('emits what is ticked, all or none of it, and Add with how many', async () => {
    const wrapper = mountDialog()
    await wrapper.findAll('input')[2]!.setValue(true)
    expect(wrapper.emitted('toggle')).toEqual([['3']])
    await button(wrapper, 'Untick all')!.trigger('click')
    expect(wrapper.emitted('untickAll')).toHaveLength(1)
    await button(wrapper, 'Add 2 repositories')!.trigger('click')
    expect(wrapper.emitted('add')).toHaveLength(1)

    await wrapper.setProps({ search: searchOf({ ticked: new Set() }) })
    expect(button(wrapper, 'Add repositories')!.attributes('disabled')).toBeDefined()
    await button(wrapper, 'Tick all')!.trigger('click')
    expect(wrapper.emitted('tickAll')).toHaveLength(1)
  })

  it('offers nothing to tick when all that was found is in the list', () => {
    const wrapper = mountDialog({ found: [FOUND[1]!], ticked: new Set() })
    expect(button(wrapper, 'Tick all')).toBeUndefined()
  })

  it('can be stopped, or added from, while it looks; stopping keeps the focus in the dialog', async () => {
    const wrapper = mountDialog({ state: 'looking' })
    expect(summary(wrapper)).toBe('Looking… 4 found')
    expect(button(wrapper, 'Add 2 repositories')!.attributes('disabled')).toBeUndefined()
    const stop = button(wrapper, 'Stop looking')!
    stop.element.focus()
    await stop.trigger('click')
    expect(wrapper.emitted('stop')).toHaveLength(1)
    await wrapper.setProps({ search: searchOf({ state: 'stopped' }) })
    await nextTick()
    expect(button(wrapper, 'Stop looking')).toBeUndefined()
    expect(document.activeElement).toBe(button(wrapper, 'Cancel')!.element)
    wrapper.unmount()
  })

  it('leaves the focus where it is when the search ends by itself', async () => {
    const wrapper = mountDialog({ state: 'looking' })
    const box = wrapper.findAll('input')[0]!.element
    box.focus()
    await wrapper.setProps({ search: searchOf() })
    await nextTick()
    expect(document.activeElement).toBe(box)
    wrapper.unmount()
  })

  it.each([
    ['looking', 'Repositories appear here as they are found.'],
    ['stopped', 'None were found before the search stopped.'],
    ['finished', 'There are no git repositories in this folder.'],
  ] as const)('says what an empty list means (%s)', (state, words) => {
    const wrapper = mountDialog({ found: [], ticked: new Set(), state })
    expect(wrapper.find('ul').exists()).toBe(false)
    expect(wrapper.text()).toContain(words)
  })

  it('gives only the reason for a folder that couldn’t be searched', () => {
    const wrapper = mountDialog({ found: [], ticked: new Set(), state: 'stopped', error: 'C:\\dev can’t be read' })
    expect(wrapper.get('[role="alert"]').text()).toBe('C:\\dev can’t be read')
    expect(summary(wrapper)).toBe('')
    expect(wrapper.text()).not.toContain('None were found')
  })

  it('closes on Cancel and Esc, but not while it adds, when the browser’s own close is undone too', async () => {
    const wrapper = mountDialog()
    await button(wrapper, 'Cancel')!.trigger('click')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('close')).toHaveLength(2)

    await wrapper.setProps({ search: searchOf({ adding: true }), busy: true })
    expect(button(wrapper, 'Adding…')!.attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Cancel')!.attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('input').every(({ element }) => element.disabled)).toBe(true)
    const dialog = wrapper.get('dialog')
    await dialog.trigger('cancel')
    expect(wrapper.emitted('close')).toHaveLength(2)
    dialog.element.close()
    await dialog.trigger('close')
    expect(dialog.element.open).toBe(true)
  })

  it('can’t add while another operation runs', () => {
    expect(button(mountDialog({}, true), 'Add 2 repositories')!.attributes('disabled')).toBeDefined()
  })
})
