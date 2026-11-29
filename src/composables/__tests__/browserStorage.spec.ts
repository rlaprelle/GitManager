import { afterEach, describe, expect, it } from 'vitest'
import { browserStorage } from '../browserStorage'

describe('browserStorage', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', original)
  })

  it('is the browser’s localStorage', () => {
    expect(browserStorage()).toBe(localStorage)
  })

  it('is nothing where the browser has no localStorage', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: undefined })
    expect(browserStorage()).toBeNull()
  })

  it('is nothing where the browser refuses access to it, as a sandboxed page’s does', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError')
      },
    })
    expect(browserStorage()).toBeNull()
  })
})
