<script setup lang="ts">
import { computed } from 'vue'
import type { Commit, CommitDetails, FileChange, FileDiff, Hunk, LineRun, StashEntry } from '@/types/git'
import type { CommitDraft } from '@/composables/commitDrafts'
import type { DiffMode } from '@/composables/useGitManager'
import type { CommitButton } from '@/lib/commit'
import type { ButtonState } from '@/lib/remoteButtons'
import { canDiscard } from '@/lib/discard'
import { countLabel, shortHash, splitPath } from '@/lib/format'
import type { StagingRow } from '@/lib/staging'
import { stashRefName } from '@/lib/stash'
import { type DiffSize, largeDiffSummary, sizeLabel } from '@/lib/largeDiff'
import { PANE_LIMITS } from '@/lib/paneLayout'
import type { PatchDirection } from '@/lib/partialStaging'
import GmIcon from '../GmIcon.vue'
import PaneDivider from '../PaneDivider.vue'
import ChangedFileList from './ChangedFileList.vue'
import CommitComposer, { type AmendView } from './CommitComposer.vue'
import CommitDetailsHeader from './CommitDetailsHeader.vue'
import ComparePathInputs, { type CompareView } from './ComparePathInputs.vue'
import DiffModeToggle from './DiffModeToggle.vue'
import SideBySideDiff from './SideBySideDiff.vue'
import StagingFileList from './StagingFileList.vue'
import StashDetailsHeader from './StashDetailsHeader.vue'
import SubmoduleChange from './SubmoduleChange.vue'
import UnifiedDiff from './UnifiedDiff.vue'
import UntrackedFolder from './UntrackedFolder.vue'

/** What the diff area needs while it shows the uncommitted changes: the commit being written, and whether anything runs. */
export interface UncommittedView {
  draft: CommitDraft
  button: CommitButton
  /** Why the last commit failed; null when it didn't. */
  failure: string | null
  committing: boolean
  /** An operation is running: nothing can be staged, unstaged, stashed, discarded or committed until it ends. */
  busy: boolean
  /** The host offers staging, committing, discarding and stashing (`operations`): without them the changes are only shown. */
  canStage: boolean
  canCommit: boolean
  canDiscard?: boolean
  canStash?: boolean
  amend: AmendView
}

const props = withDefaults(defineProps<{
  /** Undefined while the history loads, or when there is none; the panel keeps its place. */
  commit: Commit | undefined
  /**
   * Set while the history's Uncommitted changes row is selected. The panel then shows them in two groups,
   * Staged and Not staged (`files` are their rows), with the commit message over them, and no commit.
   */
  uncommitted?: UncommittedView | null
  /** Set while a stash is selected in the sidebar. */
  stash?: StashEntry | null
  /** The host offers stashing and bringing stashes back (`operations` includes `'stash'`). */
  canStash?: boolean
  /** The selected file's diff when it has no lines: an untracked folder's files, or a submodule's commits. */
  fileDiff?: FileDiff | null
  /** The commit's whole message, author, committer and parents; null while they load. */
  details?: CommitDetails | null
  /** Amend… in the commit's header: set for the checked-out branch's last commit only. */
  commitAmend?: ButtonState | null
  /** An operation is running: the commit's Amend… and stash buttons wait for it. */
  busy?: boolean
  /** What the commit's dates are told against ('Today 11:42'). */
  now?: Date
  /** Shown instead of files and diff when there's no commit ('No commits yet'). */
  emptyMessage?: string
  files: FileChange[]
  filesLoading: boolean
  diffLoading: boolean
  selectedFileIndex: number
  compareOpen: boolean
  diffMode: DiffMode
  hunks: Hunk[]
  /** The two sides of a comparison, and what each may choose from. */
  compareView: CompareView
  /** The comparison's column headings ('main · pom.xml'). */
  compareLabels: { left: string; right: string }
  /** Shown instead of the diff: no text changes, files that are the same, or a failed load. */
  diffMessage?: string | null
  /** The diff's size when it is too large to draw at once: the area summarises it instead. */
  largeDiff?: DiffSize | null
  /** True once the file list has a dragged width (App sets it as --gm-file-list-size). */
  fileListSized?: boolean
  /**
   * What the Stage or Unstage button of each run of changed lines does, in either view, while an uncommitted file's
   * lines are on screen; null for none. Shown only when the host offers staging (`uncommitted.canStage`).
   */
  runAction?: PatchDirection | null
  /** Whether each run in the diff also offers Discard (a tracked, non-conflicted file's unstaged half). */
  canDiscardRun?: boolean
}>(), {
  details: null,
  commitAmend: null,
  busy: false,
  now: () => new Date(),
  uncommitted: null,
  stash: null,
  canStash: false,
  fileDiff: null,
  runAction: null,
  canDiscardRun: false,
})

