<script setup lang="ts">
import { computed } from 'vue'
import { countLabel, pluralize } from '@/lib/format'

/** An untracked folder's diff: what is in it, since git has no earlier version of any of it to compare. */
const props = defineProps<{
  /** The folder, as git names it ('docs/checkout/'). */
  folder: string
  /** Its first files by path, each starting with `folder`. */
  files: string[]
  /** How many more it holds. */
  more: number
}>()

const total = computed(() => props.files.length + props.more)
</script>

<template>
  <div data-testid="untracked-folder" class="flex flex-col gap-2 px-4 py-3 font-sans text-[12px]">
    <p class="m-0 text-gm-muted">
      A folder git doesn’t track yet, holding {{ pluralize(total, 'file', 'files') }}. None of them is in a commit.
    </p>
    <ul aria-label="Files in the folder" class="m-0 list-none p-0 font-mono leading-5 text-gm-code-text">
      <li v-for="file in files" :key="file" class="wrap-anywhere">
        <span class="text-gm-faint">{{ folder }}</span>{{ file.slice(folder.length) }}
      </li>
    </ul>
    <p v-if="more > 0" class="m-0 text-gm-muted">and {{ countLabel(more) }} more</p>
  </div>
</template>
