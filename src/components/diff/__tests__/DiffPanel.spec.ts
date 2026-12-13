import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import { sampleCompareDiff } from '@/data/sampleDiffs'
import type { DiffMode } from '@/composables/useGitManager'
import { DIFF_TOO_LARGE, type DiffSize, LONG_LINE_CHARS } from '@/lib/largeDiff'
import type { FileDiff, Hunk, WorkingTreeChange } from '@/types/git'
import type { PatchDirection } from '@/lib/partialStaging'
import { sampleHistoryPage } from '@/services/MockGitDataSource'
import PaneDivider from '../../PaneDivider.vue'
import DiffModeToggle from '../DiffModeToggle.vue'
import { stagingRows } from '@/lib/staging'
import ChangedFileList from '../ChangedFileList.vue'
import CommitComposer from '../CommitComposer.vue'
import DiffPanel, { type UncommittedView } from '../DiffPanel.vue'
import StagingFileList from '../StagingFileList.vue'
import SideBySideDiff from '../SideBySideDiff.vue'
import UnifiedDiff from '../UnifiedDiff.vue'
import type { CompareView } from '../ComparePathInputs.vue'

const inventory = sampleRepositories[0]!
const history = sampleHistoryPage(inventory, 200).commits
const expiryCommit = { ...history[0]!, files: inventory.commits[0]!.files }
const skuCommit = { ...history[3]!, files: inventory.commits[3]!.files }

type PanelOverrides = Partial<{
  compareOpen: boolean
  diffMode: DiffMode
  commitIndex: number
  filesLoading: boolean
  diffLoading: boolean
  diffMessage: string | null
  compareView: CompareView
  hunks: Hunk[]
  largeDiff: DiffSize | null
}>

function mountPanel(overrides: PanelOverrides = {}) {
  const commit = overrides.commitIndex === 3 ? skuCommit : expiryCommit
  const compareOpen = overrides.compareOpen ?? false
  const filesLoading = overrides.filesLoading ?? false
  // As in useGitManager: a diff starts loading only once the file list has arrived.
  const diffLoading = overrides.diffLoading ?? false
  return mount(DiffPanel, {
    props: {
      commit,
      files: filesLoading ? [] : commit.files.map(({ path, status }) => ({ path, status })),
      filesLoading,
      diffLoading,
      selectedFileIndex: 0,
      compareOpen,
      diffMode: overrides.diffMode ?? (compareOpen ? 'simple' : 'git'),
      hunks: overrides.hunks ?? (compareOpen ? sampleCompareDiff : diffLoading || filesLoading ? [] : commit.files[0]!.hunks),
      compareView: overrides.compareView ?? compareView(),
      compareLabels: { left: 'application.yml', right: 'application-prod.yml' },
      diffMessage: overrides.diffMessage ?? null,
      largeDiff: overrides.largeDiff ?? null,
    },
  })
}

function compareView(overrides: Partial<CompareView> = {}): CompareView {
  return {
    leftSide: { repoId: null, branch: null, path: SAMPLE_COMPARE_PATHS.left, fileId: null },
    rightSide: { repoId: null, branch: 'main', path: 'pom.xml', fileId: null },
    leftBranches: ['main', 'origin/release/2.4'],
    rightBranches: ['main', 'origin/release/2.4'],
    repositories: [
      { id: 'inventory', name: 'inventory-service' },
      { id: 'pricing', name: 'pricing-api' },
    ],
    openRepoId: 'inventory',
    canChooseFiles: false,
    ...overrides,
  }
}

function buttonByText(wrapper: ReturnType<typeof mountPanel>, text: string) {
  return wrapper.findAll('button').find((b) => b.text().includes(text))!
}

/** A changed file's row in the list: an option of its listbox. */
function fileRow(wrapper: ReturnType<typeof mountPanel>, text: string) {
  return wrapper.findAll('[role="option"]').find((row) => row.text().includes(text))!
}

