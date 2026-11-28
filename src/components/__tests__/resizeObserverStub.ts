import { vi } from 'vitest'

/** One ResizeObserver a component made: what it watches, and a way to report a resize as the browser would. */
export interface ObserverStandIn {
  observed: Element[]
  disconnected: boolean
  /** Runs the component's callback, as the browser does after a watched element changed size. */
  resize(): void
}

/**
 * jsdom has no ResizeObserver, so components that watch their layout never do in a test. This puts a
 * stand-in in its place and returns the observers made from then on, in the order they were made.
 * Take it away again with `vi.unstubAllGlobals()` (in an afterEach), or later tests would see it too.
 */
export function stubResizeObserver(): ObserverStandIn[] {
  const observers: ObserverStandIn[] = []

  class ResizeObserverStandIn implements ObserverStandIn {
    observed: Element[] = []
    disconnected = false
    private readonly callback: () => void

    constructor(callback: () => void) {
      this.callback = callback
      observers.push(this)
    }

    observe(element: Element): void {
      this.observed.push(element)
    }

    disconnect(): void {
      this.disconnected = true
    }

    resize(): void {
      this.callback()
    }
  }

  vi.stubGlobal('ResizeObserver', ResizeObserverStandIn)
  return observers
}
