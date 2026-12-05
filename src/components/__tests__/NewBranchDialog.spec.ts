import { beforeAll, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { Branches, Commit } from '@/types/git'
import NewBranchDialog from '../NewBranchDialog.vue'

// jsdom has no showModal/close; the real modal behaviour is covered in Playwright.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})

const NO_GRAPH = { lane: 0, top: [], bottom: [], curvesIn: [], curvesOut: [] }

function commit(hash: string, message: string): Commit {
  return { hash, message, author: 'You', date: '2026-11-29T10:00:00Z', refs: [], graph: NO_GRAPH }
}

const COMMITS = [commit('aaaaaaa1111', 'Newest'), commit('bbbbbbb2222', 'Older'), commit('ccccccc3333', 'Oldest')]

const BRANCHES: Branches = {
  local: [
    { name: 'main', ahead: 0, behind: 0, tipHash: 'aaaaaaa1111', upstream: null },
    { name: 'feature/login', ahead: 0, behind: 0, tipHash: 'bbbbbbb2222', upstream: null },
  ],
  remote: [{ name: 'origin/release/2.4', tipHash: 'ccccccc3333' }],
  remotes: ['origin'],
}

type Props = Partial<{
  open: boolean
  creating: boolean
  error: string | null
  branches: Branches
  commits: Commit[]
  currentBranch: string
  selectedCommit: string | null
}>

/** Mounted open, the form fills itself in once mounted: wait for it to reach the page. */
async function mountDialog(props: Props = {}) {
  const wrapper = mount(NewBranchDialog, {
    props: {
      open: true,
      creating: false,
      error: null,
      branches: BRANCHES,
      commits: COMMITS,
      currentBranch: 'main',
      selectedCommit: 'bbbbbbb2222',
      ...props,
    },
  })
  await wrapper.vm.$nextTick()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountDialog>>
const nameInput = (wrapper: Wrapper) => wrapper.get('input[type="text"]')
const radio = (wrapper: Wrapper, value: 'branch' | 'commit') => wrapper.get(`input[type="radio"][value="${value}"]`)
const branchSelect = (wrapper: Wrapper) => wrapper.get('select[aria-label="Branch to start from"]')
const commitSelect = (wrapper: Wrapper) => wrapper.get('select[aria-label="Commit to start from"]')
const checkoutBox = (wrapper: Wrapper) => wrapper.get('input[type="checkbox"]')
const button = (wrapper: Wrapper, text: string) => wrapper.findAll('button').find((b) => b.text() === text)!
const checked = (input: ReturnType<Wrapper['get']>) => (input.element as HTMLInputElement).checked
const selectedText = (select: ReturnType<Wrapper['get']>) => {
  const element = select.element as HTMLSelectElement
  return element.options[element.selectedIndex]?.text.trim()
}

/** Picks an option by its text, as a user does; setValue can't, since the branch options' values are objects. */
async function choose(select: ReturnType<Wrapper['get']>, text: string) {
  const element = select.element as HTMLSelectElement
  element.selectedIndex = [...element.options].findIndex((option) => option.text.trim() === text)
  await select.trigger('change')
}

async function submit(wrapper: Wrapper) {
  await wrapper.get('form').trigger('submit')
  return wrapper.emitted('create')
}

describe('NewBranchDialog', () => {
  it('starts from the checked-out branch, offering the selected commit, and checks the new branch out', async () => {
    const wrapper = await mountDialog()
    expect(checked(radio(wrapper, 'branch'))).toBe(true)
    expect(selectedText(branchSelect(wrapper))).toBe('main')
    expect(selectedText(commitSelect(wrapper))).toBe('bbbbbbb · Older')
    expect(checked(checkoutBox(wrapper))).toBe(true)
  })

  it('lists local branches, then remote ones, and every commit on screen', async () => {
    const wrapper = await mountDialog()
    const groups = branchSelect(wrapper).findAll('optgroup')
    expect(groups.map((group) => group.attributes('label'))).toEqual(['Local', 'Remote'])
    expect(groups.map((group) => group.findAll('option').map((option) => option.text()))).toEqual([
      ['main', 'feature/login'],
      ['origin/release/2.4'],
    ])
    expect(commitSelect(wrapper).findAll('option').map((option) => option.text())).toEqual([
      'aaaaaaa · Newest',
      'bbbbbbb · Older',
      'ccccccc · Oldest',
    ])
  })

  it('leaves out a group with no branches', async () => {
    const wrapper = await mountDialog({ branches: { local: BRANCHES.local, remote: [], remotes: BRANCHES.remotes } })
    expect(branchSelect(wrapper).findAll('optgroup').map((group) => group.attributes('label'))).toEqual(['Local'])
  })

  it('emits the request on Create branch, from the checked-out branch', async () => {
    const wrapper = await mountDialog()
    await nameInput(wrapper).setValue('topic')
    expect(await submit(wrapper)).toEqual([[{ name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true }]])
  })

  it('starts from the branch or commit picked, and leaves the branch where it is when asked', async () => {
    const wrapper = await mountDialog()
    await nameInput(wrapper).setValue('topic')
    await choose(branchSelect(wrapper), 'origin/release/2.4')
    await checkoutBox(wrapper).setValue(false)
    expect(await submit(wrapper)).toEqual([[{ name: 'topic', start: { kind: 'remote', name: 'origin/release/2.4' }, checkout: false }]])

    await choose(commitSelect(wrapper), 'ccccccc · Oldest')
    expect(checked(radio(wrapper, 'commit'))).toBe(true)
    await submit(wrapper)
    expect(wrapper.emitted('create')![1]).toEqual([{ name: 'topic', start: { kind: 'commit', hash: 'ccccccc3333' }, checkout: false }])
  })

  it('keeps each dropdown’s choice when switching between them with the radio buttons', async () => {
    const wrapper = await mountDialog()
    await nameInput(wrapper).setValue('topic')
    await choose(branchSelect(wrapper), 'feature/login')
    await radio(wrapper, 'commit').setValue(true)
    await radio(wrapper, 'branch').setValue(true)
    expect(await submit(wrapper)).toEqual([[{ name: 'topic', start: { kind: 'local', name: 'feature/login' }, checkout: true }]])
  })

  it('starts from the selected commit when HEAD is detached, and offers the first branch', async () => {
    const wrapper = await mountDialog({ currentBranch: '' })
    expect(checked(radio(wrapper, 'commit'))).toBe(true)
    expect(selectedText(branchSelect(wrapper))).toBe('main')
    await nameInput(wrapper).setValue('rescue')
    expect(await submit(wrapper)).toEqual([[{ name: 'rescue', start: { kind: 'commit', hash: 'bbbbbbb2222' }, checkout: true }]])
  })

  it('offers the newest commit when none is selected, and a remote branch when there is no local one', async () => {
    const wrapper = await mountDialog({ currentBranch: '', selectedCommit: null, branches: { local: [], remote: BRANCHES.remote, remotes: BRANCHES.remotes } })
    expect(selectedText(commitSelect(wrapper))).toBe('aaaaaaa · Newest')
    expect(selectedText(branchSelect(wrapper))).toBe('origin/release/2.4')
  })

  it('won’t create a branch with nowhere to start, offering neither kind of start', async () => {
    const wrapper = await mountDialog({ currentBranch: '', selectedCommit: null, commits: [], branches: { local: [], remote: [], remotes: [] } })
    await nameInput(wrapper).setValue('topic')
    for (const control of [radio(wrapper, 'branch'), branchSelect(wrapper), radio(wrapper, 'commit'), commitSelect(wrapper)]) {
      expect(control.attributes('disabled')).toBeDefined()
    }
    expect(button(wrapper, 'Create branch').attributes('disabled')).toBeDefined()
    expect(await submit(wrapper)).toBeUndefined()
  })

  it('offers only the kind of start there is something to choose from', async () => {
    const noBranches = await mountDialog({ currentBranch: '', branches: { local: [], remote: [], remotes: [] } })
    expect(radio(noBranches, 'branch').attributes('disabled')).toBeDefined()
    expect(branchSelect(noBranches).attributes('disabled')).toBeDefined()
    expect(radio(noBranches, 'commit').attributes('disabled')).toBeUndefined()

    const noCommits = await mountDialog({ selectedCommit: null, commits: [] })
    expect(radio(noCommits, 'commit').attributes('disabled')).toBeDefined()
    expect(commitSelect(noCommits).attributes('disabled')).toBeDefined()
    expect(radio(noCommits, 'branch').attributes('disabled')).toBeUndefined()
  })

  it('starts from a branch when HEAD is detached but the history has no commit to offer', async () => {
    const wrapper = await mountDialog({ currentBranch: '', selectedCommit: null, commits: [] })
    expect(checked(radio(wrapper, 'branch'))).toBe(true)
    await nameInput(wrapper).setValue('topic')
    expect(await submit(wrapper)).toEqual([[{ name: 'topic', start: { kind: 'local', name: 'main' }, checkout: true }]])
  })

  it('waits for another choice when a refresh takes the chosen branch or commit away', async () => {
    const wrapper = await mountDialog()
    await nameInput(wrapper).setValue('topic')
    await wrapper.setProps({ branches: { local: BRANCHES.local.slice(1), remote: BRANCHES.remote, remotes: BRANCHES.remotes } })
    expect(button(wrapper, 'Create branch').attributes('disabled')).toBeDefined()
    expect(await submit(wrapper)).toBeUndefined()
    await choose(branchSelect(wrapper), 'feature/login')
    expect(button(wrapper, 'Create branch').attributes('disabled')).toBeUndefined()

    await choose(commitSelect(wrapper), 'bbbbbbb · Older')
    await wrapper.setProps({ commits: [COMMITS[0]!, COMMITS[2]!] })
    expect(button(wrapper, 'Create branch').attributes('disabled')).toBeDefined()
    await choose(commitSelect(wrapper), 'ccccccc · Oldest')
    expect(await submit(wrapper)).toEqual([[{ name: 'topic', start: { kind: 'commit', hash: 'ccccccc3333' }, checkout: true }]])
  })

  it('says what is wrong with the name as it is typed, and won’t create until it is right', async () => {
    const wrapper = await mountDialog()
    expect(wrapper.text()).not.toContain('Enter a name')
    expect(button(wrapper, 'Create branch').attributes('disabled')).toBeDefined()

    await nameInput(wrapper).setValue('Main')
    expect(wrapper.text()).toContain('A local branch main already exists')
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('true')
    await nameInput(wrapper).setValue('release/2.4')
    expect(wrapper.text()).toContain('origin/release/2.4 already exists: check it out to work on it')
    await nameInput(wrapper).setValue('my branch')
    expect(wrapper.text()).toContain('"my branch" can’t be a branch name')
    expect(await submit(wrapper)).toBeUndefined()

    await nameInput(wrapper).setValue('my-branch')
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')
    expect(button(wrapper, 'Create branch').attributes('disabled')).toBeUndefined()
  })

  it('splits a remote branch’s name by the remotes it is given, so team/sub/feature is a twin of feature', async () => {
    const remote = [{ name: 'team/sub/feature', tipHash: 'ccccccc3333' }]
    const wrapper = await mountDialog({ branches: { local: BRANCHES.local, remote, remotes: ['origin', 'team/sub'] } })

    await nameInput(wrapper).setValue('feature')
    expect(wrapper.text()).toContain('team/sub/feature already exists: check it out to work on it')
    await nameInput(wrapper).setValue('sub/feature')
    expect(nameInput(wrapper).attributes('aria-invalid')).toBe('false')
  })

  it('asks for a name once Create is pressed without one, and after one is typed and cleared', async () => {
    const pressed = await mountDialog()
    expect(await submit(pressed)).toBeUndefined()
    expect(pressed.text()).toContain('Enter a name for the branch')

    const cleared = await mountDialog()
    await nameInput(cleared).setValue('x')
    await nameInput(cleared).setValue('')
    expect(cleared.text()).toContain('Enter a name for the branch')
  })

  it('locks the form while the branch is being created', async () => {
    const wrapper = await mountDialog({ creating: true })
    expect(nameInput(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.get('fieldset').attributes('disabled')).toBeDefined()
    expect(checkoutBox(wrapper).attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Creating…').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Cancel').attributes('disabled')).toBeDefined()
  })

  it('shows why the last attempt failed', async () => {
    const wrapper = await mountDialog({ error: 'your changes to a.txt would be overwritten by switching to topic' })
    expect(wrapper.get('[role="alert"]').text()).toBe('your changes to a.txt would be overwritten by switching to topic')
  })

  it('Cancel and Esc close the dialog, but Esc not while the branch is being created', async () => {
    const idle = await mountDialog()
    await button(idle, 'Cancel').trigger('click')
    await idle.get('dialog').trigger('cancel')
    expect(idle.emitted('close')).toHaveLength(2)

    const creating = await mountDialog({ creating: true })
    await creating.get('dialog').trigger('cancel')
    expect(creating.emitted('close')).toBeUndefined()
  })

  it('opens with a fresh form each time, from what is checked out and selected then', async () => {
    const wrapper = await mountDialog({ open: false })
    await wrapper.setProps({ open: true })
    await nameInput(wrapper).setValue('topic')
    await radio(wrapper, 'commit').setValue(true)
    await checkoutBox(wrapper).setValue(false)
    await wrapper.setProps({ open: false })
    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()

    await wrapper.setProps({ currentBranch: 'feature/login', selectedCommit: 'ccccccc3333', open: true })
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).not.toContain('Enter a name')
    expect(checked(radio(wrapper, 'branch'))).toBe(true)
    expect(selectedText(branchSelect(wrapper))).toBe('feature/login')
    expect(selectedText(commitSelect(wrapper))).toBe('ccccccc · Oldest')
    expect(checked(checkoutBox(wrapper))).toBe(true)
  })

  it('goes straight back up, form intact, if the browser closes it while it is meant to be open', async () => {
    const wrapper = await mountDialog()
    await nameInput(wrapper).setValue('topic')
    await wrapper.setProps({ creating: true })
    const dialog = wrapper.get('dialog').element as HTMLDialogElement
    // What the third Esc in a row does, whatever the cancel handler said.
    dialog.removeAttribute('open')
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(true)
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('topic')

    // Closed by the app: it stays closed.
    await wrapper.setProps({ creating: false, open: false })
    await wrapper.get('dialog').trigger('close')
    expect(dialog.open).toBe(false)
  })
})
