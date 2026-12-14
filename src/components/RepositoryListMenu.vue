<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import type { RepositoryOrder, RepositoryView } from '@/lib/repositoryList'
import GmIcon from './GmIcon.vue'

const props = defineProps<{ order: RepositoryOrder; view: RepositoryView }>()
const emit = defineEmits<{ order: [order: RepositoryOrder]; view: [view: RepositoryView] }>()

interface Choice {
  label: string
  chosen: boolean
  choose: () => void
}

const groups = computed<{ label: string; choices: Choice[] }[]>(() => [
  {
    label: 'Sort by',
    choices: [orderChoice('Name', 'name'), orderChoice('Recently opened', 'recent')],
  },
  {
    label: 'View',
    choices: [viewChoice('Compact', 'compact'), viewChoice('Detailed', 'detailed')],
  },
])

function orderChoice(label: string, order: RepositoryOrder): Choice {
  return { label, chosen: props.order === order, choose: () => emit('order', order) }
}

function viewChoice(label: string, view: RepositoryView): Choice {
  return { label, chosen: props.view === view, choose: () => emit('view', view) }
}

const MENU_WIDTH = 190
/** Between the menu and the button above it, and the least between it and the window's edge. */
const GAP = 4

const root = useTemplateRef<HTMLElement>('root')
const button = useTemplateRef<HTMLButtonElement>('button')
/** Where the open menu is in the window; null while it is closed. Fixed, so that the sidebar doesn't cut it off. */
const place = ref<{ top: string; left: string } | null>(null)

async function open(focusLast = false): Promise<void> {
  const { bottom, right } = button.value!.getBoundingClientRect()
  place.value = { top: `${bottom + GAP}px`, left: `${Math.max(GAP, right - MENU_WIDTH)}px` }
  document.addEventListener('pointerdown', onPointerDown)
  // The button moves away from under the menu: the narrow layout's page scrolls (a pane's scrolling doesn't come here).
  window.addEventListener('resize', close)
  window.addEventListener('scroll', close)
  await nextTick()
  items().at(focusLast ? -1 : 0)?.focus()
}

function close(): void {
  place.value = null
  document.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('resize', close)
  window.removeEventListener('scroll', close)
}

function closeToButton(): void {
  close()
  button.value?.focus()
}

function closeFromOutside(target: Node): void {
  if (!root.value?.contains(target)) close()
}

const onPointerDown = (event: Event) => closeFromOutside(event.target as Node)

/** The keyboard went elsewhere (Ctrl+K): the menu is done with. */
function closeOnLeaving(event: FocusEvent): void {
  if (event.relatedTarget instanceof Node) closeFromOutside(event.relatedTarget)
}

function choose(choice: Choice): void {
  closeToButton()
  choice.choose()
}

const items = () => Array.from(root.value!.querySelectorAll<HTMLElement>('[role="menuitemradio"]'))

/** The keys of a menu button: Down opens at the first choice, Up at the last. Enter and Space click it. */
function onButtonKeydown(event: KeyboardEvent): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  void open(event.key === 'ArrowUp')
}

function onMenuKeydown(event: KeyboardEvent): void {
  const choices = items()
  const at = choices.indexOf(event.target as HTMLElement)
  const targets: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }
  const target = targets[event.key]
  if (target !== undefined) choices.at(target % choices.length)!.focus()
  else if (event.key === 'Escape') closeToButton()
  // Tab leaves the menu, and goes on from its button.
  else if (event.key === 'Tab') return closeToButton()
  else return
  event.preventDefault()
  event.stopPropagation()
}

onBeforeUnmount(close)
</script>

<template>
  <div ref="root" class="flex" @focusout="closeOnLeaving">
    <button
      ref="button"
      type="button"
      aria-label="List options"
      title="List options"
      aria-haspopup="menu"
      :aria-expanded="place !== null"
      class="inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 text-gm-soft hover:bg-gm-hover"
      :class="place ? 'bg-gm-hover' : 'bg-transparent'"
      @click="place ? close() : open()"
      @keydown="onButtonKeydown"
    >
      <GmIcon name="list-options" />
    </button>
    <!-- Pressing a heading or the edge would take the focus off the choices, and the menu's keys with it. -->
    <div
      v-if="place"
      role="menu"
      aria-label="List options"
      class="fixed z-20 rounded-lg border border-gm-line-strong bg-gm-raised p-1.5 text-[13px] text-gm-text shadow-2xl"
      :style="{ ...place, width: `${MENU_WIDTH}px` }"
      @mousedown.prevent
      @keydown="onMenuKeydown"
    >
      <div v-for="group in groups" :key="group.label" role="group" :aria-label="group.label">
        <div aria-hidden="true" class="px-2 pt-1.5 pb-1 text-[11px] font-semibold text-gm-faint">{{ group.label }}</div>
        <button
          v-for="choice in group.choices"
          :key="choice.label"
          type="button"
          role="menuitemradio"
          tabindex="-1"
          :aria-checked="choice.chosen"
          class="flex h-7 w-full cursor-pointer items-center gap-2 rounded-[5px] border-0 bg-transparent px-2 text-left text-gm-text outline-none hover:bg-gm-hover focus:bg-gm-hover"
          @click="choose(choice)"
        >
          <span class="flex w-3.5 flex-none text-gm-accent"><GmIcon v-if="choice.chosen" name="check" :size="14" /></span>
          {{ choice.label }}
        </button>
      </div>
    </div>
  </div>
</template>
