<script setup lang="ts">
import { computed, onMounted, onUnmounted, toRaw } from 'vue'
import { ALL_OPERATIONS, type GitDataSource, type RepositoryOperation } from '@/services/GitDataSource'
import { useGitManager } from '@/composables/useGitManager'
import { PARENT_SEARCH_LIMIT } from '@/composables/parentFlow'
import { useNow } from '@/composables/useNow'
import { usePaneSizes } from '@/composables/usePaneSizes'
import { useUpdateNotice } from '@/composables/useUpdateNotice'
import type { UpdateSource } from '@/types/bridge'
import { PANE_LIMITS } from '@/lib/paneLayout'
import { discardSummary } from '@/lib/discard'
import { pluralize, shortHash } from '@/lib/format'
import { unfinishedMessage } from '@/lib/merge'
import { stashRefName } from '@/lib/stash'
import { uncommittedLane } from '@/lib/workingTree'
import AppHeader from '@/components/AppHeader.vue'
import BlockedChangesDialog from '@/components/BlockedChangesDialog.vue'
import BranchList from '@/components/BranchList.vue'
import CloneDialog from '@/components/CloneDialog.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DeleteBranchDialog from '@/components/DeleteBranchDialog.vue'
import CommitHistory from '@/components/CommitHistory.vue'
import MergeDialog from '@/components/MergeDialog.vue'
import MergeResolver from '@/components/merge/MergeResolver.vue'
import NewBranchDialog from '@/components/NewBranchDialog.vue'
import NoRepositories from '@/components/NoRepositories.vue'
import PaneDivider from '@/components/PaneDivider.vue'
import RepositoryList from '@/components/RepositoryList.vue'
import StashDialog from '@/components/StashDialog.vue'
import StashList from '@/components/StashList.vue'
import StatusBar from '@/components/StatusBar.vue'
import ToastStack from '@/components/ToastStack.vue'
import DiffPanel, { type UncommittedView } from '@/components/diff/DiffPanel.vue'
import IdentityDialog from '@/components/IdentityDialog.vue'
import BranchFileDialog from '@/components/diff/BranchFileDialog.vue'

const props = withDefaults(
  defineProps<{
    source: GitDataSource
    comparePaths: { left: string; right: string }
    /** Overrides the accent colour (default #5B9DFF). */
    accent?: string
    /** The operations that change a repository this host offers; the others' buttons are hidden. */
    operations?: readonly RepositoryOperation[]
    /** The installed desktop app's updates; the browser build has none. */
    updates?: UpdateSource
    /** The host has a file picker, so Compare can take any file on disk (the desktop app). */
    canChooseFiles?: boolean
  }>(),
  { operations: () => ALL_OPERATIONS, canChooseFiles: false },
)

