<script setup lang="ts">
import type { FileChange, FileStatus } from '@/types/git'
import { renameLabel } from '@/lib/format'
import { type ChangeMark, changeMarks, entryName, hasSecondLine, statusLetter } from '@/lib/workingTree'

// What a changed file's row says, in both lists of files: a commit's, and the uncommitted changes' two groups.
// The row around it (an option of a listbox, its height and place, and whether it centres a name alone) is the list's.

defineProps<{ file: FileChange }>()

function statusColor(file: FileChange): string {
  return statusLetter(file) === '?' ? 'text-gm-faint' : STATUS_COLOR[file.status]
}

const MARK_TONE: Record<ChangeMark['tone'], string> = {
  conflict: 'bg-gm-conflict-bg text-gm-conflict',
  staged: 'bg-gm-ref-local text-gm-ref-local-text',
  plain: 'border border-gm-line-strong text-gm-muted',
}

const STATUS_COLOR: Record<FileStatus, string> = {
  A: 'text-gm-add-sign',
  M: 'text-gm-warn',
  D: 'text-gm-del-sign',
  R: 'text-gm-link',
}
</script>

<template>
  <span class="flex-[0_0_16px] font-mono text-[12px] font-medium" :class="statusColor(file)">
    {{ statusLetter(file) }}
  </span>
  <span class="flex min-w-0 flex-col gap-px">
    <span class="truncate text-[12px] font-medium">{{ entryName(file.path).name }}</span>
    <!-- Where it came from or its folder, then what the uncommitted changes say of it: the words keep their room. -->
    <span v-if="hasSecondLine(file)" class="flex min-w-0 items-center gap-1.5">
      <span v-if="file.oldPath" class="truncate font-mono text-[11px] text-gm-faint" :title="file.oldPath">
        {{ renameLabel(file.oldPath, file.path) }}
      </span>
      <span v-else-if="entryName(file.path).dir" class="truncate font-mono text-[11px] text-gm-faint">{{ entryName(file.path).dir }}</span>
      <span
        v-for="mark in changeMarks(file)"
        :key="mark.label"
        data-testid="change-mark"
        class="flex-none rounded px-1.5 text-[10px] leading-4 whitespace-nowrap"
        :class="MARK_TONE[mark.tone]"
      >
        {{ mark.label }}
      </span>
    </span>
  </span>
</template>
