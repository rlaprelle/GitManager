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

/**
 * A list of thirty rows inside the element they scroll in, the way a pane with a heading over its list
 * uses the composable: the pane is bound as `scroller`, and the keydown is on the list inside it.
 */
function mountScrolling() {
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
  return { moved, rows: wrapper.findAll<HTMLElement>(`[${LIST_ROW}]`), scroller: wrapper.element as HTMLElement }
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
    row(2).element.focus()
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
    const { moved, rows, scroller } = mountScrolling()
    // jsdom lays nothing out: say what a browser would measure. Six rows fit, so a page is five.
    Object.defineProperty(scroller, 'clientHeight', { value: 192 })
    Object.defineProperty(rows[0]!.element, 'offsetHeight', { value: 32 })
    await rows[0]!.trigger('keydown', { key: 'PageDown' })
    expect(moved).toEqual([5])
  })

  it('goes back to the top of what the rows scroll in with the first row, so that what heads the list is in sight again', async () => {
    const { rows, scroller } = mountScrolling()
    // Down the list, the heading above the rows has scrolled away.
    scroller.scrollTop = 48
    await rows[29]!.trigger('keydown', { key: 'ArrowUp' })
    expect(scroller.scrollTop).toBe(48)

    await rows[28]!.trigger('keydown', { key: 'Home' })
    expect(scroller.scrollTop).toBe(0)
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

  it('leaves Left and Right to the browser in a row that takes the focus itself: they scroll a wide list', async () => {
    const { moved, row } = mountList(4)
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      row(1).get('button').element.dispatchEvent(event)
      row(0).element.dispatchEvent(event)
      expect(event.defaultPrevented, key).toBe(false)
    }
    expect(moved).toEqual([])
  })

  it('does nothing in a list with no rows', async () => {
    const { moved, wrapper } = mountList(0)
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
    wrapper.get('[data-testid="list"]').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(moved).toEqual([])
  })
})

/**
 * A list whose rows have buttons of their own, the way the repository and branch lists use the
 * composable: a row is a plain element holding its buttons, and the focus is on a button. Every row has
 * its own button and a Remove; the row `withThree` has a third between them, and `disabled` says whether
 * that one can be used. The list follows the focus (`onFocusin`, `onFocusout`), and row `unselectable`
 * can't be selected: the keys rest on it and nothing more.
 */
function mountGrid(options: { count?: number; selectedAtFirst?: number; withThree?: number; disabled?: boolean; unselectable?: number } = {}) {
  /** The rows, by number: taking one out removes its row, as removing a repository does. */
  const numbers = ref(Array.from({ length: options.count ?? 4 }, (_, index) => index))
  const selected = ref(options.selectedAtFirst ?? 0)
  const moved: number[] = []
  const Grid = defineComponent({
    setup() {
      const keys = useListKeys({
        count: () => numbers.value.length,
        selected: () => selected.value,
        move: (index) => {
          moved.push(index)
          if (index !== options.unselectable) selected.value = index
        },
      })
      return () =>
        h('div', [
          h(
            'div',
            { 'data-testid': 'grid', onKeydown: keys.onKeydown, onFocusin: keys.onFocusin, onFocusout: keys.onFocusout },
            numbers.value.map((number, index) =>
              h('div', { [LIST_ROW]: '', key: number, 'data-testid': `row-${number}` }, [
                h('button', { type: 'button', tabindex: keys.tabindexOf(index) }, `Row ${number}`),
                number === options.withThree
                  ? h('button', { type: 'button', tabindex: keys.tabindexOf(index), disabled: options.disabled }, 'Checkout')
                  : null,
                h('button', { type: 'button', tabindex: keys.tabindexOf(index) }, `Remove ${number}`),
              ]),
            ),
          ),
          h('button', { type: 'button', 'data-testid': 'outside' }, 'Outside the list'),
        ])
    },
  })
  const wrapper = mount(Grid, { attachTo: document.body })
  const button = (label: string) => wrapper.findAll<HTMLElement>('button').find((candidate) => candidate.text() === label)!
  const focused = () => (document.activeElement as HTMLElement | null)?.textContent
  const tabStops = () =>
    wrapper
      .findAll('[data-testid="grid"] button')
      .filter((candidate) => candidate.attributes('tabindex') === '0')
      .map((candidate) => candidate.text())
  const press = async (label: string, key: string) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    button(label).element.dispatchEvent(event)
    await wrapper.vm.$nextTick()
    return event
  }
  const remove = async (number: number) => {
    numbers.value = numbers.value.filter((candidate) => candidate !== number)
    await wrapper.vm.$nextTick()
  }
  /** Puts a new row at the top of the list, above every other. */
  const addFirst = async (number: number) => {
    numbers.value = [number, ...numbers.value]
    await wrapper.vm.$nextTick()
  }
  return { wrapper, selected, moved, button, focused, tabStops, press, remove, addFirst }
}

