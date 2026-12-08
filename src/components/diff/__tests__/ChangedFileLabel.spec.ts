import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { FileChange, WorkingTreeChange } from '@/types/git'
import ChangedFileLabel from '../ChangedFileLabel.vue'

const plain = { kind: 'file', untracked: false, staged: 'none', conflicted: false, stagedHalf: null, unstagedHalf: { status: 'M' } } as const

const label = (file: FileChange) => mount(ChangedFileLabel, { props: { file } })

describe('ChangedFileLabel', () => {
  it('shows a commit’s file by its status, name and folder, or where it was renamed from', () => {
    expect(label({ path: 'src/main/Stock.java', status: 'M' }).text()).toMatch(/^M\s*Stock\.java\s*src\/main\/$/)
    expect(label({ path: 'docs/guide.md', status: 'R', oldPath: 'GUIDE.md' }).text()).toMatch(/^R\s*guide\.md\s*renamed from GUIDE\.md$/)
    expect(label({ path: 'NOTES.md', status: 'D' }).findAll('span').map((part) => part.text())).toEqual(['D', 'NOTES.md', 'NOTES.md'])
  })

  it('marks an uncommitted change under its name: partly staged, a conflict, untracked or a submodule', () => {
    const changes: WorkingTreeChange[] = [
      { ...plain, path: 'src/cart/CartDrawer.tsx', status: 'M', staged: 'part', stagedHalf: { status: 'M' } },
      { ...plain, path: 'README.md', status: 'M', staged: 'all', stagedHalf: { status: 'M' }, unstagedHalf: null },
      { ...plain, path: 'src/merge.ts', status: 'M', conflicted: true },
      { ...plain, path: '.env.example', status: 'A', untracked: true, unstagedHalf: { status: 'A' } },
      { ...plain, path: 'vendor/tokens', status: 'M', kind: 'submodule' },
    ]
    const marks = changes.map((change) => label(change).findAll('[data-testid="change-mark"]').map((mark) => mark.text()))
    expect(marks).toEqual([['partly staged'], [], ['conflict'], ['untracked'], ['submodule']])
  })

  it('shows git’s ? for an untracked path, and names a folder with its slash', () => {
    const folder = { ...plain, path: 'docs/checkout/', status: 'A', kind: 'folder', untracked: true, unstagedHalf: { status: 'A' } } as const
    expect(label(folder).text()).toMatch(/^\?\s*checkout\/\s*docs\/\s*untracked$/)
  })
})
