<script setup lang="ts">
import type { StashEntry } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { headLabel, lastFetchLabel } from '@/lib/format'
import { stashRefName } from '@/lib/stash'
import GmIcon from './GmIcon.vue'

// The open repository's stashes, shown in the sidebar beneath Branches whenever the repository holds any.
// Selecting one shows its files, diffs and Apply/Pop/Delete actions in the diff area.

const props = withDefaults(
  defineProps<{
    stashes: StashEntry[]
    selectedHash: string | null
    now: Date
    /** False hides the '+' Stash changes button (host can't stash, or nothing uncommitted). */
    canCreateStash?: boolean
    busy?: boolean
  }>(),
  { canCreateStash: false, busy: false },
)

const emit = defineEmits<{
  select: [index: number]
  move: [index: number]
  createStash: []
}>()

const { onKeydown, scroller, tabindexOf } = useListKeys({
  count: () => props.stashes.length,
  selected: () => (props.selectedHash === null ? -1 : props.stashes.findIndex((stash) => stash.hash === props.selectedHash)),
  move: (index) => emit('move', index),
  press: (index) => emit('select', index),
})

const iconButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-transparent'
</script>

<template>
  <section
    v-if="stashes.length > 0"
    aria-label="Stashes"
    class="flex max-h-[32%] min-h-[96px] flex-none flex-col border-t border-gm-line pt-2.5 max-[860px]:max-h-[260px] min-[860px]:min-h-[120px]"
  >
    <div class="flex flex-none items-center justify-between px-4 pb-1.5">
      <h2 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">
        Stashes <span aria-hidden="true">·</span> {{ stashes.length }}
      </h2>
      <button
        v-if="canCreateStash"
        type="button"
        aria-label="Stash changes…"
        title="Stash uncommitted changes"
        :class="iconButton"
        :disabled="busy"
        @click="emit('createStash')"
      >
        <GmIcon name="plus" />
      </button>
    </div>

    <div ref="scroller" class="min-h-0 flex-auto overflow-auto px-2 pb-2.5">
      <div role="listbox" aria-label="Stashes" class="flex flex-col gap-0.5" @keydown="onKeydown">
        <div
          v-for="(stash, index) in stashes"
          :key="stash.hash"
          role="option"
          data-list-row
          data-testid="stash-row"
          :tabindex="tabindexOf(index)"
          :aria-selected="stash.hash === selectedHash"
          class="gm-row-hover flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-gm-text select-none"
          :class="stash.hash === selectedHash ? 'bg-gm-selected' : 'bg-transparent'"
          :title="`${stashRefName(stash.index)} — ${stash.message}`"
          @click="emit('select', index)"
        >
          <GmIcon name="stash" :size="14" class="mt-0.5 flex-none text-gm-muted" />
          <span class="flex min-w-0 flex-auto flex-col gap-0.5">
            <span class="truncate text-[12px] font-medium text-gm-text">{{ stash.message }}</span>
            <span class="flex items-center gap-1.5 text-[11px] text-gm-muted">
              <span class="truncate font-mono">{{ headLabel(stash.branch) }}</span>
              <span aria-hidden="true">·</span>
              <span class="flex-none whitespace-nowrap">{{ lastFetchLabel(stash.date, now) }}</span>
            </span>
          </span>
        </div>
      </div>
    </div>
  </section>
</template>
