<script setup lang="ts">
import { computed } from 'vue'
import { ALL_OPERATIONS, type RepositoryOperation } from '@/services/GitDataSource'
import { type HeaderNote, noteText } from '@/lib/tracking'
import GmIcon from './GmIcon.vue'

const props = withDefaults(
  defineProps<{
    repoName: string
    currentBranch: string
    /** How the checked-out branch stands with what it tracks ('↑2 vs origin/main', 'local only'); null hides it. */
    sync: HeaderNote | null
    /** The operations the host offers; Fetch, Pull, Merge and Push show only when listed. */
    operations?: readonly RepositoryOperation[]
    /** The operation running now, if any: every button is disabled, and that one says so. */
    running?: RepositoryOperation | null
    /** A merge is being resolved: the repository must stay as it is, so nothing here can run. */
    locked?: boolean
    /** There is a branch to merge into (not with a detached HEAD). */
    canMerge?: boolean
  }>(),
  { operations: () => ALL_OPERATIONS, running: null, locked: false, canMerge: true },
)

const busy = computed(() => props.running !== null || props.locked)

const offers = (operation: RepositoryOperation) => props.operations.includes(operation)
const offersOperations = computed(() => offers('fetch') || offers('pull') || offers('merge') || offers('push'))

defineEmits<{ fetch: []; pull: []; merge: []; push: [] }>()

const secondaryButton =
  'inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-gm-line-strong bg-gm-raised px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled'
</script>

<template>
  <header
    class="flex flex-none flex-wrap items-center gap-x-4 gap-y-3 border-b border-gm-line bg-gm-window px-4 py-2"
  >
    <div class="flex items-center gap-2.5">
      <GmIcon name="logo" :size="22" class="text-gm-accent" />
      <span class="text-[14px] font-bold tracking-[0.01em]">Git Manager</span>
    </div>

    <div class="h-[22px] w-px bg-gm-line-strong"></div>

    <div class="flex min-w-0 flex-auto flex-wrap items-center gap-2.5">
      <span class="text-[14px] font-semibold" data-testid="header-repo">{{ repoName }}</span>
      <span
        class="inline-flex items-center gap-1.5 rounded-full border border-gm-chip-line bg-gm-chip px-2.5 py-1 font-mono text-[12px] text-gm-chip-text"
        data-testid="header-branch"
      >
        <GmIcon name="branch" :size="14" />
        {{ currentBranch }}
      </span>
      <!--
        The note asks for room for its words and a hint of the branch it names, and takes whatever more the row
        has: the name is cut short before the buttons are pushed onto a second row, and the words around it
        stay whole. (Width 0 keeps the name out of what the row must fit; it then grows, as far as its own
        length.) The tooltip has the note whole.
      -->
      <span
        v-if="sync"
        class="flex min-w-0 flex-auto text-[12px] whitespace-pre"
        :class="sync.tone === 'muted' ? 'text-gm-muted' : 'text-gm-warn'"
        :title="noteText(sync)"
        data-testid="header-sync"
      >
        <span class="flex-none">{{ sync.before }}</span>
        <span v-if="sync.branch" class="w-0 max-w-max min-w-[2em] grow truncate" data-testid="header-sync-branch">{{ sync.branch }}</span>
        <span class="flex-none">{{ sync.after }}</span>
      </span>
    </div>

    <div v-if="offersOperations" class="ml-auto flex flex-wrap gap-2">
      <button v-if="offers('fetch')" type="button" :class="secondaryButton" :disabled="busy" @click="$emit('fetch')">
        <GmIcon name="fetch" />
        {{ running === 'fetch' ? 'Fetching…' : 'Fetch' }}
      </button>
      <button v-if="offers('pull')" type="button" :class="secondaryButton" :disabled="busy" @click="$emit('pull')">
        <GmIcon name="pull" />
        {{ running === 'pull' ? 'Pulling…' : 'Pull' }}
      </button>
      <button v-if="offers('merge')" type="button" :class="secondaryButton" :disabled="busy || !canMerge" @click="$emit('merge')">
        <GmIcon name="merge" />
        {{ running === 'merge' ? 'Merging…' : 'Merge…' }}
      </button>
      <button
        v-if="offers('push')"
        type="button"
        class="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-60"
        :disabled="busy"
        @click="$emit('push')"
      >
        <GmIcon name="push" />
        {{ running === 'push' ? 'Pushing…' : 'Push' }}
      </button>
    </div>
  </header>
</template>
