<script setup lang="ts">
import type { FileChange, FileStatus } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { pluralize, renameLabel, splitPath } from '@/lib/format'

const props = defineProps<{ files: FileChange[]; loading: boolean; selectedIndex: number }>()

const emit = defineEmits<{
  /** A file was clicked, or pressed with Enter or Space: show its diff now. */
  select: [index: number]
  /** The arrow keys moved to a file: select it at once, and show its diff when the keys stop. */
  move: [index: number]
}>()

/** The files are one Tab stop, moved through with the arrow keys; `scroller` is the element they scroll in. */
const { onKeydown, scroller, tabindexOf } = useListKeys({
  count: () => props.files.length,
  selected: () => props.selectedIndex,
  move: (index) => emit('move', index),
  press: (index) => emit('select', index),
})

const STATUS_COLOR: Record<FileStatus, string> = {
  A: 'text-gm-add-sign',
  M: 'text-gm-warn',
  D: 'text-gm-del-sign',
  R: 'text-gm-link',
}
</script>

<template>
  <div
    ref="scroller"
    class="box-border h-full max-w-full min-w-0 flex-[1_1_220px] overflow-auto border-r border-gm-line p-2 max-[860px]:max-h-[440px]"
  >
    <p v-if="loading" class="m-0 px-2 py-1 text-[12px] text-gm-muted">Loading files…</p>
    <h3 v-else class="m-0 px-2 pt-0.5 pb-2 text-[11px] font-semibold tracking-[0.06em] text-gm-faint uppercase">
      {{ pluralize(files.length, 'file changed', 'files changed') }}
    </h3>
    <!-- A listbox of options, like the history: one Tab stop, and the arrow keys move through the files. -->
    <div v-if="files.length > 0" role="listbox" aria-label="Changed files" class="flex flex-col gap-0.5" @keydown="onKeydown">
      <div
        v-for="(file, index) in files"
        :key="file.path"
        role="option"
        data-list-row
        :tabindex="tabindexOf(index)"
        :aria-selected="index === selectedIndex"
        class="gm-row-hover flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-gm-text select-none"
        :class="index === selectedIndex ? 'bg-gm-selected' : 'bg-transparent'"
        @click="$emit('select', index)"
      >
        <span class="flex-[0_0_16px] font-mono text-[12px] font-medium" :class="STATUS_COLOR[file.status]">
          {{ file.status }}
        </span>
        <span class="flex min-w-0 flex-col gap-px">
          <span class="truncate text-[12px] font-medium">{{ splitPath(file.path).name }}</span>
          <span v-if="file.oldPath" class="truncate font-mono text-[11px] text-gm-faint" :title="file.oldPath">
            {{ renameLabel(file.oldPath, file.path) }}
          </span>
          <span v-else class="truncate font-mono text-[11px] text-gm-faint">{{ splitPath(file.path).dir }}</span>
        </span>
      </div>
    </div>
  </div>
</template>
