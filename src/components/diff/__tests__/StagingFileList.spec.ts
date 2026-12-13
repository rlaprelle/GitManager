import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { WorkingTreeChange } from '@/types/git'
import { OVERSCAN_ROWS, UNMEASURED_ROWS } from '@/lib/rowWindow'
import { stagingRows } from '@/lib/staging'
import StagingFileList from '../StagingFileList.vue'

const file = { kind: 'file', untracked: false, conflicted: false } as const

const CHANGES: WorkingTreeChange[] = [
  { ...file, path: 'src/cart/CartDrawer.tsx', status: 'M', staged: 'part', stagedHalf: { status: 'M' }, unstagedHalf: { status: 'M' } },
  { ...file, path: 'src/cart/useCart.ts', status: 'R', oldPath: 'src/cart/cart.ts', staged: 'all', stagedHalf: { status: 'R', oldPath: 'src/cart/cart.ts' }, unstagedHalf: null },
  { ...file, path: 'README.md', status: 'M', staged: 'none', stagedHalf: null, unstagedHalf: { status: 'M' } },
  { ...file, path: '.env.example', status: 'A', untracked: true, staged: 'none', stagedHalf: null, unstagedHalf: { status: 'A' } },
]
const ROWS = stagingRows(CHANGES)

function mountList(selectedIndex = 0, more: { rows?: typeof ROWS; loading?: boolean; busy?: boolean } = {}) {
  return mount(StagingFileList, {
    attachTo: document.body,
    props: { rows: more.rows ?? ROWS, loading: more.loading ?? false, selectedIndex, busy: more.busy ?? false, canStage: true },
  })
}

type Wrapper = ReturnType<typeof mountList>
const listbox = (wrapper: Wrapper, name: string) => wrapper.get(`[role="listbox"][aria-label="${name}"]`)
const options = (wrapper: Wrapper, name: string) => listbox(wrapper, name).findAll<HTMLElement>('[role="option"]')
/** A row's status letter and name: the first two parts of its label. */
const names = (wrapper: Wrapper, name: string) =>
  options(wrapper, name).map((option) => {
    const [letter, column] = option.findAll(':scope > span')
    return `${letter!.text()} ${column!.get('span').text()}`
  })
const allOptions = (wrapper: Wrapper) => wrapper.findAll<HTMLElement>('[role="option"]')

