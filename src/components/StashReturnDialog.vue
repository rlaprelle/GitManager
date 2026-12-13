<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { StashReturnState } from '@/composables/stashReturnFlow'
import { conflictsNote, placeNotes } from '@/lib/merge'
import { stashRefName } from '@/lib/stash'
import GmIcon from './GmIcon.vue'
import SavedResolutionNote from './SavedResolutionNote.vue'

const props = defineProps<{
  /** The stash being asked about; null when the dialog is closed. */
  state: StashReturnState | null
  /** It is being brought back, or its conflicts read. */
  running: boolean
}>()

const emit = defineEmits<{ start: []; close: [] }>()

const action = computed(() => (props.state?.pop ? 'Pop' : 'Apply'))
const title = computed(() => (props.state ? `${action.value} ${stashRefName(props.state.stash.index)}?` : ''))
const conflicts = computed(() => props.state?.preview.conflicts ?? [])
const places = computed(() => placeNotes(props.state?.preview.unsurePlaces ?? []))
const startLabel = computed(() => {
  if (props.running) return conflicts.value.length > 0 ? 'Opening…' : props.state?.pop ? 'Popping…' : 'Applying…'
  return conflicts.value.length > 0 ? 'Resolve conflicts…' : `${action.value} stash`
})

const dialog = ref<HTMLDialogElement | null>(null)

// A native modal dialog, as MergeDialog: focus stays inside, and Esc (its cancel event) closes it.
function sync(open: boolean): void {
  const element = dialog.value
  if (!element || element.open === open) return
  if (open) element.showModal()
  else element.close()
}

watch(() => props.state !== null, sync)
onMounted(() => sync(props.state !== null))

function onEscape(event: Event): void {
  event.preventDefault()
  emit('close')
}

// Chromium closes a modal dialog on the third Esc in a row even when cancel was prevented.
function onClosed(): void {
  const element = dialog.value
  if (props.state !== null && element && !element.open) element.showModal()
}
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="stash-return-title"
    class="m-auto w-[min(480px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
    @cancel="onEscape"
    @close="onClosed"
  >
    <form class="flex flex-col" @submit.prevent="emit('start')">
      <div class="flex flex-col gap-4 p-5">
        <div class="flex items-center gap-3">
          <span class="flex size-8 flex-none items-center justify-center rounded-lg bg-gm-selected text-gm-accent">
            <GmIcon name="stash" :size="18" />
          </span>
          <h2 id="stash-return-title" class="m-0 min-w-0 text-[15px] font-semibold">{{ title }}</h2>
        </div>

        <template v-if="state">
          <p class="m-0 leading-[1.5] text-gm-soft [overflow-wrap:anywhere]">{{ state.stash.message }}</p>

          <SavedResolutionNote v-if="state.waiting && conflicts.length > 0" :saved="state.waiting" />

          <p v-if="conflicts.length > 0" class="m-0 leading-[1.5] text-gm-conflict [overflow-wrap:anywhere]" data-testid="stash-conflicts">
            {{ conflictsNote(conflicts) }}
          </p>
          <!-- It can come back, but maybe not where the user would look for it. -->
          <div
            v-if="places.length > 0"
            class="flex flex-col gap-1.5 rounded-lg bg-gm-warn-bg px-3 py-2 leading-[1.5] text-gm-warn [overflow-wrap:anywhere]"
            data-testid="stash-places"
          >
            <p v-for="note in places" :key="note" class="m-0">{{ note }}</p>
          </div>

          <p class="m-0 text-[12px] leading-[1.5] text-gm-muted" data-testid="stash-outcome">
            The changes come back uncommitted, and the stash is {{ state.pop ? 'then removed' : 'kept' }}.
          </p>

          <p
            v-if="state.problem"
            class="m-0 rounded-lg bg-gm-warn-bg px-3 py-2 leading-[1.5] text-gm-warn [overflow-wrap:anywhere] first-letter:uppercase"
            role="alert"
          >
            {{ state.problem }}
          </p>
        </template>
      </div>

      <div class="flex justify-end gap-2 border-t border-gm-line px-5 py-3">
        <button
          type="button"
          autofocus
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled"
          :disabled="running"
          @click="emit('close')"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-60"
          :disabled="running"
        >
          {{ startLabel }}
        </button>
      </div>
    </form>
  </dialog>
</template>
