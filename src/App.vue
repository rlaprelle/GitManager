<script setup lang="ts">
import { computed, onMounted, onUnmounted, toRaw, useTemplateRef } from 'vue'
import { ALL_OPERATIONS, type GitDataSource, type RepositoryOperation } from '@/services/GitDataSource'
import { useGitManager } from '@/composables/useGitManager'
import { PARENT_SEARCH_LIMIT } from '@/composables/parentFlow'
import { useNow } from '@/composables/useNow'
import { usePaneSizes } from '@/composables/usePaneSizes'
import { useUpdateNotice } from '@/composables/useUpdateNotice'
import type { UpdateSource } from '@/types/bridge'
import { PANE_LIMITS } from '@/lib/paneLayout'
import { arrange } from '@/lib/repositoryList'
import { nameAmong } from '@/lib/worktrees'
import { discardQuestion, discardRunQuestion } from '@/lib/discard'
import { pluralize, shortHash } from '@/lib/format'
import { unfinishedMessage } from '@/lib/merge'
import { resolvingWords } from '@/lib/resolving'
import { stashRefName } from '@/lib/stash'
import { uncommittedLane } from '@/lib/workingTree'
import AppHeader from '@/components/AppHeader.vue'
import BlockedChangesDialog from '@/components/BlockedChangesDialog.vue'
import BranchList from '@/components/BranchList.vue'
import AddFolderDialog from '@/components/AddFolderDialog.vue'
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
import StashReturnDialog from '@/components/StashReturnDialog.vue'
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
  checkoutRefused,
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
  fetchingAll,
  fetchAllProgress,
  fetchSteps,
  fetchAll,
  cancelFetchAll,
  pull,
  push,
  addRepository,
  removeRepository,
  newBranchDialogOpen,
  newBranchError,
  openNewBranchDialog,
  closeNewBranchDialog,
  createBranch,
  folderSearch,
  stopFolderSearch,
  toggleFound,
  tickAllFound,
  untickAllFound,
  addTickedRepositories,
  closeFolderSearch,
  repositoryView,
  setRepositoryView,
  repositoryRows,
  toggleFold,
  findText,
  repositoryFilter,
  filterCounts,
  branchFindText,
  repositoryOrder,
  setRepositoryOrder,
  pinnedRepositories,
  togglePinnedRepository,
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
  replacePending,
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
  stashReturn,
  startStashReturn,
  closeStashReturn,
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
/** What the resolver on screen, and the question asked before leaving it, call what is being resolved. */
const resolving = computed(() => mergeSession.value && resolvingWords(mergeSession.value))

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

/** What the discard dialog asks, or null while it's closed. */
const discarding = computed(() => {
  const pending = pendingDiscard.value
  if (!pending) return null
  return pending.kind === 'run' ? discardRunQuestion(pending.path, pending.lineNo) : discardQuestion(pending.changes, pending.all)
})

/** Amend… in the header of the checked-out branch's last commit, where the host offers committing; null elsewhere. */
const commitAmend = computed(() =>
  props.operations.includes('commit') && commit.value !== undefined && commit.value.hash === lastCommit.value ? amendToggle.value : null,
)

/** Once the history has loaded, the diff panel says why there's no commit to show ('No commits yet'). */
const diffEmptyMessage = computed(() => (historyLoading.value ? '' : (historyMessage.value ?? '')))

const canCheckout = computed(() => props.operations.includes('checkout'))
const canDelete = computed(() => props.operations.includes('deleteBranch'))
const canFetch = computed(() => props.operations.includes('fetch'))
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

/** Those a comparison can take a file from: every one that can be read, by name, each worktree after its repository. */
const comparableRepositories = computed(() =>
  arrange(repositories.value, { order: 'name', pinned: [] })
    .filter((repo) => repo.problem === null)
    .map((repo) => ({ id: repo.id, name: nameAmong(repo, repositories.value) })),
)

