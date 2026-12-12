<script setup lang="ts">
import type { StashEntry } from '@/types/git'
import { commitDateLabel, headLabel, lastFetchLabel, pluralize } from '@/lib/format'
import { stashRefName } from '@/lib/stash'
import GmIcon from '../GmIcon.vue'

// Shown at the top of DiffPanel when a stash is selected: its message, ref, branch, age, and actions to
// bring it back (Apply keeps the stash, Pop removes it) or delete it.

defineProps<{
  stash: StashEntry
  fileCount: number
  now: Date
  canStash: boolean
  busy: boolean
}>()

const emit = defineEmits<{
  apply: [stash: StashEntry]
  pop: [stash: StashEntry]
  drop: [stash: StashEntry]
}>()

const actionButton =
  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-gm-line-strong bg-gm-raised px-2.5 text-[12px] text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-gm-raised'
</script>

<template>
  <div data-testid="stash-details" class="flex min-w-0 flex-[1_1_420px] flex-col gap-1.5">
    <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      <GmIcon name="stash" :size="15" class="flex-none text-gm-accent" />
      <h2 class="m-0 min-w-0 text-[14px] leading-6 font-semibold [overflow-wrap:anywhere]">{{ stash.message }}</h2>
      <span class="rounded bg-gm-chip px-1.5 py-0.5 font-mono text-[11px] text-gm-subtle">
        {{ stashRefName(stash.index) }}
      </span>
    </div>

    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-gm-muted">
      <span>
        on <span class="font-mono text-gm-soft">{{ headLabel(stash.branch) }}</span>
      </span>
      <span :title="commitDateLabel(stash.date, now)">{{ lastFetchLabel(stash.date, now) }}</span>
      <span>{{ pluralize(fileCount, 'file', 'files') }}</span>

      <div v-if="canStash" class="ml-auto flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="stash-apply"
          title="Bring these changes back and keep the stash"
          :class="actionButton"
          :disabled="busy"
          @click="emit('apply', stash)"
        >
          Apply
        </button>
        <button
          type="button"
          data-testid="stash-pop"
          title="Bring these changes back and remove the stash"
          :class="actionButton"
          class="border-gm-accent/50 bg-gm-selected text-gm-text hover:bg-gm-hover"
          :disabled="busy"
          @click="emit('pop', stash)"
        >
          Pop
        </button>
        <button
          type="button"
          data-testid="stash-drop"
          title="Delete this stash"
          :class="actionButton"
          class="text-gm-soft hover:text-gm-warn"
          :disabled="busy"
          @click="emit('drop', stash)"
        >
          <GmIcon name="trash" :size="13" />
          Delete
        </button>
      </div>
    </div>
  </div>
</template>
