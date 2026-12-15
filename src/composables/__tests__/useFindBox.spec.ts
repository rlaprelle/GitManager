import { describe, expect, it, vi } from 'vitest'
import { useFindBox } from '../useFindBox'

function findBox() {
  const calls: string[] = []
  const box = useFindBox({ clear: () => calls.push('clear'), afterClose: () => calls.push('afterClose') })
  const focus = vi.fn()
  box.box.value = { focus }
  return { ...box, calls, focus }
}

describe('useFindBox', () => {
  it('starts hidden', () => {
    expect(findBox().shown.value).toBe(false)
  })

  it('shows the box and puts the keyboard in it, also when it is shown already', async () => {
    const { shown, open, focus } = findBox()
    await open()
    expect(shown.value).toBe(true)
    await open()
    expect(focus).toHaveBeenCalledTimes(2)
  })

  it('clears the text before hiding, then says it has closed', async () => {
    const { shown, open, close, calls } = findBox()
    await open()
    close()
    expect(shown.value).toBe(false)
    expect(calls).toEqual(['clear', 'afterClose'])
  })

  it('opens and closes in turn', async () => {
    const { shown, toggle, calls } = findBox()
    await toggle()
    expect(shown.value).toBe(true)
    await toggle()
    expect(shown.value).toBe(false)
    expect(calls).toEqual(['clear', 'afterClose'])
  })
})
