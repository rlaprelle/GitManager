<script setup lang="ts">
import { computed } from 'vue'
import type { Repository } from '@/types/git'
import { FETCH_STEP_LABELS, type FetchStep } from '@/lib/fetchAllWords'
import { repositoryMark } from '@/lib/tracking'
import GmIcon from './GmIcon.vue'

const props = defineProps<{ repository: Repository; fetchStep?: FetchStep }>()

/** How the checked-out branch stands with its remote, as the branch list marks it. */
const mark = computed(() => props.repository.sync && repositoryMark(props.repository.sync))
</script>

<!--
  What a repository's row shows at its end: where it is while every one is fetched; otherwise that it couldn't be fetched,
  and how its branch stands. The row's button says the same in words, in its name and its title.
-->
<template>
  <span v-if="fetchStep" class="inline-flex items-center text-[11px] text-gm-muted" data-testid="fetch-step" :data-kind="fetchStep">
    <GmIcon v-if="fetchStep === 'fetching'" name="fetch" :size="13" class="animate-spin motion-reduce:animate-none" />
    <template v-else>{{ FETCH_STEP_LABELS[fetchStep] }}</template>
  </span>
  <span v-else-if="repository.fetchProblem !== null || mark" class="inline-flex items-center gap-1.5 text-[11px]">
    <span v-if="repository.fetchProblem !== null" class="inline-flex text-gm-warn" data-testid="not-fetched"><GmIcon name="warning" :size="13" /></span>
    <span v-if="mark" :class="mark.tone === 'muted' ? 'text-gm-muted' : 'text-gm-warn'" data-testid="sync-mark" :data-kind="mark.tone">{{ mark.text }}</span>
  </span>
</template>