describe('DiffPanel in commit mode', () => {
  it('titles the panel with the commit and lists its files', () => {
    const wrapper = mountPanel()
    expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Add reservation expiry job')
    expect(wrapper.get('[data-testid="commit-hash"]').text()).toBe('9f3a1c2')
    expect(wrapper.text()).toContain('2 files changed')
    expect(wrapper.text()).toContain('ReservationExpiryJob.java')
  })

  it('has no Stage or Unstage buttons on a commit’s lines', () => {
    expect(mountPanel().find('[data-testid="run-toggle"]').exists()).toBe(false)
    expect(mountPanel({ diffMode: 'simple' }).find('[data-testid="run-toggle"]').exists()).toBe(false)
  })

  it('shows the git diff with a hunk header and added lines', () => {
    const wrapper = mountPanel()
    const diff = wrapper.get('[data-testid="unified-diff"]')
    expect(diff.get('[data-kind="hunk"]').text()).toBe('@@ -0,0 +1,24 @@')
    expect(diff.findAll('[data-kind="add"]')).toHaveLength(24)
  })

  it('labels the simple diff with the parent and the commit', () => {
    const wrapper = mountPanel({ commitIndex: 3, diffMode: 'simple' })
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('SkuLookup.java @ 2d6e914^')
    expect(wrapper.get('[data-testid="right-label"]').text()).toBe('SkuLookup.java @ 2d6e914')
  })

  it('shows loading messages while the commit’s files load', () => {
    const wrapper = mountPanel({ filesLoading: true })
    expect(wrapper.get('[data-testid="commit-details"] h2').text()).toBe('Add reservation expiry job')
    expect(wrapper.get('[data-testid="commit-hash"]').text()).toBe('9f3a1c2')
    expect(wrapper.text()).toContain('Loading files…')
    expect(wrapper.text()).toContain('Loading diff…')
  })

  it('shows a loading message instead of the diff while it loads', () => {
    const wrapper = mountPanel({ diffLoading: true })
    expect(wrapper.text()).toContain('2 files changed')
    expect(wrapper.text()).toContain('Loading diff…')
    expect(wrapper.find('[data-testid="unified-diff"]').exists()).toBe(false)
  })

  it('shows a renamed file with an R and where it came from, and labels the left side with its old name', () => {
    const wrapper = mount(DiffPanel, {
      props: {
        commit: expiryCommit,
        files: [{ path: 'docs/guide.md', status: 'R' as const, oldPath: 'GUIDE.md' }],
        filesLoading: false,
        diffLoading: false,
        selectedFileIndex: 0,
        compareOpen: false,
        diffMode: 'simple' as DiffMode,
        hunks: [{ oldStart: 1, newStart: 1, context: '', lines: ['-old', '+new'] }],
        compareView: compareView(),
        compareLabels: { left: '', right: '' },
      },
    })
    const row = wrapper.get('[role="option"][aria-selected="true"]')
    expect(row.text()).toContain('R')
    expect(row.text()).toContain('guide.md')
    expect(row.text()).toContain('renamed from GUIDE.md')
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('GUIDE.md @ 9f3a1c2^')
    expect(wrapper.get('[data-testid="right-label"]').text()).toBe('guide.md @ 9f3a1c2')
  })

  it('labels the left side of a newly added file as a new file', () => {
    const wrapper = mountPanel({ diffMode: 'simple' })
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('(new file)')
  })

  it('has no file to name over the right column when the commit changed none', () => {
    const wrapper = mount(DiffPanel, {
      props: {
        commit: expiryCommit,
        files: [],
        filesLoading: false,
        diffLoading: false,
        selectedFileIndex: 0,
        compareOpen: false,
        diffMode: 'simple' as DiffMode,
        hunks: [],
        compareView: compareView(),
        compareLabels: { left: '', right: '' },
      },
    })
    expect(wrapper.text()).toContain('0 files changed')
    expect(wrapper.get('[data-testid="right-label"]').text()).toBe('')
  })

  it.each(['git', 'simple'] as const)('shows the diff message instead of the %s diff', (diffMode) => {
    const wrapper = mountPanel({ diffMode, diffMessage: 'No text changes to show' })
    expect(wrapper.text()).toContain('No text changes to show')
    expect(wrapper.find('[data-testid="unified-diff"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="side-by-side-diff"]').exists()).toBe(false)
  })

  it('emits file selection, diff mode changes and compare', async () => {
    const wrapper = mountPanel()
    await fileRow(wrapper, 'application.yml').trigger('click')
    await buttonByText(wrapper, 'Simple diff').trigger('click')
    await buttonByText(wrapper, 'Compare two files').trigger('click')
    expect(wrapper.emitted('selectFile')).toEqual([[1]])
    expect(wrapper.emitted('setDiffMode')).toEqual([['simple']])
    expect(wrapper.emitted('openCompare')).toHaveLength(1)
  })

  it('tells a file the arrow keys moved to from one that was clicked', async () => {
    const wrapper = mountPanel()
    await fileRow(wrapper, 'ReservationExpiryJob.java').trigger('keydown', { key: 'ArrowDown' })
    expect(wrapper.emitted('moveToFile')).toEqual([[1]])
    expect(wrapper.emitted('selectFile')).toBeUndefined()
  })

  it('emits a switch back to the git diff', async () => {
    const wrapper = mountPanel({ diffMode: 'simple' })
    await buttonByText(wrapper, 'Git diff').trigger('click')
    expect(wrapper.emitted('setDiffMode')).toEqual([['git']])
  })
})

