import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { StashEntry } from '@/types/git'
import StashDetailsHeader from '../StashDetailsHeader.vue'

const NOW = new Date('2026-04-12T12:00:00Z')
const STASH: StashEntry = {
  index: 0,
  hash: 'aaaa1111',
  message: 'WIP header refactor',
  branch: 'feature/header',
  date: '2026-04-12T11:45:00Z',
}

describe('StashDetailsHeader', () => {
  it('shows the stash message, ref, branch, age, file count and emits apply, pop and drop', async () => {
    const wrapper = mount(StashDetailsHeader, {
      props: { stash: STASH, fileCount: 3, now: NOW, canStash: true, busy: false },
    })
    expect(wrapper.text()).toContain('WIP header refactor')
    expect(wrapper.text()).toContain('stash@{0}')
    expect(wrapper.text()).toContain('on feature/header')
    expect(wrapper.text()).toContain('15 min ago')
    expect(wrapper.text()).toContain('3 files')

    await wrapper.get('[data-testid="stash-apply"]').trigger('click')
    await wrapper.get('[data-testid="stash-pop"]').trigger('click')
    await wrapper.get('[data-testid="stash-drop"]').trigger('click')
    expect(wrapper.emitted('apply')).toEqual([[STASH]])
    expect(wrapper.emitted('pop')).toEqual([[STASH]])
    expect(wrapper.emitted('drop')).toEqual([[STASH]])
  })

  it('hides actions when the host does not offer stashing, and disables them while busy', () => {
    const readOnly = mount(StashDetailsHeader, {
      props: { stash: { ...STASH, branch: null }, fileCount: 1, now: NOW, canStash: false, busy: false },
    })
    expect(readOnly.text()).toContain('on detached HEAD')
    expect(readOnly.text()).toContain('1 file')
    expect(readOnly.find('[data-testid="stash-apply"]').exists()).toBe(false)

    const busy = mount(StashDetailsHeader, {
      props: { stash: STASH, fileCount: 1, now: NOW, canStash: true, busy: true },
    })
    expect(busy.get('[data-testid="stash-apply"]').attributes('disabled')).toBeDefined()
    expect(busy.get('[data-testid="stash-pop"]').attributes('disabled')).toBeDefined()
    expect(busy.get('[data-testid="stash-drop"]').attributes('disabled')).toBeDefined()
  })

  it('marks Pop as the main action, with no second border or background for the order of the styles to choose between', () => {
    const wrapper = mount(StashDetailsHeader, { props: { stash: STASH, fileCount: 1, now: NOW, canStash: true, busy: false } })
    const look = (testId: string) =>
      wrapper.get(`[data-testid="${testId}"]`).classes().filter((name) => /^(border|bg)-gm-/.test(name)).sort()
    expect(look('stash-pop')).toEqual(['bg-gm-selected', 'border-gm-accent/50'])
    expect(look('stash-apply')).toEqual(['bg-gm-raised', 'border-gm-line-strong'])
  })
})
