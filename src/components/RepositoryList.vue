<script setup lang="ts">
import { nextTick, onBeforeUpdate, onMounted, onUpdated, watch } from 'vue'
import type { Repository } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import type { RepositoryOrder, RepositoryView } from '@/lib/repositoryList'
import GmIcon from './GmIcon.vue'
import RepositoryListMenu from './RepositoryListMenu.vue'
import RepositoryRow from './RepositoryRow.vue'

const props = withDefaults(
  defineProps<{
    /** In the order to show them: the pinned ones first. */
    repositories: Repository[]
    selectedId: string | undefined
    /** False hides Clone (a host that can't clone). */
    canClone?: boolean
    view?: RepositoryView
    order?: RepositoryOrder
    /** The ids of the pinned ones. */
    pinned?: readonly string[]
  }>(),
  { canClone: true, view: 'compact', order: 'name', pinned: () => [] },
)

const emit = defineEmits<{
  /** A repository was clicked, or pressed with Enter or Space: open it now. */
  select: [id: string]
  /** The arrow keys moved to a repository: open it when they stop, if it can be opened. */
  move: [id: string]
  add: []
  clone: []
  remove: [id: string]
  view: [view: RepositoryView]
  order: [order: RepositoryOrder]
  togglePin: [id: string]
}>()

/**
 * The rows are one Tab stop, and the arrow keys move through them. The keys can rest on a repository
 * without opening it (one whose folder has gone), so the Tab stop follows the focus: Tab from that row
 * still reaches its Remove button.
 */
const { onKeydown, scroller, tabindexOf, onFocusin, onFocusout } = useListKeys({
  count: () => props.repositories.length,
  selected: () => props.repositories.findIndex((repo) => repo.id === props.selectedId),
  move: (index) => emit('move', props.repositories[index]!.id),
})

/** Brings a repository's row into sight, once it is drawn; a list in which it is in sight already doesn't move. */
async function show(id: string | undefined): Promise<void> {
  await nextTick()
  const row = scroller.value?.querySelectorAll('[data-list-row]')[props.repositories.findIndex((repo) => repo.id === id)]
  row?.scrollIntoView?.({ block: 'nearest' })
}

// Not for a refresh, or an order settled as the user leaves the window: they may have scrolled away on purpose.
onMounted(() => show(props.selectedId))
watch(() => [props.selectedId, props.view, props.order], () => show(props.selectedId))

function togglePin(id: string): void {
  emit('togglePin', id)
  void show(id)
}

// A row that moves to another place takes the focus off the button that had it: the focus goes back to it. Losing it
// can update the list again before `onUpdated` runs, so the button is forgotten only there, not when nothing has the focus.
let focusedBefore: HTMLElement | null = null
onBeforeUpdate(() => {
  const focused = document.activeElement
  if (focused instanceof HTMLElement && scroller.value?.contains(focused)) focusedBefore = focused
})
onUpdated(() => {
  // Only a focus that went nowhere: one that has gone to something else, such as a dialog, is wanted there.
  if (focusedBefore?.isConnected && document.activeElement === document.body) focusedBefore.focus({ preventScroll: true })
  focusedBefore = null
})

/** A thin line above the first repository that isn't pinned, when others are. It belongs to the row: a grid holds only rows. */
function startsUnpinned(index: number): boolean {
  const isPinned = (at: number) => props.pinned.includes(props.repositories[at]!.id)
  return index > 0 && isPinned(index - 1) && !isPinned(index)
}
const LINE_ABOVE =
  "mt-3 before:absolute before:inset-x-2.5 before:-top-[6px] before:h-px before:bg-gm-line-strong before:content-['']"

const headerButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover'
</script>

<template>
  <section class="flex max-h-[46%] min-h-0 flex-[0_1_auto] flex-col pt-3 min-[860px]:min-h-[120px]">
    <!-- Only the rows scroll: the heading and its buttons stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">Repositories</h2>
      <div class="flex items-center gap-0.5">
        <RepositoryListMenu :view="view" :order="order" @view="$emit('view', $event)" @order="$emit('order', $event)" />
        <button
          v-if="canClone"
          type="button"
          aria-label="Clone repository"
          title="Clone a repository"
          :class="headerButton"
          @click="$emit('clone')"
        >
          <GmIcon name="clone" />
        </button>
        <button type="button" aria-label="Add repository" title="Add a repository, or a folder of them" :class="headerButton" @click="$emit('add')">
          <GmIcon name="plus" />
        </button>
      </div>
    </div>

    <div ref="scroller" class="min-h-0 flex-auto overflow-auto px-2 pb-2">
      <!--
        A grid, not a listbox: a row has a button of its own beside the one that selects it, and an option
        can't hold one. Each button is a cell. The arrow keys move between rows and along a row.
      -->
      <div
        v-if="repositories.length > 0"
        role="grid"
        aria-label="Repositories"
        class="flex flex-col"
        :class="view === 'compact' ? 'gap-px' : 'gap-0.5'"
        @keydown="onKeydown"
        @focusin="onFocusin"
        @focusout="onFocusout"
      >
        <RepositoryRow
          v-for="(repo, index) in repositories"
          :key="repo.id"
          :repository="repo"
          :selected="repo.id === selectedId"
          :pinned="pinned.includes(repo.id)"
          :view="view"
          :class="startsUnpinned(index) && LINE_ABOVE"
          :tabindex="tabindexOf(index)"
          @select="$emit('select', repo.id)"
          @toggle-pin="togglePin(repo.id)"
          @remove="$emit('remove', repo.id)"
        />
      </div>
    </div>
  </section>
</template>
