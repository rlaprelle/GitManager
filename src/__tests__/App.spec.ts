import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { GitDataSource, RepositoryOperation } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'
import { heldSource } from '@/composables/__tests__/heldSource'
import { longRepository } from '@/composables/__tests__/longRepository'
import AddFolderDialog from '@/components/AddFolderDialog.vue'
import PaneDivider from '@/components/PaneDivider.vue'
import { PANE_SIZES_KEY } from '@/composables/usePaneSizes'
import { KEYS_REST_MS, REPOSITORY_KEYS_REST_MS } from '@/composables/useGitManager'
import { LARGE_DIFF_LINES } from '@/lib/largeDiff'
import type { FetchAllResult } from '@/types/git'
import App from '../App.vue'

// An app left mounted would go on answering the window's keys and focus, in the tests after it.
enableAutoUnmount(afterEach)

async function mountApp(source: GitDataSource = new MockGitDataSource()) {
  const wrapper = mount(App, { props: { source, comparePaths: SAMPLE_COMPARE_PATHS } })
  await flushPromises()
  return wrapper
}

function statusText(wrapper: Awaited<ReturnType<typeof mountApp>>) {
  return wrapper.get('footer [role="status"]').text()
}

function buttonByText(wrapper: Pick<Awaited<ReturnType<typeof mountApp>>, 'findAll'>, text: string) {
  return wrapper.findAll('button').find((b) => b.text().includes(text))!
}

/** A row of the history or of the changed files: both are listboxes, and their rows options. */
function rowByText(wrapper: Awaited<ReturnType<typeof mountApp>>, text: string) {
  return wrapper.findAll('[role="option"]').find((row) => row.text().includes(text))!
}

/** A branch row in the sidebar, by its exact name. */
function branchRow(wrapper: Awaited<ReturnType<typeof mountApp>>, name: string) {
  return wrapper.findAll('[role="grid"][aria-label$=" branches"] button[aria-pressed]').find((b) => b.find('span.font-mono').text() === name)!
}

/** How many rows the list has at first: the samples, their worktrees folded away. */
const LISTED = sampleRepositories.length

