import { flushPromises } from '@vue/test-utils'
import type { App as VueApp } from 'vue'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS } from '@/data/sampleRepositories'
import { ALL_OPERATIONS } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { mountApp, mountGitRequired } from '../mountApp'

// What the two entries (main.ts, desktop.ts) rely on: the page's #app element gets the right screen.

let mounted: VueApp | null = null

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>'
})

afterEach(() => {
  mounted?.unmount()
  mounted = null
  document.body.innerHTML = ''
})

const buttonNamed = (name: string) => [...document.querySelectorAll('#app button')].find((button) => button.textContent?.trim() === name)

describe('mountApp', () => {
  it('shows the app in the page’s #app element, on the repositories of the source it is given', async () => {
    mounted = mountApp({ source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: ALL_OPERATIONS })
    await flushPromises()
    expect(document.querySelector('#app [data-testid="header-repo"]')?.textContent).toBe('inventory-service')
    expect(buttonNamed('Fetch')).toBeDefined()
  })

  it('offers only the operations its host says it has', async () => {
    mounted = mountApp({ source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: [] })
    await flushPromises()
    expect(document.querySelector('#app [data-testid="header-repo"]')?.textContent).toBe('inventory-service')
    expect(buttonNamed('Fetch')).toBeUndefined()
  })

  it('can be taken down again, leaving the element empty', async () => {
    const app = mountApp({ source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: ALL_OPERATIONS })
    await flushPromises()
    app.unmount()
    expect(document.querySelector('#app')?.innerHTML).toBe('')
  })
})

describe('mountGitRequired', () => {
  it('shows what is wrong with the installed git, in place of the app', () => {
    mounted = mountGitRequired({ state: 'too-old', version: '2.30.0', minimum: '2.38' })
    const page = document.querySelector('#app')
    expect(page?.querySelector('h1')?.textContent).toBe('Git Manager needs Git for Windows')
    expect(page?.textContent).toContain('Git 2.30.0 is installed, but Git Manager needs 2.38 or newer.')
    expect(page?.querySelector('[data-testid="header-repo"]')).toBeNull()
  })
})