describe('useListKeys in a list whose rows have buttons of their own', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('makes the list one Tab stop and the selected row’s buttons: Tab goes along that row, then leaves', () => {
    const { tabStops } = mountGrid({ selectedAtFirst: 2, withThree: 2 })
    expect(tabStops()).toEqual(['Row 2', 'Checkout', 'Remove 2'])
  })

  it('moves between rows with Up and Down, onto the row’s own button', async () => {
    const { moved, focused, press, tabStops } = mountGrid()
    await press('Row 0', 'ArrowDown')
    expect(moved).toEqual([1])
    expect(focused()).toBe('Row 1')
    expect(tabStops()).toEqual(['Row 1', 'Remove 1'])

    await press('Row 1', 'End')
    await press('Row 3', 'ArrowUp')
    expect(moved).toEqual([1, 3, 2])
    expect(focused()).toBe('Row 2')
  })

  it('moves to the next row’s own button from any button of a row', async () => {
    const { moved, focused, press } = mountGrid()
    await press('Remove 0', 'ArrowDown')
    expect(moved).toEqual([1])
    expect(focused()).toBe('Row 1')
  })

  it('leaves the focus on the button it is on when a key leads nowhere: Down on the last row, Up on the first', async () => {
    const { moved, focused, press, button } = mountGrid({ selectedAtFirst: 3 })
    button('Remove 3').element.focus()
    const down = await press('Remove 3', 'ArrowDown')
    expect(focused()).toBe('Remove 3')
    // Still the list's key: nothing else is to scroll for it.
    expect(down.defaultPrevented).toBe(true)

    await press('Remove 3', 'Home')
    expect(focused()).toBe('Row 0')
    button('Remove 0').element.focus()
    await press('Remove 0', 'ArrowUp')
    expect(focused()).toBe('Remove 0')
    expect(moved).toEqual([0])
  })

  it('moves along a row with Right and Left, staying at its ends and selecting nothing', async () => {
    const { moved, focused, press, button } = mountGrid({ withThree: 0 })
    button('Row 0').element.focus()
    expect((await press('Row 0', 'ArrowRight')).defaultPrevented).toBe(true)
    expect(focused()).toBe('Checkout')
    await press('Checkout', 'ArrowRight')
    expect(focused()).toBe('Remove 0')
    await press('Remove 0', 'ArrowRight')
    expect(focused()).toBe('Remove 0')

    await press('Remove 0', 'ArrowLeft')
    await press('Checkout', 'ArrowLeft')
    await press('Row 0', 'ArrowLeft')
    expect(focused()).toBe('Row 0')
    expect(moved).toEqual([])
  })

  it('passes over a button that is disabled, which can’t take the focus', async () => {
    const { focused, press, button } = mountGrid({ withThree: 0, disabled: true })
    button('Row 0').element.focus()
    await press('Row 0', 'ArrowRight')
    expect(focused()).toBe('Remove 0')
    await press('Remove 0', 'ArrowLeft')
    expect(focused()).toBe('Row 0')
  })

  it('leaves Enter and Space to the button they are pressed on', async () => {
    const { moved, press } = mountGrid()
    for (const key of ['Enter', ' ']) {
      expect((await press('Row 1', key)).defaultPrevented, key).toBe(false)
      expect((await press('Remove 1', key)).defaultPrevented, key).toBe(false)
    }
    expect(moved).toEqual([])
  })

  it('keeps the Tab stop on a row the keys rest on without selecting it, until the focus leaves the list', async () => {
    const { moved, selected, focused, press, tabStops, button, wrapper } = mountGrid({ unselectable: 1 })
    button('Row 0').element.focus()
    await press('Row 0', 'ArrowDown')
    expect(moved).toEqual([1])
    expect(selected.value).toBe(0)
    expect(focused()).toBe('Row 1')
    // Tab from here must reach this row's Remove, not the selected row's.
    expect(tabStops()).toEqual(['Row 1', 'Remove 1'])

    // Along the row is not leaving the list.
    await press('Row 1', 'ArrowRight')
    expect(focused()).toBe('Remove 1')
    expect(tabStops()).toEqual(['Row 1', 'Remove 1'])

    wrapper.get<HTMLElement>('[data-testid="outside"]').element.focus()
    await wrapper.vm.$nextTick()
    expect(tabStops()).toEqual(['Row 0', 'Remove 0'])
  })

  it('goes back to the selected row as the Tab stop when the focused row is removed with the focus on it', async () => {
    const { tabStops, button, wrapper } = mountGrid({ unselectable: 2 })
    button('Remove 2').element.focus()
    await wrapper.vm.$nextTick()
    expect(tabStops()).toEqual(['Row 2', 'Remove 2'])

    // A browser says the focus has gone, to nowhere, when the element that had it is removed.
    button('Remove 2').element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    await wrapper.vm.$nextTick()
    expect(tabStops()).toEqual(['Row 0', 'Remove 0'])
  })

  it('goes back to the selected row when the focused row is removed and nothing says the focus has gone', async () => {
    const { tabStops, button, wrapper, remove } = mountGrid({ unselectable: 1 })
    button('Remove 1').element.focus()
    await wrapper.vm.$nextTick()
    expect(tabStops()).toEqual(['Row 1', 'Remove 1'])

    // No focusout: the row that moves into its place must not be taken for the one that had the focus.
    await remove(1)
    expect(tabStops()).toEqual(['Row 0', 'Remove 0'])
  })

  it('keeps the Tab stop on the focused row when another row is removed', async () => {
    const { tabStops, button, wrapper, remove } = mountGrid({ unselectable: 1 })
    button('Row 1').element.focus()
    await wrapper.vm.$nextTick()
    await remove(3)
    expect(tabStops()).toEqual(['Row 1', 'Remove 1'])
  })

  it('follows the focused row to its new place when a row above it is removed, or added', async () => {
    const { tabStops, button, wrapper, remove, addFirst, selected } = mountGrid({ selectedAtFirst: 3, unselectable: 2 })
    button('Row 2').element.focus()
    await wrapper.vm.$nextTick()
    expect(tabStops()).toEqual(['Row 2', 'Remove 2'])

    // Row 2 is now second, where Row 1 was: the stop goes with the row, not with the place.
    await remove(0)
    selected.value = 2
    await wrapper.vm.$nextTick()
    expect(tabStops()).toEqual(['Row 2', 'Remove 2'])

    await addFirst(9)
    expect(tabStops()).toEqual(['Row 2', 'Remove 2'])
  })
})

