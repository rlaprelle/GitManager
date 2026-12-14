import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import RepositoryListMenu from '../RepositoryListMenu.vue'

describe('RepositoryListMenu', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** In the document, where focus is real. */
  function mountMenu() {
    return mount(RepositoryListMenu, { props: { order: 'name', view: 'compact' }, attachTo: document.body })
  }
  type Menu = ReturnType<typeof mountMenu>

  const button = (wrapper: Menu) => wrapper.get<HTMLButtonElement>('button[aria-label="List options"]')
  const isOpen = (wrapper: Menu) => wrapper.find('[role="menu"]').exists()
  const focused = () => document.activeElement?.textContent?.trim()
  const key = (wrapper: Menu, name: string) => wrapper.get('[role="menu"] :focus').trigger('keydown', { key: name })

  async function opened() {
    const wrapper = mountMenu()
    await button(wrapper).trigger('click')
    await wrapper.vm.$nextTick()
    return wrapper
  }

  it('opens from its button with the choices, the current one checked and the first focused', async () => {
    const wrapper = mountMenu()
    expect(isOpen(wrapper)).toBe(false)
    expect(button(wrapper).attributes('aria-expanded')).toBe('false')
    await button(wrapper).trigger('click')
    await wrapper.vm.$nextTick()
    expect(button(wrapper).attributes('aria-expanded')).toBe('true')
    const view = wrapper.get('[role="group"][aria-label="View"]').findAll('[role="menuitemradio"]')
    expect(view.map((item) => [item.text(), item.attributes('aria-checked')])).toEqual([
      ['Compact', 'true'],
      ['Detailed', 'false'],
    ])
    const order = wrapper.get('[role="group"][aria-label="Sort by"]').findAll('[role="menuitemradio"]')
    expect(order.map((item) => [item.text(), item.attributes('aria-checked')])).toEqual([
      ['Name', 'true'],
      ['Recently opened', 'false'],
    ])
    expect(focused()).toBe('Name')
  })

  it('makes a choice, closes, and gives the focus back to its button', async () => {
    const wrapper = await opened()
    await key(wrapper, 'ArrowDown')
    await wrapper.get('[role="menu"] :focus').trigger('click')
    expect(wrapper.emitted('order')).toEqual([['recent']])
    expect(isOpen(wrapper)).toBe(false)
    expect(document.activeElement).toBe(button(wrapper).element)
  })

  it('keeps the focus on its choice when something in it that isn’t one is pressed', async () => {
    const wrapper = await opened()
    const pressed = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    wrapper.get('[role="group"] > div').element.dispatchEvent(pressed)
    // What a browser does with a press it may act on is take the focus away; jsdom doesn't, and e2e checks it.
    expect(pressed.defaultPrevented).toBe(true)
  })

  it('makes a choice of view with a click', async () => {
    const wrapper = await opened()
    await wrapper.findAll('[role="menuitemradio"]').at(-1)!.trigger('click')
    expect(wrapper.emitted('view')).toEqual([['detailed']])
    expect(wrapper.emitted('order')).toBeUndefined()
  })

  it('goes round its choices with the arrow keys, and to its ends with Home and End', async () => {
    const wrapper = await opened()
    const visited: (string | undefined)[] = []
    for (const name of ['ArrowUp', 'ArrowDown', 'End', 'Home']) {
      await key(wrapper, name)
      visited.push(focused())
    }
    expect(visited).toEqual(['Detailed', 'Name', 'Detailed', 'Name'])
    await key(wrapper, 'x')
    expect(focused()).toBe('Name')
  })

  it('opens from the keyboard at its first choice with Down, and at its last with Up', async () => {
    for (const [name, choice] of [['ArrowDown', 'Name'], ['ArrowUp', 'Detailed']] as const) {
      const wrapper = mountMenu()
      await button(wrapper).trigger('keydown', { key: name })
      await wrapper.vm.$nextTick()
      expect(focused()).toBe(choice)
      wrapper.unmount()
    }
    const wrapper = mountMenu()
    await button(wrapper).trigger('keydown', { key: 'ArrowRight' })
    expect(isOpen(wrapper)).toBe(false)
  })

  it('closes with Esc or Tab, choosing nothing, with the focus on its button', async () => {
    for (const name of ['Escape', 'Tab']) {
      const wrapper = await opened()
      await key(wrapper, name)
      expect(isOpen(wrapper), name).toBe(false)
      expect(document.activeElement).toBe(button(wrapper).element)
      expect(wrapper.emitted('view')).toBeUndefined()
      wrapper.unmount()
    }
  })

  it('closes when the keyboard goes elsewhere, and not as it goes between its choices', async () => {
    const elsewhere = document.body.appendChild(document.createElement('input'))
    const wrapper = await opened()
    await key(wrapper, 'ArrowDown')
    expect(isOpen(wrapper)).toBe(true)
    elsewhere.focus()
    await wrapper.vm.$nextTick()
    expect(isOpen(wrapper)).toBe(false)
    expect(document.activeElement).toBe(elsewhere)
  })

  it('closes with a press outside it, a second press of its button, and the window resized or scrolled', async () => {
    const wrapper = await opened()
    wrapper.get('[role="menu"]').element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await wrapper.vm.$nextTick()
    expect(isOpen(wrapper)).toBe(true)
    const closings = [
      () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
      () => button(wrapper).element.click(),
      () => window.dispatchEvent(new Event('resize')),
      () => window.dispatchEvent(new Event('scroll')),
    ]
    for (const close of closings) {
      close()
      await wrapper.vm.$nextTick()
      expect(isOpen(wrapper)).toBe(false)
      await button(wrapper).trigger('click')
      expect(isOpen(wrapper)).toBe(true)
    }
  })
})
