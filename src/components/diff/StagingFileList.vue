<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { StagingGroup } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { useRowWindow } from '@/composables/useRowWindow'
import { canDiscard as canDiscardChange } from '@/lib/discard'
import { type StagingRow, canMove, groupCount, pathsToStageAll, pathsToUnstageAll } from '@/lib/staging'
import { hasSecondLine } from '@/lib/workingTree'
import GmIcon from '../GmIcon.vue'
import ChangedFileLabel from './ChangedFileLabel.vue'

// The uncommitted changes, in two groups: Staged (what the next commit takes) and Not staged. Two listboxes, but
// one list for the keys and one selection, as Local and Remote are among the branches: a row's index is its place
// in `rows`, the staged rows first. A file partly staged is a row in each.

const props = withDefaults(
  defineProps<{
    rows: StagingRow[]
    loading: boolean
    selectedIndex: number
    /** An operation is running: nothing can be staged, unstaged, stashed or discarded until it ends. */
    busy: boolean
    /** The host offers staging: without it the groups are only shown, with no buttons and no Enter. */
    canStage: boolean
    /** The host offers discarding uncommitted changes. */
    canDiscard?: boolean
    /** The host offers stashing uncommitted changes. */
    canStash?: boolean
  }>(),
  { canDiscard: false, canStash: false },
)

const emit = defineEmits<{
  /** A file was clicked: show its diff now. */
  select: [index: number]
  /** The arrow keys moved to a file: select it at once, and show its diff when the keys stop. */
  move: [index: number]
  /** A row's button, or Enter or Space on the row: the file goes to the other group. */
  toggle: [index: number]
  /** A row's Discard button: asks to discard all uncommitted changes to that file. */
  discard: [index: number]
  stageAll: []
  unstageAll: []
  discardAll: []
  stash: []
}>()

const { onKeydown, scroller, tabindexOf } = useListKeys({
  count: () => props.rows.length,
  selected: () => props.selectedIndex,
  move: (index) => emit('move', index),
  press: toggle,
})

/**
 * A file moved to the other group is drawn again in that group's listbox, and the focus on its row goes with the
 * row it was on. Where the focus was in the list, it follows the selection while the groups are read again (the
 * rows and the selection may arrive apart), so that the keys can go on from the row selected; until the user
 * acts again, or the focus leaves the list.
 */
let refocus = false

function toggle(index: number): void {
  if (!props.canStage) return
  refocus = scroller.value?.contains(document.activeElement) ?? false
  emit('toggle', index)
}

function userActs(): void {
  refocus = false
}

function onListKeydown(event: KeyboardEvent): void {
  userActs()
  onKeydown(event)
}

function onFocusout(event: FocusEvent): void {
  // A row the focus was on that is drawn again elsewhere takes the focus with it: no relatedTarget, and not leaving.
  if (event.relatedTarget instanceof Node && !scroller.value?.contains(event.relatedTarget)) userActs()
}

watch(
  [() => props.rows, () => props.selectedIndex],
  () => {
    if (refocus) scroller.value?.querySelector<HTMLElement>(`[data-list-row="${props.selectedIndex}"]`)?.focus({ preventScroll: true })
  },
  { flush: 'post' },
)

/** One height for every row, the commit's file list's: change both together, and compare the pane's picture. */
const ROW = { height: 42, gap: 2 }

const stagedCount = computed(() => groupCount(props.rows, 'staged'))
const unstagedCount = computed(() => props.rows.length - stagedCount.value)

const stagedList = ref<HTMLElement | null>(null)
const unstagedList = ref<HTMLElement | null>(null)

/** Within a group, which of its rows is selected; -1 when the selection is in the other. */
function selectedIn(first: number, count: number): number {
  const local = props.selectedIndex - first
  return local >= 0 && local < count ? local : -1
}

