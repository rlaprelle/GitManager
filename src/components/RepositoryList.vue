<script setup lang="ts">
import { computed, nextTick, onBeforeUpdate, onMounted, onUpdated, ref, useId, useTemplateRef, watch } from 'vue'
import type { Repository } from '@/types/git'
import { useAnnouncement } from '@/composables/useAnnouncement'
import { useFindBox } from '@/composables/useFindBox'
import { useListKeys } from '@/composables/useListKeys'
import { CANCEL_FETCH_ALL, FETCH_ALL, type FetchAllProgress, type FetchStep, fetchAllHeading, fetchAllSpoken } from '@/lib/fetchAllWords'
import { isFinding } from '@/lib/find'
import { type FilterCounts, type RepositoryFilter, filterCountsOf, noMatchMessage } from '@/lib/repositoryFilter'
import type { RepositoryOrder, RepositoryView } from '@/lib/repositoryList'
import type { RepositoryListRow } from '@/lib/repositoryRows'
import { repositoryIdOf } from '@/lib/worktrees'
import FindBox from './FindBox.vue'
import GmIcon from './GmIcon.vue'
import RepositoryFilters from './RepositoryFilters.vue'
import RepositoryListMenu from './RepositoryListMenu.vue'
import RepositoryRow from './RepositoryRow.vue'

const props = withDefaults(
  defineProps<{
    /** Those to show, in order: the pinned ones first, or what `findText` and the filter find. Worktrees follow their repository. */
    rows: RepositoryListRow[]
    selectedId: string | undefined
    /** False hides Clone (a host that can't clone). */
    canClone?: boolean
    view?: RepositoryView
    order?: RepositoryOrder
    /** The ids of the pinned ones. */
    pinned?: readonly string[]
    /** What is typed in the box. */
    findText?: string
    /** The filter that is on, or null. The open repository keeps its row when it stops matching it. */
    filter?: RepositoryFilter | null
    /** How many repositories each filter shows. */
    filterCounts?: FilterCounts
    /** False hides the button that fetches every repository (a host that can't fetch). */
    canFetch?: boolean
    /** Every repository is being fetched: the button cancels it. */
    fetchingAll?: boolean
    /** How far that has come, once there is something to count. */
    fetchAllProgress?: FetchAllProgress | null
    /** Where each repository is meanwhile, by id; one that is done, or has nothing to fetch, isn't there. */
    fetchSteps?: Readonly<Record<string, FetchStep>>
  }>(),
  { canClone: true, view: 'compact', order: 'name', pinned: () => [], findText: '', filter: null, filterCounts: () => filterCountsOf([]), canFetch: true, fetchingAll: false, fetchAllProgress: null, fetchSteps: () => ({}) },
)

const emit = defineEmits<{
  /** A repository was clicked, or pressed with Enter or Space: open it now. */
  select: [id: string]
  /** The arrow keys moved to a repository: open it when they stop, if it can be opened. */
  move: [id: string]
  add: []
  clone: []
  fetchAll: []
  cancelFetchAll: []
  remove: [id: string]
  view: [view: RepositoryView]
  order: [order: RepositoryOrder]
  togglePin: [id: string]
  /** Shows a repository's worktrees, or folds them away. */
  toggleFold: [id: string]
  find: [text: string]
  filter: [filter: RepositoryFilter | null]
}>()

/** Names the pane by its heading, a region of its own. */
const headingId = useId()

/**
 * The rows are one Tab stop, and the arrow keys move through them. The keys can rest on a repository
 * without opening it (one whose folder has gone), so the Tab stop follows the focus: Tab from that row
 * still reaches its Remove button.
 */
const { onKeydown, scroller, tabindexOf, onFocusin, onFocusout } = useListKeys({
  count: () => props.rows.length,
  selected: () => indexOf(props.selectedId),
  move: (index) => emit('move', props.rows[index]!.repository.id),
})

function indexOf(id: string | undefined): number {
  return props.rows.findIndex(({ repository }) => repository.id === id)
}

/** A repository's row, as it is drawn now. */
function rowOf(id: string | undefined): Element | undefined {
  return scroller.value?.querySelectorAll('[data-list-row]')[indexOf(id)]
}

/** Brings a repository's row into sight, once it is drawn; a list in which it is in sight already doesn't move. */
async function show(id: string | undefined): Promise<void> {
  await nextTick()
  rowOf(id)?.scrollIntoView?.({ block: 'nearest' })
}

/** The heading counts while every repository is fetched; heard, not more often than can be followed. */
const fetchAllLabel = computed(() => (props.fetchingAll ? CANCEL_FETCH_ALL : FETCH_ALL))
const announced = useAnnouncement(() => (props.fetchAllProgress ? fetchAllSpoken(props.fetchAllProgress) : ''))

