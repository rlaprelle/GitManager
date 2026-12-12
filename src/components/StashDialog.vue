<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import type { StashRequest } from '@/types/git'
import GmIcon from './GmIcon.vue'

const props = defineProps<{
  open: boolean
  stashing: boolean
  error: string | null
  /** Whether the repository currently has any untracked files/folders. */
  hasUntracked: boolean
}>()

const emit = defineEmits<{
  stash: [request: StashRequest]
  close: []
}>()

const dialog = ref<HTMLDialogElement | null>(null)
const message = ref('')
const includeUntracked = ref(true)

function sync(open: boolean): void {
  const element = dialog.value
  if (!element || element.open === open) return
  if (open) {
    message.value = ''
    includeUntracked.value = true
    element.showModal()
  } else {
    element.close()
  }
}

watch(() => props.open, sync)
onMounted(() => sync(props.open))

function onEscape(event: Event): void {
  event.preventDefault()
  emit('close')
}

// Chromium closes a modal dialog on the third Esc in a row even when cancel was prevented.
function onClosed(): void {
  const element = dialog.value
  if (props.open && element && !element.open) element.showModal()
}

function submit(): void {
  if (props.stashing) return
  emit('stash', { message: message.value, includeUntracked: includeUntracked.value })
}
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="stash-dialog-title"
    class="m-auto w-[min(440px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
    @cancel="onEscape"
    @close="onClosed"
  >
    <form class="flex flex-col" @submit.prevent="submit">
      <div class="flex flex-col gap-4 p-5">
        <div class="flex items-center gap-3">
          <span class="flex size-8 flex-none items-center justify-center rounded-lg bg-gm-selected text-gm-accent">
            <GmIcon name="stash" :size="18" />
          </span>
          <h2 id="stash-dialog-title" class="m-0 text-[15px] font-semibold">Stash uncommitted changes</h2>
        </div>

        <label class="flex flex-col gap-1.5 text-[12px] text-gm-muted">
          Message (optional)
          <input
            v-model="message"
            type="text"
            aria-label="Stash message"
            placeholder="Leave blank for git’s default message"
            autocomplete="off"
            :disabled="stashing"
            class="box-border h-9 min-w-0 rounded-lg border border-gm-line-input bg-gm-code px-3 text-[13px] text-gm-text placeholder:text-gm-faint disabled:text-gm-muted"
          />
        </label>

        <label class="flex cursor-pointer items-center gap-2 text-[12px] text-gm-soft">
          <input
            v-model="includeUntracked"
            type="checkbox"
            data-testid="stash-include-untracked"
            class="accent-gm-accent"
            :disabled="stashing"
          />
          Include untracked files
          <span v-if="!hasUntracked" class="text-gm-faint">(none right now)</span>
        </label>

        <p
          v-if="error"
          role="alert"
          class="m-0 rounded-lg bg-gm-warn-bg px-3 py-2 leading-[1.5] text-gm-warn [overflow-wrap:anywhere] first-letter:uppercase"
        >
          {{ error }}
        </p>
      </div>

      <div class="flex justify-end gap-2 border-t border-gm-line px-5 py-3">
        <button
          type="button"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled"
          :disabled="stashing"
          @click="emit('close')"
        >
          Cancel
        </button>
        <button
          type="submit"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-60"
          :disabled="stashing"
        >
          {{ stashing ? 'Stashing…' : 'Stash' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
