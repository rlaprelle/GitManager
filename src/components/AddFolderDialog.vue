<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useAnnouncement } from '@/composables/useAnnouncement'
import type { FolderSearch } from '@/composables/folderSearchFlow'
import { addTickedLabel, searchSummary } from '@/lib/addFolder'
import GmIcon from './GmIcon.vue'

const props = defineProps<{
  /** The folder being searched and what was found; null while the dialog is closed. */
  search: FolderSearch | null
  /** An operation is running, this dialog's own or one started before it opened: nothing can be added yet. */
  busy: boolean
}>()

const emit = defineEmits<{ stop: []; toggle: [id: string]; tickAll: []; untickAll: []; add: []; close: [] }>()

const summary = computed(() => {
  // A folder that couldn't be searched at all: the reason says everything.
  if (!props.search || (props.search.error && props.search.found.length === 0)) return ''
  return searchSummary(props.search)
})
const announced = useAnnouncement(() => summary.value)
const looking = computed(() => props.search?.state === 'looking')
const ticked = computed(() => props.search?.ticked.size ?? 0)
const anyToTick = computed(() => props.search?.found.some((repo) => !repo.listed) ?? false)

const NOTHING_FOUND = {
  looking: 'Repositories appear here as they are found.',
  stopped: 'None were found before the search stopped.',
  finished: 'There are no git repositories in this folder.',
}

const dialog = ref<HTMLDialogElement | null>(null)
const stopButton = ref<HTMLButtonElement | null>(null)
const cancelButton = ref<HTMLButtonElement | null>(null)

// A native modal dialog, as ConfirmDialog: focus stays inside, and Esc (its cancel event) closes it, except while
// adding, which can't be stopped half way.
function sync(open: boolean): void {
  const element = dialog.value
  if (!element || element.open === open) return
  if (open) element.showModal()
  else element.close()
}

function dismiss(event: Event): void {
  event.preventDefault()
  if (!props.search?.adding) emit('close')
}

// The browser closes the dialog itself on the third Esc in a row, even when refused (see CloneDialog).
function onClosed(): void {
  const element = dialog.value
  if (props.search && element && !element.open) element.showModal()
}

watch(() => props.search !== null, sync)
onMounted(() => sync(props.search !== null))

// Stop looking goes when the search ends, and the focus with it; it stays in the dialog on the button after it.
watch(looking, async (isLooking) => {
  if (isLooking || document.activeElement !== stopButton.value) return
  await nextTick()
  cancelButton.value?.focus()
})

const secondaryButton =
  'inline-flex flex-none cursor-pointer items-center rounded-lg border border-gm-line-strong bg-gm-main text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled'
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="add-folder-title"
    class="m-auto w-[min(560px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
    @cancel="dismiss"
    @close="onClosed"
  >
    <div class="flex flex-col gap-3.5 p-5">
      <div class="flex items-center gap-3">
        <span class="flex size-8 flex-none items-center justify-center rounded-lg bg-gm-selected text-gm-accent">
          <GmIcon name="folder" :size="18" />
        </span>
        <!-- Takes the focus first, so that Enter pressed too long stops nothing and a screen reader begins at the top. -->
        <h2 id="add-folder-title" tabindex="-1" autofocus class="m-0 text-[15px] font-semibold outline-none">Add repositories</h2>
      </div>

      <template v-if="search">
        <p class="m-0 truncate font-mono text-[12px] text-gm-muted" :title="search.folder" data-testid="folder-searched">
          {{ search.folder }}
        </p>

        <!-- Two buttons that never change places: one pressed twice by mistake does nothing the second time. -->
        <div class="flex min-h-7 items-center gap-2">
          <span
            class="min-w-0 flex-auto truncate"
            :class="looking ? 'font-mono text-[12px] text-gm-accent' : 'text-gm-soft'"
            :title="summary"
            data-testid="folder-search-summary"
          >
            {{ summary }}
          </span>
          <button v-if="looking" ref="stopButton" type="button" class="h-7 px-2.5" :class="secondaryButton" @click="emit('stop')">
            Stop looking
          </button>
          <button
            v-if="anyToTick"
            type="button"
            class="h-7 px-2.5"
            :class="secondaryButton"
            :disabled="search.adding"
            @click="ticked > 0 ? emit('untickAll') : emit('tickAll')"
          >
            {{ ticked > 0 ? 'Untick all' : 'Tick all' }}
          </button>
        </div>
        <p class="sr-only" role="status">{{ announced }}</p>

        <ul
          v-if="search.found.length > 0"
          aria-label="Repositories found"
          class="m-0 h-[min(290px,40vh)] list-none overflow-auto rounded-lg border border-gm-line bg-gm-code p-1"
        >
          <li v-for="repo in search.found" :key="repo.id">
            <label
              class="flex h-[30px] items-center gap-2.5 rounded-md px-2.5 hover:bg-gm-main"
              :class="repo.listed ? 'cursor-default' : 'cursor-pointer'"
              :title="repo.path"
            >
              <input
                type="checkbox"
                class="m-0 size-[15px] flex-none accent-gm-accent"
                :checked="repo.listed || search.ticked.has(repo.id)"
                :disabled="repo.listed || search.adding"
                @change="emit('toggle', repo.id)"
              />
              <span class="min-w-0 flex-[0_1_auto] truncate" :class="repo.listed ? 'font-medium text-gm-muted' : 'font-semibold'">
                {{ repo.name }}
              </span>
              <span class="min-w-0 flex-[1_1_0] truncate font-mono text-[11px] text-gm-faint">{{ repo.inside }}</span>
              <span v-if="repo.listed" class="flex-none text-[12px] text-gm-muted">In your list</span>
              <span v-else-if="repo.worktreeOf !== null" class="max-w-[45%] flex-none truncate text-[12px] text-gm-muted">
                Worktree of {{ repo.worktreeOf }}
              </span>
            </label>
          </li>
        </ul>
        <p
          v-else-if="!search.error"
          class="m-0 flex h-[120px] items-center justify-center rounded-lg border border-gm-line bg-gm-code text-gm-muted"
        >
          {{ NOTHING_FOUND[search.state] }}
        </p>

        <p v-if="search.error" class="m-0 rounded-lg bg-gm-warn-bg px-3 py-2 text-gm-warn" role="alert">{{ search.error }}</p>

        <p class="m-0 text-[12px] leading-[1.5] text-gm-muted">
          Doesn’t look inside repositories, node_modules, AppData, Windows’ own folders, links, or folders starting with a dot.
        </p>
      </template>
    </div>

    <div class="flex justify-end gap-2 border-t border-gm-line px-5 py-3">
      <button ref="cancelButton" type="button" class="h-9 px-3.5" :class="secondaryButton" :disabled="search?.adding" @click="dismiss">
        Cancel
      </button>
      <button
        type="button"
        class="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-50"
        :disabled="busy || ticked === 0"
        @click="emit('add')"
      >
        {{ search?.adding ? 'Adding…' : addTickedLabel(ticked) }}
      </button>
    </div>
  </dialog>
</template>
