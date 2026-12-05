import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { LONG_LINE_CHARS } from '@/lib/largeDiff'
import DiffLineText from '../DiffLineText.vue'

const LONG = 'a'.repeat(LONG_LINE_CHARS) + 'b'.repeat(500)

describe('DiffLineText', () => {
  it('shows a line of ordinary length whole, with nothing beside it', () => {
    const wrapper = mount(DiffLineText, { props: { text: 'const x = 1' } })
    expect(wrapper.text()).toBe('const x = 1')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('cuts a very long line short, and offers to show all of it', () => {
    const wrapper = mount(DiffLineText, { props: { text: LONG } })
    expect(wrapper.get('[data-testid="line-text"]').text()).toBe('a'.repeat(LONG_LINE_CHARS))
    expect(wrapper.get('button').text()).toBe('Show all 2,500 characters')
  })

  it('shows the whole line when asked', async () => {
    const wrapper = mount(DiffLineText, { props: { text: LONG } })
    await wrapper.get('button').trigger('click')
    expect(wrapper.get('[data-testid="line-text"]').text()).toBe(LONG)
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('cuts the next line short again, when the row shows another', async () => {
    const wrapper = mount(DiffLineText, { props: { text: LONG } })
    await wrapper.get('button').trigger('click')
    await wrapper.setProps({ text: 'c'.repeat(LONG_LINE_CHARS + 1) })
    expect(wrapper.get('[data-testid="line-text"]').text()).toBe('c'.repeat(LONG_LINE_CHARS))
    expect(wrapper.get('button').text()).toBe('Show all 2,001 characters')
  })
})