const {
  repositories,
  loading,
  status,
  selectedBranch,
  selectedCommitIndex,
  uncommittedSelected,
  hasUncommitted,
  fileDiff,
  selectUncommitted,
  moveToUncommitted,
  selectedFileIndex,
  compareOpen,
  leftSide,
  rightSide,
  leftBranches,
  rightBranches,
  compareLabels,
  branchFilePicker,
  setComparePath,
  setCompareRepository,
  setCompareBranch,
  chooseCompareFile,
  openBranchFilePicker,
  pickBranchFile,
  closeBranchFilePicker,
  historyLoading,
  loadingMoreHistory,
  runningOperation,
  operationRunning,
  pendingCheckout,
  pendingBlockedChanges,
  filesLoading,
  diffLoading,
  repository,
  branches,
  checkoutableRemotes,
  remoteBranchNames,
  commits,
  historyHasMore,
  commit,
  files,
  currentBranch,
  headLabel,
  headerSync,
  remoteButtons,
  historyMessage,
  diffMode,
  activeHunks,
  diffMessage,
  largeDiff,
  load,
  selectRepository,
  moveToRepository,
  selectBranch,
  moveToBranch,
  selectCommit,
  moveToCommit,
  selectFile,
  moveToFile,
  setDiffMode,
  showLargeDiff,
  openCompare,
  closeCompare,
  swapComparePaths,
  checkoutBranch,
  checkoutRemoteBranch,
  confirmCheckout,
  cancelCheckout,
  confirmBlockedChanges,
  cancelBlockedChanges,
  pendingDelete,
  deletingBranch,
  deleteBranch,
  deleteRefused,
  confirmDelete,
  cancelDelete,
  fetchRemote,
  pull,
  push,
  addRepository,
  removeRepository,
  newBranchDialogOpen,
  newBranchError,
  openNewBranchDialog,
  closeNewBranchDialog,
  createBranch,
  cloneDialogOpen,
  cloneFolder,
  cloneProgress,
  cloneError,
  openCloneDialog,
  closeCloneDialog,
  chooseCloneFolder,
  cloneRepository,
  cancelClone,
  refresh,
  showMoreHistory,
  commitDetails,
  copyHash,
  pendingParent,
  selectParent,
  confirmParentSearch,
  cancelParentSearch,
  unfinishedOperation,
  mergeDialog,
  mergeableBranches,
  mergeSharedNameNote,
  mergePreview,
  mergeChecking,
  mergeBlocked,
  mergeCanStash,
  mergeSession,
  mergeFile,
  mergeConflictsLeft,
  mergeDiscardPending,
  mergeReplacePending,
  openMergeDialog,
  closeMergeDialog,
  chooseMergeBranch,
  stashForMerge,
  startMerge,
  confirmReplaceMerge,
  cancelReplaceMerge,
  selectMergeFile,
  toggleMergeSide,
  useNeitherMergeSide,
  reopenMergeConflict,
  editMergeConflict,
  markMergeFileResolved,
  completeMerge,
  discardMerge,
  confirmDiscardMerge,
  cancelDiscardMerge,
  commitDraft,
  setCommitDraft,
  commitButton,
  commitFailure,
  dismissCommitFailure,
  moveToOtherGroup,
  moveRunToOtherGroup,
  runAction,
  stageAll,
  unstageAll,
  commitStaged,
  amending,
  amendTicked,
  lastCommit,
  amendToggle,
  amendWarning,
  rewordOnly,
  setAmend,
  amendLastCommit,
  identityQuestion,
  saveIdentity,
  cancelIdentity,
  pendingDiscard,
  canDiscardSelectedRun,
  askDiscardFile,
  askDiscardAll,
  askDiscardRun,
  confirmDiscard,
  cancelDiscard,
  stashes,
  selectedStash,
  hasUntracked,
  selectStash,
  moveToStash,
  stashDialogOpen,
  stashError,
  pendingDropStash,
  openStashDialog,
  closeStashDialog,
  createStash,
  applyStash,
  popStash,
  askDropStash,
  confirmDropStash,
  cancelDropStash,
  toasts,
  dismissToast,
  // The data source is a service, not state: unwrap it in case a parent passed it in reactive props.
} = useGitManager(toRaw(props.source), { comparePaths: props.comparePaths, canMerge: props.operations.includes('merge') })

const updateNotice = useUpdateNotice(props.updates)

/** Date labels ('Today 11:42', '12 min ago') are formatted against this, so they stay right while the app is open. */
const now = useNow()

/** The history's Uncommitted changes row, while the open repository has any. */
const uncommittedRow = computed(() =>
  hasUncommitted.value ? { count: repository.value!.changedFileCount, lane: uncommittedLane(commits.value, currentBranch.value) } : null,
)

const canStash = computed(() => props.operations.includes('stash'))

/** What the diff area needs for the uncommitted changes while their row is selected: the commit being written. */
const uncommittedView = computed<UncommittedView | null>(() =>
  uncommittedSelected.value
    ? {
        draft: commitDraft.value,
        button: commitButton.value,
        failure: commitFailure.value,
        committing: runningOperation.value === 'commit',
        busy: operationRunning.value,
        canStage: props.operations.includes('stage'),
        canCommit: props.operations.includes('commit'),
        canDiscard: props.operations.includes('discard'),
        canStash: canStash.value,
        amend: {
          toggle: amendToggle.value,
          on: amendTicked.value,
          warning: amendWarning.value,
          rewordOnly: rewordOnly.value,
        },
      }
    : null,
)

