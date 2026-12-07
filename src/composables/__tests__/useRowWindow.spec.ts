import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { OVERSCAN_ROWS, UNMEASURED_ROWS } from '@/lib/rowWindow'
import { useRowWindow } from '../useRowWindow'

const ROW = { height: 42, gap: 2 }
const PITCH = ROW.height + ROW.gap

/**
 * A scroller holding a heading and a list of `count` rows, the way a component uses the composable. jsdom
 * lays nothing out, so the scroller's height and the list's place under the heading are set by hand.
 */
function mountWindow(count: number, selectedAtFirst = 0) {
  const total = ref(count)
  const selected = ref(selectedAtFirst)
  const above = ref(0)
  const Windowed = defineComponent({
    setup() {
      const scroller = ref<HTMLElement | null>(null)
      const list = ref<HTMLElement | null>(null)
      const { rows, height, onScroll } = useRowWindow({
        count: () => total.value,
        selected: () => selected.value,
        row: ROW,
        scroller,
        list,
        above: () => above.value,
      })
      return { rows, height, onScroll, scroller, list }
    },
    render() {
      return h('div', { ref: 'scroller', onScroll: this.onScroll }, [
        h('h3', 'Heading'),
        h('div', { ref: 'list', 'data-testid': 'list' }, this.rows.map((index) => h('div', { key: index }, `Row ${index}`))),
      ])
    },
  })
  const wrapper = mount(Windowed)
  const scroller = wrapper.element as HTMLElement
  /** Lays the scroller out as a browser would: this tall, scrolled this far, with the list this far down it. */
  function layOut({ height, scrollTop = 0, listTop = 30 }: { height: number; scrollTop?: number; listTop?: number }) {
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: height })
    scroller.scrollTop = scrollTop
    Object.defineProperty(wrapper.get('[data-testid="list"]').element, 'offsetTop', { configurable: true, value: listTop })
  }
  const drawn = () => (wrapper.vm.rows as number[]).slice()
  return { wrapper, scroller, total, selected, above, layOut, drawn }
}

/** 0, 1, … up to, not including, `end`. */
function upTo(first: number, end: number): number[] {
  return Array.from({ length: end - first }, (_, i) => first + i)
}

describe('useRowWindow', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('draws the first rows while the scroller can’t be measured', () => {
    const { drawn } = mountWindow(1000)
    expect(drawn()).toEqual(upTo(0, UNMEASURED_ROWS))
  })

  it('draws the rows in sight once the scroller scrolls, and the selected row wherever it is', async () => {
    const { wrapper, layOut, drawn } = mountWindow(1000, 3)
    layOut({ height: 440, scrollTop: 30 + PITCH * 100 })
    await wrapper.trigger('scroll')
    expect(drawn()).toEqual([3, ...upTo(100 - OVERSCAN_ROWS, 110 + OVERSCAN_ROWS)])
  })

  it('is as tall as all the rows, with no gap after the last', () => {
    const { wrapper } = mountWindow(1000)
    expect(wrapper.vm.height).toBe(1000 * PITCH - ROW.gap)
  })

  it('measures again when the number of rows changes: another commit’s files', async () => {
    const { total, layOut, drawn } = mountWindow(1000)
    layOut({ height: 440, scrollTop: 30 + PITCH * 100 })
    total.value = 20
    await nextTick()
    await nextTick()
    // Scrolled past the end of the new list, until the browser scrolls back: nothing beyond its rows.
    expect(drawn()).toEqual([0])
  })

  it('measures again when what is above the list changes: a second list under a first', async () => {
    const { above, layOut, drawn } = mountWindow(1000)
    layOut({ height: 440, scrollTop: 30 + PITCH * 100 })
    layOut({ height: 440, scrollTop: 30 + PITCH * 100, listTop: 30 + PITCH * 50 })
    above.value = 50
    await nextTick()
    await nextTick()
    expect(drawn()).toEqual([0, ...upTo(50 - OVERSCAN_ROWS, 60 + OVERSCAN_ROWS)])
  })

  it('measures again when the scroller is resized, and stops watching it when it goes', async () => {
    const observed: { callback: () => void; disconnect: ReturnType<typeof vi.fn> }[] = []
    vi.stubGlobal(
      'ResizeObserver',
      class {
        disconnect = vi.fn()
        constructor(callback: () => void) {
          observed.push({ callback, disconnect: this.disconnect })
        }
        observe() {}
      },
    )
    const { wrapper, layOut, drawn } = mountWindow(1000)
    layOut({ height: PITCH * 2 })
    observed[0]!.callback()
    await nextTick()
    expect(drawn()).toEqual(upTo(0, 2 + OVERSCAN_ROWS))

    wrapper.unmount()
    expect(observed[0]!.disconnect).toHaveBeenCalled()
  })
})