const finding = computed(() => isFinding(props.findText))
/** The list is narrowed, by the text or by a filter. */
const narrowed = computed(() => finding.value || props.filter !== null)
/** The first that matches both: a row may be there for another reason, such as a repository above the worktree that matches. */
const firstMatch = computed(() => props.rows.find(({ matches }) => matches)?.repository)
const noMatch = computed(() => (narrowed.value && !firstMatch.value ? noMatchMessage(props.findText, props.filter) : ''))

/** The box that finds a repository, and the filters under it: on screen only when wanted. */
const {
  shown: findShown,
  box: findBox,
  open: openFind,
  close: closeFind,
  toggle: toggleFind,
} = useFindBox({ clear: showEverything, startsShown: props.findText !== '' || props.filter !== null })
defineExpose({ openFind })

function showEverything(): void {
  emit('find', '')
  emit('filter', null)
}

/** Takes away what narrows the list, the text first and then the filter. Answers whether there was anything to take. */
function widened(): boolean {
  if (props.findText !== '') emit('find', '')
  else if (props.filter !== null) emit('filter', null)
  else return false
  return true
}

/** Esc in the box or on a filter: takes away the text, then the filter, then the box, the keyboard going to the open repository. */
function stepBack(): void {
  if (widened()) return
  closeFind()
  void focusRow(props.selectedId)
}

/**
 * The pane's height while the list is narrowed: the one it had before, so that Branches doesn't move up and down as
 * the rows come and go. A flex basis, which still gives way where there is less room, and to a size the user dragged.
 */
const heldHeight = ref<string>()
const pane = useTemplateRef<HTMLElement>('pane')
watch(narrowed, (now) => {
  heldHeight.value = now ? `${pane.value!.offsetHeight}px` : undefined
})

// What is found starts at its first match, the one Enter opens; with the text or the filter gone, the open repository is shown again.
watch(() => props.findText, () => (finding.value ? showTop() : show(props.selectedId)))
watch(() => props.filter, () => (narrowed.value ? showTop() : show(props.selectedId)))

async function showTop(): Promise<void> {
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = 0
}

async function focusRow(id: string | undefined): Promise<void> {
  await nextTick()
  focusDrawn(rowOf(id))
}

/** The same for a row that is drawn already, at once: whatever takes the focus after it keeps it. */
function focusDrawn(row: Element | null | undefined): void {
  row?.scrollIntoView?.({ block: 'nearest' })
  row?.querySelector('button')?.focus({ preventScroll: true })
}

/**
 * Enter in the box: opens the first match. With a filter on, only the text goes, so that the user can work through what
 * the filter shows, typing or not; without one the box goes too, and the match is among all the others again.
 */
function openFirstMatch(): void {
  const first = firstMatch.value
  if (!narrowed.value || !first) return
  emit('select', first.id)
  if (props.filter === null) closeFind()
  else emit('find', '')
  void focusRow(first.id)
}

/** Down in the box: to the first match, as if the keys had moved there. With nothing to match, or no match, to the open repository. */
function goToMatches(): void {
  const first = narrowed.value ? firstMatch.value : undefined
  if (first && first.id !== props.selectedId) emit('move', first.id)
  void focusRow(first?.id ?? props.selectedId)
}

/** Esc on a row shows more again, as it does in the box, but never puts the box away; the box and the filters have their own say. */
function onEscape(event: KeyboardEvent): void {
  if (!event.isComposing) widened()
}

// Not for a refresh, which can move rows (a commit made elsewhere): the user may have scrolled away on purpose.
onMounted(() => show(props.selectedId))
watch(() => [props.selectedId, props.view, props.order], () => show(props.selectedId))

function togglePin(id: string): void {
  emit('togglePin', id)
  void show(id)
}

// A row that moves to another place takes the focus off the button that had it: the focus goes back to it. A button can go
// from a row that stays (the one that folds worktrees away, with the last of them): the focus stays on the row. A row that
// goes (a worktree git was told to forget, or one that was only found) takes the button too: the focus goes on from the
// open repository, or from the first row when that one has none. Losing the focus can update the list again before
// `onUpdated` runs, so the button is forgotten only there, not when nothing has the focus.
let focusedBefore: HTMLElement | null = null
let rowBefore: Element | null = null
onBeforeUpdate(() => {
  const focused = document.activeElement
  if (focused instanceof HTMLElement && scroller.value?.contains(focused)) {
    focusedBefore = focused
    rowBefore = focused.closest('[data-list-row]')
  }
})
onUpdated(() => {
  // Only a focus that went nowhere: one that has gone to something else, such as a dialog, is wanted there.
  if (focusedBefore && document.activeElement === document.body) {
    if (focusedBefore.isConnected) focusedBefore.focus({ preventScroll: true })
    else if (rowBefore?.isConnected) focusDrawn(rowBefore)
    else focusDrawn(rowOf(props.selectedId) ?? rowOf(props.rows[0]?.repository.id))
  }
  focusedBefore = null
  rowBefore = null
})

