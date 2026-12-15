<script setup lang="ts">
import { computed, nextTick, onBeforeUpdate, onMounted, onUpdated, ref, useTemplateRef, watch } from 'vue'
import type { Repository } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { isFinding } from '@/lib/find'
import type { RepositoryOrder, RepositoryView } from '@/lib/repositoryList'
import GmIcon from './GmIcon.vue'
import RepositoryListMenu from './RepositoryListMenu.vue'
import RepositoryRow from './RepositoryRow.vue'

const props = withDefaults(
  defineProps<{
    /** Those to show, in order: the pinned ones first, or what `findText` finds. */
    repositories: Repository[]
    selectedId: string | undefined
    /** False hides Clone (a host that can't clone). */
    canClone?: boolean
    view?: RepositoryView
    order?: RepositoryOrder
    /** The ids of the pinned ones. */
    pinned?: readonly string[]
    /** What is typed in the box. */
    findText?: string
  }>(),
  { canClone: true, view: 'compact', order: 'name', pinned: () => [], findText: '' },
)

const emit = defineEmits<{
  /** A repository was clicked, or pressed with Enter or Space: open it now. */
  select: [id: string]
  /** The arrow keys moved to a repository: open it when they stop, if it can be opened. */
  move: [id: string]
  add: []
  clone: []
  remove: [id: string]
  view: [view: RepositoryView]
  order: [order: RepositoryOrder]
  togglePin: [id: string]
  find: [text: string]
}>()

/**
 * The rows are one Tab stop, and the arrow keys move through them. The keys can rest on a repository
 * without opening it (one whose folder has gone), so the Tab stop follows the focus: Tab from that row
 * still reaches its Remove button.
 */
const { onKeydown, scroller, tabindexOf, onFocusin, onFocusout } = useListKeys({
  count: () => props.repositories.length,
  selected: () => props.repositories.findIndex((repo) => repo.id === props.selectedId),
  move: (index) => emit('move', props.repositories[index]!.id),
})

/** A repository's row, as it is drawn now. */
function rowOf(id: string | undefined): Element | undefined {
  return scroller.value?.querySelectorAll('[data-list-row]')[props.repositories.findIndex((repo) => repo.id === id)]
}

/** Brings a repository's row into sight, once it is drawn; a list in which it is in sight already doesn't move. */
async function show(id: string | undefined): Promise<void> {
  await nextTick()
  rowOf(id)?.scrollIntoView?.({ block: 'nearest' })
}

const finding = computed(() => isFinding(props.findText))
const noMatch = computed(() => (finding.value && props.repositories.length === 0 ? `No repositories match “${props.findText.trim()}”` : ''))
const findBox = useTemplateRef<HTMLInputElement>('findBox')
const clearButton = useTemplateRef<HTMLButtonElement>('clearButton')

/** Puts the keyboard in the box, with what is typed there selected, so that typing starts over. */
function focusFind(): void {
  findBox.value?.focus()
  findBox.value?.select()
}
defineExpose({ focusFind })

/**
 * The pane's height while something is being found: the one it had before, so that Branches doesn't move up and down as
 * the rows come and go. A flex basis, which still gives way where there is less room, and to a size the user dragged.
 */
const heldHeight = ref<string>()
const pane = useTemplateRef<HTMLElement>('pane')
watch(finding, (now) => {
  heldHeight.value = now ? `${pane.value!.offsetHeight}px` : undefined
})

// What is found starts at its first match, the one Enter opens; with the text gone, the open repository is shown again.
watch(
  () => props.findText,
  async () => {
    if (!finding.value) return show(props.selectedId)
    await nextTick()
    if (scroller.value) scroller.value.scrollTop = 0
  },
)

async function focusRow(id: string | undefined): Promise<void> {
  await show(id)
  rowOf(id)?.querySelector('button')?.focus({ preventScroll: true })
}

/** Enter in the box: opens the first match, and shows it among all the others again. */
function openFirstMatch(): void {
  const [first] = props.repositories
  if (!finding.value || !first) return
  emit('select', first.id)
  emit('find', '')
  void focusRow(first.id)
}

/** Down in the box: to the first match, as if the keys had moved there. With nothing typed, to the open repository. */
function goToMatches(): void {
  const [first] = props.repositories
  if (finding.value && first && first.id !== props.selectedId) emit('move', first.id)
  void focusRow(finding.value ? first?.id : props.selectedId)
}

function onFindKeydown(event: KeyboardEvent): void {
  // A key that only ends the composing of a character (in Japanese, say) isn't meant for the list.
  if (event.isComposing) return
  if (event.key === 'Enter') openFirstMatch()
  else if (event.key === 'ArrowDown') goToMatches()
  else return
  event.preventDefault()
}

/** Esc anywhere in the pane clears the text; with none, it takes the keyboard from the box to the open repository. */
function onEscape(event: KeyboardEvent): void {
  if (event.isComposing) return
  // The button goes with the text, and would take the focus with it.
  if (event.target === clearButton.value) return clearFind()
  if (props.findText !== '') emit('find', '')
  else if (event.target === findBox.value) void focusRow(props.selectedId)
}

function clearFind(): void {
  emit('find', '')
  focusFind()
}

