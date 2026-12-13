<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { PendingBlockedChanges } from '@/composables/useGitManager'
import type { StashMode } from '@/types/git'
import { placeNotes } from '@/lib/merge'
import { fileList, severalFiles } from '@/lib/overwrite'
import { bringingBackWouldConflict } from '@/lib/stash'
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

const verb = computed(() => (props.pending?.kind === 'pull' ? 'pull' : 'switch'))
/** What is in the way, the changes and the untracked files each under a line of their own. */
const inTheWay = computed(() => {
  if (!props.pending) return []
  const { changed, untracked } = props.pending
  return [
    { what: 'uncommitted changes in', files: changed },
    { what: severalFiles(untracked) ? 'untracked files' : 'an untracked file', files: untracked },
  ].filter(({ files }) => files.length > 0)
})

/** Why the changes couldn't come back afterwards, which is then not offered; null when they can. */
const whyNotBack = computed(() => {
  if (!props.pending) return null
  if (props.pending.untracked.length > 0) return 'an untracked file can’t go back where there is now something else'
  return props.pending.onReturn.unresolvable.length > 0 ? bringingBackWouldConflict(props.pending.onReturn) : null
})

/** The files to resolve before the changes are back; read only when they can come back. */
const toResolve = computed(() => props.pending?.onReturn.conflicts ?? [])
const places = computed(() => (whyNotBack.value ? [] : placeNotes(props.pending?.onReturn.unsurePlaces ?? [])))

const PLAIN_BUTTON =
  'inline-flex h-9 cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled'
const MAIN_BUTTON =
  'inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-60'
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="blocked-changes-title"
    class="m-auto w-[min(560px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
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
            <div v-for="({ what, files }, index) in inTheWay" :key="what" data-testid="blocked-files" class="flex flex-col gap-2">
              <p class="m-0 leading-[1.5] text-gm-soft">
                <template v-if="index > 0">It would also overwrite</template>
                <template v-else-if="pending.kind === 'checkout'">
                  Switching to <span class="font-mono text-gm-text">{{ pending.destination }}</span> would overwrite</template>
                <template v-else>
                  Pulling <span class="font-mono text-gm-text">{{ pending.branch }}</span> would overwrite</template>
                {{ what }}:
              </p>
              <ul class="m-0 list-disc pl-4 font-mono text-[12px] text-gm-text">
                <li v-for="file in files.slice(0, MAX_SHOWN)" :key="file" class="break-all">{{ file }}</li>
                <li v-if="files.length > MAX_SHOWN" class="font-sans text-gm-muted">and {{ files.length - MAX_SHOWN }} more</li>
              </ul>
            </div>
            <p class="m-0 text-[12px] leading-[1.5] text-gm-muted [overflow-wrap:anywhere]" data-testid="blocked-return">
              <template v-if="whyNotBack">Your changes will stay in the stash: {{ whyNotBack }}.</template>
              <template v-else-if="toResolve.length > 0">
                Bringing your changes back would conflict in {{ fileList(toResolve) }}. You can choose what to keep in
                {{ severalFiles(toResolve) ? 'them' : 'it' }}, and your changes stay in the stash until you have.
              </template>
              <template v-else>Your changes can come back afterwards without conflicts.</template>
            </p>
            <div
              v-if="places.length > 0"
              class="flex flex-col gap-1.5 rounded-lg bg-gm-warn-bg px-3 py-2 leading-[1.5] text-gm-warn [overflow-wrap:anywhere]"
              data-testid="blocked-places"
            >
              <p v-for="note in places" :key="note" class="m-0">{{ note }}</p>
            </div>
          </template>
        </div>
      </div>

      <div class="flex flex-wrap justify-end gap-2 border-t border-gm-line px-5 py-3">
        <button type="button" autofocus :class="PLAIN_BUTTON" :disabled="running" @click="emit('cancel')">Cancel</button>
        <button
          type="button"
          data-testid="blocked-stash-keep"
          :class="whyNotBack ? MAIN_BUTTON : PLAIN_BUTTON"
          :disabled="running"
          @click="emit('choose', 'keep')"
        >
          {{ whyNotBack ? `Stash and ${verb}` : 'Stash and leave stashed' }}
        </button>
        <button
          v-if="!whyNotBack"
          type="button"
          data-testid="blocked-stash-carry"
          :class="MAIN_BUTTON"
          :disabled="running"
          @click="emit('choose', 'carry')"
        >
          Stash, {{ verb }}, and {{ toResolve.length > 0 ? 'resolve' : 'bring back' }}
        </button>
      </div>
    </div>
  </dialog>
</template>
