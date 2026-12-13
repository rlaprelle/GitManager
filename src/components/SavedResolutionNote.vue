<script setup lang="ts">
import type { SavedResolution } from '@/lib/resolving'

/** In a dialog that could replace them: choices saved for this repository, and what they are for. */
defineProps<{ saved: SavedResolution }>()
</script>

<template>
  <p class="m-0 rounded-lg bg-gm-selected px-3 py-2 leading-[1.5] text-gm-soft [overflow-wrap:anywhere]" data-testid="merge-waiting">
    <template v-if="saved.kind === 'merge'">
      Your merge of <span class="font-mono">{{ saved.branch }}</span> into <span class="font-mono">{{ saved.into }}</span> is saved and
      waiting.
    </template>
    <template v-else>Your choices for the stash “{{ saved.message }}” are saved and waiting.</template>
  </p>
</template>