/**
 * A list of `count` rows of which only `first` up to `end`, and the selected row, are in the page, the way
 * a list that draws only the rows in sight is: each row carries its index as the value of LIST_ROW.
 */
function mountWindowed(count: number, drawn: { first: number; end: number }, selectedAtFirst = 0, selects = true) {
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
          if (selects) selected.value = index
        },
        press: (index) => pressed.push(index),
      })
      return () => {
        const indexes = Array.from({ length: drawn.end - drawn.first }, (_, i) => drawn.first + i)
        if (!indexes.includes(selected.value)) indexes.push(selected.value)
        return h(
          'div',
          { 'data-testid': 'list', onKeydown: keys.onKeydown, onFocusin: keys.onFocusin, onFocusout: keys.onFocusout },
          indexes.map((index) =>
            h('div', { [LIST_ROW]: String(index), tabindex: keys.tabindexOf(index), 'data-testid': `row-${index}` }, `Row ${index}`),
          ),
        )
      }
    },
  })
  const wrapper = mount(List, { attachTo: document.body })
  const row = (index: number) => wrapper.get<HTMLElement>(`[data-testid="row-${index}"]`)
  return { wrapper, selected, moved, pressed, row }
}

describe('useListKeys in a list that draws only some of its rows', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('takes each row’s index from the row, not from its place in the page', async () => {
    const { moved, pressed, row } = mountWindowed(1000, { first: 40, end: 50 }, 45)
    row(45).element.focus()
    await row(45).trigger('keydown', { key: 'ArrowUp' })
    expect(moved).toEqual([44])
    expect(document.activeElement).toBe(row(44).element)
    await row(44).trigger('keydown', { key: 'Enter' })
    expect(pressed).toEqual([44])
  })

  it('moves to a row that isn’t drawn: selects it, and focuses it once it is', async () => {
    const { moved, row, wrapper } = mountWindowed(1000, { first: 0, end: 10 })
    row(9).element.focus()
    await row(9).trigger('keydown', { key: 'ArrowDown' })
    expect(moved).toEqual([10])
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(row(10).element)
  })

  it('leaves the focus where it is when the row is still not drawn once the list has drawn again', async () => {
    // The selection didn't follow the key (the list's rows were replaced meanwhile, say): there is no row to go to.
    const { moved, row, wrapper } = mountWindowed(1000, { first: 0, end: 10 }, 0, false)
    row(9).element.focus()
    await row(9).trigger('keydown', { key: 'ArrowDown' })
    await wrapper.vm.$nextTick()
    expect(moved).toEqual([10])
    expect(document.activeElement).toBe(row(9).element)
  })

  it('goes to the end of the whole list, not of the rows drawn', async () => {
    const { moved, row, wrapper } = mountWindowed(1000, { first: 0, end: 10 })
    row(0).element.focus()
    await row(0).trigger('keydown', { key: 'End' })
    expect(moved).toEqual([999])
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(row(999).element)
  })

  it('moves on from the selected row, drawn far from the rest, after the list was scrolled away from it', async () => {
    const { moved, row } = mountWindowed(1000, { first: 0, end: 10 }, 500)
    row(500).element.focus()
    await row(500).trigger('keydown', { key: 'ArrowUp' })
    expect(moved).toEqual([499])
  })

  it('makes the selected row the Tab stop, and follows the focus by index', async () => {
    const { row, wrapper } = mountWindowed(1000, { first: 40, end: 50 }, 500)
    expect(row(500).attributes('tabindex')).toBe('0')
    expect(row(40).attributes('tabindex')).toBe('-1')
    row(43).element.focus()
    await wrapper.vm.$nextTick()
    expect(row(43).attributes('tabindex')).toBe('0')
  })
})
