<script setup lang="ts">
import type { Repository } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { headLabel, pluralize } from '@/lib/format'
import GmIcon from './GmIcon.vue'

const props = withDefaults(
  defineProps<{
    repositories: Repository[]
    selectedId: string | undefined
    /** False hides Clone (a host that can't clone). */
    canClone?: boolean
  }>(),
  { canClone: true },
)

const emit = defineEmits<{
  /** A repository was clicked, or pressed with Enter or Space: open it now. */
  select: [id: string]
  /** The arrow keys moved to a repository: open it when they stop, if it can be opened. */
  move: [id: string]
  add: []
  clone: []
  remove: [id: string]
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

const headerButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover'
</script>

<template>
  <section class="flex max-h-[46%] min-h-0 flex-[0_1_auto] flex-col pt-3 min-[860px]:min-h-[120px]">
    <!-- Only the rows scroll: the heading and its buttons stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">Repositories</h2>
      <div class="flex items-center gap-0.5">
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
        class="flex flex-col gap-0.5"
        @keydown="onKeydown"
        @focusin="onFocusin"
        @focusout="onFocusout"
      >
        <!-- A row is a select button with a remove button beside it: buttons can't be nested. -->
        <div v-for="(repo, index) in repositories" :key="repo.id" role="row" data-list-row class="group relative">
          <div role="gridcell">
            <button
              type="button"
              :tabindex="tabindexOf(index)"
              class="gm-row-hover flex w-full cursor-pointer items-start gap-2.5 rounded-lg border-0 px-2.5 py-2 text-left text-gm-text"
              :class="repo.id === selectedId ? 'bg-gm-selected' : 'bg-transparent'"
              :aria-pressed="repo.id === selectedId"
              @click="$emit('select', repo.id)"
            >
              <GmIcon name="folder" :stroke-width="1.8" class="mt-px flex-none text-gm-muted" />
              <span class="flex min-w-0 flex-auto flex-col gap-[3px]">
                <span class="flex items-center justify-between gap-2">
                  <span class="truncate font-semibold" :class="repo.problem ? 'text-gm-muted' : ''">{{ repo.name }}</span>
                  <span
                    v-if="repo.changedFileCount > 0"
                    class="flex-none rounded-full bg-gm-warn-bg px-[7px] py-px text-[11px] text-gm-warn"
                  >
                    {{ repo.changedFileCount }} changed
                  </span>
                </span>
                <span class="truncate font-mono text-[11px] text-gm-faint">{{ repo.path }}</span>
                <span v-if="repo.problem" class="truncate pr-6 text-[12px] text-gm-warn">{{ repo.problem }}</span>
                <span v-else class="truncate pr-6 text-[12px] text-gm-muted">
                  on {{ headLabel(repo.currentBranch) }}<span v-if="repo.stashCount > 0" data-testid="repo-stashes"> · {{ pluralize(repo.stashCount, 'stash', 'stashes') }}</span>
                </span>
              </span>
            </button>
          </div>
          <!-- Shown on hover or keyboard focus; a missing folder keeps it visible, since removing is the fix. -->
          <div role="gridcell" class="absolute right-1.5 bottom-1.5 flex">
            <button
              type="button"
              :tabindex="tabindexOf(index)"
              :aria-label="`Remove ${repo.name} from the list`"
              :title="`Remove ${repo.name} from the list`"
              class="inline-flex size-6 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-muted group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-gm-hover hover:text-gm-text focus-visible:opacity-100"
              :class="repo.problem ? 'opacity-100' : 'opacity-0'"
              @click="$emit('remove', repo.id)"
            >
              <GmIcon name="remove" :size="14" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
