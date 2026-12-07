import { beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { IdentityQuestion } from '@/composables/stagingFlow'
import IdentityDialog from '../IdentityDialog.vue'

// jsdom has no showModal/close; the real modal behaviour is covered in Playwright.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

const ASKED: IdentityQuestion = { name: 'Ada', email: '', error: null }

function mountDialog(question: IdentityQuestion | null = ASKED, saving = false) {
  return mount(IdentityDialog, { props: { question, saving } })
}

type Wrapper = ReturnType<typeof mountDialog>
const dialog = (wrapper: Wrapper) => wrapper.get('dialog').element as HTMLDialogElement
const field = (wrapper: Wrapper, type: string) => wrapper.get(`input[type="${type}"]`)
const button = (wrapper: Wrapper, text: string) => wrapper.findAll('button').find((candidate) => candidate.text() === text)!

describe('IdentityDialog', () => {
  it('opens on a question, starting from what git’s config has, and says where the answers go', async () => {
    const wrapper = mountDialog()
    // The form fills itself in once mounted: wait for it to reach the page.
    await wrapper.vm.$nextTick()
    expect(dialog(wrapper).open).toBe(true)
    expect((field(wrapper, 'text').element as HTMLInputElement).value).toBe('Ada')
    expect((field(wrapper, 'email').element as HTMLInputElement).value).toBe('')
    expect(wrapper.get('#identity-where').text()).toContain('saved in your global git config, so every repository on this computer uses them')
  })

  it('saves what was entered', async () => {
    const wrapper = mountDialog()
    await field(wrapper, 'text').setValue('Ada Lovelace')
    await field(wrapper, 'email').setValue('ada@example.com')
    await wrapper.get('form').trigger('submit')
    expect(wrapper.emitted('save')).toEqual([[{ name: 'Ada Lovelace', email: 'ada@example.com' }]])
  })

  it('shows why an answer wasn’t taken, keeping what was entered', async () => {
    const wrapper = mountDialog()
    await field(wrapper, 'text').setValue('Ada Lovelace')
    await wrapper.setProps({ question: { name: 'Ada Lovelace', email: '', error: 'Enter your email' } })
    expect(wrapper.get('[role="alert"]').text()).toBe('Enter your email')
    expect((field(wrapper, 'text').element as HTMLInputElement).value).toBe('Ada Lovelace')
  })

  it('cancels with its button or Esc, but not while saving, when everything is locked', async () => {
    const wrapper = mountDialog()
    await button(wrapper, 'Cancel').trigger('click')
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toHaveLength(2)
    await wrapper.setProps({ saving: true })
    await wrapper.get('dialog').trigger('cancel')
    expect(wrapper.emitted('cancel')).toHaveLength(2)
    expect(button(wrapper, 'Committing…').attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('input').every((input) => input.attributes('disabled') !== undefined)).toBe(true)
  })

  it('says it amends when the answers are for an amend', async () => {
    const wrapper = mountDialog()
    expect(button(wrapper, 'Save and commit').exists()).toBe(true)
    await wrapper.setProps({ amending: true })
    expect(button(wrapper, 'Save and amend').exists()).toBe(true)
    await wrapper.setProps({ saving: true })
    expect(button(wrapper, 'Amending…').attributes('disabled')).toBeDefined()
  })

  it('closes when the question goes, and opens again, with the question’s values, when there is another', async () => {
    const wrapper = mountDialog()
    await field(wrapper, 'text').setValue('Typed')
    await wrapper.setProps({ question: null })
    expect(dialog(wrapper).open).toBe(false)
    await wrapper.setProps({ question: { name: '', email: 'x@example.com', error: null } })
    expect(dialog(wrapper).open).toBe(true)
    expect((field(wrapper, 'text').element as HTMLInputElement).value).toBe('')
    expect((field(wrapper, 'email').element as HTMLInputElement).value).toBe('x@example.com')
  })

  it('goes straight back up when the browser closes it while a question is open', async () => {
    const wrapper = mountDialog()
    dialog(wrapper).removeAttribute('open')
    await wrapper.get('dialog').trigger('close')
    expect(dialog(wrapper).open).toBe(true)
  })

  it('stays closed while nothing is asked', () => {
    expect(dialog(mountDialog(null)).open).toBe(false)
  })
})
