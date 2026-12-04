<script setup lang="ts">
import type { Commit } from '@/types/git'
import { computed } from 'vue'
import { useListKeys } from '@/composables/useListKeys'
import { commitDateLabel, pluralize, shortHash } from '@/lib/format'
import { graphWidth, laneCount } from '@/lib/graph'
import CommitGraphCell from './CommitGraphCell.vue'
import RefBadge from './RefBadge.vue'

const props = defineProps<{
  commits: Commit[]
  /** The repository has older commits than `commits` holds. */
  hasMore: boolean
  /** The next page is on its way: the button says so and can't be clicked again. */
  loadingMore: boolean
  /** Shown instead of rows and the commit count: 'Loading history…', 'No commits yet', ... */
  message: string | null
  selectedIndex: number
  currentBranch: string
  /** Remote branches' names, which tell a remote branch's badge from a local one's. */
  remoteBranchNames: string[]
  /** The clock dates are labelled against ('Today', 'Yesterday'). */
  now: Date
}>()

const emit = defineEmits<{
  /** A row was clicked, or pressed with Enter or Space: show that commit now. */
  select: [index: number]
  /** The arrow keys moved to a row: select it at once, and show its commit when the keys stop. */
  move: [index: number]
  showMore: []
}>()

/**
 * The rows are one Tab stop, and the arrow keys, Home, End, Page Up and Page Down move through them.
 * `scroller` is bound to the element they scroll in, whose height makes a page.
 */
const { onKeydown, scroller, tabindexOf } = useListKeys({
  count: () => props.commits.length,
  selected: () => props.selectedIndex,
  move: (index) => emit('move', index),
  press: (index) => emit('select', index),
})

const columns = 'grid items-center gap-3 pr-4 pl-2'

/** Every row's graph is as wide as the busiest row needs, so lanes line up down the column. */
const graphColumnWidth = computed(() => graphWidth(laneCount(props.commits.map((commit) => commit.graph))))

// A CSSOM style binding, which the content security policy allows (unlike a style attribute in markup).
const columnTemplate = computed(() => ({
  gridTemplateColumns: `${graphColumnWidth.value}px minmax(0,1fr) 130px 120px 76px`,
}))
</script>

<template>
  <!-- Takes the space the diff panel leaves; a long history scrolls inside. Natural height on narrow screens. -->
  <section aria-label="Commit graph" class="flex min-h-[220px] flex-[1_1_0px] flex-col max-[860px]:flex-none">
    <div class="flex flex-none items-center gap-3 border-b border-gm-line px-4 py-2.5">
      <h2 class="m-0 text-[13px] font-semibold">History</h2>
      <span v-if="!message" class="text-[12px] text-gm-muted">
        {{ hasMore ? 'Showing the latest ' : '' }}{{ pluralize(commits.length, 'commit', 'commits') }} · all branches
      </span>
    </div>

    <!-- The scroll padding keeps a row the keys move up to clear of the column headings, which stay put over the rows. -->
    <div ref="scroller" class="min-h-0 flex-auto scroll-pt-[30px] overflow-auto max-[860px]:max-h-[440px]">
      <div class="min-w-[760px]">
        <div
          :class="columns"
          :style="columnTemplate"
          class="sticky top-0 z-[1] h-[30px] border-b border-gm-line bg-gm-main text-[11px] font-semibold tracking-[0.06em] text-gm-faint uppercase"
        >
          <span>Graph</span><span>Description</span><span>Author</span><span>Date</span><span>Commit</span>
        </div>

        <p v-if="message" class="m-0 px-4 py-3 text-[12px] text-gm-muted">{{ message }}</p>

        <!--
          A listbox, so that a screen reader leaves the arrow keys to the list and says each commit's place
          in it. Its rows are options, not buttons: only the selected one is a Tab stop.
        -->
        <div v-if="commits.length > 0" role="listbox" aria-label="Commits" @keydown="onKeydown">
          <div
            v-for="(commit, index) in commits"
            :key="commit.hash"
            role="option"
            data-list-row
            :tabindex="tabindexOf(index)"
            :aria-selected="index === selectedIndex"
            :class="[columns, index === selectedIndex ? 'bg-gm-selected' : 'bg-transparent']"
            :style="columnTemplate"
            class="gm-row-hover h-8 cursor-pointer text-gm-text select-none"
            @click="$emit('select', index)"
          >
            <CommitGraphCell :row="commit.graph" :selected="index === selectedIndex" :width="graphColumnWidth" />
            <span data-testid="commit-description" class="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <RefBadge v-for="ref in commit.refs" :key="ref" :name="ref" :current-branch="currentBranch" :remote-branch-names="remoteBranchNames" />
              <span class="min-w-[8ch] shrink-[1000] truncate">{{ commit.message }}</span>
            </span>
            <span class="truncate text-[12px] text-gm-muted">{{ commit.author }}</span>
            <span class="text-[12px] whitespace-nowrap text-gm-muted">{{ commitDateLabel(commit.date, now) }}</span>
            <span class="font-mono text-[12px] text-gm-subtle">{{ shortHash(commit.hash) }}</span>
          </div>
        </div>

        <div v-if="hasMore && !message" class="px-4 py-3">
          <button
            type="button"
            data-testid="show-more-history"
            class="inline-flex h-8 cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-raised px-3 text-[12px] text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-muted"
            :disabled="loadingMore"
            @click="$emit('showMore')"
          >
            {{ loadingMore ? 'Loading more commits…' : 'Show more commits' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
