import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import type { RepositoryFilter } from '@/lib/repositoryFilter'
import RepositoryFilters from '../RepositoryFilters.vue'

const COUNTS = { any: 12, changes: 7, push: 1, pull: 0, problem: 2 }
const mountFilters = (filter: RepositoryFilter | null = null) => mount(RepositoryFilters, { props: { counts: COUNTS, filter } })

describe('RepositoryFilters', () => {
  it('offers the five filters, each with its count, named in full for a screen reader and the mouse', () => {
    const wrapper = mountFilters()
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Filter repositories')
    const buttons = wrapper.findAll('button')
    expect(buttons.map((button) => button.text())).toEqual(['Any 12', '7', '1', '0', '2'])
    const names = [
      'Anything that needs attention: 12 repositories',
      'Uncommitted changes: 7 repositories',
      'Commits to push: 1 repository',
      'Commits to pull: no repositories',
      'Problems: 2 repositories',
    ]
    expect(buttons.map((button) => button.attributes('aria-label'))).toEqual(names)
    expect(buttons.map((button) => button.attributes('title'))).toEqual(names)
    expect(buttons.map((button) => button.find('svg').exists())).toEqual([false, true, true, true, true])
  })

  it('sets apart a filter with nothing to show, which can still be chosen', async () => {
    const [, changes, , pull] = mountFilters().findAll('button')
    expect(pull!.attributes('data-empty')).toBe('true')
    expect(changes!.attributes('data-empty')).toBe('false')
    expect(pull!.classes()).not.toEqual(changes!.classes())
    expect(pull!.attributes('disabled')).toBeUndefined()
  })

  it('turns a filter on, another in its place, and off again when the one that is on is chosen', async () => {
    const wrapper = mountFilters('push')
    expect(wrapper.findAll('button').map((button) => button.attributes('aria-pressed'))).toEqual(['false', 'false', 'true', 'false', 'false'])
    const [any, , push] = wrapper.findAll('button')
    await any!.trigger('click')
    await push!.trigger('click')
    expect(wrapper.emitted('choose')).toEqual([['any'], [null]])
  })
})