const compareView = computed(() => ({
  leftSide: leftSide.value,
  rightSide: rightSide.value,
  leftBranches: leftBranches.value,
  rightBranches: rightBranches.value,
  repositories: comparableRepositories.value,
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
 *
 * Stashes has a minimum of 120px, Branches, with its find box, one of 156px, and Repositories, with its find box and
 * filters, one of 188px (each list's own classes say so too). Stashes keeps room for the other two, and never has its
 * height from theirs, so moving the boundary above Branches leaves it alone. Where all three still can't have what
 * they were given, Repositories gives way.
 */
const sizedSidebar = 'min-[860px]:flex-[0_0_min(var(--gm-sidebar-size),calc(100%_-_720px))]!'
const sizedRepositories = 'min-[860px]:flex-[0_1_var(--gm-repositories-size)]! min-[860px]:max-h-none!'
const sizedStashes = 'min-[860px]:flex-[0_0_min(var(--gm-stashes-size),calc(100%_-_344px))]! min-[860px]:max-h-none!'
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

const repositoryList = useTemplateRef<InstanceType<typeof RepositoryList>>('repositoryList')
const branchList = useTemplateRef<InstanceType<typeof BranchList>>('branchList')

/** The list whose find box a shortcut shows: Ctrl+K the repositories', Ctrl+B the branches'. */
function listFoundBy(event: KeyboardEvent): { openFind(): Promise<void> } | null {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return null
  const key = event.key.toLowerCase()
  if (key === 'k') return repositoryList.value
  if (key === 'b') return branchList.value
  return null
}

/** Ctrl+K and Ctrl+B show a list's find box: not from a dialog, nor while a merge has taken the lists' place. */
function findOnShortcut(event: KeyboardEvent): void {
  const list = listFoundBy(event)
  if (!list || document.querySelector('dialog[open]')) return
  event.preventDefault()
  void list.openFind()
}

onMounted(() => {
  void load()
  window.addEventListener('focus', refreshOnFocus)
  window.addEventListener('keydown', refreshOnF5)
  window.addEventListener('keydown', findOnShortcut)
})

onUnmounted(() => {
  window.removeEventListener('focus', refreshOnFocus)
  window.removeEventListener('keydown', refreshOnF5)
  window.removeEventListener('keydown', findOnShortcut)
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

      <!-- While conflicts are being resolved (a merge's, or a stash's) the resolver takes over from the panes below; Discard or Complete brings them back. -->
      <MergeResolver
        v-if="mergeSession && mergeFile"
        :session="mergeSession"
        :file="mergeFile"
        :conflicts-left="mergeConflictsLeft"
        :completing="runningOperation === 'merge' || runningOperation === 'stash'"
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
          class="flex min-w-0 flex-[1_1_272px] flex-col border-r border-gm-line bg-gm-sidebar"
          :class="paneSizes.sidebar !== null && sizedSidebar"
        >
          <RepositoryList
            ref="repositoryList"
            :class="paneSizes.repositories !== null && sizedRepositories"
            :rows="repositoryRows"
            :selected-id="repository.id"
            :can-clone="canClone"
            :view="repositoryView"
            :order="repositoryOrder"
            :pinned="pinnedRepositories"
            :find-text="findText"
            :filter="repositoryFilter"
            :filter-counts="filterCounts"
            :can-fetch="canFetch"
            :fetching-all="fetchingAll"
            :fetch-all-progress="fetchAllProgress"
            :fetch-steps="fetchSteps"
            @fetch-all="fetchAll"
            @cancel-fetch-all="cancelFetchAll"
            @select="selectRepository"
            @move="moveToRepository"
            @add="addRepository"
            @clone="openCloneDialog"
            @remove="removeRepository"
            @find="findText = $event"
            @filter="repositoryFilter = $event"
            @view="setRepositoryView"
            @order="setRepositoryOrder"
            @toggle-pin="togglePinnedRepository"
            @toggle-fold="toggleFold"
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
            ref="branchList"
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
            :find-text="branchFindText"
            @select="selectBranch"
            @move="moveToBranch"
            @checkout="checkoutBranch"
            @checkout-refused="checkoutRefused"
            @checkout-remote="checkoutRemoteBranch"
            @new-branch="openNewBranchDialog"
            @delete="deleteBranch"
            @delete-refused="deleteRefused"
            @find="branchFindText = $event"
          />
          <PaneDivider
            v-if="stashes.length > 0"
            orientation="horizontal"
            controls="next"
            :min="PANE_LIMITS.stashes.min"
            :reserve="PANE_LIMITS.stashes.reserve"
            label="Resize the stashes"
            @resize="setPaneSize('stashes', $event)"
            @reset="resetPaneSize('stashes')"
          />
          <StashList
            :class="paneSizes.stashes !== null && sizedStashes"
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

      <StashReturnDialog
        :state="stashReturn"
        :running="runningOperation === 'stash'"
        @start="startStashReturn"
        @close="closeStashReturn"
      />

      <!-- Opens over the dialog that asked, which stays as it was if the answer is no. -->
      <ConfirmDialog
        :open="replacePending !== null"
        :title="replacePending?.kind === 'stash' ? 'Replace your saved choices?' : 'Replace your saved merge?'"
        confirm-label="Replace it"
        @confirm="confirmReplaceMerge"
        @cancel="cancelReplaceMerge"
      >
        <template v-if="replacePending?.kind === 'merge'">
          The choices you made merging <span class="font-mono text-gm-text">{{ replacePending.branch }}</span> into
          <span class="font-mono text-gm-text">{{ replacePending.into }}</span> will be dropped.
        </template>
        <template v-else-if="replacePending">
          The choices you made for the stash “{{ replacePending.message }}” will be dropped. The stash itself is kept.
        </template>
      </ConfirmDialog>

      <ConfirmDialog
        :open="mergeDiscardPending"
        :title="resolving?.leaveTitle ?? ''"
        :confirm-label="resolving?.leaveConfirm ?? ''"
        @confirm="confirmDiscardMerge"
        @cancel="cancelDiscardMerge"
      >
        <template v-if="mergeSession?.kind === 'merge'">
          The choices you made are dropped. Nothing on disk has changed, so
          <span class="font-mono text-gm-text">{{ mergeSession.into }}</span> stays where it was.
        </template>
        <template v-else>The choices you made are dropped. Your files haven’t changed, and the stash is still there.</template>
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
        :open="discarding !== null"
        :title="discarding?.title ?? ''"
        :confirm-label="discarding?.confirmLabel ?? 'Discard'"
        @confirm="confirmDiscard"
        @cancel="cancelDiscard"
      >
        <template v-if="discarding">
          <p v-for="effect in discarding.effects" :key="effect" class="m-0">{{ effect }}</p>
          <ul class="mt-2 mb-0 list-disc pl-4 font-mono text-[12px] text-gm-text">
            <li v-for="name in discarding.names" :key="name" class="break-all">{{ name }}</li>
            <li v-if="discarding.more > 0" class="font-sans text-gm-muted">and {{ discarding.more }} more</li>
          </ul>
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

    <AddFolderDialog
      :search="folderSearch"
      :busy="operationRunning"
      @stop="stopFolderSearch"
      @toggle="toggleFound"
      @tick-all="tickAllFound"
      @untick-all="untickAllFound"
      @add="addTickedRepositories"
      @close="closeFolderSearch"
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
