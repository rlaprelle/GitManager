import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { type ConflictChunk, toMergeFile } from '@/lib/mergeChunks'
import MergeConflictBlock from '../MergeConflictBlock.vue'

// The block's choices and wording are covered through MergeResolver.spec, which is where it is used.
// Here: what only shows when the block is driven directly.

const conflict = (): ConflictChunk => {
  const file = toMergeFile({ path: 'a.ts', base: 'a\n', ours: 'X\n', theirs: 'Y\n' })
  return file.chunks.find((chunk): chunk is ConflictChunk => chunk.kind === 'conflict')!
}

describe('MergeConflictBlock', () => {
  it('sizes its edit box to the text once it is on screen', async () => {
    const wrapper = mount(MergeConflictBlock, {
      props: { chunk: conflict(), number: 1, oursName: 'main', theirsName: 'feature/login', editing: true },
      attachTo: document.body,
    })
    const box = wrapper.get('textarea').element
    Object.defineProperty(box, 'scrollHeight', { value: 60 })
    await flushPromises()
    expect(box.value).toBe('X\nY')
    expect(box.style.height).toBe('62px')
    expect(document.activeElement).toBe(box)
    wrapper.unmount()
  })

  it('isn’t tripped up by an edit box that closed before it could be sized', async () => {
    const errorHandler = vi.fn()
    const wrapper = mount(MergeConflictBlock, {
      props: { chunk: conflict(), number: 1, oursName: 'main', theirsName: 'feature/login', editing: true },
      global: { config: { errorHandler } },
    })
    // Gone in the same breath it opened (the merge was worked out again): sizing finds no box.
    wrapper.unmount()
    await flushPromises()
    expect(errorHandler).not.toHaveBeenCalled()
  })
})
