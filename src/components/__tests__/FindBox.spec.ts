import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import FindBox from '../FindBox.vue'

function mountBox(text = '', noMatch = '') {
  return mount(FindBox, {
    props: { text, label: 'Find a branch', hint: 'Ctrl B', noMatch },
    attachTo: document.body,
  })
}

describe('FindBox', () => {
  it('is a text box named for what it finds', () => {
    const input = mountBox().get('input')
    expect(input.attributes('aria-label')).toBe('Find a branch')
    expect(input.attributes('placeholder')).toBe('Find a branch')
  })

  it('says what is typed', async () => {
    const wrapper = mountBox()
    await wrapper.get('input').setValue('stock')
    expect(wrapper.emitted('find')).toEqual([['stock']])
  })

  it('passes on Enter and Down, which the page then ignores', async () => {
    const wrapper = mountBox('stock')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true })
    wrapper.get('input').element.dispatchEvent(enter)
    wrapper.get('input').element.dispatchEvent(down)
    expect(wrapper.emitted('enter')).toHaveLength(1)
    expect(wrapper.emitted('down')).toHaveLength(1)
    expect([enter.defaultPrevented, down.defaultPrevented]).toEqual([true, true])
  })

  it('leaves every other key to the box, as typing', () => {
    const wrapper = mountBox('stock')
    const key = new KeyboardEvent('keydown', { key: 'a', cancelable: true })
    wrapper.get('input').element.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
    expect(wrapper.emitted()).not.toHaveProperty('enter')
  })

  it('ignores a key that only ends the composing of a character', async () => {
    const wrapper = mountBox('stock')
    await wrapper.get('input').trigger('keydown', { key: 'Enter', isComposing: true })
    await wrapper.get('input').trigger('keydown', { key: 'Escape', isComposing: true })
    expect(wrapper.emitted()).not.toHaveProperty('enter')
    expect(wrapper.emitted()).not.toHaveProperty('find')
    expect(wrapper.emitted()).not.toHaveProperty('close')
  })

  it('clears the text on Esc, and closes on Esc when there is none', async () => {
    const withText = mountBox('stock')
    await withText.get('input').trigger('keydown', { key: 'Escape' })
    expect(withText.emitted('find')).toEqual([['']])
    expect(withText.emitted()).not.toHaveProperty('close')

    const empty = mountBox()
    await empty.get('input').trigger('keydown', { key: 'Escape' })
    expect(empty.emitted('close')).toHaveLength(1)
    expect(empty.emitted()).not.toHaveProperty('find')
  })

  it('keeps an Esc it handled from the list around it', async () => {
    let heard = 0
    const wrapper = mountBox('stock')
    wrapper.element.parentElement!.addEventListener('keydown', () => heard++)
    await wrapper.get('input').trigger('keydown', { key: 'Escape' })
    expect(heard).toBe(0)
  })

  it('shows the shortcut while empty, and a button that clears the text once something is typed', async () => {
    const empty = mountBox()
    expect(empty.get('kbd').text()).toBe('Ctrl B')
    expect(empty.find('button').exists()).toBe(false)

    const typed = mountBox('stock')
    expect(typed.find('kbd').exists()).toBe(false)
    await typed.get('button[aria-label="Clear the text"]').trigger('click')
    expect(typed.emitted('find')).toEqual([['']])
    expect(document.activeElement).toBe(typed.get('input').element)
  })

  it('clears the text on Esc on its clear button, keeping the keyboard in the box', async () => {
    const wrapper = mountBox('stock')
    await wrapper.get('button[aria-label="Clear the text"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('find')).toEqual([['']])
    expect(wrapper.emitted()).not.toHaveProperty('close')
    expect(document.activeElement).toBe(wrapper.get('input').element)
  })

  it('says when nothing matches', () => {
    expect(mountBox('zzz', 'No branches match “zzz”').get('[role="status"]').text()).toBe('No branches match “zzz”')
    expect(mountBox().get('[role="status"]').text()).toBe('')
  })

  it('puts the keyboard in the box with the text selected', () => {
    const wrapper = mountBox('stock')
    ;(wrapper.vm as unknown as { focus(): void }).focus()
    const input = wrapper.get('input').element as HTMLInputElement
    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5])
  })
})
