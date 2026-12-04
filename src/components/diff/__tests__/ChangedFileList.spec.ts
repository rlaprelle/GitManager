import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { FileChange } from '@/types/git'
import ChangedFileList from '../ChangedFileList.vue'

const FILES: FileChange[] = [
  { path: 'src/main/java/Stock.java', status: 'M' },
  { path: 'src/main/resources/application.yml', status: 'A' },
  { path: 'docs/guide.md', status: 'R', oldPath: 'GUIDE.md' },
  { path: 'legacy/Old.java', status: 'D' },
]

function mountList(selectedIndex = 0, more: { files?: FileChange[]; loading?: boolean } = {}) {
  return mount(ChangedFileList, {
    attachTo: document.body,
    props: { files: more.files ?? FILES, loading: more.loading ?? false, selectedIndex },
  })
}

const rows = (wrapper: ReturnType<typeof mountList>) => wrapper.findAll<HTMLElement>('[role="option"]')

describe('ChangedFileList', () => {
  it('counts the files and shows each with its status, name and folder', () => {
    const wrapper = mountList()
    expect(wrapper.get('h3').text()).toBe('4 files changed')
    const parts = (row: ReturnType<typeof rows>[number]) => row.findAll('span > span, :scope > span:first-child').map((part) => part.text())
    expect(rows(wrapper).map(parts)).toEqual([
      ['M', 'Stock.java', 'src/main/java/'],
      ['A', 'application.yml', 'src/main/resources/'],
      ['R', 'guide.md', 'renamed from GUIDE.md'],
      ['D', 'Old.java', 'legacy/'],
    ])
    wrapper.unmount()
  })

  it('says it is loading instead of a count, with no list to be empty', () => {
    const wrapper = mountList(0, { files: [], loading: true })
    expect(wrapper.text()).toBe('Loading files…')
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('is a listbox of options with one selected, and no buttons', () => {
    const wrapper = mountList(2)
    expect(wrapper.get('[role="listbox"]').attributes('aria-label')).toBe('Changed files')
    expect(rows(wrapper).map((row) => row.attributes('aria-selected'))).toEqual(['false', 'false', 'true', 'false'])
    expect(wrapper.findAll('button')).toHaveLength(0)
    wrapper.unmount()
  })

  it('is one Tab stop: the selected file', () => {
    const wrapper = mountList(2)
    expect(rows(wrapper).map((row) => row.attributes('tabindex'))).toEqual(['-1', '-1', '0', '-1'])
    wrapper.unmount()
  })

  it('emits the file that was clicked', async () => {
    const wrapper = mountList()
    await rows(wrapper)[1]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[1]])
    expect(wrapper.emitted('move')).toBeUndefined()
    wrapper.unmount()
  })

  it('moves with the arrow keys, Home and End, taking the focus along and saying where to', async () => {
    const wrapper = mountList(1)
    rows(wrapper)[1]!.element.focus()
    await rows(wrapper)[1]!.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows(wrapper)[2]!.element)
    await wrapper.setProps({ selectedIndex: 2 })
    await rows(wrapper)[2]!.trigger('keydown', { key: 'Home' })
    await wrapper.setProps({ selectedIndex: 0 })
    await rows(wrapper)[0]!.trigger('keydown', { key: 'End' })
    await wrapper.setProps({ selectedIndex: 3 })
    await rows(wrapper)[3]!.trigger('keydown', { key: 'ArrowUp' })
    expect(wrapper.emitted('move')).toEqual([[2], [0], [3], [2]])
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })

  it('takes Enter on a file for a click on it', async () => {
    const wrapper = mountList(3)
    await rows(wrapper)[3]!.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')).toEqual([[3]])
    wrapper.unmount()
  })
})
