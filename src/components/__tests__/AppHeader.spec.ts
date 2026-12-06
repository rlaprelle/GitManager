import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { ButtonState, RemoteButtons } from '@/lib/remoteButtons'
import type { HeaderNote } from '@/lib/tracking'
import type { RepositoryOperation } from '@/services/GitDataSource'
import AppHeader from '../AppHeader.vue'

interface HeaderOptions {
  operations?: RepositoryOperation[]
  running?: RepositoryOperation | null
  locked?: boolean
  canMerge?: boolean
  remoteButtons?: RemoteButtons
}

const AVAILABLE: ButtonState = { available: true, note: null }
const unavailable = (note: string): ButtonState => ({ available: false, note })

const AHEAD: HeaderNote = { tone: 'warning', before: '↑2 vs ', branch: 'origin/main', after: '' }
const LOCAL_ONLY: HeaderNote = { tone: 'muted', before: 'local only', branch: '', after: '' }
const DELETED: HeaderNote = { tone: 'warning', before: '', branch: 'origin/main', after: ' was deleted' }

function mountHeader(sync: HeaderNote | null = AHEAD, more: HeaderOptions = {}) {
  return mount(AppHeader, { props: { repoName: 'inventory-service', currentBranch: 'main', sync, ...more } })
}

const labels = (wrapper: ReturnType<typeof mountHeader>) => wrapper.findAll('button').map((b) => b.text())
const buttonCalled = (wrapper: ReturnType<typeof mountHeader>, label: string) =>
  wrapper.findAll('button').find((button) => button.text() === label)!
/** What a button says of itself: whether it is marked unavailable, and its tooltip. */
const saidBy = (wrapper: ReturnType<typeof mountHeader>, label: string) => {
  const button = buttonCalled(wrapper, label)
  return { unavailable: button.attributes('aria-disabled') === 'true', title: button.attributes('title') ?? null }
}

