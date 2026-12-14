<script setup lang="ts">
import { nextTick, onMounted, watch } from 'vue'
import type { Repository } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import type { RepositoryView } from '@/lib/repositoryList'
import GmIcon from './GmIcon.vue'
import RepositoryListMenu from './RepositoryListMenu.vue'
import RepositoryRow from './RepositoryRow.vue'

const props = withDefaults(
  defineProps<{
    repositories: Repository[]
    selectedId: string | undefined
    /** False hides Clone (a host that can't clone). */
    canClone?: boolean
    view?: RepositoryView
  }>(),
  { canClone: true, view: 'compact' },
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

/** Brings the open repository's row into sight; a list in which it is in sight already doesn't move. */
async function showSelected(): Promise<void> {
  await nextTick()
  scroller.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' })
}

// Not for a refresh, which comes with every return to the window: the user may have scrolled away on purpose.
onMounted(showSelected)
watch(() => [props.selectedId, props.view], showSelected)

const headerButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover'
</script>

<template>
  <section class="flex max-h-[46%] min-h-0 flex-[0_1_auto] flex-col pt-3 min-[860px]:min-h-[120px]">
    <!-- Only the rows scroll: the heading and its buttons stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">Repositories</h2>
      <div class="flex items-center gap-0.5">
        <RepositoryListMenu :view="view" @view="$emit('view', $event)" />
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
          :view="view"
          :tabindex="tabindexOf(index)"
          @select="$emit('select', repo.id)"
          @remove="$emit('remove', repo.id)"
        />
      </div>
    </div>
  </section>
</template>