const discardDialog = computed(() => {
  const pending = pendingDiscard.value
  if (!pending) return null
  if (pending.kind === 'run') {
    return { title: `Discard block at line ${pending.lineNo}?`, confirmLabel: 'Discard block', files: null }
  }
  const summary = discardSummary(pending.changes, pending.all)
  return { title: summary.title, confirmLabel: summary.confirmLabel, files: summary }
})

/** Amend… in the header of the checked-out branch's last commit, where the host offers committing; null elsewhere. */
const commitAmend = computed(() =>
  props.operations.includes('commit') && commit.value !== undefined && commit.value.hash === lastCommit.value ? amendToggle.value : null,
)

/** Once the history has loaded, the diff panel says why there's no commit to show ('No commits yet'). */
const diffEmptyMessage = computed(() => (historyLoading.value ? '' : (historyMessage.value ?? '')))

const canCheckout = computed(() => props.operations.includes('checkout'))
const canDelete = computed(() => props.operations.includes('deleteBranch'))
const canClone = computed(() => props.operations.includes('clone'))
/**
 * A branch needs somewhere to start: a branch the repository lists, or a commit of the history on screen. A
 * repository with no commits yet has neither. Either is enough, so the button doesn't wait for the history
 * to load, and is still there when it couldn't be read.
 */
const canCreateBranch = computed(() => {
  const startsListed = branches.value.local.length + branches.value.remote.length + commits.value.length
  return props.operations.includes('createBranch') && startsListed > 0
})

const compareView = computed(() => ({
  leftSide: leftSide.value,
  rightSide: rightSide.value,
  leftBranches: leftBranches.value,
  rightBranches: rightBranches.value,
  repositories: repositories.value.filter((repo) => repo.problem === null).map(({ id, name }) => ({ id, name })),
  openRepoId: repository.value?.id ?? '',
  canChooseFiles: props.canChooseFiles,
}))

const searchLimit = PARENT_SEARCH_LIMIT.toLocaleString('en-US')
const pendingCommits = computed(() => pluralize(pendingCheckout.value?.commitsLeft ?? 0, 'commit', 'commits'))

const accentStyle = computed(() => (props.accent ? { '--color-gm-accent': props.accent } : {}))

/** Sizes the user dragged the panes to; set as CSS variables on the root for the panes below. */
const { sizes: paneSizes, paneVars, setPaneSize, resetPaneSize } = usePaneSizes()
const rootStyle = computed(() => ({ ...accentStyle.value, ...paneVars.value }))

/*
 * A dragged size applies at desktop width only (narrow screens stack the panes) and overrides the pane's
 * own flex sizing (!). min() keeps a size remembered from a bigger window from crowding out the neighbour:
 * the subtracted px are PANE_LIMITS' reserves.
 */
const sizedSidebar = 'min-[860px]:flex-[0_0_min(var(--gm-sidebar-size),calc(100%_-_720px))]!'
const sizedRepositories =
  'min-[860px]:flex-[0_0_var(--gm-repositories-size)]! min-[860px]:max-h-[calc(100%_-_140px)]!'
const sizedDiff = 'min-[860px]:flex-[0_0_min(var(--gm-diff-size),calc(100%_-_220px))]!'

// Changes made outside the app (a commit, a branch switch, an edited file) show up when the
// window regains focus, quietly, or on F5, which also says so in the status bar.
function refreshOnFocus(): void {
  void refresh()
}

function refreshOnF5(event: KeyboardEvent): void {
  if (event.key !== 'F5') return
  event.preventDefault()
  void refresh({ announce: true })
}

onMounted(() => {
  void load()
  window.addEventListener('focus', refreshOnFocus)
  window.addEventListener('keydown', refreshOnF5)
})

