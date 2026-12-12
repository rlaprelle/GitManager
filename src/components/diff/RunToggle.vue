<script setup lang="ts">
import { computed } from 'vue'
import type { RunStart } from '@/lib/diff'
import type { PatchDirection } from '@/lib/partialStaging'

// The Stage or Unstage button (and Discard, for tracked unstaged runs) of one run of changed lines, at the right
// end of the run's first row in either diff view. The row places it (absolutely, over the end of its line) and
// keeps its own text clear of it.

const props = withDefaults(defineProps<{ action: PatchDirection; start: RunStart; busy: boolean; canDiscard?: boolean }>(), {
  canDiscard: false,
})

const emit = defineEmits<{ press: []; discard: [] }>()

const label = computed(() => (props.action === 'stage' ? 'Stage' : 'Unstage'))
const name = computed(() => `${label.value} the block at line ${props.start.lineNo}`)
const discardName = computed(() => `Discard the block at line ${props.start.lineNo}`)

const buttonClass =
  'inline-flex h-[18px] cursor-pointer items-center rounded border border-gm-line-strong bg-gm-raised px-1.5 font-sans text-[11px] leading-none text-gm-soft select-none hover:bg-gm-hover hover:text-gm-text disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-gm-raised'
</script>

<template>
  <button
    v-if="canDiscard"
    type="button"
    data-testid="run-discard"
    :aria-label="discardName"
    :title="discardName"
    :disabled="busy"
    :class="buttonClass"
    class="absolute top-px right-[58px] hover:text-gm-warn"
    @click="emit('discard')"
  >
    Discard
  </button>
  <button
    type="button"
    data-testid="run-toggle"
    :aria-label="name"
    :title="name"
    :disabled="busy"
    :class="buttonClass"
    class="absolute top-px right-2"
    @click="emit('press')"
  >
    {{ label }}
  </button>
</template>
