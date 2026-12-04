import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { LIST_ROW, useListKeys } from '../useListKeys'

/**
 * A list of `count` rows, the way a component uses the composable: the keydown on the element that holds
 * the rows, each row marked and given its tabindex. The second row holds a button, as a branch's row does.
 */
function mountList(count: number, selectedAtFirst = 0) {
  const selected = ref(selectedAtFirst)
  const moved: number[] = []
  const pressed: number[] = []
  const List = defineComponent({
    setup() {
      const keys = useListKeys({
        count: () => count,
        selected: () => selected.value,
        move: (index) => {
          moved.push(index)
          selected.value = index
        },
        press: (index) => pressed.push(index),
      })
      return () =>
        h(
          'div',
          { 'data-testid': 'list', onKeydown: keys.onKeydown },
          Array.from({ length: count }, (_, index) =>
            h('div', { [LIST_ROW]: '', tabindex: keys.tabindexOf(index), 'data-testid': `row-${index}` }, [
              `Row ${index}`,
              index === 1 ? h('button', { type: 'button' }, 'Inside') : null,
            ]),
          ),
        )
    },
  })
  const wrapper = mount(List, { attachTo: document.body })
  const row = (index: number) => wrapper.get<HTMLElement>(`[data-testid="row-${index}"]`)
  const tabStops = () => wrapper.findAll(`[${LIST_ROW}]`).filter((candidate) => candidate.attributes('tabindex') === '0')
  return { wrapper, selected, moved, pressed, row, tabStops }
}

describe('useListKeys', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('makes the list one Tab stop: the selected row, or the first when none is', async () => {
    const { selected, tabStops, wrapper } = mountList(4, 2)
    expect(tabStops().map((stop) => stop.text())).toEqual(['Row 2'])

    for (const none of [-1, 4]) {
      selected.value = none
      await wrapper.vm.$nextTick()
      expect(tabStops().map((stop) => stop.text()), String(none)).toEqual(['Row 0'])
    }
  })

  it('moves to the row a key names: it is selected and takes the focus', async () => {
    const { moved, row } = mountList(4)
    row(0).element.focus()
    await row(0).trigger('keydown', { key: 'ArrowDown' })
    expect(moved).toEqual([1])
    expect(document.activeElement).toBe(row(1).element)
    expect(row(1).attributes('tabindex')).toBe('0')

    await row(1).trigger('keydown', { key: 'End' })
    await row(3).trigger('keydown', { key: 'ArrowUp' })
    await row(2).trigger('keydown', { key: 'Home' })
    expect(moved).toEqual([1, 3, 2, 0])
    expect(document.activeElement).toBe(row(0).element)
  })

  it('keeps the key to itself, so the list doesn’t also scroll', async () => {
    const { row } = mountList(4)
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    row(0).element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  })

  it('shows the row it moves to, scrolling no further than that takes', async () => {
    const { row } = mountList(4)
    const scrollIntoView = vi.fn()
    row(1).element.scrollIntoView = scrollIntoView
    const focus = vi.spyOn(row(1).element, 'focus')
    await row(0).trigger('keydown', { key: 'ArrowDown' })
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('stays put at the end of the list without selecting the row again', async () => {
    const { moved, row } = mountList(3, 2)
    await row(2).trigger('keydown', { key: 'ArrowDown' })
    await row(2).trigger('keydown', { key: 'End' })
    expect(moved).toEqual([])
    expect(document.activeElement).toBe(row(2).element)
  })

  it('moves by a page with Page Down and Page Up: ten rows where the rows can’t be measured', async () => {
    const { moved, row } = mountList(30)
    await row(0).trigger('keydown', { key: 'PageDown' })
    await row(10).trigger('keydown', { key: 'PageDown' })
    await row(20).trigger('keydown', { key: 'PageUp' })
    expect(moved).toEqual([10, 20, 10])
  })

  it('measures a page from the element the rows scroll in, when it is told which', async () => {
    const moved: number[] = []
    const Scrolling = defineComponent({
      setup() {
        const keys = useListKeys({ count: () => 30, selected: () => 0, move: (index) => moved.push(index), press: () => {} })
        return { keys }
      },
      render() {
        return h('div', { ref: (element) => (this.keys.scroller.value = element as HTMLElement | null) }, [
          h(
            'div',
            { 'data-testid': 'list', onKeydown: this.keys.onKeydown },
            Array.from({ length: 30 }, () => h('div', { [LIST_ROW]: '', tabindex: -1 })),
          ),
        ])
      },
    })
    const wrapper = mount(Scrolling, { attachTo: document.body })
    const rows = wrapper.findAll(`[${LIST_ROW}]`)
    // jsdom lays nothing out: say what a browser would measure. Six rows fit, so a page is five.
    Object.defineProperty(wrapper.element, 'clientHeight', { value: 192 })
    Object.defineProperty(rows[0]!.element, 'offsetHeight', { value: 32 })
    await rows[0]!.trigger('keydown', { key: 'PageDown' })
    expect(moved).toEqual([5])
  })

  it('starts from the row that has the focus, wherever in the row the focus is', async () => {
    const { moved, row, wrapper } = mountList(4, 3)
    // Focus is on the button inside the second row, though the fourth is selected.
    await row(1).get('button').trigger('keydown', { key: 'ArrowDown' })
    expect(moved).toEqual([2])
    expect(document.activeElement).toBe(row(2).element)
    expect(wrapper.findAll('[tabindex="0"]')).toHaveLength(1)
  })

  it('starts from the selected row when the focus is on no row', async () => {
    const { moved, wrapper } = mountList(4, 2)
    await wrapper.get('[data-testid="list"]').trigger('keydown', { key: 'ArrowUp' })
    expect(moved).toEqual([1])
  })

  it('presses the row on Enter and Space, as a click would', async () => {
    const { pressed, moved, row } = mountList(4, 2)
    await row(2).trigger('keydown', { key: 'Enter' })
    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
    row(2).element.dispatchEvent(space)
    expect(pressed).toEqual([2, 2])
    // Space would otherwise scroll the list.
    expect(space.defaultPrevented).toBe(true)
    expect(moved).toEqual([])
  })

  it('leaves Enter and Space on a button inside a row to the button, and on the list itself to no one', async () => {
    const { pressed, row, wrapper } = mountList(4)
    const onButton = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    row(1).get('button').element.dispatchEvent(onButton)
    await wrapper.get('[data-testid="list"]').trigger('keydown', { key: ' ' })
    expect(pressed).toEqual([])
    expect(onButton.defaultPrevented).toBe(false)
  })

  it('leaves key combinations and every other key alone', async () => {
    const { moved, pressed, row } = mountList(4)
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey'] as const) {
      const combination = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true, [modifier]: true })
      row(0).element.dispatchEvent(combination)
      expect(combination.defaultPrevented, modifier).toBe(false)
    }
    const letter = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true })
    row(0).element.dispatchEvent(letter)
    expect(letter.defaultPrevented).toBe(false)
    expect(moved).toEqual([])
    expect(pressed).toEqual([])
  })

  it('does nothing in a list with no rows', async () => {
    const { moved, wrapper } = mountList(0)
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    wrapper.get('[data-testid="list"]').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(moved).toEqual([])
  })
})