onUnmounted(() => {
  window.removeEventListener('focus', refreshOnFocus)
  window.removeEventListener('keydown', refreshOnF5)
})
</script>

<template>
  <div
    class="flex h-screen min-h-[640px] flex-col overflow-hidden bg-gm-window font-sans text-[13px] text-gm-text max-[860px]:h-auto"
    :style="rootStyle"
  >
    <template v-if="repository">
      <AppHeader
        :repo-name="repository.name"
        :current-branch="headLabel"
        :sync="headerSync"
        :remote-buttons="remoteButtons"
        :operations="operations"
        :running="runningOperation"
        :locked="mergeSession !== null"
        :can-merge="currentBranch !== ''"
        @fetch="fetchRemote"
        @pull="pull"
        @merge="openMergeDialog"
        @push="push"
      />

      <p
        v-if="unfinishedOperation"
        class="m-0 flex-none border-b border-gm-line bg-gm-warn-bg px-4 py-1.5 text-[12px] text-gm-warn"
        role="note"
        data-testid="unfinished-operation"
      >
        {{ unfinishedMessage(unfinishedOperation) }}
      </p>

      <!-- While a merge is being resolved it takes over from the panes below; Discard or Complete brings them back. -->
      <MergeResolver
        v-if="mergeSession && mergeFile"
        :session="mergeSession"
        :file="mergeFile"
        :conflicts-left="mergeConflictsLeft"
        :completing="runningOperation === 'merge'"
        @select-file="selectMergeFile"
        @toggle="toggleMergeSide"
        @neither="useNeitherMergeSide"
        @reopen="reopenMergeConflict"
        @edit="editMergeConflict"
        @mark="markMergeFileResolved"
        @discard="discardMerge"
        @complete="completeMerge"
      />

      <!--
        Wraps only on narrow screens, where the page scrolls. A wrapping row takes its height from its content,
        so on the desktop it must not wrap: the panes get the window's height and scroll inside themselves.
      -->
      <div v-else class="flex min-h-0 flex-auto max-[860px]:flex-wrap">
        <nav
          aria-label="Repositories and branches"
          class="flex min-w-0 flex-[1_1_260px] flex-col border-r border-gm-line bg-gm-sidebar"
          :class="paneSizes.sidebar !== null && sizedSidebar"
        >
          <RepositoryList
            :class="paneSizes.repositories !== null && sizedRepositories"
            :repositories="repositories"
            :selected-id="repository.id"
            :can-clone="canClone"
            @select="selectRepository"
            @move="moveToRepository"
            @add="addRepository"
            @clone="openCloneDialog"
            @remove="removeRepository"
          />
          <PaneDivider
            orientation="horizontal"
            controls="previous"
            :min="PANE_LIMITS.repositories.min"
            :reserve="PANE_LIMITS.repositories.reserve"
            label="Resize the repository list"
            @resize="setPaneSize('repositories', $event)"
            @reset="resetPaneSize('repositories')"
          />
          <BranchList
            :local-branches="branches.local"
            :remote-branches="branches.remote"
            :remotes="branches.remotes"
            :current-branch="currentBranch"
            :selected-branch="selectedBranch"
            :can-checkout="canCheckout"
            :checkoutable-remotes="checkoutableRemotes"
            :busy="operationRunning"
            :switching="runningOperation === 'checkout'"
            :deleting="deletingBranch"
            :can-create-branch="canCreateBranch"
            :can-delete="canDelete"
            @select="selectBranch"
            @move="moveToBranch"
            @checkout="checkoutBranch"
            @checkout-remote="checkoutRemoteBranch"
            @new-branch="openNewBranchDialog"
            @delete="deleteBranch"
            @delete-refused="deleteRefused"
          />
          <StashList
            :stashes="stashes"
            :selected-hash="selectedStash?.hash ?? null"
            :now="now"
            :can-create-stash="canStash && hasUncommitted"
            :busy="operationRunning"
            @select="selectStash"
            @move="moveToStash"
            @create-stash="openStashDialog"
          />
        </nav>

        <PaneDivider
          orientation="vertical"
          controls="previous"
          :min="PANE_LIMITS.sidebar.min"
          :reserve="PANE_LIMITS.sidebar.reserve"
          label="Resize the sidebar"
          @resize="setPaneSize('sidebar', $event)"
          @reset="resetPaneSize('sidebar')"
        />

        <main class="flex min-w-0 flex-[999_1_560px] flex-col bg-gm-main">
          <CommitHistory
            :commits="commits"
            :has-more="historyHasMore"
            :loading-more="loadingMoreHistory"
            :message="historyMessage"
            :selected-index="selectedStash ? -1 : selectedCommitIndex"
            :uncommitted="uncommittedRow"
            :uncommitted-selected="uncommittedSelected"
            :current-branch="currentBranch"
            :remote-branch-names="remoteBranchNames"
            :now="now"
            @select="selectCommit"
            @move="moveToCommit"
            @select-uncommitted="selectUncommitted"
            @move-to-uncommitted="moveToUncommitted"
            @show-more="showMoreHistory"
          />
          <PaneDivider
            orientation="horizontal"
            controls="next"
            :min="PANE_LIMITS.diff.min"
            :reserve="PANE_LIMITS.diff.reserve"
            label="Resize the diff panel"
            @resize="setPaneSize('diff', $event)"
            @reset="resetPaneSize('diff')"
          />
          <DiffPanel
            :class="paneSizes.diff !== null && sizedDiff"
            :file-list-sized="paneSizes.fileList !== null"
            :commit="commit"
            :uncommitted="uncommittedView"
            :stash="selectedStash"
            :can-stash="canStash"
            :file-diff="fileDiff"
            :details="commitDetails"
            :commit-amend="commitAmend"
            :busy="operationRunning"
            :now="now"
            :empty-message="diffEmptyMessage"
            :files="files"
            :files-loading="filesLoading"
            :diff-loading="diffLoading"
            :selected-file-index="selectedFileIndex"
            :compare-open="compareOpen"
            :diff-mode="diffMode"
            :hunks="activeHunks"
            :run-action="runAction"
            :can-discard-run="canDiscardSelectedRun"
            :diff-message="diffMessage"
            :large-diff="largeDiff"
            :compare-view="compareView"
            :compare-labels="compareLabels"
            @select-parent="selectParent"
            @copy-hash="copyHash"
            @select-file="selectFile"
            @move-to-file="moveToFile"
            @set-diff-mode="setDiffMode"
            @show-large-diff="showLargeDiff"
            @open-compare="openCompare"
            @close-compare="closeCompare"
            @compare-path="setComparePath"
            @compare-repository="setCompareRepository"
            @compare-branch="setCompareBranch"
            @choose-compare-file="chooseCompareFile"
            @browse-branch-files="openBranchFilePicker"
            @swap="swapComparePaths"
            @resize-file-list="setPaneSize('fileList', $event)"
            @reset-file-list="resetPaneSize('fileList')"
            @toggle-staging="moveToOtherGroup"
            @move-run="moveRunToOtherGroup"
            @discard-run="askDiscardRun"
            @discard-file="askDiscardFile"
            @discard-all="askDiscardAll"
            @open-stash="openStashDialog"
            @apply-stash="applyStash"
            @pop-stash="popStash"
            @drop-stash="askDropStash"
            @stage-all="stageAll"
            @unstage-all="unstageAll"
            @commit-draft="setCommitDraft"
            @commit="commitStaged"
            @dismiss-commit-failure="dismissCommitFailure"
            @set-amend="setAmend"
            @amend-last-commit="amendLastCommit"
          />
        </main>
      </div>

      <ConfirmDialog
        :open="pendingCheckout !== null"
        :title="`Leave ${pendingCommits} behind?`"
        confirm-label="Switch anyway"
        @confirm="confirmCheckout"
        @cancel="cancelCheckout"
      >
        HEAD is detached, and {{ pendingCommits }} on it {{ pendingCheckout?.commitsLeft === 1 ? 'isn’t' : 'aren’t' }}
        on any branch. After switching to <span class="font-mono text-gm-text">{{ pendingCheckout?.destination }}</span>, only
        git’s reflog will still have {{ pendingCheckout?.commitsLeft === 1 ? 'it' : 'them' }}, and only for a while.
        To keep {{ pendingCheckout?.commitsLeft === 1 ? 'it' : 'them' }}, create a branch first.
      </ConfirmDialog>

      <ConfirmDialog
        :open="pendingParent !== null"
        :title="`Load more than ${searchLimit} commits?`"
        confirm-label="Load them"
        @confirm="confirmParentSearch"
        @cancel="cancelParentSearch"
      >
        <span class="font-mono text-gm-text">{{ shortHash(pendingParent?.hash ?? '') }}</span> is more than {{ searchLimit }}
        commits back. Every commit up to it will be in the history, which may take a while to load and make the list slow to
        scroll.
      </ConfirmDialog>

      <DeleteBranchDialog :pending="pendingDelete" @confirm="confirmDelete" @cancel="cancelDelete" />

      <NewBranchDialog
        :open="newBranchDialogOpen"
        :creating="runningOperation === 'createBranch'"
        :error="newBranchError"
        :branches="branches"
        :commits="commits"
        :current-branch="currentBranch"
        :selected-commit="commit?.hash ?? null"
        @create="createBranch"
        @close="closeNewBranchDialog"
      />

      <IdentityDialog
        :question="identityQuestion"
        :saving="runningOperation === 'commit'"
        :amending="amending !== null"
        @save="saveIdentity"
        @cancel="cancelIdentity"
      />

      <MergeDialog
        :state="mergeDialog"
        :into="currentBranch"
        :branches="mergeableBranches"
        :shared-name-note="mergeSharedNameNote"
        :preview="mergePreview"
        :checking="mergeChecking"
        :blocked="mergeBlocked"
        :merging="runningOperation === 'merge'"
        :can-stash="canStash && mergeCanStash"
        :stashing="runningOperation === 'stash'"
        @choose="chooseMergeBranch"
        @stash="stashForMerge"
        @merge="startMerge"
        @close="closeMergeDialog"
      />

      <!-- Opens over the Merge dialog, which stays as it was if the answer is no. -->
      <ConfirmDialog
        :open="mergeReplacePending"
        title="Replace your saved merge?"
        confirm-label="Replace it"
        @confirm="confirmReplaceMerge"
        @cancel="cancelReplaceMerge"
      >
        The choices you made merging <span class="font-mono text-gm-text">{{ mergeDialog?.waiting?.branch }}</span> into
        <span class="font-mono text-gm-text">{{ mergeDialog?.waiting?.into }}</span> will be dropped.
      </ConfirmDialog>

      <ConfirmDialog
        :open="mergeDiscardPending"
        title="Discard this merge?"
        confirm-label="Discard merge"
        @confirm="confirmDiscardMerge"
        @cancel="cancelDiscardMerge"
      >
        The choices you made are dropped. Nothing on disk has changed, so
        <span class="font-mono text-gm-text">{{ mergeSession?.into }}</span> stays where it was.
      </ConfirmDialog>

      <StashDialog
        :open="stashDialogOpen"
        :stashing="runningOperation === 'stash'"
        :error="stashError"
        :has-untracked="hasUntracked"
        @stash="createStash"
        @close="closeStashDialog"
      />

      <ConfirmDialog
        :open="pendingDropStash !== null"
        :title="pendingDropStash ? `Delete ${stashRefName(pendingDropStash.index)}?` : ''"
        confirm-label="Delete stash"
        @confirm="confirmDropStash"
        @cancel="cancelDropStash"
      >
        <p v-if="pendingDropStash" class="m-0">
          The stashed changes in <span class="font-mono text-gm-text">{{ stashRefName(pendingDropStash.index) }}</span>
          (“{{ pendingDropStash.message }}”) will be permanently removed. This can’t be undone.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        :open="discardDialog !== null"
        :title="discardDialog?.title ?? ''"
        :confirm-label="discardDialog?.confirmLabel ?? 'Discard'"
        @confirm="confirmDiscard"
        @cancel="cancelDiscard"
      >
        <template v-if="pendingDiscard?.kind === 'files' && discardDialog?.files">
          <p class="m-0">
            <template v-if="discardDialog.files.hasTracked && discardDialog.files.hasUntracked">
              Tracked files will go back to the last commit{{ discardDialog.files.hasStaged ? ' (including staged changes)' : '' }}, and untracked files will be removed (moved to the Recycle Bin on desktop).
            </template>
            <template v-else-if="discardDialog.files.hasUntracked">
              {{ pendingDiscard.changes.length === 1 ? 'This untracked file' : `These ${pendingDiscard.changes.length} untracked files` }} will be removed (moved to the Recycle Bin on desktop).
            </template>
            <template v-else>
              Changes will be lost{{ discardDialog.files.hasStaged ? ' (including staged changes)' : '' }}, putting {{ pendingDiscard.changes.length === 1 ? 'the file' : 'the files' }} back as in the last commit.
            </template>
            This can’t be undone.
          </p>
          <ul class="mt-2 mb-0 list-disc pl-4 font-mono text-[12px] text-gm-text">
            <li v-for="name in discardDialog.files.names" :key="name" class="break-all">{{ name }}</li>
            <li v-if="discardDialog.files.more > 0" class="font-sans text-gm-muted">and {{ discardDialog.files.more }} more</li>
          </ul>
        </template>
        <template v-else-if="pendingDiscard?.kind === 'run'">
          <p class="m-0">
            The unstaged changes in the block at line {{ pendingDiscard.lineNo }} of
            <span class="font-mono text-gm-text">{{ pendingDiscard.path }}</span> will be reverted. This can’t be undone.
          </p>
        </template>
      </ConfirmDialog>

      <BlockedChangesDialog
        :pending="pendingBlockedChanges"
        :running="runningOperation === 'checkout' || runningOperation === 'pull'"
        @choose="confirmBlockedChanges"
        @cancel="cancelBlockedChanges"
      />

      <StatusBar
        :status="status"
        :repo-name="repository.name"
        :current-branch="headLabel"
        :last-fetch="repository.lastFetch"
        :now="now"
        :update-version="updateNotice.readyVersion.value"
        :update-problem="updateNotice.problem.value"
        @install-update="updateNotice.install"
      />
    </template>

    <template v-else-if="!loading && repositories.length === 0">
      <NoRepositories :can-clone="canClone" @add="addRepository" @clone="openCloneDialog" />
      <StatusBar
        :status="status"
        :now="now"
        :update-version="updateNotice.readyVersion.value"
        :update-problem="updateNotice.problem.value"
        @install-update="updateNotice.install"
      />
    </template>

    <!-- Only the first read of the list ends up here: once it has answered, there is a repository or the first-run screen. -->
    <div v-else class="flex flex-auto items-center justify-center text-gm-muted" role="status">Loading repositories…</div>

    <BranchFileDialog
      :open="branchFilePicker !== null"
      :branch="branchFilePicker?.branch ?? ''"
      :files="branchFilePicker?.files ?? []"
      :loading="branchFilePicker?.loading ?? false"
      @pick="pickBranchFile"
      @close="closeBranchFilePicker"
    />

    <CloneDialog
      :open="cloneDialogOpen"
      :folder="cloneFolder"
      :cloning="runningOperation === 'clone'"
      :progress="cloneProgress"
      :error="cloneError"
      @choose-folder="chooseCloneFolder"
      @clone="cloneRepository"
      @close="closeCloneDialog"
      @cancel-clone="cancelClone"
    />

    <ToastStack :toasts="toasts" @dismiss="dismissToast" />
  </div>
</template>
