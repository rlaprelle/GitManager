import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { StashReturnState } from '@/composables/stashReturnFlow'
import type { StashPreview } from '@/types/git'
import StashReturnDialog from '../StashReturnDialog.vue'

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

const preview = (more: Partial<StashPreview> = {}): StashPreview => ({
  onto: 'd'.repeat(40),
  conflicts: [],
  unresolvable: [],
  unsurePlaces: [],
  blockedBy: { changed: [], untracked: [] },
  ...more,
})
const state = (more: Partial<StashReturnState> = {}): StashReturnState => ({
  stash: { index: 2, hash: 'c'.repeat(40), message: 'Cart cleanup' },
  pop: true,
  preview: preview({ conflicts: ['src/cart.ts', 'README.md'] }),
  waiting: null,
  problem: null,
  ...more,
})
const MOVED = preview({ unsurePlaces: [{ path: 'utils/money.ts', goesTo: 'lib/money.ts' }] })

const open = (props: { state: StashReturnState | null; running?: boolean }) => mount(StashReturnDialog, { props: { running: false, ...props } })
const buttons = (wrapper: ReturnType<typeof open>) => wrapper.findAll('button').map((button) => button.text())

describe('StashReturnDialog', () => {
  it('names the stash and the files that conflict, and offers to resolve them', async () => {
    const wrapper = open({ state: state() })
    expect(wrapper.get('h2').text()).toBe('Pop stash@{2}?')
    expect(wrapper.text()).toContain('Cart cleanup')
    expect(wrapper.get('[data-testid="stash-conflicts"]').text()).toBe(
      'Conflicts in 2 files: src/cart.ts, README.md. You’ll choose what to keep before anything changes on disk.',
    )
    expect(wrapper.find('[data-testid="stash-places"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="stash-outcome"]').text()).toBe('The changes come back uncommitted, and the stash is then removed.')
    expect(buttons(wrapper)).toEqual(['Cancel', 'Resolve conflicts…'])
    expect(wrapper.get('[autofocus]').text()).toBe('Cancel')

    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('start')).toEqual([[]])
    await wrapper.get('[autofocus]').trigger('click')
    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('says where files will go when that is the only question, with nothing to resolve', () => {
    const wrapper = open({ state: state({ preview: MOVED }) })
    expect(wrapper.get('[data-testid="stash-places"]').text()).toBe('utils/ was moved to lib/, so utils/money.ts will go in lib/ too.')
    expect(wrapper.find('[data-testid="stash-conflicts"]').exists()).toBe(false)
    expect(buttons(wrapper)).toEqual(['Cancel', 'Pop stash'])
  })

  it('says both when some files conflict and others go elsewhere', () => {
    const wrapper = open({ state: state({ preview: { ...MOVED, conflicts: ['README.md'] } }) })
    expect(wrapper.get('[data-testid="stash-conflicts"]').text()).toContain('Conflicts in 1 file: README.md.')
    expect(wrapper.get('[data-testid="stash-places"]').text()).toContain('utils/money.ts will go in lib/')
  })

  it('says that applying keeps the stash', () => {
    const wrapper = open({ state: state({ pop: false, preview: MOVED }) })
    expect(wrapper.get('h2').text()).toBe('Apply stash@{2}?')
    expect(wrapper.get('[data-testid="stash-outcome"]').text()).toBe('The changes come back uncommitted, and the stash is kept.')
    expect(buttons(wrapper)).toEqual(['Cancel', 'Apply stash'])
  })

  it.each<[string, Partial<StashReturnState>]>([
    ['Opening…', {}],
    ['Popping…', { preview: MOVED }],
    ['Applying…', { preview: MOVED, pop: false }],
  ])('says %s while it runs, and takes no other answer', (label, more) => {
    const wrapper = open({ state: state(more), running: true })
    expect(buttons(wrapper)).toEqual(['Cancel', label])
    expect(wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
  })

  it('says whose choices are saved and waiting, only when resolving would replace them', () => {
    const note = (more: Partial<StashReturnState>) => {
      const found = open({ state: state(more) }).find('[data-testid="merge-waiting"]')
      return found.exists() ? found.text() : null
    }
    expect(note({ waiting: { kind: 'stash', message: 'Older' } })).toBe('Your choices for the stash “Older” are saved and waiting.')
    expect(note({ waiting: { kind: 'merge', branch: 'topic', into: 'main' } })).toBe('Your merge of topic into main is saved and waiting.')
    expect(note({ waiting: { kind: 'stash', message: 'Older' }, preview: MOVED })).toBeNull()
    expect(note({})).toBeNull()
  })

  it('shows why it couldn’t be brought back', () => {
    expect(open({ state: state({ problem: 'disk full' }) }).get('[role="alert"]').text()).toBe('disk full')
  })

  it('closes on Escape, opens again when the browser closes it by itself, and stays closed once nothing is asked', async () => {
    const wrapper = open({ state: null })
    const dialog = wrapper.get('dialog').element as HTMLDialogElement
    expect(dialog.open).toBe(false)
    await wrapper.setProps({ state: state() })
    expect(dialog.open).toBe(true)
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('close')).toEqual([[]])

    dialog.close()
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(true)

    await wrapper.setProps({ state: null })
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(false)
  })
})
