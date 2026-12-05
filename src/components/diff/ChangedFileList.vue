<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FileChange, FileStatus } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { useRowWindow } from '@/composables/useRowWindow'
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

/**
 * Every row is one height: a name over a folder, each cut short to one line. The gap is the one the rows
 * had as a column of flex items, before a commit of thousands of files had them drawn only in sight.
 */
const ROW = { height: 42, gap: 2 }

const list = ref<HTMLElement | null>(null)

/** A commit may change thousands of files: only the rows in sight, and the selected one, are drawn. */
const { rows, height, onScroll } = useRowWindow({
  count: () => props.files.length,
  selected: () => props.selectedIndex,
  row: ROW,
  scroller,
  list,
})

/** The rows to draw, each with its place in the list: every index `rows` gives is one of the files'. */
const drawn = computed(() => rows.value.map((index) => ({ index, file: props.files[index]! })))

/**
 * Whether a file's row has a line under its name: where it came from, or its folder. A file at the top of
 * the repository has neither, and its name is centred in the row, which is as tall as the rest.
 */
function secondLine(file: FileChange): boolean {
  return Boolean(file.oldPath) || splitPath(file.path).dir !== ''
}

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
    class="relative box-border h-full max-w-full min-w-0 flex-[1_1_220px] overflow-auto border-r border-gm-line p-2 max-[860px]:max-h-[440px]"
    @scroll="onScroll"
  >
    <p v-if="loading" class="m-0 px-2 py-1 text-[12px] text-gm-muted">Loading files…</p>
    <h3 v-else class="m-0 px-2 pt-0.5 pb-2 text-[11px] font-semibold tracking-[0.06em] text-gm-faint uppercase">
      {{ pluralize(files.length, 'file changed', 'files changed') }}
    </h3>
    <!-- A listbox of options, like the history: one Tab stop, and the arrow keys move through the files. Each
         drawn row is at its own place in a list as tall as all of them, and says where it is in the whole. -->
    <div
      v-if="files.length > 0"
      ref="list"
      role="listbox"
      aria-label="Changed files"
      class="relative"
      :style="{ height: `${height}px` }"
      @keydown="onKeydown"
    >
      <div
        v-for="{ index, file } in drawn"
        :key="file.path"
        role="option"
        :data-list-row="index"
        :aria-setsize="files.length"
        :aria-posinset="index + 1"
        :tabindex="tabindexOf(index)"
        :aria-selected="index === selectedIndex"
        class="gm-row-hover absolute inset-x-0 flex cursor-pointer gap-2 rounded-md px-2 py-1.5 text-gm-text select-none"
        :class="[index === selectedIndex ? 'bg-gm-selected' : 'bg-transparent', secondLine(file) ? 'items-start' : 'items-center']"
        :style="{ top: `${index * (ROW.height + ROW.gap)}px`, height: `${ROW.height}px` }"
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
          <span v-else-if="secondLine(file)" class="truncate font-mono text-[11px] text-gm-faint">{{ splitPath(file.path).dir }}</span>
        </span>
      </div>
    </div>
  </div>
</template>
