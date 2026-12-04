import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { HeaderNote } from '@/lib/tracking'
import type { RepositoryOperation } from '@/services/GitDataSource'
import AppHeader from '../AppHeader.vue'

interface HeaderOptions {
  operations?: RepositoryOperation[]
  running?: RepositoryOperation | null
  locked?: boolean
  canMerge?: boolean
}

const AHEAD: HeaderNote = { tone: 'warning', before: '↑2 vs ', branch: 'origin/main', after: '' }
const LOCAL_ONLY: HeaderNote = { tone: 'muted', before: 'local only', branch: '', after: '' }
const DELETED: HeaderNote = { tone: 'warning', before: '', branch: 'origin/main', after: ' was deleted' }

function mountHeader(sync: HeaderNote | null = AHEAD, more: HeaderOptions = {}) {
  return mount(AppHeader, { props: { repoName: 'inventory-service', currentBranch: 'main', sync, ...more } })
}

const labels = (wrapper: ReturnType<typeof mountHeader>) => wrapper.findAll('button').map((b) => b.text())

describe('AppHeader', () => {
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