// Not for a refresh, which can move rows (a commit made elsewhere): the user may have scrolled away on purpose.
onMounted(() => show(props.selectedId))
watch(() => [props.selectedId, props.view, props.order], () => show(props.selectedId))

function togglePin(id: string): void {
  emit('togglePin', id)
  void show(id)
}

// A row that moves to another place takes the focus off the button that had it: the focus goes back to it. Losing it
// can update the list again before `onUpdated` runs, so the button is forgotten only there, not when nothing has the focus.
let focusedBefore: HTMLElement | null = null
onBeforeUpdate(() => {
  const focused = document.activeElement
  if (focused instanceof HTMLElement && scroller.value?.contains(focused)) focusedBefore = focused
})
onUpdated(() => {
  // Only a focus that went nowhere: one that has gone to something else, such as a dialog, is wanted there.
  if (focusedBefore?.isConnected && document.activeElement === document.body) focusedBefore.focus({ preventScroll: true })
  focusedBefore = null
})

/** A thin line above the first repository that isn't pinned, when others are. It belongs to the row: a grid holds only rows. */
function startsUnpinned(index: number): boolean {
  const isPinned = (at: number) => props.pinned.includes(props.repositories[at]!.id)
  return !finding.value && index > 0 && isPinned(index - 1) && !isPinned(index)
}
const LINE_ABOVE =
  "mt-3 before:absolute before:inset-x-2.5 before:-top-[6px] before:h-px before:bg-gm-line-strong before:content-['']"

const headerButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover'
</script>

<template>
  <section
    ref="pane"
    class="flex max-h-[46%] min-h-0 flex-[0_1_auto] flex-col pt-3 min-[860px]:min-h-[156px]"
    :style="{ flexBasis: heldHeight }"
    @keydown.esc="onEscape"
  >
    <!-- Only the rows scroll: the heading and its buttons stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">Repositories</h2>
      <div class="flex items-center gap-0.5">
        <RepositoryListMenu :view="view" :order="order" @view="$emit('view', $event)" @order="$emit('order', $event)" />
        <button
          v-if="canClone"
          type="button"
          aria-label="Clone repository"
          title="Clone a repository"
          :class="headerButton"
          @click="$emit('clone')"
        >
          <GmIcon name="clone" />
        </button>
        <button type="button" aria-label="Add repository" title="Add a repository, or a folder of them" :class="headerButton" @click="$emit('add')">
          <GmIcon name="plus" />
        </button>
      </div>
    </div>

    <div
      class="mx-2 mb-2 flex h-7 flex-none items-center gap-2 rounded-md border border-gm-line-input bg-gm-code px-2 text-gm-faint focus-within:border-gm-accent"
    >
      <GmIcon name="find" :size="14" class="flex-none" />
      <input
        ref="findBox"
        :value="findText"
        type="text"
        aria-label="Find a repository"
        aria-keyshortcuts="Control+K"
        placeholder="Find a repository"
        spellcheck="false"
        autocomplete="off"
        class="h-full min-w-0 flex-auto border-0 bg-transparent p-0 text-[12.5px] text-gm-text outline-none placeholder:text-gm-faint"
        @input="$emit('find', ($event.target as HTMLInputElement).value)"
        @keydown="onFindKeydown"
      />
      <button
        v-if="findText"
        ref="clearButton"
        type="button"
        aria-label="Clear the text"
        title="Clear"
        class="-mr-1 inline-flex size-5 flex-none cursor-pointer items-center justify-center rounded border-0 bg-transparent text-gm-muted hover:bg-gm-hover hover:text-gm-text"
        @click="clearFind"
      >
        <GmIcon name="remove" :size="12" />
      </button>
      <kbd v-else aria-hidden="true" class="flex-none font-sans text-[11px]">Ctrl K</kbd>
    </div>

    <!-- Always in the page, so that a screen reader hears it change. -->
    <p role="status" data-testid="find-result" class="m-0 flex-none px-4 text-[12px] text-gm-muted [overflow-wrap:anywhere]" :class="noMatch && 'pb-2'">{{ noMatch }}</p>

    <div ref="scroller" class="min-h-0 flex-auto overflow-auto px-2 pb-2">
      <!--
        A grid, not a listbox: a row has a button of its own beside the one that selects it, and an option
        can't hold one. Each button is a cell. The arrow keys move between rows and along a row.
      -->
      <div
        v-if="repositories.length > 0"
        role="grid"
        aria-label="Repositories"
        class="flex flex-col"
        :class="view === 'compact' ? 'gap-px' : 'gap-0.5'"
        @keydown="onKeydown"
        @focusin="onFocusin"
        @focusout="onFocusout"
      >
        <RepositoryRow
          v-for="(repo, index) in repositories"
          :key="repo.id"
          :repository="repo"
          :selected="repo.id === selectedId"
          :pinned="pinned.includes(repo.id)"
          :view="view"
          :class="startsUnpinned(index) && LINE_ABOVE"
          :tabindex="tabindexOf(index)"
          @select="$emit('select', repo.id)"
          @toggle-pin="togglePin(repo.id)"
          @remove="$emit('remove', repo.id)"
        />
      </div>
    </div>
  </section>
</template>
