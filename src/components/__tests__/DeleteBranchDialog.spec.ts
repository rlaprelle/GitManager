import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { PendingDelete } from '@/composables/deleteFlow'
import type { DeletePreview, LocalCopy } from '@/types/git'
import DeleteBranchDialog from '../DeleteBranchDialog.vue'

// jsdom has <dialog> but not showModal() or close(); the real modal behaviour is tested in Playwright.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false
  })
})

const TIP = '9f3a1c2d4e5f60718293a4b5c6d7e8f901234567'
const COPY_TIP = '0003aa057132e48e0382ed7e75d534a6d77f04da'

const copy = (change: Partial<LocalCopy> = {}): LocalCopy => ({
  name: 'feature/x',
  tipHash: COPY_TIP,
  checkedOut: false,
  commitsLost: 3,
  ...change,
})

function pending(preview: Partial<DeletePreview> = {}, change: Partial<PendingDelete> = {}): PendingDelete {
  return {
    preview: { branch: { kind: 'remote', name: 'origin/feature/x' }, tipHash: TIP, commitsLost: 0, localCopy: null, ...preview },
    savedMerge: null,
    savedMergeWithCopy: null,
    listedAsDefault: false,
    ...change,
  }
}

const mountDialog = (value: PendingDelete | null) => mount(DeleteBranchDialog, { props: { pending: value } })
type Dialog = ReturnType<typeof mountDialog>

const button = (dialog: Dialog, label: string) => dialog.findAll('button').find((b) => b.text() === label)!
const lost = (dialog: Dialog) => dialog.find('[data-testid="commits-lost"]')
const mergeLost = (dialog: Dialog) => dialog.find('[data-testid="saved-merge-lost"]')
const textOf = (found: { text(): string }) => found.text().replace(/\s+/g, ' ')

describe('DeleteBranchDialog', () => {
  it('is closed while nothing waits for an answer', () => {
    expect((mountDialog(null).get('dialog').element as HTMLDialogElement).open).toBe(false)
  })

  it('says that a remote branch goes for everyone', () => {
    const dialog = mountDialog(pending())
    expect((dialog.get('dialog').element as HTMLDialogElement).open).toBe(true)
    expect(dialog.get('h2').text()).toBe('Delete origin/feature/x?')
    expect(textOf(dialog)).toContain('This deletes origin/feature/x on the remote itself, for everyone who uses it. It can’t be undone from here.')
    expect(dialog.find('input').exists()).toBe(false)
    expect(lost(dialog).exists()).toBe(false)
    expect(mergeLost(dialog).exists()).toBe(false)
  })

  it('says how many commits a local branch takes with it, and how to find them', () => {
    const dialog = mountDialog(pending({ branch: { kind: 'local', name: 'feature/x' }, commitsLost: 2 }))
    expect(textOf(lost(dialog))).toBe(
      '2 commits are on no other branch or tag. Afterwards only a hash finds them, and only for a while: 9f3a1c2.',
    )
    expect(textOf(dialog)).not.toContain('for everyone')
  })

  it('warns that git may ask to sign in twice for a remote branch, and says nothing of it for a local one', () => {
    const signIn = (dialog: Dialog) => dialog.find('[data-testid="may-sign-in"]')
    expect(textOf(signIn(mountDialog(pending())))).toBe(
      'Git may ask you to sign in, possibly twice: once to check the branch on the remote, and once to delete it.',
    )
    expect(signIn(mountDialog(pending({ branch: { kind: 'local', name: 'feature/x' }, commitsLost: 2 }))).exists()).toBe(false)
  })

  it('says when the repository has the branch as its remote’s default, and that the remote decides', () => {
    const listed = (dialog: Dialog) => dialog.find('[data-testid="listed-as-default"]')
    expect(textOf(listed(mountDialog(pending({}, { listedAsDefault: true }))))).toBe(
      'This repository has origin/feature/x down as its remote’s default branch. The remote is asked first: if it still is, nothing is deleted.',
    )
    expect(listed(mountDialog(pending())).exists()).toBe(false)
  })

  it('speaks of one commit as one', () => {
    const dialog = mountDialog(pending({ commitsLost: 1 }))
    expect(textOf(lost(dialog))).toBe(
      '1 commit is on no other branch or tag. Afterwards only a hash finds it, and only for a while: 9f3a1c2.',
    )
  })

  it('answers with what the user chose', async () => {
    const dialog = mountDialog(pending({ localCopy: copy() }))
    await button(dialog, 'Delete').trigger('click')
    await button(dialog, 'Cancel').trigger('click')
    await dialog.get('input').setValue(true)
    await button(dialog, 'Delete both').trigger('click')
    expect(dialog.emitted('confirm')).toEqual([[false], [true]])
    expect(dialog.emitted('cancel')).toHaveLength(1)
  })

  it('offers the local copy unticked, and warns of what deleting both would lose once it is ticked', async () => {
    const dialog = mountDialog(pending({ localCopy: copy() }))
    expect(dialog.get('label').text()).toBe('Also delete local feature/x')
    expect((dialog.get('input').element as HTMLInputElement).checked).toBe(false)
    expect(lost(dialog).exists()).toBe(false)
    await dialog.get('input').setValue(true)
    expect(textOf(lost(dialog))).toContain('3 commits are on no other branch or tag')
    expect(textOf(lost(dialog))).toContain('9f3a1c2 and 0003aa0.')
  })

  it('names a tip the two share once', async () => {
    const dialog = mountDialog(pending({ localCopy: copy({ tipHash: TIP }) }))
    await dialog.get('input').setValue(true)
    expect(textOf(lost(dialog))).toMatch(/for a while: 9f3a1c2\.$/)
  })

  it('keeps a checked-out local copy, saying why', () => {
    const dialog = mountDialog(pending({ localCopy: copy({ checkedOut: true }) }))
    expect(dialog.get('input').attributes('disabled')).toBeDefined()
    expect(dialog.text()).toContain('It’s checked out, so it stays.')
  })

  it('says which saved merge goes: the branch’s own, or its copy’s once that is ticked', async () => {
    const merge = { branch: 'main', into: 'feature/x' }
    const says = 'The choices you made merging main into feature/x will be dropped: that merge can no longer be finished.'
    expect(textOf(mergeLost(mountDialog(pending({}, { savedMerge: merge, savedMergeWithCopy: merge }))))).toBe(says)

    const dialog = mountDialog(pending({ localCopy: copy() }, { savedMergeWithCopy: merge }))
    expect(mergeLost(dialog).exists()).toBe(false)
    await dialog.get('input').setValue(true)
    expect(textOf(mergeLost(dialog))).toBe(says)
  })

  it('forgets the tick when the question is about another branch', async () => {
    const dialog = mountDialog(pending({ localCopy: copy() }))
    await dialog.get('input').setValue(true)
    await dialog.setProps({ pending: null })
    await dialog.setProps({ pending: pending({ localCopy: copy({ name: 'feature/y' }) }) })
    expect((dialog.get('input').element as HTMLInputElement).checked).toBe(false)
    expect(button(dialog, 'Delete').exists()).toBe(true)
  })
})