/** For a worktree's row, the name of the repository it is listed under. */
function repositoryNameOf({ worktreeOf }: Repository): string | undefined {
  return worktreeOf === null ? undefined : props.rows[indexOf(worktreeOf)]?.repository.name
}

/**
 * A thin line above the first repository that isn't pinned, when others are: worktrees stay on their repository's side of
 * it. It belongs to the row: a grid holds only rows.
 */
function startsUnpinned(index: number): boolean {
  const isPinned = (at: number) => props.pinned.includes(repositoryIdOf(props.rows[at]!.repository))
  return !finding.value && index > 0 && isPinned(index - 1) && !isPinned(index)
}
const LINE_ABOVE =
  "mt-3 before:absolute before:inset-x-2.5 before:-top-[6px] before:h-px before:bg-gm-line-strong before:content-['']"

const headerButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 text-gm-soft hover:bg-gm-hover'
</script>

<template>
  <section
    ref="pane"
    :aria-labelledby="headingId"
    class="flex max-h-[46%] min-h-0 flex-[0_1_auto] flex-col pt-3 min-[860px]:min-h-[188px]"
    :style="{ flexBasis: heldHeight }"
    @keydown.esc="onEscape"
  >
    <!-- Only the rows scroll: the heading and its buttons stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 :id="headingId" aria-label="Repositories" class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">
        {{ fetchAllProgress ? fetchAllHeading(fetchAllProgress) : 'Repositories' }}
      </h2>
      <span class="sr-only" role="status" data-testid="fetch-all-announced">{{ announced }}</span>
      <div class="flex items-center gap-0.5">
        <!-- One button, so the keyboard stays on it: what it does is in its name. -->
        <button
          v-if="canFetch"
          type="button"
          :aria-label="fetchAllLabel"
          :title="fetchAllLabel"
          :class="[headerButton, fetchingAll ? 'bg-gm-hover' : 'bg-transparent']"
          @click="fetchingAll ? $emit('cancelFetchAll') : $emit('fetchAll')"
        >
          <GmIcon :name="fetchingAll ? 'remove' : 'fetch'" />
        </button>
        <button
          type="button"
          aria-label="Find or filter repositories"
          aria-keyshortcuts="Control+K"
          :aria-expanded="findShown"
          title="Find or filter repositories (Ctrl+K)"
          :class="[headerButton, findShown ? 'bg-gm-hover' : 'bg-transparent']"
          @click="toggleFind"
        >
          <GmIcon name="find" />
        </button>
        <RepositoryListMenu :view="view" :order="order" @view="$emit('view', $event)" @order="$emit('order', $event)" />
        <button
          v-if="canClone"
          type="button"
          aria-label="Clone repository"
          title="Clone a repository"
          :class="[headerButton, 'bg-transparent']"
          @click="$emit('clone')"
        >
          <GmIcon name="clone" />
        </button>
        <button type="button" aria-label="Add repository" title="Add a repository, or a folder of them" :class="[headerButton, 'bg-transparent']" @click="$emit('add')">
          <GmIcon name="plus" />
        </button>
      </div>
    </div>

    <FindBox
      v-if="findShown"
      ref="findBox"
      :text="findText"
      label="Find a repository"
      hint="Ctrl K"
      :no-match="noMatch"
      @find="$emit('find', $event)"
      @enter="openFirstMatch"
      @down="goToMatches"
      @close="stepBack"
    >
      <RepositoryFilters :counts="filterCounts" :filter="filter" @choose="$emit('filter', $event)" @keydown.esc.stop="stepBack" />
    </FindBox>

    <div ref="scroller" class="min-h-0 flex-auto overflow-auto px-2 pb-2">
      <!--
        A grid, not a listbox: a row has a button of its own beside the one that selects it, and an option
        can't hold one. Each button is a cell. The arrow keys move between rows and along a row.
      -->
      <div
        v-if="rows.length > 0"
        role="grid"
        aria-label="Repositories"
        class="flex flex-col"
        :class="view === 'compact' ? 'gap-px' : 'gap-0.5'"
        @keydown="onKeydown"
        @focusin="onFocusin"
        @focusout="onFocusout"
      >
        <RepositoryRow
          v-for="({ repository: repo, worktreeCount, unfolded }, index) in rows"
          :key="repo.id"
          :repository="repo"
          :selected="repo.id === selectedId"
          :pinned="pinned.includes(repo.id)"
          :view="view"
          :fetch-step="fetchSteps[repo.id]"
          :repository-name="repositoryNameOf(repo)"
          :worktree-count="worktreeCount"
          :unfolded="unfolded"
          :class="startsUnpinned(index) && LINE_ABOVE"
          :tabindex="tabindexOf(index)"
          @select="$emit('select', repo.id)"
          @toggle-pin="togglePin(repo.id)"
          @remove="$emit('remove', repo.id)"
          @toggle-fold="$emit('toggleFold', repo.id)"
        />
      </div>
    </div>
  </section>
</template>