// Each group draws only the rows in sight, as a commit's files do: a reformatted tree may change thousands.
const stagedWindow = useRowWindow({
  count: () => stagedCount.value,
  selected: () => selectedIn(0, stagedCount.value),
  row: ROW,
  scroller,
  list: stagedList,
})
const unstagedWindow = useRowWindow({
  count: () => unstagedCount.value,
  selected: () => selectedIn(stagedCount.value, unstagedCount.value),
  row: ROW,
  scroller,
  list: unstagedList,
  // Not staged is under Staged, and moves down the scroller as Staged grows.
  above: () => stagedCount.value,
})

function onScroll(): void {
  stagedWindow.onScroll()
  unstagedWindow.onScroll()
}

interface Group {
  id: StagingGroup
  heading: string
  label: string
  empty: string
  first: number
  count: number
  drawn: { index: number; local: number; row: StagingRow }[]
  height: number
  /** Stage all or Unstage all, offered only when it has something to move. */
  all: { label: string; shown: boolean; emit: () => void }
  toggle: { title: string; icon: 'plus' | 'minus' }
}

const groups = computed<Group[]>(() => [
  {
    id: 'staged',
    heading: 'Staged',
    label: 'Staged files',
    empty: 'Nothing staged yet',
    first: 0,
    count: stagedCount.value,
    drawn: drawnRows(stagedWindow.rows.value, 0),
    height: stagedWindow.height.value,
    all: { label: 'Unstage all', shown: pathsToUnstageAll(props.rows).length > 0, emit: () => emit('unstageAll') },
    toggle: { title: 'Unstage', icon: 'minus' },
  },
  {
    id: 'unstaged',
    heading: 'Not staged',
    label: 'Files not staged',
    empty: 'Nothing else changed',
    first: stagedCount.value,
    count: unstagedCount.value,
    drawn: drawnRows(unstagedWindow.rows.value, stagedCount.value),
    height: unstagedWindow.height.value,
    all: { label: 'Stage all', shown: pathsToStageAll(props.rows).length > 0, emit: () => emit('stageAll') },
    toggle: { title: 'Stage', icon: 'plus' },
  },
])

function drawnRows(locals: number[], first: number) {
  return locals.map((local) => ({ index: first + local, local, row: props.rows[first + local]! }))
}

function bindList(group: StagingGroup, element: unknown): void {
  const target = group === 'staged' ? stagedList : unstagedList
  target.value = element as HTMLElement | null
}

const hasDiscardable = computed(() => props.rows.some((row) => canDiscardChange(row)))

const allButton =
  'ml-auto inline-flex h-6 flex-none cursor-pointer items-center rounded-md border border-gm-line-strong bg-gm-raised px-2 text-[11px] text-gm-soft hover:bg-gm-hover hover:text-gm-text disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-gm-raised'

const actionBarButton =
  'inline-flex h-6 flex-none cursor-pointer items-center gap-1 rounded-md border border-gm-line-strong bg-gm-raised px-2 text-[11px] text-gm-soft hover:bg-gm-hover hover:text-gm-text disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-gm-raised'

const rowIconButton =
  'size-6 flex-none cursor-pointer items-center justify-center self-center rounded-md border border-gm-line-strong bg-gm-raised text-gm-soft group-hover:flex hover:bg-gm-hover hover:text-gm-text disabled:cursor-default disabled:text-gm-disabled'
</script>

