import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { StashEntry } from '@/types/git'
import StashList from '../StashList.vue'

const NOW = new Date('2026-04-12T12:00:00Z')
const STASHES: StashEntry[] = [
  { index: 0, hash: 'aaaa1111', message: 'WIP cart discount', branch: 'develop', date: '2026-04-12T11:30:00Z' },
  { index: 1, hash: 'bbbb2222', message: 'Detached experiment', branch: null, date: '2026-04-10T12:00:00Z' },
]

describe('StashList', () => {
  it('stays hidden when there are no stashes', () => {
    const wrapper = mount(StashList, { props: { stashes: [], selectedHash: null, now: NOW } })
    expect(wrapper.find('section').exists()).toBe(false)
  })

  it('lists each stash with message, branch or detached HEAD, and age, and emits select on click', async () => {
    const wrapper = mount(StashList, {
      props: { stashes: STASHES, selectedHash: 'aaaa1111', now: NOW, canCreateStash: true },
    })
    expect(wrapper.text()).toContain('Stashes · 2')
    const rows = wrapper.findAll('[data-testid="stash-row"]')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.text()).toContain('WIP cart discount')
    expect(rows[0]!.text()).toContain('develop')
    expect(rows[0]!.text()).toContain('30 min ago')
    expect(rows[0]!.attributes('aria-selected')).toBe('true')
    expect(rows[1]!.text()).toContain('Detached experiment')
    expect(rows[1]!.text()).toContain('detached HEAD')
    expect(rows[1]!.attributes('aria-selected')).toBe('false')

    await rows[1]!.trigger('click')
    expect(wrapper.emitted('select')).toEqual([[1]])

    await wrapper.get('button[aria-label="Stash changes…"]').trigger('click')
    expect(wrapper.emitted('createStash')).toEqual([[]])
  })

  it('moves selection with arrow keys and selects on Enter', async () => {
    const wrapper = mount(StashList, {
      props: { stashes: STASHES, selectedHash: 'aaaa1111', now: NOW },
      attachTo: document.body,
    })
    try {
      const rows = wrapper.findAll('[data-testid="stash-row"]')
      ;(rows[0]!.element as HTMLElement).focus()
      await rows[0]!.trigger('keydown', { key: 'ArrowDown' })
      expect(wrapper.emitted('move')).toEqual([[1]])
      await rows[0]!.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('select')).toEqual([[0]])
    } finally {
      wrapper.unmount()
    }
  })
})