// Checks the wiring between the composable and the components; behaviour details live in their own tests.
describe('App', () => {
  it('shows a loading message until repositories arrive', () => {
    const wrapper = mount(App, { props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS } })
    expect(wrapper.text()).toContain('Loading repositories…')
  })

  it('renders the first repository once loaded', async () => {
    const wrapper = await mountApp()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('inventory-service')
    expect(statusText(wrapper)).toBe('Ready')
    expect(wrapper.text()).toContain('Last fetch: 12 min ago')
  })

  it('switches repository from the sidebar', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, 'pricing-api').trigger('click')
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('pricing-api')
    expect(wrapper.text()).toContain('5 commits · all branches')
  })

  it('marks in the sidebar how each repository stands with its remote, following the open one’s branches', async () => {
    const source = new MockGitDataSource()
    const wrapper = await mountApp(source)
    const mark = (name: string) => wrapper.find(`[role="grid"][aria-label="Repositories"] button[aria-label^="${name} on"] [data-testid="sync-mark"]`)
    expect(mark('warehouse-sync').text()).toBe('↑2 ↓1')
    expect(mark('inventory-service').text()).toBe('↑2')

    // Level now, which the list itself hasn't been read again to say.
    const getBranches = source.getBranches.bind(source)
    source.getBranches = async (repoId) => {
      const branches = await getBranches(repoId)
      return { ...branches, local: branches.local.map((branch) => ({ ...branch, ahead: 0 })) }
    }
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="header-sync"]').exists()).toBe(false)
    expect(mark('inventory-service').exists()).toBe(false)
  })

  it('fetches every repository from the list’s heading: the rows, the header and the end all follow it, and it can be cancelled', async () => {
    const source = new MockGitDataSource(undefined, 0)
    let step: Parameters<GitDataSource['fetchAll']>[0] = () => {}
    let end: (result: FetchAllResult) => void = () => {}
    source.fetchAll = (onStep) => ((step = onStep), new Promise((resolve) => (end = resolve)))
    source.cancelFetchAll = vi.fn(async () => {})
    const wrapper = await mountApp(source)
    const list = wrapper.get('section')
    const header = wrapper.get('header')
    await list.get('button[aria-label="Fetch every repository"]').trigger('click')
    step({ kind: 'fetching', repoId: 'inventory' })
    step({ kind: 'waiting', repoId: 'pricing' })
    await flushPromises()
    expect(list.get('h2').text()).toBe('0 of 2')
    expect(list.findAll('[data-testid="fetch-step"]').map((mark) => mark.attributes('data-kind')).sort()).toEqual(['fetching', 'waiting'])
    expect(buttonByText({ findAll: header.findAll.bind(header) } as typeof wrapper, 'Fetch').attributes('aria-disabled')).toBe('true')

    const [inventory, pricing] = await source.listRepositories()
    step({ kind: 'ended', repository: { ...pricing!, fetchProblem: 'no such host' }, worktrees: [] })
    await flushPromises()
    expect(list.get('h2').text()).toBe('1 of 2')
    expect(list.findAll('[data-testid="not-fetched"]')).toHaveLength(1)
    await list.get('button[aria-label="Cancel fetching every repository"]').trigger('click')
    expect(source.cancelFetchAll).toHaveBeenCalledTimes(1)
    end({ cancelled: true, total: 2, ended: [{ ...pricing!, fetchProblem: 'no such host' }, inventory!], worktrees: [], partlyFetched: [] })
    await flushPromises()
    expect(list.get('h2').text()).toBe('Repositories')
    expect(wrapper.get('[data-testid="toasts"]').text()).toContain('pricing-api: no such host')
  })

  it('tells the history which branches are remote, from the branch list', async () => {
    const source = new MockGitDataSource()
    const getBranches = source.getBranches.bind(source)
    // A remote branch the list doesn't have is styled as local: the badge goes by the list, not the name.
    source.getBranches = async (repoId) => ({ ...(await getBranches(repoId)), remote: [] })
    const wrapper = await mountApp(source)
    const badge = wrapper.findAll('[data-kind]').find((candidate) => candidate.text() === 'origin/main')!
    expect(badge.attributes('data-kind')).toBe('local')

    const listed = await mountApp()
    const remote = listed.findAll('[data-kind]').find((candidate) => candidate.text() === 'origin/main')!
    expect(remote.attributes('data-kind')).toBe('remote')
  })

  it('says so in the diff area when a changed file has no text changes', async () => {
    const source = new MockGitDataSource()
    source.getFileDiff = async () => []
    const wrapper = await mountApp(source)
    expect(wrapper.get('[aria-label="Diff viewer"]').text()).toContain('No text changes to show')
  })

  it('selecting a commit updates the diff panel', async () => {
    const wrapper = await mountApp()
    await rowByText(wrapper, 'Paginate GET /items').trigger('click')
    expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Paginate GET /items')
    expect(wrapper.get('[data-testid="commit-hash"]').text()).toBe('18c4b6f')
    expect(statusText(wrapper)).toBe('Viewing commit 18c4b6f')
  })

  it('shows the repository while its history loads, then the history and diff', async () => {
    const held = heldSource()
    held.hold('getHistory')
    const wrapper = await mountApp(held.source)
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('inventory-service')
    expect(wrapper.text()).toContain('Loading history…')

    await held.callsTo('getHistory')[0]!.release()
    await flushPromises()
    expect(wrapper.text()).not.toContain('Loading history…')
    expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Add reservation expiry job')
    expect(wrapper.get('[data-testid="commit-hash"]').text()).toBe('9f3a1c2')
    expect(wrapper.findAll('[data-testid="unified-diff"] [data-kind="add"]')).toHaveLength(24)
  })

  it('selecting a file shows that file’s diff', async () => {
    const wrapper = await mountApp()
    await rowByText(wrapper, 'application.yml').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('src/main/resources/application.yml')
    expect(wrapper.get('[data-testid="unified-diff"]').text()).toContain('hold-duration: 15m')
  })

  it('summarises a large diff, and draws it when asked', async () => {
    const source = new MockGitDataSource()
    const lines = Array.from({ length: LARGE_DIFF_LINES + 1 }, (_, i) => `+line ${i}`)
    source.getFileDiff = async () => [{ oldStart: 0, newStart: 1, context: '', lines }]
    const wrapper = await mountApp(source)
    expect(wrapper.get('[data-testid="large-diff"]').text()).toContain('2,001 lines added and 0 removed')
    expect(wrapper.find('[data-testid="unified-diff"]').exists()).toBe(false)

    await buttonByText(wrapper, 'Show the diff anyway').trigger('click')
    expect(wrapper.find('[data-testid="large-diff"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="unified-diff"] [data-kind="add"]')).toHaveLength(LARGE_DIFF_LINES + 1)
  })

  describe('following the arrow keys', () => {
    beforeEach(() => {
      // Only the wait for the keys to rest is faked: flushPromises needs a real setImmediate.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    const commitRows = (wrapper: Awaited<ReturnType<typeof mountApp>>) =>
      wrapper.findAll('section[aria-label="Commit graph"] [role="option"]')
    const fileRows = (wrapper: Awaited<ReturnType<typeof mountApp>>) => wrapper.findAll('[aria-label="Changed files"] [role="option"]')
    const selected = (rows: ReturnType<typeof commitRows>) => rows.findIndex((row) => row.attributes('aria-selected') === 'true')

    it('an arrow key in the history moves the highlight at once, and the commit is read when the keys rest', async () => {
      const wrapper = await mountApp()
      await commitRows(wrapper)[0]!.trigger('keydown', { key: 'ArrowDown' })
      await commitRows(wrapper)[1]!.trigger('keydown', { key: 'ArrowDown' })
      await flushPromises()

      expect(selected(commitRows(wrapper))).toBe(2)
      expect(statusText(wrapper)).toBe('Viewing commit c81f5a3')
      expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe("Merge branch 'bugfix/sku-null-check'")
      expect(fileRows(wrapper)).toHaveLength(0)

      await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
      await flushPromises()
      expect(fileRows(wrapper).length).toBeGreaterThan(0)
      expect(wrapper.find('[data-testid="unified-diff"]').exists()).toBe(true)
    })

    it('an arrow key in the changed files moves the highlight at once, and the diff follows when the keys rest', async () => {
      const wrapper = await mountApp()
      await fileRows(wrapper)[0]!.trigger('keydown', { key: 'ArrowDown' })
      await flushPromises()

      expect(selected(fileRows(wrapper))).toBe(1)
      expect(wrapper.get('[aria-label="Diff viewer"]').text()).not.toContain('hold-duration: 15m')

      await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
      await flushPromises()
      expect(wrapper.get('[data-testid="unified-diff"]').text()).toContain('hold-duration: 15m')
    })

    it('an arrow key in the branches selects the next branch at once, and its newest commit is read when the keys rest', async () => {
      const wrapper = await mountApp()
      await branchRow(wrapper, 'feature/stock-reservations').trigger('keydown', { key: 'ArrowDown' })
      await flushPromises()

      expect(branchRow(wrapper, 'main').attributes('aria-pressed')).toBe('true')
      expect(statusText(wrapper)).toBe('Selected main (tip c81f5a3)')
      // Checkout belongs to the branch the keys are on now.
      expect(buttonByText(wrapper, 'Checkout').element.closest('[role="row"]')!.textContent).toContain('main')
      expect(fileRows(wrapper)).toHaveLength(0)

      await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
      await flushPromises()
      expect(fileRows(wrapper).length).toBeGreaterThan(0)
    })

    it('an arrow key in the repositories opens the next one: its name at once, its history when the keys rest', async () => {
      const wrapper = await mountApp()
      await buttonByText(wrapper, 'inventory-service').trigger('keydown', { key: 'ArrowDown' })
      await flushPromises()

      expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('pricing-api')
      expect(statusText(wrapper)).toBe('Opened pricing-api, in C:\\dev\\pricing-api')
      expect(wrapper.text()).toContain('Loading history…')

      // Long enough for a commit or a branch, not for a repository.
      await vi.advanceTimersByTimeAsync(KEYS_REST_MS)
      await flushPromises()
      expect(wrapper.text()).toContain('Loading history…')

      await vi.advanceTimersByTimeAsync(REPOSITORY_KEYS_REST_MS - KEYS_REST_MS)
      await flushPromises()
      expect(wrapper.text()).not.toContain('Loading history…')
      expect(commitRows(wrapper).length).toBeGreaterThan(0)
    })
  })

  it('opens a repository with uncommitted changes on them, and goes between them and its commits', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, 'storefront-web').trigger('click')
    await flushPromises()
    const row = wrapper.get('[data-testid="uncommitted-row"]')
    expect(row.attributes('aria-selected')).toBe('true')
    expect(row.text()).toContain('7 files')
    expect(wrapper.get('[data-testid="commit-button"]').text()).toBe('Commit 2 files to develop')
    expect(wrapper.find('[data-testid="commit-details"]').exists()).toBe(false)
    expect(wrapper.findAll('[aria-label="Staged files"] [role="option"]')).toHaveLength(2)
    expect(wrapper.findAll('[aria-label="Files not staged"] [role="option"]')).toHaveLength(6)

    await rowByText(wrapper, 'checkout/').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="untracked-folder"]').text()).toContain('docs/checkout/flow.md')

    await rowByText(wrapper, 'Ignore IDE files').trigger('click')
    await flushPromises()
    expect(row.attributes('aria-selected')).toBe('false')
    expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Ignore IDE files')

    await row.trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('Viewing uncommitted changes')
    expect(wrapper.get('[data-testid="unified-diff"]').text()).toContain('EmptyCart')
  })

  describe('staging and committing', () => {
    beforeEach(() => {
      HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.open = true
      })
      HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.open = false
      })
    })
    afterEach(() => localStorage.clear())

    async function onStorefront(source: GitDataSource = new MockGitDataSource()) {
      const wrapper = await mountApp(source)
      await buttonByText(wrapper, 'storefront-web').trigger('click')
      await flushPromises()
      return wrapper
    }

    const names = (wrapper: Awaited<ReturnType<typeof mountApp>>, list: string) =>
      wrapper.findAll(`[aria-label="${list}"] [role="option"]`).map((row) => row.find('.truncate').text())

    it('moves a file between the groups with its row’s button, and the whole of one with its heading’s', async () => {
      const wrapper = await onStorefront()
      await rowByText(wrapper, 'theme.css').get('[data-testid="stage-toggle"]').trigger('click')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Staged src/styles/theme.css')
      expect(names(wrapper, 'Staged files')).toContain('theme.css')

      await buttonByText(wrapper, 'Unstage all').trigger('click')
      await flushPromises()
      expect(wrapper.find('[aria-label="Staged files"]').exists()).toBe(false)
      await buttonByText(wrapper, 'Stage all').trigger('click')
      await flushPromises()
      expect(names(wrapper, 'Files not staged')).toEqual(['design-tokens'])
    })

    it('stages a block of a file with its button in the diff, and unstages one from the simple diff', async () => {
      const wrapper = await onStorefront()
      const cartIn = (list: string) => wrapper.findAll(`[aria-label="${list}"] [role="option"]`).find((row) => row.text().includes('CartDrawer.tsx'))!
      await cartIn('Files not staged').trigger('click')
      await flushPromises()
      const toggles = () => wrapper.findAll('[data-testid="run-toggle"]')
      expect(toggles().map((button) => button.attributes('aria-label'))).toEqual([
        'Stage the block at line 13',
        'Stage the block at line 17',
        'Stage the block at line 20',
        'Stage the block at line 24',
      ])
      await toggles()[1]!.trigger('click')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Staged a block of src/cart/CartDrawer.tsx')
      expect(cartIn('Files not staged').attributes('aria-selected')).toBe('true')
      expect(toggles()).toHaveLength(3)

      await cartIn('Staged files').trigger('click')
      await flushPromises()
      await buttonByText(wrapper, 'Simple diff').trigger('click')
      expect(toggles().map((button) => button.text())).toEqual(['Unstage', 'Unstage', 'Unstage'])
      await toggles()[0]!.trigger('click')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Unstaged a block of src/cart/CartDrawer.tsx')
      expect(toggles()).toHaveLength(2)
    })

    it('commits what is staged with the message written, asking first who is committing', async () => {
      const wrapper = await onStorefront()
      await wrapper.get('input[aria-label="Commit summary"]').setValue('Show the empty cart')
      await wrapper.get('[data-testid="commit-button"]').trigger('click')
      await flushPromises()
      const dialog = wrapper.get('dialog[aria-labelledby="identity-title"]')
      expect((dialog.element as HTMLDialogElement).open).toBe(true)

      await dialog.get('input[type="text"]').setValue('Ada Lovelace')
      await dialog.get('input[type="email"]').setValue('ada@example.com')
      await dialog.get('form').trigger('submit')
      await flushPromises()
      expect((dialog.element as HTMLDialogElement).open).toBe(false)
      expect(statusText(wrapper)).toBe('Committed cc00001 to develop: Show the empty cart')
      expect(rowByText(wrapper, 'Show the empty cart').exists()).toBe(true)
      expect(wrapper.find('[aria-label="Staged files"]').exists()).toBe(false)
      expect((wrapper.get('input[aria-label="Commit summary"]').element as HTMLInputElement).value).toBe('')
    })

    it('shows a refused commit under the message, which stays', async () => {
      const source = new MockGitDataSource(undefined, undefined, { name: 'Ada', email: 'ada@example.com' })
      source.commit = async () => {
        throw new Error('The pre-commit hook refused the commit:\nlint failed')
      }
      const wrapper = await onStorefront(source)
      await wrapper.get('input[aria-label="Commit summary"]').setValue('Show the empty cart')
      await wrapper.get('input[aria-label="Commit summary"]').trigger('keydown', { key: 'Enter', ctrlKey: true })
      await flushPromises()
      expect(wrapper.get('[data-testid="commit-failure"]').text()).toContain('lint failed')
      expect((wrapper.get('input[aria-label="Commit summary"]').element as HTMLInputElement).value).toBe('Show the empty cart')
      await wrapper.get('[data-testid="commit-failure"] button').trigger('click')
      expect(wrapper.find('[data-testid="commit-failure"]').exists()).toBe(false)
    })

    it('cancels the questions, committing nothing', async () => {
      const wrapper = await onStorefront()
      await wrapper.get('input[aria-label="Commit summary"]').setValue('Show the empty cart')
      await wrapper.get('[data-testid="commit-button"]').trigger('click')
      await flushPromises()
      await wrapper.get('dialog[aria-labelledby="identity-title"]').findAll('button').find((b) => b.text() === 'Cancel')!.trigger('click')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Nothing was committed')
    })

    it('amends the last commit from "Amend last commit", warning when a remote branch has it, and Push then says why', async () => {
      const wrapper = await onStorefront(new MockGitDataSource(undefined, undefined, { name: 'Ada', email: 'ada@example.com' }))
      await wrapper.get('input[aria-label="Commit summary"]').setValue('Half written')
      await buttonByText(wrapper, 'Push').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="amend-toggle"]').setValue(true)
      await flushPromises()
      const summary = wrapper.get<HTMLInputElement>('input[aria-label="Commit summary"]')
      expect(summary.element.value).toBe('Ignore IDE files')
      expect(wrapper.get('[data-testid="commit-button"]').text()).toBe('Amend 5f8c2a4')
      expect(wrapper.get('[data-testid="amend-warning"]').text()).toMatch(/^origin\/develop already has 5f8c2a4\./)

      await summary.setValue('Ignore IDE and OS files')
      await wrapper.get('[data-testid="commit-button"]').trigger('click')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Amended 5f8c2a4 on develop, now cc00001: Ignore IDE and OS files')
      expect(wrapper.get<HTMLInputElement>('[data-testid="amend-toggle"]').element.checked).toBe(false)
      expect(wrapper.get<HTMLInputElement>('input[aria-label="Commit summary"]').element.value).toBe('Half written')
      expect(buttonByText(wrapper, 'Push').attributes('title')).toMatch(/^develop and origin\/develop have diverged/)
    })

    it('rewords a commit in a repository with nothing changed, from Amend… in its header', async () => {
      const wrapper = await mountApp(new MockGitDataSource(undefined, undefined, { name: 'Ada', email: 'ada@example.com' }))
      expect(wrapper.find('[data-testid="uncommitted-row"]').exists()).toBe(false)
      await wrapper.get('[data-testid="amend-commit"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="uncommitted-row"]').attributes('aria-selected')).toBe('true')
      expect(wrapper.get('[data-testid="amend-note"]').text()).toBe('Nothing is staged, so amending changes only the message')
      expect(wrapper.text()).toContain('Nothing has changed since the last commit')
      await wrapper.get('[data-testid="amend-toggle"]').setValue(false)
      await flushPromises()
      expect(wrapper.find('[data-testid="uncommitted-row"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Add reservation expiry job')
    })

    it('holds Amend… back while an operation runs', async () => {
      const source = new MockGitDataSource()
      let finish = () => {}
      source.fetch = () => new Promise((resolve) => (finish = () => resolve({ message: 'Fetched' })))
      const wrapper = await mountApp(source)
      expect(wrapper.get('[data-testid="amend-commit"]').attributes('disabled')).toBeUndefined()
      await buttonByText(wrapper, 'Fetch').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="amend-commit"]').attributes('disabled')).toBeDefined()
      finish()
      await flushPromises()
      expect(wrapper.get('[data-testid="amend-commit"]').attributes('disabled')).toBeUndefined()
    })

    it('asks who is amending, saying so, when git doesn’t know', async () => {
      const wrapper = await mountApp()
      await wrapper.get('[data-testid="amend-commit"]').trigger('click')
      await flushPromises()
      await wrapper.get('[data-testid="commit-button"]').trigger('click')
      await flushPromises()
      const dialog = wrapper.get('dialog[aria-labelledby="identity-title"]')
      expect((dialog.element as HTMLDialogElement).open).toBe(true)
      expect(dialog.text()).toContain('Save and amend')
    })

    it('offers neither where the host doesn’t', async () => {
      const wrapper = mount(App, { props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: ['checkout'] } })
      await flushPromises()
      expect(wrapper.find('[data-testid="amend-commit"]').exists()).toBe(false)
      await buttonByText(wrapper, 'storefront-web').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="commit-button"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="stage-toggle"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="run-toggle"]').exists()).toBe(false)
      expect(wrapper.get('[data-testid="uncommitted-details"]').text()).toBe('Uncommitted changes')
    })
  })

  it('checks out a branch and moves HEAD to it', async () => {
    const wrapper = await mountApp()
    await branchRow(wrapper, 'bugfix/sku-null-check').trigger('click')
    await buttonByText(wrapper, 'Checkout').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('bugfix/sku-null-check')
    expect(statusText(wrapper)).toBe('Switched to bugfix/sku-null-check')
  })

  it('shows a checkout running: Checkout says Switching… and the header buttons wait', async () => {
    const held = heldSource()
    held.hold('checkout')
    const wrapper = await mountApp(held.source)
    await branchRow(wrapper, 'main').trigger('click')
    await buttonByText(wrapper, 'Checkout').trigger('click')
    await flushPromises()
    expect(buttonByText(wrapper, 'Switching…').attributes('disabled')).toBeDefined()
    for (const label of ['Fetch', 'Pull', 'Push']) expect(buttonByText(wrapper, label).attributes('disabled'), label).toBeDefined()
    expect(statusText(wrapper)).toBe('Switching to main…')

    await held.callsTo('checkout')[0]!.release()
    await flushPromises()
    expect(wrapper.findAll('button').some((button) => button.text() === 'Switching…')).toBe(false)
    expect(buttonByText(wrapper, 'Fetch').attributes('disabled')).toBeUndefined()
  })

  it('checks out a remote branch as a new local branch', async () => {
    const wrapper = await mountApp()
    await branchRow(wrapper, 'origin/release/2.4').trigger('click')
    await buttonByText(wrapper, 'Checkout').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('release/2.4')
    const local = wrapper.findAll('[aria-label="Local branches"] button[aria-pressed]').map((button) => button.text())
    expect(local.some((text) => text.startsWith('release/2.4') && text.includes('HEAD'))).toBe(true)
  })

  it('asks in a dialog before leaving commits behind, and switches only when told to', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false
    })
    const source = new MockGitDataSource()
    const checkout = source.checkout.bind(source)
    source.checkout = async (repoId, target, options) =>
      options?.leaveCommits ? checkout(repoId, target, options) : { kind: 'confirm', commitsLeft: 2 }
    const wrapper = await mountApp(source)
    const dialog = () => wrapper.get('dialog').element as HTMLDialogElement

    await branchRow(wrapper, 'main').trigger('click')
    await buttonByText(wrapper, 'Checkout').trigger('click')
    await flushPromises()
    expect(dialog().open).toBe(true)
    expect(wrapper.get('dialog h2').text()).toBe('Leave 2 commits behind?')
    expect(wrapper.get('dialog').text()).toContain('After switching to main')

    await buttonByText(wrapper, 'Cancel').trigger('click')
    await flushPromises()
    expect(dialog().open).toBe(false)
    expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('feature/stock-reservations')

    await buttonByText(wrapper, 'Checkout').trigger('click')
    await flushPromises()
    await buttonByText(wrapper, 'Switch anyway').trigger('click')
    await flushPromises()
    expect(dialog().open).toBe(false)
    expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('main')
  })

  it('words the question for a single commit left behind', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false
    })
    const source = new MockGitDataSource()
    source.checkout = async () => ({ kind: 'confirm', commitsLeft: 1 })
    const wrapper = await mountApp(source)

    await branchRow(wrapper, 'main').trigger('click')
    await buttonByText(wrapper, 'Checkout').trigger('click')
    await flushPromises()
    expect(wrapper.get('dialog h2').text()).toBe('Leave 1 commit behind?')
    const question = wrapper.get('dialog').text().replace(/\s+/g, ' ')
    expect(question).toContain('HEAD is detached, and 1 commit on it isn’t on any branch.')
    expect(question).toContain('only git’s reflog will still have it, and only for a while.')
    expect(question).toContain('To keep it, create a branch first.')
  })

  it('fetch, pull and push report in the status bar, and what they changed shows', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, 'Fetch').trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('Fetched: everything was up to date')
    expect(wrapper.text()).toContain('Last fetch: just now')
    await buttonByText(wrapper, 'Pull').trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('Already up to date with origin/feature/stock-reservations')
    expect(wrapper.text()).toContain('↑2 vs origin')
    await buttonByText(wrapper, 'Push').trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('Pushed 2 commits to origin/feature/stock-reservations')
    expect(wrapper.text()).not.toContain('↑2 vs origin')
  })

  it('a button that can’t work says why on the button and, when pressed, in the status bar', async () => {
    const repositories = structuredClone(sampleRepositories)
    const inventory = repositories[0]!
    inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/feature/stock-reservations')
    Object.assign(inventory.localBranches[0]!, { ahead: 0, behind: 0, upstream: null })
    const wrapper = await mountApp(new MockGitDataSource(repositories))

    const pull = buttonByText(wrapper, 'Pull')
    expect(pull.attributes('aria-disabled')).toBe('true')
    expect(pull.attributes('title')).toBe('feature/stock-reservations is local only, so there is nothing to pull')
    await pull.trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('feature/stock-reservations is local only, so there is nothing to pull')

    const push = buttonByText(wrapper, 'Push')
    expect(push.attributes('aria-disabled')).toBeUndefined()
    expect(push.attributes('title')).toBe('Push will create origin/feature/stock-reservations and track it')
    await push.trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe(
      'Pushed feature/stock-reservations to origin as a new branch; it now tracks origin/feature/stock-reservations',
    )
    // The branch tracks origin's now, so there is something to pull from and nothing unusual about a push.
    expect(buttonByText(wrapper, 'Pull').attributes('aria-disabled')).toBeUndefined()
    expect(buttonByText(wrapper, 'Pull').attributes('title')).toBeUndefined()
    expect(buttonByText(wrapper, 'Push').attributes('title')).toBeUndefined()
  })

  it('shows a fetch running on its button, with every write button waiting', async () => {
    const held = heldSource()
    const wrapper = await mountApp(held.source)
    await branchRow(wrapper, 'main').trigger('click')
    held.hold('fetch')
    await buttonByText(wrapper, 'Fetch').trigger('click')
    await flushPromises()
    expect(buttonByText(wrapper, 'Fetching…').attributes('disabled')).toBeDefined()
    expect(buttonByText(wrapper, 'Push').attributes('disabled')).toBeDefined()
    expect(statusText(wrapper)).toBe('Fetching…')
    // Checkout waits too, without claiming to switch.
    const checkout = wrapper.findAll('nav button').find((button) => button.text() === 'Checkout')!
    expect(checkout.attributes('disabled')).toBeDefined()
    await held.callsTo('fetch')[0]!.release()
    await flushPromises()
    expect(buttonByText(wrapper, 'Fetch').attributes('disabled')).toBeUndefined()
  })

  it('opens compare mode and swaps the two files', async () => {
    const wrapper = await mountApp()
    await buttonByText(wrapper, 'Compare two files').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('application.yml')
    await wrapper.get('button[aria-label="Swap left and right files"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('application-prod.yml')
    expect(wrapper.get('[data-side="left"][data-cell="del"]').text()).toContain('db.internal')
  })

  it('with no repositories, invites the user to add one and opens it', async () => {
    const source = new MockGitDataSource()
    const all = await source.listRepositories()
    let added = false
    source.listRepositories = async () => (added ? all.filter((repo) => repo.id === 'pricing') : [])
    source.addRepository = async () => {
      added = true
      const repository = all.find((repo) => repo.id === 'pricing')!
      return { repository, listed: [repository], message: 'Added pricing-api' }
    }
    const wrapper = await mountApp(source)
    expect(wrapper.get('h1').text()).toBe('Add a repository to get started')

    await buttonByText(wrapper, 'Add repository…').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('pricing-api')
    expect(statusText(wrapper)).toBe('Added pricing-api')
  })

  it('adds the repositories found in a folder, from the first-run screen', async () => {
    const wrapper = await mountApp(new MockGitDataSource([], 0))
    await buttonByText(wrapper, 'Add repository…').trigger('click')
    const dialog = wrapper.getComponent(AddFolderDialog)
    await vi.waitFor(() => expect(dialog.text()).toContain('13 found'))
    await buttonByText(dialog, 'Untick all').trigger('click')
    await buttonByText(dialog, 'Tick all').trigger('click')
    expect(buttonByText(dialog, 'Add 13 repositories').exists()).toBe(true)
    const row = (name: string) => dialog.findAll('label').find((label) => label.text().startsWith(name))!
    await row('api-gateway').get('input').setValue(false)
    // Its worktree alone would add it all the same.
    await row('api-gateway-hotfix').get('input').setValue(false)
    await row('website').get('input').setValue(false)
    await buttonByText(dialog, 'Add 10 repositories').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('billing-service')
    expect(wrapper.find('button[aria-label="Remove website from the list"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Remove search-index from the list"]').exists()).toBe(true)
    expect(statusText(wrapper)).toBe('Added 10 repositories')
  })

  it('stops looking in a folder, and closes adding nothing', async () => {
    const wrapper = await mountApp(new MockGitDataSource(undefined, 5))
    await wrapper.get('button[aria-label="Add repository"]').trigger('click')
    await flushPromises()
    const dialog = wrapper.getComponent(AddFolderDialog)
    await buttonByText(dialog, 'Stop looking').trigger('click')
    await flushPromises()
    expect(dialog.text()).toContain('Stopped before the end')
    await buttonByText(dialog, 'Cancel').trigger('click')
    expect(dialog.props('search')).toBeNull()
    expect(wrapper.findAll('button[aria-label$="from the list"]')).toHaveLength(LISTED)
  })

  it('reports a failed add on the first-run screen', async () => {
    const source = new MockGitDataSource()
    source.listRepositories = async () => []
    source.addRepository = async () => {
      throw new Error('D:/downloads isn’t inside a git repository')
    }
    const wrapper = await mountApp(source)
    await buttonByText(wrapper, 'Add repository…').trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('Failed: D:/downloads isn’t inside a git repository')
  })

  it('removes a repository from the sidebar', async () => {
    const wrapper = await mountApp()
    await wrapper.get('button[aria-label="Remove storefront-web from the list"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('nav').text()).not.toContain('storefront-web')
    expect(statusText(wrapper)).toBe('Removed storefront-web from the list')
  })

  it('offers only the operations its host does', async () => {
    const offering = async (operations: RepositoryOperation[]) => {
      const wrapper = mount(App, { props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations } })
      await flushPromises()
      await branchRow(wrapper, 'main').trigger('click')
      const labels = wrapper.findAll('button').map((button) => button.text())
      return ['Fetch', 'Pull', 'Push', 'Checkout'].filter((label) => labels.includes(label))
    }
    expect(await offering([])).toEqual([])
    expect(await offering(['checkout'])).toEqual(['Checkout'])
  })

  it('says a repository has no commits yet, in the history and in the diff panel', async () => {
    const source = new MockGitDataSource()
    source.getHistory = async () => ({ commits: [], hasMore: false })
    const wrapper = await mountApp(source)
    expect(wrapper.get('section[aria-label="Commit graph"]').text()).toContain('No commits yet')
    expect(wrapper.get('section[aria-label="Diff viewer"]').text()).toContain('No commits yet')
  })

  it('F5 refreshes the open repository and says so', async () => {
    const wrapper = await mountApp()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F5', cancelable: true }))
    await flushPromises()
    expect(statusText(wrapper)).toBe('Refreshed inventory-service')
    wrapper.unmount()
  })

  it('refreshes on F5 only: any other key is left to do what it does', async () => {
    const source = new MockGitDataSource()
    let listed = 0
    const listRepositories = source.listRepositories.bind(source)
    source.listRepositories = () => {
      listed++
      return listRepositories()
    }
    const wrapper = await mountApp(source)
    const otherKey = new KeyboardEvent('keydown', { key: 'F6', cancelable: true })
    window.dispatchEvent(otherKey)
    await flushPromises()
    expect(listed).toBe(1)
    expect(otherKey.defaultPrevented).toBe(false)
    expect(statusText(wrapper)).toBe('Ready')

    // F5 itself is taken from the browser, which would reload the page and lose the app's state.
    const f5 = new KeyboardEvent('keydown', { key: 'F5', cancelable: true })
    window.dispatchEvent(f5)
    await flushPromises()
    expect(listed).toBe(2)
    expect(f5.defaultPrevented).toBe(true)
    wrapper.unmount()
  })

  it('refreshes quietly when the window regains focus, and stops listening once unmounted', async () => {
    const source = new MockGitDataSource()
    let listed = 0
    const listRepositories = source.listRepositories.bind(source)
    source.listRepositories = () => {
      listed++
      return listRepositories()
    }
    const wrapper = await mountApp(source)
    expect(listed).toBe(1)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(listed).toBe(2)
    expect(statusText(wrapper)).toBe('Ready')

    wrapper.unmount()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(listed).toBe(2)
  })

  it('shows more of a long history from the button at the end of the list', async () => {
    const long = structuredClone(sampleRepositories[0]!)
    long.commits = Array.from({ length: 250 }, (_, i) => ({
      hash: `c${249 - i}`,
      parents: i < 249 ? [`c${248 - i}`] : [],
      message: `Commit ${249 - i}`,
      author: 'You',
      date: new Date(Date.UTC(2026, 0, 1) + (249 - i) * 60_000).toISOString(),
      refs: [],
      files: [],
    }))
    const wrapper = await mountApp(new MockGitDataSource([long]))
    const rows = () => wrapper.findAll('section[aria-label="Commit graph"] [role="option"]')
    expect(rows()).toHaveLength(200)
    await wrapper.get('[data-testid="show-more-history"]').trigger('click')
    await flushPromises()
    expect(rows()).toHaveLength(250)
    expect(wrapper.find('[data-testid="show-more-history"]').exists()).toBe(false)
  })

  it('offers a restart into a downloaded update, from the status bar', async () => {
    let announce: (version: string) => void = () => {}
    const install = vi.fn(async () => {})
    const wrapper = mount(App, {
      props: {
        source: new MockGitDataSource(),
        comparePaths: SAMPLE_COMPARE_PATHS,
        updates: {
          readyVersion: async () => null,
          onReady: (listener: (version: string) => void) => ((announce = listener), () => {}),
          install,
        },
      },
    })
    await flushPromises()
    expect(wrapper.get('footer').text()).not.toContain('Restart now')
    announce('0.2.1')
    await flushPromises()
    await buttonByText(wrapper, 'Version 0.2.1 is ready · Restart now').trigger('click')
    expect(install).toHaveBeenCalledTimes(1)
  })

  it('compares a file on a branch, picked from the branch’s file list', async () => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open')
    })
    const wrapper = await mountApp()
    await buttonByText(wrapper, 'Compare two files…').trigger('click')
    await flushPromises()
    await wrapper.get('select[aria-label="Right file: version"]').setValue('origin/release/2.4')
    await flushPromises()
    await wrapper.get('button[aria-label="Browse for the right file"]').trigger('click')
    await flushPromises()
    const dialog = wrapper.get('dialog[aria-labelledby="branch-files-title"]')
    expect(dialog.attributes('open')).toBeDefined()
    await dialog.findAll('li button').find((button) => button.text() === 'pom.xml')!.trigger('click')
    await flushPromises()
    expect(dialog.attributes('open')).toBeUndefined()
    expect(wrapper.get<HTMLInputElement>('#gm-right').element.value).toBe('pom.xml')
    expect(wrapper.get('[data-testid="right-label"]').text()).toBe('origin/release/2.4 · pom.xml')
  })

  it('offers Browse… on a working-tree side only where the host has a file picker', async () => {
    const withPicker = mount(App, {
      props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, canChooseFiles: true },
    })
    await flushPromises()
    await buttonByText(withPicker, 'Compare two files…').trigger('click')
    expect(withPicker.find('button[aria-label="Browse for the left file"]').exists()).toBe(true)
    const withoutPicker = await mountApp()
    await buttonByText(withoutPicker, 'Compare two files…').trigger('click')
    expect(withoutPicker.find('button[aria-label="Browse for the left file"]').exists()).toBe(false)
  })

  it('shows the repositories in the view picked in their menu, also after a restart', async () => {
    const rows = (wrapper: Awaited<ReturnType<typeof mountApp>>) => wrapper.get('[role="grid"][aria-label="Repositories"]').text()
    const wrapper = await mountApp()
    expect(rows(wrapper)).not.toContain('C:\\dev\\pricing-api')
    await wrapper.get('button[aria-label="List options"]').trigger('click')
    await wrapper.findAll('[role="menuitemradio"]').find((item) => item.text() === 'Detailed')!.trigger('click')
    expect(rows(wrapper)).toContain('C:\\dev\\pricing-api')
    expect(rows(await mountApp())).toContain('C:\\dev\\pricing-api')
  })

  it('sorts by the latest commit when that is picked, which opening one doesn’t change, and lists Compare’s by name', async () => {
    const names = (wrapper: Awaited<ReturnType<typeof mountApp>>) =>
      wrapper.findAll('[aria-label="Repositories"] [aria-pressed]').map((row) => row.attributes('aria-label')!.split(' ')[0])
    const wrapper = await mountApp()
    const byName = ['build-tools', 'dotfiles', 'inventory-service', 'pricing-api', 'storefront-web', 'support-portal', 'theme-tokens', 'warehouse-sync']
    expect(names(wrapper)).toEqual(byName)
    await wrapper.get('button[aria-label="List options"]').trigger('click')
    await wrapper.findAll('[role="menuitemradio"]').find((item) => item.text() === 'Latest commit')!.trigger('click')
    const sorted = ['inventory-service', 'pricing-api', 'storefront-web', 'build-tools', 'dotfiles', 'support-portal', 'theme-tokens', 'warehouse-sync']
    expect(names(wrapper)).toEqual(sorted)

    await wrapper.get('[aria-label="dotfiles on main, no remote"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('dotfiles')
    window.dispatchEvent(new Event('blur'))
    await flushPromises()
    expect(names(wrapper)).toEqual(sorted)

    await wrapper.get('button[aria-label="Pin pricing-api"]').trigger('click')
    expect(names(wrapper)[0]).toBe('pricing-api')
    await buttonByText(wrapper, 'Compare').trigger('click')
    await flushPromises()
    const options = wrapper.findAll('select').map((select) => select.findAll('option').map((option) => option.text()))
    // The worktrees too, each saying whose it is, but not the one whose folder has gone: there is no file to take from it.
    const [first, ...others] = byName
    const offered = [first!, 'build-tools-gradle (build-tools)', 'build-tools-release (build-tools)', ...others]
    expect(options.some((texts) => offered.every((name, index) => texts[index]?.startsWith(name)))).toBe(true)
  })

  it('unfolds a repository’s worktrees and folds them away again, but for the one that is open', async () => {
    const wrapper = await mountApp()
    const names = () => wrapper.findAll('[aria-label="Repositories"] [aria-pressed]').map((row) => row.attributes('aria-label')!.split(' ')[0])
    const fold = wrapper.get('button[aria-label="Worktrees of build-tools"]')
    await fold.trigger('click')
    expect(names().slice(0, 5)).toEqual(['build-tools', 'build-tools-gradle', 'build-tools-old', 'build-tools-release', 'dotfiles'])
    await wrapper.get('[aria-label^="build-tools-gradle on"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('build-tools-gradle')
    await fold.trigger('click')
    expect(names().slice(0, 3)).toEqual(['build-tools', 'build-tools-gradle', 'dotfiles'])
  })

  it('goes to the box that finds a repository with Ctrl+K, but not from a dialog, and opens what it finds', async () => {
    const wrapper = mount(App, { props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS }, attachTo: document.body })
    const ctrlK = (init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true, ...init })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    // Before the list is there, there is nowhere to go.
    expect(ctrlK()).toBe(false)
    await flushPromises()
    const findBox = () => wrapper.find<HTMLInputElement>('input[aria-label="Find a repository"]')
    expect(findBox().exists()).toBe(false)
    for (const other of [{ ctrlKey: false }, { altKey: true }, { shiftKey: true }, { metaKey: true }, { key: 'j' }]) expect(ctrlK(other)).toBe(false)

    const dialog = wrapper.get('dialog').element
    dialog.setAttribute('open', '')
    expect(ctrlK()).toBe(false)
    await flushPromises()
    expect(findBox().exists()).toBe(false)
    dialog.removeAttribute('open')

    expect(ctrlK()).toBe(true)
    await flushPromises()
    const box = findBox()
    expect(document.activeElement).toBe(box.element)
    await box.setValue('front')
    expect(wrapper.findAll('[aria-label="Repositories"] [role="row"]')).toHaveLength(1)
    await box.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('storefront-web')
    expect(findBox().exists()).toBe(false)
    expect(wrapper.findAll('[aria-label="Repositories"] [role="row"]')).toHaveLength(LISTED)
    wrapper.unmount()
    expect(ctrlK()).toBe(false)
  })

  it('shows only the repositories a filter matches, keeping the open one’s row and the box, and all of them once it is off', async () => {
    const wrapper = await mountApp()
    const shown = () => wrapper.findAll('[role="grid"][aria-label="Repositories"] button[aria-pressed]').map((row) => row.attributes('aria-label')!.split(' ')[0])
    const filter = (name: string) => wrapper.find(`[role="group"][aria-label="Filter repositories"] button[aria-label^="${name}"]`)
    await wrapper.get('button[aria-label="Find or filter repositories"]').trigger('click')
    expect(filter('Anything').attributes('aria-label')).toBe('Anything that needs attention: 6 repositories')
    await filter('Commits to push').trigger('click')
    expect(filter('Commits to push').attributes('aria-pressed')).toBe('true')
    expect(shown()).toEqual(['inventory-service', 'storefront-web', 'warehouse-sync'])

    await buttonByText(wrapper, 'Push').trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toContain('Pushed 2 commits')
    expect(filter('Commits to push').text()).toBe('2')
    expect(shown()).toEqual(['inventory-service', 'storefront-web', 'warehouse-sync'])
    await wrapper.get('[role="grid"] button[aria-label^="warehouse-sync on"]').trigger('click')
    await flushPromises()
    expect(shown()).toEqual(['storefront-web', 'warehouse-sync'])

    await filter('Commits to push').trigger('click')
    expect(shown()).toHaveLength(LISTED)
  })

  it('shows the box that finds a branch with Ctrl+B, but not from a dialog, and selects what it finds without checking it out', async () => {
    const wrapper = mount(App, { props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS }, attachTo: document.body })
    const ctrlB = (init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true, ...init })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    const findBox = () => wrapper.find<HTMLInputElement>('input[aria-label="Find a branch"]')
    const branchRows = () => wrapper.findAll('[aria-label="Local branches"] [role="row"], [aria-label="Remote branches"] [role="row"]')
    expect(ctrlB()).toBe(false)
    await flushPromises()
    for (const other of [{ ctrlKey: false }, { altKey: true }, { shiftKey: true }, { metaKey: true }]) expect(ctrlB(other)).toBe(false)

    const dialog = wrapper.get('dialog').element
    dialog.setAttribute('open', '')
    expect(ctrlB()).toBe(false)
    dialog.removeAttribute('open')

    expect(ctrlB()).toBe(true)
    await flushPromises()
    expect(document.activeElement).toBe(findBox().element)
    await findBox().setValue('sku')
    expect(branchRows()).toHaveLength(2)
    await findBox().trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.get('[aria-label="Local branches"] button[aria-pressed="true"]').text()).toContain('bugfix/sku-null-check')
    expect(wrapper.get('[data-testid="header-branch"]').text()).toContain('feature/stock-reservations')
    expect(findBox().exists()).toBe(false)
    expect(branchRows()).toHaveLength(7)

    await ctrlB()
    await flushPromises()
    await findBox().setValue('zzz')
    await wrapper
      .findAll('[aria-label="Repositories"] button[aria-pressed]')
      .find((button) => button.text().includes('pricing-api'))!
      .trigger('click')
    await flushPromises()
    expect(findBox().element.value).toBe('')
    expect(branchRows().length).toBeGreaterThan(0)
    wrapper.unmount()
    expect(ctrlB()).toBe(false)
  })

  describe('cloning', () => {
    function stubDialogs() {
      HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '')
      })
      HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open')
      })
    }

    async function cloneThroughDialog(wrapper: Awaited<ReturnType<typeof mountApp>>) {
      const dialog = wrapper.get('dialog[aria-labelledby="clone-title"]')
      expect(dialog.attributes('open')).toBeDefined()
      await buttonByText(wrapper, 'Browse…').trigger('click')
      await flushPromises()
      expect(dialog.get('[data-testid="clone-folder"]').text()).toBe('C:\\dev')
      await dialog.get('input[placeholder^="https://"]').setValue('https://example.com/team/tools.git')
      await dialog.get('form').trigger('submit')
      await vi.waitFor(() => expect(wrapper.get('[data-testid="header-repo"]').text()).toBe('tools'))
      expect(dialog.attributes('open')).toBeUndefined()
    }

    it('clones from the sidebar’s Clone button, then lists and opens the clone', async () => {
      stubDialogs()
      const wrapper = await mountApp(new MockGitDataSource(undefined, 0))
      await wrapper.get('button[aria-label="Clone repository"]').trigger('click')
      await cloneThroughDialog(wrapper)
      expect(statusText(wrapper)).toBe('Cloned tools, in C:\\dev\\tools')
      expect(wrapper.get('nav [aria-label="tools on main"]').attributes('aria-pressed')).toBe('true')
    })

    it('clones from the first-run screen', async () => {
      stubDialogs()
      const wrapper = await mountApp(new MockGitDataSource([], 0))
      await buttonByText(wrapper, 'Clone repository…').trigger('click')
      await cloneThroughDialog(wrapper)
    })

    it('offers Clone only on a host that clones', async () => {
      const wrapper = mount(App, {
        props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: ['checkout'] },
      })
      await flushPromises()
      expect(wrapper.find('button[aria-label="Clone repository"]').exists()).toBe(false)
    })
  })

  describe('deleting a branch', () => {
    type Wrapper = Awaited<ReturnType<typeof mountApp>>
    const deleteButton = (wrapper: Wrapper, name: string) => wrapper.get(`button[aria-label="Delete ${name}"]`)

    async function selectAndDelete(wrapper: Wrapper, name: string) {
      await branchRow(wrapper, name).trigger('click')
      await deleteButton(wrapper, name).trigger('click')
      await flushPromises()
    }

    const questionOf = (wrapper: Wrapper) => {
      const dialog = wrapper.findAll('dialog').find((candidate) => candidate.find('h2').text().startsWith('Delete '))!
      return { dialog, answer: (label: string) => dialog.findAll('button').find((button) => button.text() === label)!.trigger('click') }
    }

    beforeEach(() => {
      HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '')
      })
      HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open')
      })
    })

    it('deletes a local branch from its row', async () => {
      const wrapper = await mountApp()
      await selectAndDelete(wrapper, 'bugfix/sku-null-check')
      expect(statusText(wrapper)).toBe('Deleted bugfix/sku-null-check (was 2d6e914)')
      expect(branchRow(wrapper, 'bugfix/sku-null-check')).toBeUndefined()
      expect(branchRow(wrapper, 'feature/stock-reservations').attributes('aria-pressed')).toBe('true')
    })

    it('asks about a remote branch, and deletes its local copy with it when asked to', async () => {
      const wrapper = await mountApp()
      await selectAndDelete(wrapper, 'origin/bugfix/sku-null-check')
      const { dialog, answer } = questionOf(wrapper)
      expect(dialog.attributes('open')).toBeDefined()
      await answer('Cancel')
      expect(dialog.attributes('open')).toBeUndefined()
      expect(branchRow(wrapper, 'origin/bugfix/sku-null-check')).toBeDefined()

      await selectAndDelete(wrapper, 'origin/bugfix/sku-null-check')
      await dialog.get('input[type="checkbox"]').setValue(true)
      await answer('Delete both')
      await flushPromises()
      expect(branchRow(wrapper, 'origin/bugfix/sku-null-check')).toBeUndefined()
      expect(branchRow(wrapper, 'bugfix/sku-null-check')).toBeUndefined()
    })

    it('marks the local copy of a deleted remote branch, in its row and, once it is checked out, in the header', async () => {
      const wrapper = await mountApp()
      const tracking = (name: string) => branchRow(wrapper, name).find('[data-testid="branch-tracking"]')
      expect(tracking('bugfix/sku-null-check').exists()).toBe(false)

      await selectAndDelete(wrapper, 'origin/bugfix/sku-null-check')
      await questionOf(wrapper).answer('Delete')
      await flushPromises()
      expect(tracking('bugfix/sku-null-check').text()).toBe('remote deleted')
      expect(tracking('bugfix/sku-null-check').attributes('data-kind')).toBe('warning')

      await branchRow(wrapper, 'bugfix/sku-null-check').trigger('click')
      await buttonByText(wrapper, 'Checkout').trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="header-sync"]').text()).toBe('origin/bugfix/sku-null-check was deleted')
    })

    it('says on the button that a delete is running, once it is more than a look at the branch', async () => {
      const held = heldSource()
      const wrapper = await mountApp(held.source)
      held.hold('previewDelete', 'deleteBranch')
      await selectAndDelete(wrapper, 'bugfix/sku-null-check')
      expect(wrapper.find('button[aria-label^="Deleting "]').exists()).toBe(false)
      await held.callsTo('previewDelete')[0]!.release()
      await flushPromises()
      expect(wrapper.find('button[aria-label="Deleting bugfix/sku-null-check…"]').exists()).toBe(true)
      await held.callsTo('deleteBranch')[0]!.release()
      await flushPromises()
      expect(wrapper.find('button[aria-label^="Deleting "]').exists()).toBe(false)
    })

    it('says in the status bar why the checked-out branch stays, when its bin is pressed', async () => {
      const wrapper = await mountApp()
      await deleteButton(wrapper, 'feature/stock-reservations').trigger('click')
      await flushPromises()
      expect(statusText(wrapper)).toBe('feature/stock-reservations is checked out: check out another branch to delete it')
      expect(branchRow(wrapper, 'feature/stock-reservations')).toBeDefined()
    })

    it('says in the status bar why a branch another worktree has checked out can be neither checked out nor deleted', async () => {
      const wrapper = await mountApp()
      await buttonByText(wrapper, 'build-tools').trigger('click')
      await flushPromises()
      await branchRow(wrapper, 'spike/gradle-9')!.trigger('click')
      await flushPromises()
      const held = 'spike/gradle-9 is checked out in C:\\dev\\build-tools-gradle'
      await buttonByText(wrapper, 'Checkout').trigger('click')
      expect(statusText(wrapper)).toBe(`${held}, and a branch can be checked out in only one folder at a time`)
      await deleteButton(wrapper, 'spike/gradle-9').trigger('click')
      expect(statusText(wrapper)).toBe(`${held}: check out another branch there to delete it, or run “git worktree prune” if that folder has gone`)
      expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('main')
      expect(branchRow(wrapper, 'spike/gradle-9')).toBeDefined()
    })

    it('asks about the remote’s default branch as about any other, warning what it is, and shows the remote’s refusal', async () => {
      const wrapper = await mountApp()
      await selectAndDelete(wrapper, 'origin/main')
      const { dialog, answer } = questionOf(wrapper)
      expect(dialog.get('[data-testid="listed-as-default"]').text()).toContain('default branch')
      await answer('Delete')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Failed: origin/main is its remote’s default branch, which can’t be deleted here')
      expect(branchRow(wrapper, 'origin/main')).toBeDefined()
    })

    it('offers Delete only on a host that deletes branches', async () => {
      const wrapper = mount(App, {
        props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: ['checkout'] },
      })
      await flushPromises()
      await branchRow(wrapper, 'main').trigger('click')
      expect(wrapper.find('button[aria-label^="Delete "]').exists()).toBe(false)
    })
  })

  describe('creating a branch', () => {
    function stubDialogs() {
      HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '')
      })
      HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open')
      })
    }

    const newBranchDialog = (wrapper: Awaited<ReturnType<typeof mountApp>>) => wrapper.get('dialog[aria-labelledby="new-branch-title"]')

    it('creates a branch from the sidebar’s New branch button, switches to it and selects it', async () => {
      stubDialogs()
      const wrapper = await mountApp()
      await wrapper.get('button[aria-label="New branch…"]').trigger('click')
      const dialog = newBranchDialog(wrapper)
      expect(dialog.attributes('open')).toBeDefined()
      await dialog.get('input[type="text"]').setValue('topic')
      await dialog.get('form').trigger('submit')
      await flushPromises()

      expect(dialog.attributes('open')).toBeUndefined()
      expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('topic')
      expect(statusText(wrapper)).toBe(
        'Switched to a new branch topic, from feature/stock-reservations',
      )
      expect(branchRow(wrapper, 'topic').attributes('aria-pressed')).toBe('true')
    })

    it('marks the new branch local only, in its row and in the header, until it is pushed', async () => {
      stubDialogs()
      const wrapper = await mountApp()
      await wrapper.get('button[aria-label="New branch…"]').trigger('click')
      await newBranchDialog(wrapper).get('input[type="text"]').setValue('topic')
      await newBranchDialog(wrapper).get('form').trigger('submit')
      await flushPromises()
      const tracking = () => branchRow(wrapper, 'topic').find('[data-testid="branch-tracking"]')
      expect(tracking().text()).toBe('local only')
      expect(wrapper.get('[data-testid="header-sync"]').text()).toBe('local only')

      await buttonByText(wrapper, 'Push').trigger('click')
      await flushPromises()
      expect(tracking().exists()).toBe(false)
      expect(wrapper.find('[data-testid="header-sync"]').exists()).toBe(false)
    })

    it('starts the branch from the commit selected in the history, and shows a refusal in the dialog', async () => {
      stubDialogs()
      const wrapper = await mountApp()
      await rowByText(wrapper, 'Reserve stock at checkout').trigger('click')
      await flushPromises()
      await wrapper.get('button[aria-label="New branch…"]').trigger('click')
      const dialog = newBranchDialog(wrapper)
      await dialog.get('input[type="radio"][value="commit"]').setValue(true)
      await dialog.get('input[type="checkbox"]').setValue(false)
      await dialog.get('input[type="text"]').setValue('topic')
      await dialog.get('form').trigger('submit')
      await flushPromises()
      expect(statusText(wrapper)).toBe('Created topic from 4e7b0d9')
      expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('feature/stock-reservations')

      // The source refuses what the dialog can't know about: here, a name taken since it opened.
      const source = new MockGitDataSource()
      source.createBranch = async () => {
        throw new Error('A local branch topic already exists')
      }
      const refusing = await mountApp(source)
      await refusing.get('button[aria-label="New branch…"]').trigger('click')
      await newBranchDialog(refusing).get('input[type="text"]').setValue('topic')
      await newBranchDialog(refusing).get('form').trigger('submit')
      await flushPromises()
      expect(newBranchDialog(refusing).attributes('open')).toBeDefined()
      expect(newBranchDialog(refusing).get('[role="alert"]').text()).toBe('A local branch topic already exists')
      await newBranchDialog(refusing).findAll('button').find((button) => button.text() === 'Cancel')!.trigger('click')
      expect(newBranchDialog(refusing).attributes('open')).toBeUndefined()
    })

    it('splits remote branches by the remotes’ real names, in the list and in the dialog', async () => {
      stubDialogs()
      const source = new MockGitDataSource()
      const getBranches = source.getBranches.bind(source)
      source.getBranches = async (repoId) => {
        const branches = await getBranches(repoId)
        const tipHash = branches.remote[0]!.tipHash
        const teamSub = [{ name: 'team/sub/main', tipHash }, { name: 'team/sub/topic', tipHash }]
        return { ...branches, remote: [...branches.remote, ...teamSub], remotes: [...branches.remotes, 'team/sub'] }
      }
      const wrapper = await mountApp(source)
      expect(wrapper.get('nav').text()).toContain('Remote · origin, team/sub')

      // team/sub/main is main's, which is here already; team/sub/topic would check out as topic.
      await branchRow(wrapper, 'team/sub/main').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('nav button').some((button) => button.text() === 'Checkout')).toBe(false)
      await branchRow(wrapper, 'team/sub/topic').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('nav button').some((button) => button.text() === 'Checkout')).toBe(true)

      await wrapper.get('button[aria-label="New branch…"]').trigger('click')
      await newBranchDialog(wrapper).get('input[type="text"]').setValue('topic')
      expect(newBranchDialog(wrapper).text()).toContain('team/sub/topic already exists: check it out to work on it')
    })

    it('offers New branch only on a host that creates branches', async () => {
      const without = mount(App, {
        props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, operations: ['checkout'] },
      })
      await flushPromises()
      expect(without.find('button[aria-label="New branch…"]').exists()).toBe(false)
    })

    it('offers New branch wherever a branch could start: from a branch though the history didn’t load, or from a commit though there are no branches', async () => {
      const newBranchButton = async (change: (source: MockGitDataSource) => void) => {
        const source = new MockGitDataSource()
        change(source)
        return (await mountApp(source)).find('button[aria-label="New branch…"]')
      }
      const noHistory = (source: MockGitDataSource) => (source.getHistory = async () => ({ commits: [], hasMore: false }))
      const noBranches = (source: MockGitDataSource) => (source.getBranches = async () => ({ local: [], remote: [], remotes: [] }))

      expect((await newBranchButton(noHistory)).exists()).toBe(true)
      expect((await newBranchButton(noBranches)).exists()).toBe(true)
      expect((await newBranchButton((source) => (noHistory(source), noBranches(source)))).exists()).toBe(false)
    })
  })

  describe('resizable panes', () => {
    afterEach(() => localStorage.clear())

    const divider = (wrapper: Awaited<ReturnType<typeof mountApp>>, label: string) =>
      wrapper.findAllComponents(PaneDivider).find((d) => d.props('label') === label)!

    const openStorefront = async (wrapper: Awaited<ReturnType<typeof mountApp>>) => {
      await wrapper.findAll('[aria-label="Repositories"] button').find((b) => b.text().startsWith('storefront-web'))!.trigger('click')
      await flushPromises()
    }

    it('has a divider for each pane boundary, the one above Stashes only while there are stashes', async () => {
      const wrapper = await mountApp()
      const labels = () => wrapper.findAllComponents(PaneDivider).map((d) => d.props('label'))
      const others = ['Resize the sidebar', 'Resize the diff panel', 'Resize the file list']
      expect(labels()).toEqual(['Resize the repository list', ...others])

      await openStorefront(wrapper)
      expect(labels()).toEqual(['Resize the repository list', 'Resize the stashes', ...others])
    })

    it('sizes each pane from its divider, remembers it, and puts it back on reset', async () => {
      const wrapper = await mountApp()
      await openStorefront(wrapper)
      const root = wrapper.get('div')
      const panes = [
        ['Resize the sidebar', '--gm-sidebar-size', wrapper.get('nav')],
        ['Resize the repository list', '--gm-repositories-size', wrapper.get('nav section')],
        ['Resize the stashes', '--gm-stashes-size', wrapper.get('[aria-label="Stashes"]')],
        ['Resize the diff panel', '--gm-diff-size', wrapper.get('[aria-label="Diff viewer"]')],
        ['Resize the file list', '--gm-file-list-size', wrapper.get('[aria-label="Diff viewer"] .border-r')],
      ] as const
      for (const [label, variable, pane] of panes) {
        expect(pane.classes().some((c) => c.includes(variable))).toBe(false)
        divider(wrapper, label).vm.$emit('resize', 333)
        await wrapper.vm.$nextTick()
        expect(root.attributes('style')).toContain(`${variable}: 333px`)
        expect(pane.classes().some((c) => c.includes(`var(${variable})`))).toBe(true)
      }
      expect(JSON.parse(localStorage.getItem(PANE_SIZES_KEY)!)).toEqual({
        sidebar: 333,
        repositories: 333,
        stashes: 333,
        diff: 333,
        fileList: 333,
      })

      for (const [label, variable, pane] of panes) {
        divider(wrapper, label).vm.$emit('reset')
        await wrapper.vm.$nextTick()
        expect(root.attributes('style') ?? '').not.toContain(variable)
        expect(pane.classes().some((c) => c.includes(variable))).toBe(false)
      }
      expect(localStorage.getItem(PANE_SIZES_KEY)).toBe('{}')
    })

    it('starts from the remembered sizes', async () => {
      localStorage.setItem(PANE_SIZES_KEY, '{"sidebar":340}')
      const wrapper = await mountApp()
      expect(wrapper.get('div').attributes('style')).toContain('--gm-sidebar-size: 340px')
    })
  })

  it('shows a failure as a toast naming the repository, as well as in the status bar, until it is dismissed', async () => {
    const source = new MockGitDataSource()
    source.fetch = async () => {
      throw new Error('could not reach origin')
    }
    const wrapper = await mountApp(source)
    await buttonByText(wrapper, 'Fetch').trigger('click')
    await flushPromises()

    const toast = () => wrapper.get('[data-testid="toasts"]').find('[data-kind="failure"]')
    expect(toast().attributes('role')).toBe('alert')
    expect(toast().get('[data-testid="toast-context"]').text()).toBe('inventory-service')
    expect(toast().get('p').text()).toBe('Failed: could not reach origin')
    expect(statusText(wrapper)).toBe('Failed: could not reach origin')

    await toast().get('button[aria-label="Dismiss"]').trigger('click')
    expect(toast().exists()).toBe(false)
    expect(statusText(wrapper)).toBe('Failed: could not reach origin')
  })

  it('applies a custom accent colour', async () => {
    const wrapper = mount(App, {
      props: { source: new MockGitDataSource(), comparePaths: SAMPLE_COMPARE_PATHS, accent: '#F0A35E' },
    })
    expect(wrapper.get('div').attributes('style')).toContain('--color-gm-accent: #F0A35E')
  })
})

