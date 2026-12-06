<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { cutLine, wholeLineLabel } from '@/lib/largeDiff'

// The text of one line of a diff. A line too long to lay out quickly (minified code) is cut short, with a
// button that shows it whole: which lines are whole is this row's own business, shared with nothing.

const props = defineProps<{ text: string }>()

const whole = ref(false)

// The row now shows another line (another file, another commit): that one starts cut short too.
watch(
  () => props.text,
  () => {
    whole.value = false
  },
)

const cut = computed(() => cutLine(props.text))
</script>

<template>
  <span v-if="whole || cut.hidden === 0" data-testid="line-text">{{ text }}</span>
  <template v-else>
    <span data-testid="line-text">{{ cut.shown }}</span
    ><span class="text-gm-faint select-none">…</span
    ><button
      type="button"
      class="ml-1.5 inline-flex cursor-pointer rounded border border-gm-line-strong bg-gm-raised px-1.5 align-baseline font-sans text-[11px] leading-4 text-gm-link select-none hover:bg-gm-hover hover:text-gm-link-hover"
      @click="whole = true"
    >
      {{ wholeLineLabel(text.length) }}
    </button>
  </template>
</template>