<template>
  <div
    ref="scroller"
    class="relative box-border h-full max-w-full min-w-0 flex-[1_1_220px] overflow-auto border-r border-gm-line p-2 max-[860px]:max-h-[440px]"
    @scroll="onScroll"
  >
    <p v-if="loading" class="m-0 px-2 py-1 text-[12px] text-gm-muted">Loading files…</p>
    <div v-else @keydown="onListKeydown" @pointerdown="userActs" @focusout="onFocusout">
      <div
        v-if="(canStash && rows.length > 0) || (canDiscard && hasDiscardable)"
        class="mb-2 flex flex-wrap items-center gap-1.5 border-b border-gm-line px-2 pb-2"
      >
        <button
          v-if="canStash && rows.length > 0"
          type="button"
          data-testid="stash-button"
          :class="actionBarButton"
          :disabled="busy"
          @click="emit('stash')"
        >
          <GmIcon name="stash" :size="12" />
          Stash…
        </button>
        <button
          v-if="canDiscard && hasDiscardable"
          type="button"
          data-testid="discard-all"
          :class="actionBarButton"
          class="hover:text-gm-warn"
          :disabled="busy"
          @click="emit('discardAll')"
        >
          <GmIcon name="undo" :size="12" />
          Discard all
        </button>
      </div>
      <p v-if="canStage" id="staging-keys" class="sr-only">Enter or Space moves the selected file to the other group.</p>
      <template v-for="group in groups" :key="group.id">
        <div class="flex min-h-7 items-center gap-2 px-2 pb-1.5" :class="group.id === 'unstaged' && 'mt-3'">
          <h3 class="m-0 text-[11px] font-semibold tracking-[0.06em] whitespace-nowrap text-gm-faint uppercase">
            {{ group.heading }} <span aria-hidden="true">·</span> {{ group.count }}
          </h3>
          <button v-if="group.all.shown && canStage" type="button" :class="allButton" :disabled="busy" @click="group.all.emit">
            {{ group.all.label }}
          </button>
        </div>
        <p v-if="group.count === 0" class="m-0 px-2 pb-1 text-[12px] text-gm-faint">{{ group.empty }}</p>
        <!-- Each drawn row is at its own place in a list as tall as the group's rows, and says where it is in the group. -->
        <div
          v-else
          :ref="(element) => bindList(group.id, element)"
          role="listbox"
          :aria-label="group.label"
          :aria-describedby="canStage ? 'staging-keys' : undefined"
          class="relative"
          :style="{ height: `${group.height}px` }"
        >
          <div
            v-for="{ index, local, row } in group.drawn"
            :key="row.path"
            role="option"
            :data-list-row="index"
            :aria-setsize="group.count"
            :aria-posinset="local + 1"
            :tabindex="tabindexOf(index)"
            :aria-selected="index === selectedIndex"
            class="gm-row-hover group absolute inset-x-0 flex cursor-pointer gap-2 rounded-md px-2 py-1.5 text-gm-text select-none"
            :class="[index === selectedIndex ? 'bg-gm-selected' : 'bg-transparent', hasSecondLine(row) ? 'items-start' : 'items-center']"
            :style="{ top: `${local * (ROW.height + ROW.gap)}px`, height: `${ROW.height}px` }"
            @click="emit('select', index)"
          >
            <ChangedFileLabel :file="row" />
            <!-- For the mouse: an option holds nothing that takes the focus, and the keys have Enter and Space. Only the
                 selected row and the one under the pointer have them, so the others keep their width for names. -->
            <button
              v-if="canDiscard && canDiscardChange(row)"
              type="button"
              tabindex="-1"
              aria-hidden="true"
              data-testid="discard-file"
              title="Discard changes"
              :disabled="busy"
              :class="[rowIconButton, 'ml-auto hover:text-gm-warn', index === selectedIndex ? 'flex' : 'hidden']"
              @click.stop="emit('discard', index)"
            >
              <GmIcon name="undo" :size="13" />
            </button>
            <button
              v-if="canStage && canMove(row)"
              type="button"
              tabindex="-1"
              aria-hidden="true"
              data-testid="stage-toggle"
              :title="group.toggle.title"
              :disabled="busy"
              :class="[
                rowIconButton,
                !(canDiscard && canDiscardChange(row)) && 'ml-auto',
                index === selectedIndex ? 'flex' : 'hidden',
              ]"
              @click.stop="toggle(index)"
            >
              <GmIcon :name="group.toggle.icon" :size="14" />
            </button>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
