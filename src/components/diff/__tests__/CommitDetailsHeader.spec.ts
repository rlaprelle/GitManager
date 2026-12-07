import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { Commit, CommitDetails } from '@/types/git'
import CommitDetailsHeader from '../CommitDetailsHeader.vue'

const NOW = new Date(2026, 11, 5, 15, 0)
const at = (day: number, hours: number, minutes: number) => new Date(2026, 11, day, hours, minutes).toISOString()

const HASH = '9f3a1c2d4e5f60718293a4b5c6d7e8f901234567'
const PARENT = '4e7b0d9aa1b2c3d4e5f60718293a4b5c6d7e8f90'
const OTHER_PARENT = '2d6e914ff1b2c3d4e5f60718293a4b5c6d7e8f90'

const commit: Commit = {
  hash: HASH,
  message: 'Add reservation expiry job',
  author: 'Ada Lovelace',
  date: at(5, 11, 42),
  refs: [],
  graph: { lane: 0, top: [], bottom: [0], curvesIn: [], curvesOut: [] },
}

const ada = { name: 'Ada Lovelace', email: 'ada@example.com', date: at(5, 11, 42) }

function detailsOf(overrides: Partial<CommitDetails> = {}): CommitDetails {
  return { hash: HASH, subject: commit.message, body: '', author: ada, committer: ada, parents: [PARENT], ...overrides }
}

function mountHeader(details: CommitDetails | null = detailsOf()) {
  return mount(CommitDetailsHeader, { props: { commit, details, now: NOW } })
}

describe('CommitDetailsHeader Amend…', () => {
  it('is offered only when asked for, and emits when pressed', async () => {
    const header = mountHeader()
    expect(header.find('[data-testid="amend-commit"]').exists()).toBe(false)
    await header.setProps({ amend: { available: true, note: null } })
    const amend = header.get('[data-testid="amend-commit"]')
    expect(amend.text()).toBe('Amend…')
    expect(amend.attributes('aria-disabled')).toBeUndefined()
    expect(amend.attributes('title')).toBe('Reword this commit, or add what is staged to it')
    await amend.trigger('click')
    expect(header.emitted('amend')).toEqual([[]])
  })

  it('says why it can’t be used, and still emits when pressed so the app can say so', async () => {
    const header = mountHeader()
    const reason = 'A rebase is in progress here, started outside Git Manager: finish or abort it in a terminal first'
    await header.setProps({ amend: { available: false, note: reason } })
    const amend = header.get('[data-testid="amend-commit"]')
    expect(amend.attributes('aria-disabled')).toBe('true')
    expect(amend.attributes('title')).toBe(reason)
    await amend.trigger('click')
    expect(header.emitted('amend')).toEqual([[]])
  })

  it('is disabled while an operation runs, as the message box’s checkbox is', async () => {
    const header = mountHeader()
    await header.setProps({ amend: { available: true, note: null }, busy: true })
    expect(header.get('[data-testid="amend-commit"]').attributes('disabled')).toBeDefined()
  })
})

const LONG_BODY = ['One.', 'Two.', 'Three.', 'Four.', 'Five.'].join('\n')

describe('CommitDetailsHeader', () => {
  it('heads the diff area with the subject, and says who wrote it, where to reach them and when', () => {
    const header = mountHeader()
    expect(header.get('h2').text()).toBe('Add reservation expiry job')
    expect(header.text()).toContain('Ada Lovelace <ada@example.com> · Today 11:42')
    expect(header.get('time').attributes('datetime')).toBe(ada.date)
    expect(header.get('time').attributes('title')).toBe(new Date(ada.date).toLocaleString())
  })

  it('shows what the history row has while the details load: the subject, author, date and short hash', () => {
    const header = mountHeader(null)
    expect(header.get('h2').text()).toBe('Add reservation expiry job')
    expect(header.text()).toContain('Ada Lovelace · Today 11:42')
    expect(header.text()).not.toContain('<')
    expect(header.get('[data-testid="commit-hash"]').text()).toBe('9f3a1c2')
    expect(header.find('button').exists()).toBe(false)
  })

  it('shows the full hash, which a button copies', async () => {
    const header = mountHeader()
    expect(header.get('[data-testid="commit-hash"]').text()).toBe(HASH)
    await header.get('button[aria-label="Copy the full hash"]').trigger('click')
    expect(header.emitted('copyHash')).toEqual([[HASH]])
  })

  it('says nothing of the committer when the author committed it as they wrote it', () => {
    expect(mountHeader().text()).not.toContain('committed')
  })

  it('says when it was committed, if later than written', () => {
    const header = mountHeader(detailsOf({ committer: { ...ada, date: at(5, 12, 5) } }))
    expect(header.text()).toContain('· committed Today 12:05')
    expect(header.text()).not.toContain(' by ')
  })

  it('says who committed it, if someone else', () => {
    const header = mountHeader(detailsOf({ committer: { name: 'Linus', email: 'linus@example.com', date: at(4, 9, 0) } }))
    expect(header.text()).toContain('· committed Yesterday 09:00 by Linus <linus@example.com>')
  })

  it('offers its parent to go to, and both of a merge’s', async () => {
    const one = mountHeader()
    expect(one.text()).toMatch(/Parent\s*4e7b0d9/)
    await one.get('button[aria-label="Go to parent 4e7b0d9"]').trigger('click')
    expect(one.emitted('selectParent')).toEqual([[PARENT]])

    const merge = mountHeader(detailsOf({ parents: [PARENT, OTHER_PARENT] }))
    expect(merge.text()).toMatch(/Parents\s*4e7b0d9\s*2d6e914/)
    await merge.get('button[aria-label="Go to parent 2d6e914"]').trigger('click')
    expect(merge.emitted('selectParent')).toEqual([[OTHER_PARENT]])
  })

  it('has no parents to offer for the first commit', () => {
    expect(mountHeader(detailsOf({ parents: [] })).text()).not.toContain('Parent')
  })

  it('shows a short message body whole, with nothing to open', () => {
    const header = mountHeader(detailsOf({ body: 'Why:\n  it was slow' }))
    expect(header.get('[data-testid="message-preview"]').text()).toBe('Why:\n  it was slow')
    expect(header.text()).not.toContain('Show the whole message')
  })

  it('shows the first lines of a long body, and opens the whole message in place on request', async () => {
    const header = mountHeader(detailsOf({ body: LONG_BODY }))
    expect(header.get('[data-testid="message-preview"]').text()).toBe('One.\nTwo.\nThree.')
    const toggle = header.get('button[aria-expanded]')
    expect(toggle.text()).toBe('Show the whole message')
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await toggle.trigger('click')
    const whole = header.get('[role="region"][aria-label="Whole message"]')
    expect(whole.text()).toBe(LONG_BODY)
    expect(whole.classes()).toContain('overflow-auto')
    expect(header.find('[data-testid="message-preview"]').exists()).toBe(false)
    expect(toggle.text()).toBe('Show less')
    expect(toggle.attributes('aria-expanded')).toBe('true')

    await toggle.trigger('click')
    expect(header.find('[data-testid="whole-message"]').exists()).toBe(false)
  })

  it('shows no message area for a one-line message', () => {
    const header = mountHeader()
    expect(header.find('[data-testid="message-preview"]').exists()).toBe(false)
  })
})
