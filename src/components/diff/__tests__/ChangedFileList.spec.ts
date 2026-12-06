import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { FileChange, WorkingTreeChange } from '@/types/git'
import { UNMEASURED_ROWS } from '@/lib/rowWindow'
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
    const parts = (row: ReturnType<typeof rows>[number]) =>
      row.findAll('span').filter((part) => part.element.children.length === 0).map((part) => part.text())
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

  it('centres the name of a file at the top of the repository, which has no folder line under it', () => {
    const wrapper = mountList(0, { files: [{ path: 'pom.xml', status: 'M' }, ...FILES] })
    expect(rows(wrapper)[0]!.classes()).toContain('items-center')
    expect(rows(wrapper)[0]!.findAll('.font-mono.text-gm-faint')).toHaveLength(0)
    expect(rows(wrapper)[1]!.classes()).toContain('items-start')
    wrapper.unmount()
  })

  describe('with thousands of files', () => {
    const MANY: FileChange[] = Array.from({ length: 3000 }, (_, i) => ({ path: `gen/File${i}.ts`, status: 'A' }))

    it('counts them all, with thousands grouped', () => {
      const wrapper = mountList(0, { files: MANY })
      expect(wrapper.get('h3').text()).toBe('3,000 files changed')
      wrapper.unmount()
    })

    it('draws only the first rows where nothing can be measured, and the selected one', () => {
      const wrapper = mountList(2500, { files: MANY })
      const drawn = rows(wrapper).map((row) => row.attributes('data-list-row'))
      expect(drawn).toHaveLength(UNMEASURED_ROWS + 1)
      expect(drawn.at(-1)).toBe('2500')
      wrapper.unmount()
    })

    it('says where each row drawn is in the whole list, for a screen reader', () => {
      const wrapper = mountList(2500, { files: MANY })
      const last = rows(wrapper).at(-1)!
      expect(last.attributes('aria-setsize')).toBe('3000')
      expect(last.attributes('aria-posinset')).toBe('2501')
      expect(last.attributes('aria-selected')).toBe('true')
      expect(last.text()).toContain('File2500.ts')
      wrapper.unmount()
    })

    it('places each row at its own place in a list as tall as all of them', () => {
      const wrapper = mountList(2500, { files: MANY })
      expect(wrapper.get('[role="listbox"]').attributes('style')).toContain(`height: ${3000 * 44 - 2}px`)
      expect(rows(wrapper).at(-1)!.attributes('style')).toContain(`top: ${2500 * 44}px`)
      wrapper.unmount()
    })

    it('goes to the last file with End, though it isn’t drawn', async () => {
      const wrapper = mountList(0, { files: MANY })
      rows(wrapper)[0]!.element.focus()
      await rows(wrapper)[0]!.trigger('keydown', { key: 'End' })
      expect(wrapper.emitted('move')).toEqual([[2999]])
      wrapper.unmount()
    })
  })

  describe('showing uncommitted changes', () => {
    const plain = { kind: 'file', untracked: false, staged: 'none', conflicted: false } as const
    const CHANGES: WorkingTreeChange[] = [
      { ...plain, path: 'src/cart/CartDrawer.tsx', status: 'M', staged: 'part' },
      { ...plain, path: 'README.md', status: 'M', staged: 'all' },
      { ...plain, path: 'src/merge.ts', status: 'M', conflicted: true },
      { ...plain, path: 'docs/checkout/', status: 'A', kind: 'folder', untracked: true },
      { ...plain, path: '.env.example', status: 'A', untracked: true },
      { ...plain, path: 'vendor/tokens', status: 'M', kind: 'submodule' },
    ]

    it('marks each change under its name: staged, partly staged, a conflict, untracked or a submodule', () => {
      const wrapper = mountList(0, { files: CHANGES })
      const marks = rows(wrapper).map((row) => row.findAll('[data-testid="change-mark"]').map((mark) => mark.text()))
      expect(marks).toEqual([['partly staged'], ['staged'], ['conflict'], ['untracked'], ['untracked'], ['submodule']])
      wrapper.unmount()
    })

    it('shows git’s ? for an untracked path, and names a folder with its slash', () => {
      const wrapper = mountList(0, { files: CHANGES })
      const [, , , folder, file] = rows(wrapper)
      expect(folder!.text()).toMatch(/^\?\s*checkout\/\s*docs\/\s*untracked$/)
      expect(file!.text()).toMatch(/^\?\s*\.env\.example\s*untracked$/)
      wrapper.unmount()
    })

    it('gives a file at the top of the repository a second line for its marks, and none without', () => {
      const wrapper = mountList(0, { files: [CHANGES[1]!, { path: 'NOTES.md', status: 'M' }] })
      const [staged, commitFile] = rows(wrapper)
      expect(staged!.classes()).toContain('items-start')
      expect(commitFile!.classes()).toContain('items-center')
      wrapper.unmount()
    })
  })
})
