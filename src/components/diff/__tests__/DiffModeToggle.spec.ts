import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { DiffMode } from '@/composables/useGitManager'
import DiffModeToggle from '../DiffModeToggle.vue'

function mountToggle(mode: DiffMode, gitDisabled = false) {
  return mount(DiffModeToggle, { props: { mode, gitDisabled } })
}

const button = (wrapper: ReturnType<typeof mountToggle>, text: string) => wrapper.findAll('button').find((b) => b.text() === text)!

describe('DiffModeToggle', () => {
  it('shows which of the two views is on', () => {
    const wrapper = mountToggle('git')
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Diff view')
    expect(button(wrapper, 'Git diff').attributes('aria-pressed')).toBe('true')
    expect(button(wrapper, 'Simple diff').attributes('aria-pressed')).toBe('false')
  })

  it('asks for the view that was clicked', async () => {
    const wrapper = mountToggle('simple')
    await button(wrapper, 'Git diff').trigger('click')
    await button(wrapper, 'Simple diff').trigger('click')
    expect(wrapper.emitted('change')).toEqual([['git'], ['simple']])
  })

  it('can’t be switched to the git diff where there is none (two separate files)', async () => {
    const wrapper = mountToggle('simple', true)
    expect(button(wrapper, 'Git diff').attributes('disabled')).toBeDefined()
    await button(wrapper, 'Git diff').trigger('click')
    expect(wrapper.emitted('change')).toBeUndefined()
  })
})