const emit = defineEmits<{
  selectParent: [hash: string]
  copyHash: [hash: string]
  selectFile: [index: number]
  /** The arrow keys moved to a file in the list: its diff can wait until they stop. */
  moveToFile: [index: number]
  setDiffMode: [mode: DiffMode]
  openCompare: []
  closeCompare: []
  comparePath: [which: 'left' | 'right', path: string]
  compareRepository: [which: 'left' | 'right', repoId: string]
  compareBranch: [which: 'left' | 'right', branch: string | null]
  chooseCompareFile: [which: 'left' | 'right']
  browseBranchFiles: [which: 'left' | 'right']
  swap: []
  resizeFileList: [width: number]
  resetFileList: []
  /** Draw the large diff anyway. */
  showLargeDiff: []
  /** A row's button, or Enter or Space on it: the uncommitted file goes to the other group. */
  toggleStaging: [index: number]
  /** A run's button: its lines go to the other group. */
  moveRun: [hunkIndex: number, run: LineRun]
  /** A run's Discard button: asks to revert those unstaged lines. */
  discardRun: [hunkIndex: number, run: LineRun]
  /** Discards all uncommitted changes to the file at `index` in `files`. */
  discardFile: [index: number]
  discardAll: []
  openStash: []
  applyStash: [stash: StashEntry]
  popStash: [stash: StashEntry]
  dropStash: [stash: StashEntry]
  stageAll: []
  unstageAll: []
  commitDraft: [draft: CommitDraft]
  commit: []
  dismissCommitFailure: []
  /** "Amend last commit" ticked or unticked. */
  setAmend: [on: boolean]
  /** Amend… in the last commit's header. */
  amendLastCommit: []
}>()

const runButtons = computed(() => (props.uncommitted?.canStage ? props.runAction : null))
const runDiscard = computed(() => Boolean(props.uncommitted?.canDiscard && props.canDiscardRun && !props.compareOpen))

const file = computed<FileChange | undefined>(
  () => props.files[Math.min(props.selectedFileIndex, props.files.length - 1)],
)

const canDiscardSelectedFile = computed(() =>
  Boolean(!props.compareOpen && props.uncommitted?.canDiscard && file.value && canDiscard(file.value as StagingRow)),
)

/**
 * The two versions the simple diff's column headings tell a file's sides by: a commit's file is its parent's
 * against its own. An uncommitted change's staged half is the last commit's against the index (what is staged);
 * the half not staged is the index's against the working tree's, which for a file with nothing staged is the
 * last commit's.
 */
const versions = computed(() => {
  if (props.commit) {
    const hash = shortHash(props.commit.hash)
    return { before: `@ ${hash}^`, after: `@ ${hash}` }
  }
  if (props.stash) return { before: '@ base', after: '(stashed)' }
  const row = file.value as StagingRow | undefined
  if (row?.group === 'staged') return { before: '@ HEAD', after: '(staged)' }
  return { before: row?.staged === 'part' ? '(staged)' : '@ HEAD', after: '(working tree)' }
})

const leftLabel = computed(() => {
  if (props.compareOpen) return props.compareLabels.left
  if (!file.value || file.value.status === 'A') return '(new file)'
  // A renamed file's earlier version had its old name.
  const before = file.value.oldPath ?? file.value.path
  return `${splitPath(before).name} ${versions.value.before}`
})

const rightLabel = computed(() => {
  if (props.compareOpen) return props.compareLabels.right
  return file.value ? `${splitPath(file.value.path).name} ${versions.value.after}` : ''
})

/** The selected file's diff isn't lines: the diff area shows a folder's files or a submodule's commits instead. */
const entry = computed(() => (props.compareOpen || props.fileDiff?.kind === 'hunks' ? null : props.fileDiff))

const backLabel = computed(() => {
  if (props.commit) return `Back to ${shortHash(props.commit.hash)}`
  if (props.stash) return `Back to ${stashRefName(props.stash.index)}`
  return props.uncommitted ? 'Back to uncommitted changes' : 'Back'
})

/** Desktop width only, overriding the list's own flex sizing; the diff column keeps PANE_LIMITS' 480 px. */
const sizedFileList = 'min-[860px]:flex-[0_0_min(var(--gm-file-list-size),calc(100%_-_480px))]!'