describe('DiffPanel without a commit', () => {
  function mountEmpty(emptyMessage: string) {
    return mount(DiffPanel, {
      props: {
        commit: undefined,
        emptyMessage,
        files: [],
        filesLoading: false,
        diffLoading: false,
        selectedFileIndex: 0,
        compareOpen: false,
        diffMode: 'git' as DiffMode,
        hunks: [],
        compareView: compareView(),
        compareLabels: { left: '', right: '' },
      },
    })
  }

  it('keeps its place and shows why there is no diff, still offering compare', () => {
    const wrapper = mountEmpty('No commits yet')
    expect(wrapper.get('section[aria-label="Diff viewer"]').text()).toContain('No commits yet')
    expect(wrapper.find('[data-testid="commit-details"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('files changed')
    expect(buttonByText(wrapper, 'Compare two files')).toBeTruthy()
  })
})

describe('DiffPanel in compare mode', () => {
  it('replaces the file list with each side’s repository, version and file', () => {
    const wrapper = mountPanel({ compareOpen: true })
    expect(wrapper.text()).not.toContain('files changed')
    expect(wrapper.get<HTMLInputElement>('#gm-left').element.value).toBe(SAMPLE_COMPARE_PATHS.left)
    expect(wrapper.get<HTMLInputElement>('#gm-right').element.value).toBe('pom.xml')
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="Left file: version"]').element.value).toBe('')
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="Right file: version"]').element.value).toBe('main')
    expect(wrapper.get<HTMLSelectElement>('select[aria-label="Left file: repository"]').element.value).toBe('inventory')
  })

  it('offers Browse… for a branch’s files, and for the working tree only where there is a file picker', async () => {
    const browserBuild = mountPanel({ compareOpen: true })
    expect(browserBuild.find('button[aria-label="Browse for the left file"]').exists()).toBe(false)
    await browserBuild.get('button[aria-label="Browse for the right file"]').trigger('click')
    expect(browserBuild.emitted('browseBranchFiles')).toEqual([['right']])
  })

  it('asks the host for a file when a working-tree side is browsed where there is a file picker', async () => {
    const desktop = mountPanel({ compareOpen: true, compareView: compareView({ canChooseFiles: true }) })
    await desktop.get('button[aria-label="Browse for the left file"]').trigger('click')
    expect(desktop.emitted('chooseCompareFile')).toEqual([['left']])
    expect(desktop.emitted('browseBranchFiles')).toBeUndefined()
  })

  it('emits version and repository changes per side', async () => {
    const wrapper = mountPanel({ compareOpen: true })
    await wrapper.get('select[aria-label="Left file: version"]').setValue('origin/release/2.4')
    await wrapper.get('select[aria-label="Right file: version"]').setValue('')
    await wrapper.get('select[aria-label="Right file: repository"]').setValue('pricing')
    expect(wrapper.emitted('compareBranch')).toEqual([
      ['left', 'origin/release/2.4'],
      ['right', null],
    ])
    expect(wrapper.emitted('compareRepository')).toEqual([['right', 'pricing']])
  })

  it('disables the git diff and explains why', () => {
    const wrapper = mountPanel({ compareOpen: true })
    expect(buttonByText(wrapper, 'Git diff').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('isn’t available for two separate files')
  })

  it('labels the columns with the two file names', () => {
    const wrapper = mountPanel({ compareOpen: true })
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('application.yml')
    expect(wrapper.get('[data-testid="right-label"]').text()).toBe('application-prod.yml')
  })

  it('emits path changes, swap and back', async () => {
    const wrapper = mountPanel({ compareOpen: true })
    await wrapper.get('#gm-left').setValue('C:\\other.yml')
    await wrapper.get('button[aria-label="Swap left and right files"]').trigger('click')
    await buttonByText(wrapper, 'Back to 9f3a1c2').trigger('click')
    expect(wrapper.emitted('comparePath')).toEqual([['left', 'C:\\other.yml']])
    expect(wrapper.emitted('swap')).toHaveLength(1)
    expect(wrapper.emitted('closeCompare')).toHaveLength(1)
  })
})

describe('DiffPanel in compare mode without a commit', () => {
  it('still compares, and offers a plain Back, since there is no commit to go back to', async () => {
    const wrapper = mount(DiffPanel, {
      props: {
        commit: undefined,
        emptyMessage: 'No commits yet',
        files: [],
        filesLoading: false,
        diffLoading: false,
        selectedFileIndex: 0,
        compareOpen: true,
        diffMode: 'simple' as DiffMode,
        hunks: sampleCompareDiff,
        compareView: compareView(),
        compareLabels: { left: 'application.yml', right: 'application-prod.yml' },
      },
    })
    expect(wrapper.text()).not.toContain('No commits yet')
    expect(wrapper.get('[data-testid="left-label"]').text()).toBe('application.yml')
    const back = wrapper.findAll('button').find((candidate) => candidate.text() === 'Back')!
    await back.trigger('click')
    expect(wrapper.emitted('closeCompare')).toHaveLength(1)
  })
})

describe('DiffPanel file list divider', () => {
  it('sits beside the file list, and passes resizes and resets up', () => {
    const wrapper = mountPanel()
    const divider = wrapper.getComponent(PaneDivider)
    expect(divider.props('label')).toBe('Resize the file list')
    divider.vm.$emit('resize', 250)
    divider.vm.$emit('reset')
    expect(wrapper.emitted('resizeFileList')).toEqual([[250]])
    expect(wrapper.emitted('resetFileList')).toHaveLength(1)
  })

  it('isn’t there while comparing, which has no file list', () => {
    expect(mountPanel({ compareOpen: true }).findComponent(PaneDivider).exists()).toBe(false)
  })
})

describe('DiffPanel heading a commit with its details', () => {
  const details = {
    hash: expiryCommit.hash,
    subject: expiryCommit.message,
    body: 'Releases stale reservations.',
    author: { name: 'You', email: 'you@example.com', date: expiryCommit.date },
    committer: { name: 'You', email: 'you@example.com', date: expiryCommit.date },
    parents: ['4e7b0d9'],
  }

  function mountWithDetails() {
    const panel = mountPanel()
    return panel.setProps({ details, now: new Date(expiryCommit.date) }).then(() => panel)
  }

  it('shows the commit’s details in its header, and passes on going to a parent and copying the hash', async () => {
    const panel = await mountWithDetails()
    expect(panel.get('[data-testid="commit-details"]').text()).toContain('You <you@example.com> · Today')
    expect(panel.text()).toContain('Releases stale reservations.')
    await panel.get('button[aria-label="Go to parent 4e7b0d9"]').trigger('click')
    await panel.get('button[aria-label="Copy the full hash"]').trigger('click')
    expect(panel.emitted('selectParent')).toEqual([['4e7b0d9']])
    expect(panel.emitted('copyHash')).toEqual([[expiryCommit.hash]])
  })

  it('offers Amend… only for the checked-out branch’s last commit, and passes it on', async () => {
    const panel = await mountWithDetails()
    expect(panel.find('[data-testid="amend-commit"]').exists()).toBe(false)
    await panel.setProps({ commitAmend: { available: true, note: null } })
    await panel.get('[data-testid="amend-commit"]').trigger('click')
    expect(panel.emitted('amendLastCommit')).toEqual([[]])
    await panel.setProps({ busy: true })
    expect(panel.get('[data-testid="amend-commit"]').attributes('disabled')).toBeDefined()
  })

  it('keeps Compare two files… beside the details', async () => {
    const panel = await mountWithDetails()
    const header = panel.get('[data-testid="commit-details"]').element.parentElement!
    expect([...header.children].map((child) => child.textContent?.trim()).at(-1)).toBe('Compare two files…')
  })
})

describe('DiffPanel with a diff too large to draw at once', () => {
  const size: DiffSize = { added: 3412, removed: 1208, bytes: 4.2 * 1024 * 1024 }

  it('summarises it instead of drawing it, and offers to show it anyway', () => {
    const wrapper = mountPanel({ largeDiff: size })
    const summary = wrapper.get('[data-testid="large-diff"]')
    expect(summary.text()).toContain('3,412 lines added and 1,208 removed (4.2 MB)')
    expect(wrapper.find('[data-testid="unified-diff"]').exists()).toBe(false)
    expect(buttonByText(wrapper, 'Show the diff anyway').exists()).toBe(true)
  })

  it('asks for the diff when Show the diff anyway is pressed', async () => {
    const wrapper = mountPanel({ largeDiff: size })
    await buttonByText(wrapper, 'Show the diff anyway').trigger('click')
    expect(wrapper.emitted('showLargeDiff')).toEqual([[]])
  })

  it('summarises a comparison too', () => {
    const wrapper = mountPanel({ compareOpen: true, largeDiff: size })
    expect(wrapper.find('[data-testid="large-diff"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="side-by-side-diff"]').exists()).toBe(false)
  })

  it('says a diff is too large to show at all in place of the summary', () => {
    const wrapper = mountPanel({ diffMessage: DIFF_TOO_LARGE, hunks: [] })
    expect(wrapper.text()).toContain(DIFF_TOO_LARGE)
    expect(wrapper.find('[data-testid="large-diff"]').exists()).toBe(false)
  })
})

describe('DiffPanel with a very long line', () => {
  const longLine = 'x'.repeat(LONG_LINE_CHARS + 10)
  const hunks: Hunk[] = [{ oldStart: 1, newStart: 1, context: '', lines: ['-short', `+${longLine}`] }]

  it('cuts it short in the git diff, with a button to show all of it', () => {
    const wrapper = mountPanel({ hunks })
    expect(wrapper.get('[data-testid="unified-diff"]').text()).not.toContain(longLine)
    expect(buttonByText(wrapper, 'Show all 2,010 characters').exists()).toBe(true)
  })

  it('cuts it short in the simple diff, on its own side', async () => {
    const wrapper = mountPanel({ hunks, diffMode: 'simple' })
    const right = wrapper.get('[data-side="right"][data-cell="add"]')
    expect(right.find('button').text()).toBe('Show all 2,010 characters')
    await right.get('button').trigger('click')
    expect(right.text()).toBe(longLine)
    expect(wrapper.get('[data-side="left"][data-cell="del"]').text()).toBe('short')
  })
})

describe('DiffPanel showing uncommitted changes', () => {
  const plain = { kind: 'file', untracked: false, staged: 'none', conflicted: false, stagedHalf: null } as const
  const CHANGES: WorkingTreeChange[] = [
    { ...plain, path: 'src/cart/CartDrawer.tsx', status: 'M', staged: 'part', stagedHalf: { status: 'M' }, unstagedHalf: { status: 'M' } },
    { ...plain, path: 'docs/checkout/', status: 'A', kind: 'folder', untracked: true, unstagedHalf: { status: 'A' } },
    { ...plain, path: 'vendor/tokens', status: 'M', kind: 'submodule', unstagedHalf: { status: 'M' } },
    { ...plain, path: '.env.example', status: 'A', untracked: true, unstagedHalf: { status: 'A' } },
    { ...plain, path: 'README.md', status: 'M', unstagedHalf: { status: 'M' } },
  ]
  /** Staged CartDrawer.tsx, then not staged: CartDrawer.tsx, the folder, the submodule, .env.example, README.md. */
  const ROWS = stagingRows(CHANGES)
  const HUNKS: Hunk[] = [{ oldStart: 1, newStart: 1, context: '', lines: ['-a', '+b'] }]
  const VIEW: UncommittedView = {
    draft: { summary: 'Show the empty cart', description: '' },
    button: { label: 'Commit 1 file to develop', state: { available: true, note: null } },
    failure: null,
    committing: false,
    busy: false,
    canStage: true,
    canCommit: true,
    amend: { toggle: { available: true, note: null }, on: false, warning: null, rewordOnly: false },
  }

  function mountUncommitted(
    selectedFileIndex: number,
    fileDiff: FileDiff,
    more: { diffMode?: DiffMode; compareOpen?: boolean; view?: Partial<UncommittedView>; runAction?: PatchDirection | null; canDiscardRun?: boolean } = {},
  ) {
    return mount(DiffPanel, {
      props: {
        commit: undefined,
        uncommitted: { ...VIEW, ...more.view },
        runAction: more.runAction ?? null,
        canDiscardRun: more.canDiscardRun ?? false,
        fileDiff,
        files: ROWS,
        filesLoading: false,
        diffLoading: false,
        selectedFileIndex,
        compareOpen: more.compareOpen ?? false,
        diffMode: more.diffMode ?? 'git',
        hunks: fileDiff.kind === 'hunks' ? fileDiff.hunks : [],
        compareView: compareView(),
        compareLabels: { left: 'a.yml', right: 'b.yml' },
        emptyMessage: 'No commits yet',
      },
    })
  }

  it('heads them with the commit message being written, and lists them in two groups, with no hash, author or parents', () => {
    const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: HUNKS })
    const header = wrapper.findComponent(CommitComposer)
    expect(header.props()).toMatchObject({ draft: VIEW.draft, button: VIEW.button, failure: null, committing: false, busy: false, amend: VIEW.amend })
    expect(header.get('h2').text()).toBe('Uncommitted changes')
    expect(wrapper.findComponent(StagingFileList).props()).toMatchObject({ rows: ROWS, selectedIndex: 0, busy: false, canStage: true })
    expect(wrapper.findComponent(ChangedFileList).exists()).toBe(false)
    expect(wrapper.find('[data-testid="commit-details"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="commit-hash"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('No commits yet')
    expect(wrapper.findComponent(UnifiedDiff).props('hunks')).toEqual(HUNKS)
  })

  it('passes on what is done with the groups and the message', async () => {
    const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: HUNKS }, { view: { failure: 'The pre-commit hook refused the commit:\nno' } })
    const list = wrapper.findComponent(StagingFileList)
    list.vm.$emit('toggle', 2)
    list.vm.$emit('stageAll')
    list.vm.$emit('unstageAll')
    list.vm.$emit('select', 3)
    list.vm.$emit('move', 4)
    const composer = wrapper.findComponent(CommitComposer)
    composer.vm.$emit('draft', { summary: 'Fix', description: '' })
    composer.vm.$emit('commit')
    composer.vm.$emit('dismissFailure')
    composer.vm.$emit('amend', true)
    expect(wrapper.emitted('toggleStaging')).toEqual([[2]])
    expect(wrapper.emitted('stageAll')).toEqual([[]])
    expect(wrapper.emitted('unstageAll')).toEqual([[]])
    expect(wrapper.emitted('selectFile')).toEqual([[3]])
    expect(wrapper.emitted('moveToFile')).toEqual([[4]])
    expect(wrapper.emitted('commitDraft')).toEqual([[{ summary: 'Fix', description: '' }]])
    expect(wrapper.emitted('commit')).toEqual([[]])
    expect(wrapper.emitted('dismissCommitFailure')).toEqual([[]])
    expect(wrapper.emitted('setAmend')).toEqual([[true]])
  })

  it('only shows the changes where the host offers no committing or staging', () => {
    const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: HUNKS }, { view: { canCommit: false, canStage: false } })
    expect(wrapper.findComponent(CommitComposer).exists()).toBe(false)
    expect(wrapper.get('h2[data-testid="uncommitted-details"]').text()).toBe('Uncommitted changes')
    expect(wrapper.findComponent(StagingFileList).props('canStage')).toBe(false)
  })

  it('labels the simple diff’s columns by the half shown: the last commit, what is staged, the working tree', () => {
    const labels = (index: number) => {
      const panel = mountUncommitted(index, { kind: 'hunks', hunks: HUNKS }, { diffMode: 'simple' })
      const { leftLabel, rightLabel } = panel.findComponent(SideBySideDiff).props()
      return [leftLabel, rightLabel]
    }
    expect(labels(0)).toEqual(['CartDrawer.tsx @ HEAD', 'CartDrawer.tsx (staged)'])
    expect(labels(1)).toEqual(['CartDrawer.tsx (staged)', 'CartDrawer.tsx (working tree)'])
    expect(labels(5)).toEqual(['README.md @ HEAD', 'README.md (working tree)'])
    expect(labels(4)[0]).toBe('(new file)')
  })

  it('lists an untracked folder’s files, and counts the rest, in place of a diff', () => {
    const wrapper = mountUncommitted(2, { kind: 'folder', files: ['docs/checkout/flow.md', 'docs/checkout/img/cart.png'], more: 1200 })
    const folder = wrapper.get('[data-testid="untracked-folder"]')
    expect(folder.findAll('li').map((item) => item.text())).toEqual(['docs/checkout/flow.md', 'docs/checkout/img/cart.png'])
    expect(folder.text()).toContain('holding 1,202 files')
    expect(folder.text()).toContain('and 1,200 more')
    expect(wrapper.findComponent(UnifiedDiff).exists()).toBe(false)
    expect(wrapper.findComponent(DiffModeToggle).exists()).toBe(false)
  })

  it('shows a submodule’s commit before and now, and whether its own files changed', () => {
    const before = 'a'.repeat(40)
    const now = 'b'.repeat(40)
    const moved = mountUncommitted(3, { kind: 'submodule', from: before, to: now, changesInside: true })
    expect(moved.get('[data-testid="submodule-from"]').text()).toBe('aaaaaaa')
    expect(moved.get('[data-testid="submodule-from"]').attributes('title')).toBe(before)
    expect(moved.get('[data-testid="submodule-to"]').text()).toBe('bbbbbbb')
    expect(moved.text()).toContain('Have uncommitted changes')

    const added = mountUncommitted(3, { kind: 'submodule', from: null, to: now, changesInside: false })
    expect(added.get('[data-testid="submodule-from"]').text()).toBe('Not there: added since')
    expect(added.get('[data-testid="submodule-from"]').attributes('title')).toBeUndefined()
    expect(added.text()).toContain('No changes')
    const removed = mountUncommitted(3, { kind: 'submodule', from: before, to: null, changesInside: false })
    expect(removed.get('[data-testid="submodule-to"]').text()).toBe('Not there: removed since')
  })

  it('goes back to the uncommitted changes from comparing two files', () => {
    const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: HUNKS }, { compareOpen: true, diffMode: 'simple' })
    expect(wrapper.text()).toContain('Back to uncommitted changes')
    expect(wrapper.find('[data-testid="untracked-folder"]').exists()).toBe(false)
  })

  describe('a Stage or Unstage button for each run of changed lines', () => {
    /** Two runs in one hunk (a removal and an addition, then an addition alone), and a second hunk with one. */
    const RUNS: Hunk[] = [
      { oldStart: 3, newStart: 3, context: '', lines: [' keep', '-old', '+new', ' between', '+added', ' tail'] },
      { oldStart: 40, newStart: 41, context: '', lines: [' x', '-gone', ' y'] },
    ]
    const toggles = (wrapper: ReturnType<typeof mountUncommitted>) =>
      wrapper.findAll('[data-testid="run-toggle"]').map((button) => [button.text(), button.attributes('aria-label')])

    it('puts one on the first line of each run in the git diff, named by the line it starts at', () => {
      const wrapper = mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { runAction: 'stage' })
      expect(toggles(wrapper)).toEqual([
        ['Stage', 'Stage the block at line 4'],
        ['Stage', 'Stage the block at line 6'],
        ['Stage', 'Stage the block at line 41'],
      ])
      const first = wrapper.get('[data-testid="run-toggle"]')
      expect(first.attributes('title')).toBe('Stage the block at line 4')
      expect(first.element.parentElement!.textContent).toContain('old')
    })

    it('puts one on the first row of each run in the simple diff, the same runs', () => {
      const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: RUNS }, { runAction: 'unstage', diffMode: 'simple' })
      expect(toggles(wrapper)).toEqual([
        ['Unstage', 'Unstage the block at line 4'],
        ['Unstage', 'Unstage the block at line 6'],
        ['Unstage', 'Unstage the block at line 41'],
      ])
    })

    it('passes on which run was pressed, by its hunk and its lines, from either view', async () => {
      const git = mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { runAction: 'stage' })
      await git.findAll('[data-testid="run-toggle"]')[1]!.trigger('click')
      await git.findAll('[data-testid="run-toggle"]')[2]!.trigger('click')
      expect(git.emitted('moveRun')).toEqual([
        [0, { start: 4, end: 5 }],
        [1, { start: 1, end: 2 }],
      ])
      const simple = mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { runAction: 'stage', diffMode: 'simple' })
      await simple.get('[data-testid="run-toggle"]').trigger('click')
      expect(simple.emitted('moveRun')).toEqual([[0, { start: 1, end: 3 }]])
    })

    it('holds them while an operation runs', () => {
      const wrapper = mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { runAction: 'stage', view: { busy: true } })
      expect(wrapper.findAll('[data-testid="run-toggle"]').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
      const simple = mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { runAction: 'stage', view: { busy: true }, diffMode: 'simple' })
      expect(simple.findAll('[data-testid="run-toggle"]').every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    })

    it('has none where the host offers no staging, or when the host gives no action', () => {
      expect(toggles(mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { runAction: 'stage', view: { canStage: false } }))).toEqual([])
      expect(toggles(mountUncommitted(1, { kind: 'hunks', hunks: RUNS }))).toEqual([])
      expect(toggles(mountUncommitted(1, { kind: 'hunks', hunks: RUNS }, { diffMode: 'simple' }))).toEqual([])
    })
  })

  it('emits discard, discardAll, openStash, and discardRun from both diff views', async () => {
    const runs = [{ oldStart: 3, newStart: 3, context: 'fn()', lines: [' a', '-old', '+new', ' b'] }]
    const git = mountUncommitted(
      1,
      { kind: 'hunks', hunks: runs },
      { runAction: 'stage', canDiscardRun: true, view: { canDiscard: true, canStash: true } },
    )
    await git.get('[data-testid="stash-button"]').trigger('click')
    await git.get('[data-testid="discard-all"]').trigger('click')
    await git.get('[data-testid="discard-selected-file"]').trigger('click')
    await git.findAll('[data-testid="discard-file"]')[1]!.trigger('click')
    await git.get('[data-testid="run-discard"]').trigger('click')
    expect(git.emitted('openStash')).toEqual([[]])
    expect(git.emitted('discardAll')).toEqual([[]])
    expect(git.emitted('discardFile')).toEqual([[1], [1]])
    expect(git.emitted('discardRun')).toEqual([[0, { start: 1, end: 3 }]])

    const simple = mountUncommitted(
      1,
      { kind: 'hunks', hunks: runs },
      { runAction: 'stage', canDiscardRun: true, diffMode: 'simple', view: { canDiscard: true, canStash: true } },
    )
    await simple.get('[data-testid="run-discard"]').trigger('click')
    expect(simple.emitted('discardRun')).toEqual([[0, { start: 1, end: 3 }]])
  })

  it('shows StashDetailsHeader, stash simple-diff labels, stash compare back label, and forwards stash actions', async () => {
    const stash = {
      index: 0,
      hash: 'aaaa1111',
      message: 'WIP promo code',
      branch: 'develop',
      date: '2026-04-12T10:00:00Z',
    }
    const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: HUNKS }, { diffMode: 'simple' })
    await wrapper.setProps({
      uncommitted: null,
      stash,
      canStash: true,
      files: [{ path: 'src/a.ts', status: 'M' }],
    })
    expect(wrapper.get('[data-testid="stash-details"]').text()).toContain('WIP promo code')
    expect(wrapper.text()).toContain('a.ts @ base')
    expect(wrapper.text()).toContain('a.ts (stashed)')

    await wrapper.get('[data-testid="stash-apply"]').trigger('click')
    await wrapper.get('[data-testid="stash-pop"]').trigger('click')
    await wrapper.get('[data-testid="stash-drop"]').trigger('click')
    expect(wrapper.emitted('applyStash')).toEqual([[stash]])
    expect(wrapper.emitted('popStash')).toEqual([[stash]])
    expect(wrapper.emitted('dropStash')).toEqual([[stash]])

    await wrapper.setProps({ compareOpen: true })
    expect(wrapper.findAll('button').some((button) => button.text().includes('Back to stash@{0}'))).toBe(true)
  })

  it('says just Back when neither a commit nor the changes are selected', () => {
    const wrapper = mountUncommitted(0, { kind: 'hunks', hunks: HUNKS }, { compareOpen: true, diffMode: 'simple' })
    return wrapper.setProps({ uncommitted: null }).then(() => {
      expect(wrapper.findAll('button').some((button) => button.text() === 'Back')).toBe(true)
    })
  })
})
