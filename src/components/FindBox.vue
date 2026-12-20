<script setup lang="ts">
import { useTemplateRef } from 'vue'
import GmIcon from './GmIcon.vue'

const props = defineProps<{
  /** What is typed, which the list's owner keeps. */
  text: string
  /** The box's name, also its placeholder: "Find a branch". */
  label: string
  /** The keys that open the box, shown while it is empty: "Ctrl B". */
  hint: string
  /** What to say when nothing matches; empty when something does, or nothing is looked for. */
  noMatch: string
}>()

const emit = defineEmits<{
  find: [text: string]
  /** Enter: act on the first match. */
  enter: []
  /** Down: go to the matches. */
  down: []
  /** Esc with nothing typed: the box is done with. */
  close: []
}>()

const input = useTemplateRef<HTMLInputElement>('input')

/** Puts the keyboard in the box, with what is typed there selected, so that typing starts over. */
function focus(): void {
  input.value?.focus()
  input.value?.select()
}
defineExpose({ focus })

function onKeydown(event: KeyboardEvent): void {
  // A key that only ends the composing of a character (in Japanese, say) isn't meant for the list.
  if (event.isComposing) return
  if (event.key === 'Enter') emit('enter')
  else if (event.key === 'ArrowDown') emit('down')
  else if (event.key === 'Escape') onEscape(event)
  else return
  event.preventDefault()
}

/** Esc clears the text; with none, closes the box. The list around it, which clears on Esc too, doesn't hear it. */
function onEscape(event: KeyboardEvent): void {
  event.stopPropagation()
  if (props.text !== '') emit('find', '')
  else emit('close')
}

/** The button goes with the text, and would take the focus with it: the focus stays in the box. */
function clear(event?: Event): void {
  event?.stopPropagation()
  emit('find', '')
  focus()
}
</script>

<template>
  <!-- `contents`: the row and the status line lie in the list's column as if they were its own. -->
  <div class="contents">
    <div
      class="mx-2 mb-2 flex h-7 flex-none items-center gap-2 rounded-md border border-gm-line-input bg-gm-code px-2 text-gm-faint focus-within:border-gm-accent"
    >
      <GmIcon name="find" :size="14" class="flex-none" />
      <input
        ref="input"
        :value="text"
        type="text"
        :aria-label="label"
        :placeholder="label"
        spellcheck="false"
        autocomplete="off"
        class="h-full min-w-0 flex-auto border-0 bg-transparent p-0 text-[12.5px] text-gm-text outline-none placeholder:text-gm-faint"
        @input="$emit('find', ($event.target as HTMLInputElement).value)"
        @keydown="onKeydown"
      />
      <button
        v-if="text"
        type="button"
        aria-label="Clear the text"
        title="Clear"
        class="-mr-1 inline-flex size-5 flex-none cursor-pointer items-center justify-center rounded border-0 bg-transparent text-gm-muted hover:bg-gm-hover hover:text-gm-text"
        @click="clear()"
        @keydown.esc="clear"
      >
        <GmIcon name="remove" :size="12" />
      </button>
      <kbd v-else aria-hidden="true" class="flex-none font-sans text-[11px]">{{ hint }}</kbd>
    </div>

    <!-- What else narrows the list, under the box and over what is said of the two together. -->
    <slot />

    <!-- Always in the page while the box is, so that a screen reader hears it change. -->
    <p role="status" data-testid="find-result" class="m-0 flex-none px-4 text-[12px] text-gm-muted [overflow-wrap:anywhere]" :class="noMatch && 'pb-2'">
      {{ noMatch }}
    </p>
  </div>
</template>