describe('StagingFileList', () => {
  it('lists the staged files and the rest in two groups, each headed by its count, a partly staged file in both', () => {
    const wrapper = mountList()
    expect(wrapper.findAll('h3').map((heading) => heading.text())).toEqual(['Staged · 2', 'Not staged · 3'])
    expect(names(wrapper, 'Staged files')).toEqual(['M CartDrawer.tsx', 'R useCart.ts'])
    expect(names(wrapper, 'Files not staged')).toEqual(['M CartDrawer.tsx', 'M README.md', '? .env.example'])
    expect(options(wrapper, 'Files not staged').map((option) => option.attributes('aria-posinset'))).toEqual(['1', '2', '3'])
    expect(options(wrapper, 'Files not staged')[0]!.attributes('aria-setsize')).toBe('3')
    wrapper.unmount()
  })

  it('selects one row of the two, which is the one Tab stop', () => {
    const wrapper = mountList(3)
    const selected = allOptions(wrapper).filter((option) => option.attributes('aria-selected') === 'true')
    expect(selected.map((option) => option.text())).toEqual([expect.stringContaining('README.md')])
    expect(allOptions(wrapper).map((option) => option.attributes('tabindex'))).toEqual(['-1', '-1', '-1', '0', '-1'])
    wrapper.unmount()
  })

  it('selects a clicked file, and moves through both groups as one list with the arrow keys', async () => {
    const wrapper = mountList(1)
    await allOptions(wrapper)[4]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[4]])
    allOptions(wrapper)[1]!.element.focus()
    await allOptions(wrapper)[1]!.trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('move')).toEqual([[2]])
    wrapper.unmount()
  })

  it('moves a file to the other group with Enter, Space or its row’s button, which doesn’t select it', async () => {
    const wrapper = mountList(2)
    allOptions(wrapper)[2]!.element.focus()
    await allOptions(wrapper)[2]!.trigger('keydown', { key: 'Enter' })
    await allOptions(wrapper)[2]!.trigger('keydown', { key: ' ' })
    await allOptions(wrapper)[0]!.get('[data-testid="stage-toggle"]').trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([[2], [2], [0]])
    expect(wrapper.emitted('select')).toBeUndefined()
    wrapper.unmount()
  })

  it('keeps the focus in the list when the focused row moves to the other group: on the row selected then', async () => {
    const wrapper = mountList(2)
    allOptions(wrapper)[2]!.element.focus()
    await allOptions(wrapper)[2]!.trigger('keydown', { key: 'Enter' })
    // The file is staged: it is drawn in Staged now, and the row after it in Not staged is selected.
    const moved = stagingRows(CHANGES.map((change, i) => (i === 0 ? { ...change, staged: 'all', unstagedHalf: null } : change)))
    await wrapper.setProps({ rows: moved, selectedIndex: 2 })
    expect(document.activeElement).toBe(allOptions(wrapper)[2]!.element)
    expect(allOptions(wrapper)[2]!.text()).toContain('README.md')
    wrapper.unmount()
  })

  it('follows the selection when it arrives after the rows, until the user acts again or leaves the list', async () => {
    const outside = document.createElement('button')
    document.body.append(outside)
    const wrapper = mountList(2)
    allOptions(wrapper)[2]!.element.focus()
    await allOptions(wrapper)[2]!.trigger('keydown', { key: 'Enter' })
    const moved = stagingRows(CHANGES.map((change, i) => (i === 0 ? { ...change, staged: 'all', unstagedHalf: null } : change)))
    await wrapper.setProps({ rows: moved })
    await wrapper.setProps({ selectedIndex: 3 })
    expect(document.activeElement).toBe(allOptions(wrapper)[3]!.element)

    // A click in the list is the user acting: a selection made by anything else no longer moves the focus.
    await allOptions(wrapper)[3]!.trigger('pointerdown')
    await wrapper.setProps({ selectedIndex: 1 })
    expect(document.activeElement).toBe(allOptions(wrapper)[3]!.element)

    // Nor once the focus has left the list.
    allOptions(wrapper)[1]!.element.focus()
    await allOptions(wrapper)[1]!.trigger('keydown', { key: 'Enter' })
    outside.focus()
    await wrapper.get('[role="listbox"]').trigger('focusout', { relatedTarget: outside })
    await wrapper.setProps({ selectedIndex: 2 })
    expect(document.activeElement).toBe(outside)
    // Moving inside the list (no relatedTarget, or one in it) isn't leaving it.
    await wrapper.get('[role="listbox"]').trigger('focusout', { relatedTarget: null })
    wrapper.unmount()
    outside.remove()
  })

  it('leaves the focus alone when it wasn’t in the list, and when the rows change by themselves', async () => {
    const wrapper = mountList(2)
    await allOptions(wrapper)[0]!.get('[data-testid="stage-toggle"]').trigger('click')
    await wrapper.setProps({ rows: stagingRows(CHANGES.slice(1)), selectedIndex: 1 })
    expect(document.activeElement).toBe(document.body)
    await wrapper.setProps({ rows: stagingRows(CHANGES), selectedIndex: 3 })
    expect(document.activeElement).toBe(document.body)
    wrapper.unmount()
  })

  it('shows a row’s button on the selected row (and on hover), saying where it moves the file', () => {
    const wrapper = mountList(0)
    const buttons = allOptions(wrapper).map((option) => option.get('[data-testid="stage-toggle"]'))
    expect(buttons.map((button) => button.attributes('title'))).toEqual(['Unstage', 'Unstage', 'Stage', 'Stage', 'Stage'])
    expect(buttons.map((button) => button.classes('hidden'))).toEqual([false, true, true, true, true])
    expect(buttons[1]!.classes()).toContain('group-hover:flex')
    // An option holds nothing the focus can reach: the keys have Enter and Space.
    expect(buttons.every((button) => button.attributes('tabindex') === '-1' && button.attributes('aria-hidden') === 'true')).toBe(true)
    wrapper.unmount()
  })

  it('stages or unstages a whole group from its heading', async () => {
    const wrapper = mountList()
    const [unstageAll, stageAll] = wrapper.findAll('button').filter((button) => button.text().endsWith('all'))
    expect([unstageAll!.text(), stageAll!.text()]).toEqual(['Unstage all', 'Stage all'])
    await unstageAll!.trigger('click')
    await stageAll!.trigger('click')
    expect(wrapper.emitted('unstageAll')).toEqual([[]])
    expect(wrapper.emitted('stageAll')).toEqual([[]])
    wrapper.unmount()
  })

  it('disables every button while an operation runs', () => {
    const wrapper = mountList(0, { busy: true })
    expect(wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    wrapper.unmount()
  })

  it('says so when a group is empty, with nothing to stage or unstage all of', () => {
    const unstaged = stagingRows(CHANGES.slice(2))
    const wrapper = mountList(0, { rows: unstaged })
    expect(wrapper.text()).toContain('Nothing staged yet')
    expect(wrapper.find('[aria-label="Staged files"]').exists()).toBe(false)
    expect(wrapper.findAll('button').filter((button) => button.text() === 'Unstage all')).toEqual([])
    wrapper.unmount()
    const staged = mountList(0, { rows: stagingRows([CHANGES[1]!]) })
    expect(staged.text()).toContain('Nothing else changed')
    staged.unmount()
  })

  it('offers no button, and no Stage all, for what can’t be staged here: changes inside a submodule, a conflicted file', () => {
    const inside: WorkingTreeChange = {
      ...file,
      path: 'libs/core',
      kind: 'submodule',
      status: 'M',
      staged: 'none',
      stagedHalf: null,
      unstagedHalf: { status: 'M', insideSubmodule: true },
    }
    const clash: WorkingTreeChange = { ...file, path: 'clash.txt', status: 'M', conflicted: true, staged: 'none', stagedHalf: null, unstagedHalf: { status: 'M' } }
    const wrapper = mountList(0, { rows: stagingRows([inside, clash]) })
    const [submodule, conflicted] = allOptions(wrapper)
    expect(submodule!.find('[data-testid="stage-toggle"]').exists()).toBe(false)
    // A conflicted file is staged on its own, once it is resolved: its button stays.
    expect(conflicted!.find('[data-testid="stage-toggle"]').exists()).toBe(true)
    expect(wrapper.findAll('button').map((button) => button.text())).not.toContain('Stage all')
    wrapper.unmount()
  })

  it('only shows the groups where the host offers no staging', async () => {
    const wrapper = mount(StagingFileList, { attachTo: document.body, props: { rows: ROWS, loading: false, selectedIndex: 0, busy: false, canStage: false } })
    expect(wrapper.findAll('button')).toEqual([])
    allOptions(wrapper)[0]!.element.focus()
    await allOptions(wrapper)[0]!.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('toggle')).toBeUndefined()
    expect(wrapper.get('[role="listbox"]').attributes('aria-describedby')).toBeUndefined()
    wrapper.unmount()
  })

  it('says it is loading instead of the groups', () => {
    const wrapper = mountList(0, { rows: [], loading: true })
    expect(wrapper.text()).toBe('Loading files…')
    wrapper.unmount()
  })

  it('draws only some of a long group’s rows, and the selected one wherever it is', async () => {
    const many: WorkingTreeChange[] = Array.from({ length: 300 }, (_, i) => ({
      ...file,
      path: `f${i}.txt`,
      status: 'M',
      staged: i < 150 ? 'all' : 'none',
      stagedHalf: i < 150 ? { status: 'M' } : null,
      unstagedHalf: i < 150 ? null : { status: 'M' },
    }))
    const wrapper = mountList(299, { rows: stagingRows(many) })
    expect(options(wrapper, 'Staged files')).toHaveLength(UNMEASURED_ROWS)
    const unstaged = options(wrapper, 'Files not staged')
    expect(unstaged).toHaveLength(UNMEASURED_ROWS + 1)
    expect(unstaged.at(-1)!.attributes()).toMatchObject({ 'data-list-row': '299', 'aria-posinset': '150', 'aria-selected': 'true' })
    expect(unstaged.at(-1)!.attributes('style')).toContain(`top: ${149 * 44}px`)

    // Scrolled down past Staged, the rows drawn are Not staged's in sight.
    const scroller = wrapper.element as HTMLElement
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 440 })
    Object.defineProperty(listbox(wrapper, 'Files not staged').element, 'offsetTop', { configurable: true, value: 150 * 44 + 60 })
    scroller.scrollTop = 150 * 44 + 60 + 100 * 44
    await wrapper.trigger('scroll')
    const local = options(wrapper, 'Files not staged').map((option) => Number(option.attributes('aria-posinset')) - 1)
    expect(local[0]).toBe(100 - OVERSCAN_ROWS)
    wrapper.unmount()
  })

  it('shows Stash… and Discard all independently according to host capability', async () => {
    const discardOnly = mount(StagingFileList, {
      props: { rows: ROWS, loading: false, selectedIndex: 0, busy: false, canStage: true, canDiscard: true, canStash: false },
    })
    expect(discardOnly.find('[data-testid="stash-button"]').exists()).toBe(false)
    expect(discardOnly.find('[data-testid="discard-all"]').exists()).toBe(true)
    await discardOnly.get('[data-testid="discard-all"]').trigger('click')
    expect(discardOnly.emitted('discardAll')).toEqual([[]])

    const stashOnly = mount(StagingFileList, {
      props: { rows: ROWS, loading: false, selectedIndex: 0, busy: false, canStage: true, canDiscard: false, canStash: true },
    })
    expect(stashOnly.find('[data-testid="stash-button"]').exists()).toBe(true)
    expect(stashOnly.find('[data-testid="discard-all"]').exists()).toBe(false)
    await stashOnly.get('[data-testid="stash-button"]').trigger('click')
    expect(stashOnly.emitted('stash')).toEqual([[]])
  })
})
