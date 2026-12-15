import { describe, expect, it, vi } from 'vitest'
import { useFindBox } from '../useFindBox'

function findBox() {
  const calls: string[] = []
  const box = useFindBox({ clear: () => calls.push('clear') })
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

  it('clears the text as it hides, leaving the keyboard to whoever closed it', async () => {
    const { shown, open, close, calls } = findBox()
    await open()
    close()
    expect(shown.value).toBe(false)
    expect(calls).toEqual(['clear'])
  })

  it('starts shown when asked, for a list drawn again with text still typed', () => {
    const { shown } = useFindBox({ clear: () => {}, startsShown: true })
    expect(shown.value).toBe(true)
  })

  it('opens and closes in turn', async () => {
    const { shown, toggle, calls } = findBox()
    await toggle()
    expect(shown.value).toBe(true)
    await toggle()
    expect(shown.value).toBe(false)
    expect(calls).toEqual(['clear'])
  })
})
