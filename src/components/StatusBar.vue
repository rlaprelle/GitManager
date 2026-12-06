<script setup lang="ts">
import { computed } from 'vue'
import { lastFetchLabel } from '@/lib/format'

const props = withDefaults(
  defineProps<{
    status: string
    /** Left out when no repository is open; the bar then shows the status alone. */
    repoName?: string
    currentBranch?: string
    lastFetch?: string | null
    now: Date
    /** A downloaded update waiting for a restart (desktop only). */
    updateVersion?: string | null
    /** Why restarting into the update failed. */
    updateProblem?: string | null
  }>(),
  { updateVersion: null, updateProblem: null },
)

defineEmits<{ installUpdate: [] }>()

const restartProblem = computed(() => `Couldn’t restart into the update: ${props.updateProblem}`)
const repositoryLine = computed(
  () => `${props.repoName} · ${props.currentBranch} · Last fetch: ${lastFetchLabel(props.lastFetch ?? null, props.now)}`,
)
</script>

<template>
  <footer
    class="box-border flex min-h-7 flex-none items-center gap-x-4 gap-y-1 border-t border-gm-line bg-gm-window px-4 py-1 text-[12px] text-gm-muted max-[860px]:flex-wrap"
  >
    <!--
      One line on the desktop, whatever it is told: a long message is cut short, with the whole of it in the
      tooltip (and in the page, for a screen reader). The status takes what the right-hand side leaves, and
      never less than 40%. On narrow screens the two sides take a line each.
    -->
    <span role="status" :title="status" class="min-w-[40%] flex-[1_1_0] truncate text-gm-soft max-[860px]:basis-full">{{ status }}</span>
    <span v-if="updateProblem || updateVersion || repoName" class="ml-auto flex min-w-0 items-center gap-x-4">
      <span v-if="updateProblem" :title="restartProblem" class="min-w-0 truncate text-gm-warn">{{ restartProblem }}</span>
      <button
        v-if="updateVersion"
        type="button"
        class="flex-none cursor-pointer rounded border-0 bg-transparent p-0 font-semibold whitespace-nowrap text-gm-link hover:text-gm-link-hover"
        @click="$emit('installUpdate')"
      >
        Version {{ updateVersion }} is ready · Restart now
      </button>
      <span v-if="repoName" :title="repositoryLine" class="min-w-0 truncate">{{ repositoryLine }}</span>
    </span>
  </footer>
</template>