describe('App showing a commit’s details', () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
      this.open = true
    })
    HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
      this.open = false
    })
  })

  const selectedCommit = (wrapper: Awaited<ReturnType<typeof mountApp>>) =>
    wrapper.get('[role="listbox"][aria-label="Commits"] [aria-selected="true"]').text()

  it('goes to a parent clicked in the header, selecting it in the history', async () => {
    const wrapper = await mountApp()
    await wrapper.get('button[aria-label="Go to parent 4e7b0d9"]').trigger('click')
    await flushPromises()
    expect(selectedCommit(wrapper)).toContain('Reserve stock at checkout')
    expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Reserve stock at checkout')
  })

  it('copies the full hash with the header’s Copy button', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    try {
      const wrapper = await mountApp()
      await wrapper.get('button[aria-label="Copy the full hash"]').trigger('click')
      await flushPromises()
      expect(writeText).toHaveBeenCalledWith('9f3a1c2')
      expect(statusText(wrapper)).toBe('Copied the full hash of 9f3a1c2')
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
  })

  it('asks in a dialog before looking far back for a parent, and goes on when told to', async () => {
    const source = new MockGitDataSource([longRepository('long', 450)])
    const locate = source.locateCommit.bind(source)
    // As if the parent were more than PARENT_SEARCH_LIMIT commits back: found only in the whole history.
    source.locateCommit = async (repoId, hash, within) => (within === null ? locate(repoId, hash, null) : { kind: 'further' })
    const wrapper = await mountApp(source)
    await rowByText(wrapper, 'Commit 250').trigger('click')
    await flushPromises()
    const dialog = () => wrapper.findAll('dialog').find((candidate) => candidate.text().includes('commits back'))!

    await wrapper.get('button[aria-label="Go to parent c249"]').trigger('click')
    await flushPromises()
    expect((dialog().element as HTMLDialogElement).open).toBe(true)
    expect(dialog().get('h2').text()).toBe('Load more than 5,000 commits?')
    expect(dialog().text()).toContain('c249 is more than 5,000 commits back')

    await dialog().findAll('button').find((button) => button.text() === 'Load them')!.trigger('click')
    await flushPromises()
    expect((dialog().element as HTMLDialogElement).open).toBe(false)
    expect(selectedCommit(wrapper)).toContain('Commit 249')
  })

  it('leaves the history alone when the dialog is cancelled', async () => {
    const source = new MockGitDataSource([longRepository('long', 450)])
    source.locateCommit = async () => ({ kind: 'further' })
    const wrapper = await mountApp(source)
    await rowByText(wrapper, 'Commit 250').trigger('click')
    await flushPromises()
    await wrapper.get('button[aria-label="Go to parent c249"]').trigger('click')
    await flushPromises()
    const dialog = wrapper.findAll('dialog').find((candidate) => candidate.text().includes('commits back'))!
    await dialog.findAll('button').find((button) => button.text() === 'Cancel')!.trigger('click')
    await flushPromises()
    expect(statusText(wrapper)).toBe('Didn’t look further back for c249')
    expect(selectedCommit(wrapper)).toContain('Commit 250')
  })

  describe('discarding, stashing, and blocked changes', () => {
    beforeEach(() => {
      HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
        this.open = true
      })
      HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
        this.open = false
      })
    })

    type Wrapper = Awaited<ReturnType<typeof mountApp>>

    async function onStorefront(props: { operations?: RepositoryOperation[]; source?: GitDataSource } = {}) {
      const source = new MockGitDataSource(undefined, 0)
      const wrapper = mount(App, { props: { source, comparePaths: SAMPLE_COMPARE_PATHS, ...props } })
      await flushPromises()
      await wrapper.findAll('button[aria-pressed]').find((b) => b.text().includes('storefront-web'))!.trigger('click')
      await flushPromises()
      return wrapper
    }
    const openDialog = (wrapper: Wrapper) => wrapper.findAll('dialog').find((dialog) => (dialog.element as HTMLDialogElement).open)
    const press = async (wrapper: Wrapper, testId: string) => {
      await wrapper.get(`[data-testid="${testId}"]`).trigger('click')
      await flushPromises()
    }
    const answer = async (wrapper: Wrapper, label: string) => {
      await openDialog(wrapper)!.findAll('button').find((button) => button.text() === label)!.trigger('click')
      await flushPromises()
    }
    const unstagedRow = (wrapper: Wrapper, path: string) =>
      wrapper.get('[aria-label="Files not staged"]').findAll('[role="option"]').find((row) => row.text().includes(path))
    const stashRows = (wrapper: Wrapper) => wrapper.findAll('[data-testid="stash-row"]')

    it('asks before discarding the selected file, naming it and saying what happens to it', async () => {
      const wrapper = await onStorefront()
      await unstagedRow(wrapper, 'theme.css')!.trigger('click')
      await press(wrapper, 'discard-selected-file')
      expect(openDialog(wrapper)!.get('h2').text()).toBe('Discard src/styles/theme.css?')
      expect(openDialog(wrapper)!.get('p').text()).toBe('The file goes back to how it was in the last commit. This can’t be undone.')
      expect(openDialog(wrapper)!.findAll('li').map((item) => item.text())).toEqual(['src/styles/theme.css'])

      await answer(wrapper, 'Cancel')
      expect(openDialog(wrapper)).toBeUndefined()
      expect(unstagedRow(wrapper, 'theme.css')).toBeDefined()

      await press(wrapper, 'discard-selected-file')
      await answer(wrapper, 'Discard')
      expect(statusText(wrapper)).toBe('Discarded src/styles/theme.css')
      expect(unstagedRow(wrapper, 'theme.css')).toBeUndefined()
    })

    it('asks before discarding one block', async () => {
      const wrapper = await onStorefront()
      await unstagedRow(wrapper, 'CartDrawer.tsx')!.trigger('click')
      await flushPromises()
      await press(wrapper, 'run-discard')
      expect(openDialog(wrapper)!.get('h2').text()).toMatch(/^Discard block at line \d+\?$/)
      await answer(wrapper, 'Discard block')
      expect(statusText(wrapper)).toBe('Discarded a block of src/cart/CartDrawer.tsx')
    })

    it('asks before discarding everything, says what happens to each kind of file, and counts those it doesn’t name', async () => {
      const wrapper = await onStorefront()
      await press(wrapper, 'discard-all')
      const dialog = openDialog(wrapper)!
      expect(dialog.get('h2').text()).toBe('Discard all 6 changed files?')
      expect(dialog.findAll('p').map((effect) => effect.text())).toEqual([
        '3 files go back to how they were in the last commit, their staged changes included. This can’t be undone.',
        '1 renamed file goes back to its old name, as it was in the last commit. The one now at the new name will be moved to the Recycle Bin.',
        '1 new file and 1 new folder will be moved to the Recycle Bin.',
      ])
      expect(dialog.findAll('li').at(-1)!.text()).toBe('and 1 more')
      await answer(wrapper, 'Discard all')
      expect(statusText(wrapper)).toBe('Discarded 6 files')
    })

    it('stashes the changes in the way of a checkout, and brings them along', async () => {
      const wrapper = await onStorefront()
      await branchRow(wrapper, 'release/1.8').trigger('click')
      await buttonByText(wrapper, 'Checkout').trigger('click')
      await flushPromises()
      expect(openDialog(wrapper)!.text()).toContain('Stash changes before switching to release/1.8?')
      await press(wrapper, 'blocked-stash-carry')
      expect(openDialog(wrapper)).toBeUndefined()
      expect(wrapper.get('[data-testid="header-branch"]').text()).toBe('release/1.8')
      expect(stashRows(wrapper)).toHaveLength(1)
    })

    it('stashes the changes in the way of a merge from its dialog, which then lets it go ahead', async () => {
      const repositories = structuredClone(sampleRepositories)
      // develop, which the sample's changes are in the way of merging, is checked out: start from the branch behind it.
      repositories.find((repo) => repo.id === 'storefront')!.currentBranch = 'release/1.8'
      const wrapper = await onStorefront({ source: new MockGitDataSource(repositories, 0) })
      await buttonByText(wrapper, 'Merge').trigger('click')
      await flushPromises()
      await openDialog(wrapper)!.get('select').setValue('develop')
      await flushPromises()
      await press(wrapper, 'merge-stash')
      expect(openDialog(wrapper)!.find('[data-testid="merge-stash"]').exists()).toBe(false)
      expect(stashRows(wrapper)).toHaveLength(2)
    })

    it('makes a stash from the button beside the Stashes heading', async () => {
      const wrapper = await onStorefront()
      await wrapper.get('button[aria-label="Stash changes…"]').trigger('click')
      await flushPromises()
      await openDialog(wrapper)!.get('input[aria-label="Stash message"]').setValue('From App spec')
      await openDialog(wrapper)!.get('form').trigger('submit')
      await flushPromises()
      expect(stashRows(wrapper)[0]!.text()).toContain('From App spec')
    })

    it('shows a stash in place of a commit, and applies it', async () => {
      const wrapper = await onStorefront()
      await stashRows(wrapper)[0]!.trigger('click')
      await flushPromises()
      expect(wrapper.get('[data-testid="stash-details"] h2').text()).toBe('Checkout promo code input')
      const history = wrapper.get('section[aria-label="Commit graph"]')
      expect(history.findAll('[role="option"][aria-selected="true"]')).toEqual([])
      expect(history.findAll('[role="option"][tabindex="0"]')).toHaveLength(1)
      await press(wrapper, 'stash-apply')
      expect(statusText(wrapper)).toBe('Applied stash@{0} (stash kept): Checkout promo code input')
    })

    describe('whose changes conflict', () => {
      const PROMO_INPUT = 'src/checkout/PromoCodeInput.tsx'

      afterEach(() => localStorage.clear())

      /** storefront-web with two stashes, each of which clashes in one line. */
      async function withConflictingStashes() {
        const repositories = structuredClone(sampleRepositories)
        const storefront = repositories.find((repo) => repo.id === 'storefront')!
        const [stash] = storefront.stashes!
        stash!.onReturn = { conflicts: [{ path: PROMO_INPUT, base: 'a\nb\nc\n', ours: 'a\nours\nc\n', theirs: 'a\ntheirs\nc\n' }] }
        storefront.stashes!.push({ ...structuredClone(stash!), hash: '9'.repeat(40), message: 'Older' })
        return { storefront, wrapper: await onStorefront({ source: new MockGitDataSource(repositories, 0) }) }
      }

      async function resolvePop(wrapper: Wrapper, index = 0) {
        await stashRows(wrapper)[index]!.trigger('click')
        await flushPromises()
        await press(wrapper, 'stash-pop')
        await openDialog(wrapper)!.get('form').trigger('submit')
        await flushPromises()
      }

      it('asks, resolves them where a merge’s are, and brings them back', async () => {
        const { wrapper } = await withConflictingStashes()
        await resolvePop(wrapper)
        const resolver = wrapper.get('[data-testid="merge-resolver"]')
        expect(resolver.get('h2').text()).toBe('Bringing back Checkout promo code input onto develop')
        await resolver.get('[aria-label="Bring in theirs for conflict 1"]').trigger('click')
        await buttonByText(wrapper, 'Pop stash').trigger('click')
        await flushPromises()
        expect(wrapper.find('[data-testid="merge-resolver"]').exists()).toBe(false)
        expect(statusText(wrapper)).toBe('Applied and removed stash@{0}: Checkout promo code input')
        expect(stashRows(wrapper)).toHaveLength(1)
      })

      it('can be left stashed, after asking in words about the stash', async () => {
        const { wrapper } = await withConflictingStashes()
        await resolvePop(wrapper)
        await wrapper.get('[aria-label="Bring in theirs for conflict 1"]').trigger('click')
        await buttonByText(wrapper, 'Leave stashed').trigger('click')
        expect(openDialog(wrapper)!.get('h2').text()).toBe('Leave these changes stashed?')
        expect(openDialog(wrapper)!.text()).toContain('Your files haven’t changed, and the stash is still there.')
        await answer(wrapper, 'Drop my choices')
        expect(wrapper.find('[data-testid="merge-resolver"]').exists()).toBe(false)
        expect(stashRows(wrapper)).toHaveLength(2)
      })

      it('asks before another stash’s choices are replaced', async () => {
        const { storefront, wrapper } = await withConflictingStashes()
        await resolvePop(wrapper)
        // Another branch is checked out in a terminal, so those choices wait.
        wrapper.unmount()
        storefront.currentBranch = 'main'
        const repositories = [storefront, ...structuredClone(sampleRepositories).filter((repo) => repo.id !== 'storefront')]
        const again = await onStorefront({ source: new MockGitDataSource(repositories, 0) })
        await resolvePop(again, 1)
        const question = again.findAll('dialog').find((dialog) => dialog.text().includes('Replace your saved choices?'))!
        expect((question.element as HTMLDialogElement).open).toBe(true)
        expect(question.text()).toContain('The choices you made for the stash “Checkout promo code input” will be dropped. The stash itself is kept.')
        await question.findAll('button').find((button) => button.text() === 'Replace it')!.trigger('click')
        await flushPromises()
        expect(again.get('[data-testid="merge-resolver"] h2').text()).toBe('Bringing back Older onto main')
      })
    })

    it('asks before deleting a stash', async () => {
      const wrapper = await onStorefront()
      await stashRows(wrapper)[0]!.trigger('click')
      await flushPromises()
      await press(wrapper, 'stash-drop')
      expect(openDialog(wrapper)!.text()).toContain('Delete stash@{0}?')
      await answer(wrapper, 'Cancel')
      expect(stashRows(wrapper)).toHaveLength(1)
      await press(wrapper, 'stash-drop')
      await answer(wrapper, 'Delete stash')
      expect(stashRows(wrapper)).toHaveLength(0)
    })

    it('offers discarding and stashing only where its host does, and still shows the stashes', async () => {
      const offered = async (operations: RepositoryOperation[]) => {
        const wrapper = await onStorefront({ operations })
        await unstagedRow(wrapper, 'CartDrawer.tsx')!.trigger('click')
        await flushPromises()
        const onChanges = ['discard-selected-file', 'discard-all', 'run-discard', 'stash-button']
        const before = onChanges.filter((id) => wrapper.find(`[data-testid="${id}"]`).exists())
        const beside = wrapper.find('button[aria-label="Stash changes…"]').exists() ? ['+'] : []
        await stashRows(wrapper)[0]!.trigger('click')
        await flushPromises()
        const onStash = ['stash-apply', 'stash-pop', 'stash-drop'].filter((id) => wrapper.find(`[data-testid="${id}"]`).exists())
        return [...before, ...beside, ...onStash]
      }
      expect(await offered(['stage'])).toEqual([])
      expect(await offered(['stage', 'discard'])).toEqual(['discard-selected-file', 'discard-all', 'run-discard'])
      expect(await offered(['stage', 'stash'])).toEqual(['stash-button', '+', 'stash-apply', 'stash-pop', 'stash-drop'])
    })
  })
})
