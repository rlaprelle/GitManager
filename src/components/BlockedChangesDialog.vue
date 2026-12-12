<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { PendingBlockedChanges } from '@/composables/useGitManager'
import type { StashMode } from '@/types/git'
import GmIcon from './GmIcon.vue'

const MAX_SHOWN = 6

const props = defineProps<{
  pending: PendingBlockedChanges | null
  running: boolean
}>()

const emit = defineEmits<{
  choose: [mode: StashMode]
  cancel: []
}>()

const dialog = ref<HTMLDialogElement | null>(null)

function sync(open: boolean): void {
  const element = dialog.value
  if (!element || element.open === open) return
  if (open) element.showModal()
  else element.close()
}

watch(() => props.pending !== null, sync)
onMounted(() => sync(props.pending !== null))

function onEscape(event: Event): void {
  event.preventDefault()
  if (!props.running) emit('cancel')
}

// Chromium closes a modal dialog on the third Esc in a row even when cancel was prevented.
function onClosed(): void {
  const element = dialog.value
  if (props.pending !== null && element && !element.open) element.showModal()
}

const title = computed(() => {
  if (!props.pending) return ''
  return props.pending.kind === 'checkout'
    ? `Stash changes before switching to ${props.pending.destination}?`
    : `Stash changes before pulling ${props.pending.branch}?`
})

const carryLabel = computed(() =>
  props.pending?.kind === 'pull' ? 'Stash, pull, and bring back' : 'Stash, switch, and bring back',
)
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="blocked-changes-title"
    class="m-auto w-[min(480px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
    @cancel="onEscape"
    @close="onClosed"
  >
    <div class="flex flex-col">
      <div class="flex items-start gap-3 p-5">
        <span class="mt-0.5 flex size-8 flex-none items-center justify-center rounded-lg bg-gm-warn-bg text-gm-warn">
          <GmIcon name="stash" :size="18" />
        </span>
        <div class="flex min-w-0 flex-col gap-2">
          <h2 id="blocked-changes-title" class="m-0 text-[15px] leading-[1.35] font-semibold [overflow-wrap:anywhere]">
            {{ title }}
          </h2>
          <template v-if="pending">
            <p class="m-0 leading-[1.5] text-gm-soft">
              <template v-if="pending.kind === 'checkout'">
                Switching to <span class="font-mono text-gm-text">{{ pending.destination }}</span> would overwrite
                {{ pending.untracked ? 'untracked files' : 'uncommitted changes' }} in:
              </template>
              <template v-else>
                Pulling <span class="font-mono text-gm-text">{{ pending.branch }}</span> would overwrite
                {{ pending.untracked ? 'untracked files' : 'uncommitted changes' }} in:
              </template>
            </p>
            <ul class="m-0 list-disc pl-4 font-mono text-[12px] text-gm-text">
              <li v-for="file in pending.files.slice(0, MAX_SHOWN)" :key="file" class="break-all">{{ file }}</li>
              <li v-if="pending.files.length > MAX_SHOWN" class="font-sans text-gm-muted">
                and {{ pending.files.length - MAX_SHOWN }} more
              </li>
            </ul>
            <p class="m-0 text-[12px] leading-[1.5] text-gm-muted">
              If bringing your changes back afterwards conflicts, the stash will be kept.
            </p>
          </template>
        </div>
      </div>

      <div class="flex flex-wrap justify-end gap-2 border-t border-gm-line px-5 py-3">
        <button
          type="button"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled"
          :disabled="running"
          @click="emit('cancel')"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="blocked-stash-keep"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled"
          :disabled="running"
          @click="emit('choose', 'keep')"
        >
          Stash and leave stashed
        </button>
        <button
          type="button"
          data-testid="blocked-stash-carry"
          autofocus
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-60"
          :disabled="running"
          @click="emit('choose', 'carry')"
        >
          {{ carryLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>
