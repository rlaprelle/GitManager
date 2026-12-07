import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { type CommitButton, EMPTY_SUMMARY, NO_COMMIT_YET, REWORD_ONLY } from '@/lib/commit'
import CommitComposer, { type AmendView } from '../CommitComposer.vue'

const READY: CommitButton = { label: 'Commit 2 files to develop', state: { available: true, note: null } }
const NOT_AMENDING: AmendView = { toggle: { available: true, note: null }, on: false, warning: null, rewordOnly: false }

function mountComposer(props: Partial<InstanceType<typeof CommitComposer>['$props']> = {}) {
  return mount(CommitComposer, {
    attachTo: document.body,
    props: { draft: { summary: '', description: '' }, button: READY, failure: null, committing: false, busy: false, amend: NOT_AMENDING, ...props },
  })
}

type Wrapper = ReturnType<typeof mountComposer>
const summary = (wrapper: Wrapper) => wrapper.get('input[aria-label="Commit summary"]')
const commitButton = (wrapper: Wrapper) => wrapper.get('[data-testid="commit-button"]')

const amendToggle = (wrapper: Wrapper) => wrapper.get<HTMLInputElement>('[data-testid="amend-toggle"]')

describe('CommitComposer amend mode', () => {
  it('offers "Amend last commit" beside the button, emitting each tick, and leaves the box as amend mode says', async () => {
    const wrapper = mountComposer()
    const box = amendToggle(wrapper)
    expect(box.element.closest('label')!.textContent!.trim()).toBe('Amend last commit')
    expect(box.element.checked).toBe(false)
    await box.setValue(true)
    expect(wrapper.emitted('amend')).toEqual([[true]])
    expect(box.element.checked, 'not on until the composable says so').toBe(false)
    await wrapper.setProps({ amend: { ...NOT_AMENDING, on: true } })
    expect(box.element.checked).toBe(true)
    await box.setValue(false)
    expect(wrapper.emitted('amend')).toEqual([[true], [false]])
    wrapper.unmount()
  })

  it('stays ticked when the app turns amend mode on as it hears the click, before git has answered', async () => {
    const wrapper = mountComposer()
    await wrapper.setProps({ onAmend: (on: boolean) => void wrapper.setProps({ amend: { ...NOT_AMENDING, on } }) })
    const box = amendToggle(wrapper)
    box.element.checked = true
    await box.trigger('change')
    await new Promise((resolve) => setTimeout(resolve))
    expect(box.element.checked).toBe(true)
    wrapper.unmount()
  })

  it('says why amending can’t start, and still emits so the app can say so; it is disabled while anything runs', async () => {
    const wrapper = mountComposer({ amend: { ...NOT_AMENDING, toggle: { available: false, note: NO_COMMIT_YET } } })
    expect(amendToggle(wrapper).attributes('aria-disabled')).toBe('true')
    expect(amendToggle(wrapper).attributes('title')).toBe(NO_COMMIT_YET)
    expect(amendToggle(wrapper).element.closest('label')!.getAttribute('title')).toBe(NO_COMMIT_YET)
    await amendToggle(wrapper).trigger('click')
    expect(wrapper.emitted('amend')).toEqual([[true]])
    expect(amendToggle(wrapper).element.checked).toBe(false)
    await wrapper.setProps({ amend: NOT_AMENDING, busy: true })
    expect(amendToggle(wrapper).attributes('aria-disabled')).toBeUndefined()
    expect(amendToggle(wrapper).attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('says a reword changes only the message, warns that a remote branch has the commit, and says Amending… while it runs', async () => {
    const warning = 'origin/main already has a1b2c3d. Once it is amended, pushing main needs a force push'
    const wrapper = mountComposer({ button: { label: 'Amend a1b2c3d', state: { available: true, note: null } }, amend: { ...NOT_AMENDING, on: true, rewordOnly: true, warning } })
    expect(commitButton(wrapper).text()).toBe('Amend a1b2c3d')
    expect(wrapper.get('[data-testid="amend-note"]').text()).toBe(REWORD_ONLY)
    expect(wrapper.get('[data-testid="amend-warning"]').text()).toBe(warning)
    expect(wrapper.get('[data-testid="amend-warning"]').attributes('role')).toBe('note')
    await wrapper.setProps({ committing: true })
    expect(commitButton(wrapper).text()).toBe('Amending…')
    await wrapper.setProps({ amend: { ...NOT_AMENDING, warning, rewordOnly: true } })
    expect(wrapper.find('[data-testid="amend-note"]').exists(), 'only in amend mode').toBe(false)
    expect(wrapper.find('[data-testid="amend-warning"]').exists()).toBe(false)
    expect(commitButton(wrapper).text()).toBe('Committing…')
    wrapper.unmount()
  })
})

describe('CommitComposer', () => {
  it('heads the uncommitted changes with the message box and the button naming the files and the branch', () => {
    const wrapper = mountComposer({ draft: { summary: 'Show the empty cart', description: '' } })
    expect(wrapper.get('h2').text()).toBe('Uncommitted changes')
    expect((summary(wrapper).element as HTMLInputElement).value).toBe('Show the empty cart')
    expect(commitButton(wrapper).text()).toBe('Commit 2 files to develop')
    expect(commitButton(wrapper).attributes('aria-disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('hands back each edit of the summary and of the description', async () => {
    const wrapper = mountComposer({ draft: { summary: 'Fix', description: 'Why' } })
    await summary(wrapper).setValue('Fix the cart')
    await wrapper.get('textarea').setValue('Because')
    expect(wrapper.emitted('draft')).toEqual([[{ summary: 'Fix the cart', description: 'Why' }], [{ summary: 'Fix', description: 'Because' }]])
    wrapper.unmount()
  })

  it('opens the description on demand, with the focus in it; a draft that has one opens with it', async () => {
    const wrapper = mountComposer()
    expect(wrapper.find('textarea').exists()).toBe(false)
    await wrapper.findAll('button').find((button) => button.text() === 'Description')!.trigger('click')
    await wrapper.vm.$nextTick()
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
    expect(wrapper.findAll('button').some((button) => button.text() === 'Description')).toBe(false)
    wrapper.unmount()
    const saved = mountComposer({ draft: { summary: '', description: 'Kept' } })
    expect((saved.get('textarea').element as HTMLTextAreaElement).value).toBe('Kept')
    saved.unmount()
  })

  it('commits with the button, and with Ctrl+Enter from either field; Enter alone doesn’t', async () => {
    const wrapper = mountComposer({ draft: { summary: 'Fix', description: 'Why' } })
    await commitButton(wrapper).trigger('click')
    await summary(wrapper).trigger('keydown', { key: 'Enter', ctrlKey: true })
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', metaKey: true })
    await summary(wrapper).trigger('keydown', { key: 'Enter' })
    await summary(wrapper).trigger('keydown', { key: 'a', ctrlKey: true })
    expect(wrapper.emitted('commit')).toHaveLength(3)
    wrapper.unmount()
  })

  it('says why it can’t commit, and still emits when pressed so the app can say so', async () => {
    const wrapper = mountComposer({ button: { label: 'Commit 2 files to develop', state: { available: false, note: EMPTY_SUMMARY } } })
    expect(commitButton(wrapper).attributes()).toMatchObject({ 'aria-disabled': 'true', title: EMPTY_SUMMARY })
    expect(commitButton(wrapper).attributes('disabled')).toBeUndefined()
    await commitButton(wrapper).trigger('click')
    expect(wrapper.emitted('commit')).toHaveLength(1)
    wrapper.unmount()
  })

  it('holds the message still while committing, and is disabled while anything runs', () => {
    const wrapper = mountComposer({ committing: true, busy: true, draft: { summary: 'Fix', description: 'Why' } })
    expect(commitButton(wrapper).text()).toBe('Committing…')
    expect(commitButton(wrapper).attributes('disabled')).toBeDefined()
    expect(summary(wrapper).attributes('readonly')).toBeDefined()
    expect(wrapper.get('textarea').attributes('readonly')).toBeDefined()
    wrapper.unmount()
  })

  it('shows why the last commit failed under the message, line by line, until dismissed', async () => {
    const reason = 'The pre-commit hook refused the commit:\nlint: 2 problems\nsrc/a.ts:1 no-console'
    const wrapper = mountComposer({ failure: reason })
    const alert = wrapper.get('[role="alert"]')
    expect(alert.get('p').text()).toBe(reason)
    expect(alert.get('p').classes()).toContain('whitespace-pre-wrap')
    await alert.get('button[aria-label="Dismiss"]').trigger('click')
    expect(wrapper.emitted('dismissFailure')).toEqual([[]])
    wrapper.unmount()
  })
})