const toolbarButton =
  'inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border border-gm-line-strong bg-gm-raised px-3 text-gm-text hover:bg-gm-hover'
</script>

<template>
  <section
    aria-label="Diff viewer"
    class="flex min-h-[240px] flex-[0_1_400px] flex-col border-t border-gm-line-strong bg-gm-sidebar max-[860px]:flex-none"
  >
    <!--
      On a desktop-sized window the header may give up height, and a commit's open message is what gives it up
      (CommitDetailsHeader), so that the files and the diff below always keep some. On a narrow one the page
      scrolls instead.
    -->
    <div
      class="flex flex-none flex-wrap gap-x-3 gap-y-2 border-b border-gm-line px-4 py-2 min-[860px]:min-h-0 min-[860px]:flex-[0_1_auto] min-[860px]:flex-nowrap min-[860px]:overflow-hidden"
      :class="compareOpen ? 'items-center' : 'items-start'"
    >
      <template v-if="!compareOpen">
        <CommitComposer
          v-if="uncommitted?.canCommit"
          :draft="uncommitted.draft"
          :button="uncommitted.button"
          :failure="uncommitted.failure"
          :committing="uncommitted.committing"
          :busy="uncommitted.busy"
          :amend="uncommitted.amend"
          @draft="emit('commitDraft', $event)"
          @commit="emit('commit')"
          @dismiss-failure="emit('dismissCommitFailure')"
          @amend="emit('setAmend', $event)"
        />
        <h2 v-else-if="uncommitted" data-testid="uncommitted-details" class="m-0 flex flex-auto items-center gap-2 text-[14px] leading-8 font-semibold">
          <GmIcon name="pencil" :size="15" class="flex-none text-gm-warn" />
          Uncommitted changes
        </h2>
        <CommitDetailsHeader
          v-else-if="commit"
          :key="commit.hash"
          :commit="commit"
          :details="details"
          :now="now"
          :amend="commitAmend"
          :busy="busy"
          @select-parent="emit('selectParent', $event)"
          @copy-hash="emit('copyHash', $event)"
          @amend="emit('amendLastCommit')"
        />
        <StashDetailsHeader
          v-else-if="stash"
          :stash="stash"
          :file-count="files.length"
          :now="now"
          :can-stash="canStash"
          :busy="busy"
          @apply="emit('applyStash', $event)"
          @pop="emit('popStash', $event)"
          @drop="emit('dropStash', $event)"
        />
        <button type="button" :class="toolbarButton" class="ml-auto flex-none" @click="emit('openCompare')">
          <GmIcon name="compare" :size="15" />
          Compare two files…
        </button>
      </template>
      <template v-else>
        <h2 class="m-0 text-[13px] font-semibold">Compare two files</h2>
        <button type="button" :class="toolbarButton" class="ml-auto" @click="emit('closeCompare')">
          <GmIcon name="back" :size="15" />
          {{ backLabel }}
        </button>
      </template>
    </div>

    <p v-if="!commit && !uncommitted && !stash && !compareOpen" class="m-0 flex flex-auto items-center justify-center text-gm-muted">
      {{ emptyMessage }}
    </p>
    <div v-else class="flex min-h-0 flex-auto flex-wrap min-[860px]:min-h-[120px] min-[860px]:flex-[1_1_0]">
      <StagingFileList
        v-if="!compareOpen && uncommitted"
        :rows="files as StagingRow[]"
        :loading="filesLoading"
        :busy="uncommitted.busy"
        :can-stage="uncommitted.canStage"
        :can-discard="Boolean(uncommitted.canDiscard)"
        :can-stash="Boolean(uncommitted.canStash)"
        :class="fileListSized && sizedFileList"
        :selected-index="selectedFileIndex"
        @select="emit('selectFile', $event)"
        @move="emit('moveToFile', $event)"
        @toggle="emit('toggleStaging', $event)"
        @discard="emit('discardFile', $event)"
        @stage-all="emit('stageAll')"
        @unstage-all="emit('unstageAll')"
        @discard-all="emit('discardAll')"
        @stash="emit('openStash')"
      />
      <ChangedFileList
        v-else-if="!compareOpen"
        :files="files"
        :loading="filesLoading"
        :class="fileListSized && sizedFileList"
        :selected-index="selectedFileIndex"
        @select="emit('selectFile', $event)"
        @move="emit('moveToFile', $event)"
      />
      <PaneDivider
        v-if="!compareOpen"
        orientation="vertical"
        controls="previous"
        :min="PANE_LIMITS.fileList.min"
        :reserve="PANE_LIMITS.fileList.reserve"
        label="Resize the file list"
        @resize="emit('resizeFileList', $event)"
        @reset="emit('resetFileList')"
      />

      <div class="flex h-full min-w-0 flex-[999_1_480px] flex-col">
        <div class="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-gm-line px-3 py-2">
          <span v-if="!compareOpen" class="min-w-0 truncate font-mono text-[12px] text-gm-soft">{{ file?.path }}</span>
          <ComparePathInputs
            v-else
            :view="compareView"
            @path="(which, path) => emit('comparePath', which, path)"
            @repository="(which, repoId) => emit('compareRepository', which, repoId)"
            @branch="(which, branch) => emit('compareBranch', which, branch)"
            @choose-file="emit('chooseCompareFile', $event)"
            @browse-branch="emit('browseBranchFiles', $event)"
            @swap="emit('swap')"
          />
          <div class="ml-auto flex flex-wrap items-center gap-2.5">
            <button
              v-if="canDiscardSelectedFile && file"
              type="button"
              data-testid="discard-selected-file"
              :aria-label="`Discard changes to ${file.path}`"
              :disabled="uncommitted?.busy"
              class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-gm-line-strong bg-gm-raised px-2.5 text-[12px] text-gm-soft hover:bg-gm-hover hover:text-gm-warn disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-gm-raised"
              @click="emit('discardFile', selectedFileIndex)"
            >
              <GmIcon name="undo" :size="13" />
              Discard
            </button>
            <span v-if="compareOpen" class="max-w-[220px] text-[11px] text-gm-muted">
              Git diff compares one file across revisions, so it isn’t available for two separate files.
            </span>
            <DiffModeToggle v-if="!entry" :mode="diffMode" :git-disabled="compareOpen" @change="emit('setDiffMode', $event)" />
          </div>
        </div>

        <div
          class="min-h-0 flex-auto overflow-auto bg-gm-code font-mono text-[12px] leading-5 max-[860px]:max-h-[440px]"
        >
          <p v-if="(filesLoading || diffLoading) && !compareOpen" class="m-0 px-4 py-3 font-sans text-gm-muted">Loading diff…</p>
          <p v-else-if="diffMessage" class="m-0 px-4 py-3 font-sans text-gm-muted">{{ diffMessage }}</p>
          <UntrackedFolder v-else-if="entry?.kind === 'folder' && file" :folder="file.path" :files="entry.files" :more="entry.more" />
          <SubmoduleChange v-else-if="entry?.kind === 'submodule'" :from="entry.from" :to="entry.to" :changes-inside="entry.changesInside" />
          <div v-else-if="largeDiff" data-testid="large-diff" class="flex flex-col items-start gap-2.5 px-4 py-4 font-sans">
            <p class="m-0 text-[13px] font-semibold text-gm-text">This diff is large, so it isn’t drawn yet</p>
            <p class="m-0 flex flex-wrap items-baseline gap-x-3 font-mono text-[12px]">
              <span class="sr-only">{{ largeDiffSummary(largeDiff) }}</span>
              <span aria-hidden="true" class="text-gm-add-sign">+{{ countLabel(largeDiff.added) }}</span>
              <span aria-hidden="true" class="text-gm-del-sign">−{{ countLabel(largeDiff.removed) }}</span>
              <span aria-hidden="true" class="text-gm-faint">{{ sizeLabel(largeDiff.bytes) }}</span>
            </p>
            <p class="m-0 max-w-[460px] text-[12px] text-gm-muted">Drawing all of it may hold the window up for a few seconds.</p>
            <button type="button" :class="toolbarButton" class="mt-1" @click="emit('showLargeDiff')">Show the diff anyway</button>
          </div>
          <UnifiedDiff
            v-else-if="diffMode === 'git'"
            :hunks="hunks"
            :run-action="runButtons"
            :can-discard-run="runDiscard"
            :busy="uncommitted?.busy"
            @move-run="(hunkIndex, run) => emit('moveRun', hunkIndex, run)"
            @discard-run="(hunkIndex, run) => emit('discardRun', hunkIndex, run)"
          />
          <SideBySideDiff
            v-else
            :hunks="hunks"
            :left-label="leftLabel"
            :right-label="rightLabel"
            :run-action="runButtons"
            :can-discard-run="runDiscard"
            :busy="uncommitted?.busy"
            @move-run="(hunkIndex, run) => emit('moveRun', hunkIndex, run)"
            @discard-run="(hunkIndex, run) => emit('discardRun', hunkIndex, run)"
          />
        </div>
      </div>
    </div>
  </section>
</template>