describe('AppHeader', () => {
  it('gives the repository and the branch their whole names in a tooltip, since a long one is cut short', () => {
    const wrapper = mountHeader()
    expect(wrapper.get('[data-testid="header-repo"]').attributes('title')).toBe('inventory-service')
    expect(wrapper.get('[data-testid="header-branch"]').attributes('title')).toBe('main')
  })

  it('shows the repository and checked-out branch', () => {
    const wrapper = mountHeader()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('inventory-service')
    expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('main')
  })

  const sync = (wrapper: ReturnType<typeof mountHeader>) => wrapper.find('[data-testid="header-sync"]')

  it('says how the checked-out branch stands with what it tracks, only when there is something to say', () => {
    expect(sync(mountHeader()).text()).toBe('↑2 vs origin/main')
    expect(sync(mountHeader(null)).exists()).toBe(false)
  })

  it('says a plain fact in the muted colour, and keeps the warning colour for what wants a look', () => {
    expect(sync(mountHeader(LOCAL_ONLY)).classes()).toContain('text-gm-muted')
    const deleted = sync(mountHeader(DELETED))
    expect(deleted.text()).toBe('origin/main was deleted')
    expect(deleted.classes()).toContain('text-gm-warn')
    expect(deleted.classes()).not.toContain('text-gm-muted')
  })

  it('lets only the branch it names be cut short, and has the whole note as its tooltip', () => {
    const deleted = sync(mountHeader(DELETED))
    expect(deleted.findAll('.truncate').map((part) => part.text())).toEqual(['origin/main'])
    expect(deleted.attributes('title')).toBe('origin/main was deleted')
    expect(sync(mountHeader(LOCAL_ONLY)).attributes('title')).toBe('local only')
  })

  it('shows only the operations the host offers', () => {
    expect(labels(mountHeader(null, { operations: ['checkout'] }))).toEqual([])
    expect(labels(mountHeader(null, { operations: ['checkout', 'fetch'] }))).toEqual(['Fetch'])
    expect(labels(mountHeader(null, { operations: ['pull', 'push'] }))).toEqual(['Pull', 'Push'])
    expect(labels(mountHeader(null, { operations: ['merge'] }))).toEqual(['Merge…'])
    expect(labels(mountHeader(null))).toEqual(['Fetch', 'Pull', 'Merge…', 'Push'])
  })

  it.each(['checkout', 'fetch', 'pull', 'push', 'merge'] as const)('disables its buttons while %s runs', async (running) => {
    const wrapper = mountHeader(null, { running })
    for (const button of wrapper.findAll('button')) {
      expect(button.attributes('disabled'), button.text()).toBeDefined()
      await button.trigger('click')
    }
    for (const event of ['fetch', 'pull', 'merge', 'push']) expect(wrapper.emitted()).not.toHaveProperty(event)
  })

  it('disables every button while a merge is being resolved, without claiming anything is running', () => {
    const wrapper = mountHeader(null, { locked: true })
    expect(labels(wrapper)).toEqual(['Fetch', 'Pull', 'Merge…', 'Push'])
    for (const button of wrapper.findAll('button')) expect(button.attributes('disabled'), button.text()).toBeDefined()
  })

  it('offers no merge with no branch to merge into, and leaves the other buttons alone', () => {
    const wrapper = mountHeader(null, { canMerge: false })
    const disabled = wrapper.findAll('button').filter((button) => button.attributes('disabled') !== undefined)
    expect(disabled.map((button) => button.text())).toEqual(['Merge…'])
  })

  it('says which operation is running on its button', () => {
    expect(labels(mountHeader(null, { running: 'fetch' }))).toEqual(['Fetching…', 'Pull', 'Merge…', 'Push'])
    expect(labels(mountHeader(null, { running: 'pull' }))).toEqual(['Fetch', 'Pulling…', 'Merge…', 'Push'])
    expect(labels(mountHeader(null, { running: 'merge' }))).toEqual(['Fetch', 'Pull', 'Merging…', 'Push'])
    expect(labels(mountHeader(null, { running: 'push' }))).toEqual(['Fetch', 'Pull', 'Merge…', 'Pushing…'])
    expect(labels(mountHeader(null, { running: 'checkout' }))).toEqual(['Fetch', 'Pull', 'Merge…', 'Push'])
  })

  it('says nothing of Fetch, Pull and Push until it is told how they stand', () => {
    const wrapper = mountHeader()
    for (const label of ['Fetch', 'Pull', 'Push']) expect(saidBy(wrapper, label), label).toEqual({ unavailable: false, title: null })
  })

  it('marks a button that can’t work here unavailable and says why, and says what an unusual push will do', () => {
    const wrapper = mountHeader(LOCAL_ONLY, {
      remoteButtons: {
        fetch: AVAILABLE,
        pull: unavailable('main is local only, so there is nothing to pull'),
        push: { available: true, note: 'Push will create origin/main and track it' },
      },
    })
    expect(saidBy(wrapper, 'Fetch')).toEqual({ unavailable: false, title: null })
    expect(saidBy(wrapper, 'Pull')).toEqual({ unavailable: true, title: 'main is local only, so there is nothing to pull' })
    expect(saidBy(wrapper, 'Push')).toEqual({ unavailable: false, title: 'Push will create origin/main and track it' })
  })

  it('keeps an unavailable button in reach of the keyboard: it is never disabled, and pressing it still asks', async () => {
    const reason = unavailable('This repository has no remote')
    const wrapper = mountHeader(null, { remoteButtons: { fetch: reason, pull: reason, push: reason } })
    for (const [label, event] of [
      ['Fetch', 'fetch'],
      ['Pull', 'pull'],
      ['Push', 'push'],
    ] as const) {
      expect(saidBy(wrapper, label), label).toEqual({ unavailable: true, title: 'This repository has no remote' })
      expect(buttonCalled(wrapper, label).attributes('disabled'), label).toBeUndefined()
      await buttonCalled(wrapper, label).trigger('click')
      expect(wrapper.emitted(event), label).toHaveLength(1)
    }
    // Merge is no part of it.
    expect(buttonCalled(wrapper, 'Merge…').attributes('aria-disabled')).toBeUndefined()
  })

  it('is disabled outright while something runs, whatever else is said of a button', () => {
    const reason = unavailable('This repository has no remote')
    const wrapper = mountHeader(null, { running: 'checkout', remoteButtons: { fetch: reason, pull: reason, push: reason } })
    for (const label of ['Fetch', 'Pull', 'Push']) expect(buttonCalled(wrapper, label).attributes('disabled'), label).toBeDefined()
  })

  it.each([
    ['Fetch', 'fetch'],
    ['Pull', 'pull'],
    ['Merge…', 'merge'],
    ['Push', 'push'],
  ])('emits when %s is clicked', async (label, event) => {
    const wrapper = mountHeader()
    const button = wrapper.findAll('button').find((b) => b.text() === label)!
    await button.trigger('click')
    expect(wrapper.emitted(event)).toHaveLength(1)
  })
})
