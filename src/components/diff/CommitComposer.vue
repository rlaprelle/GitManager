<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { CommitDraft } from '@/composables/commitDrafts'
import { type CommitButton, REWORD_ONLY } from '@/lib/commit'
import type { ButtonState } from '@/lib/remoteButtons'
import GmIcon from '../GmIcon.vue'

// The commit message, at the top of the diff area while the Uncommitted changes row is selected: a one-line
// summary, a description on demand, and the button that commits what is staged, naming the branch. The message
// is the composable's (kept per repository while it is written); this only edits it.
// "Amend last commit" turns it into the last commit's message, and the button into one that makes that commit
// again: the composable fills the message, and gives back the one set aside when it is unticked.

/** What the box needs to know of amending. */
export interface AmendView {
  /** Whether "Amend last commit" can be ticked, and why not. */
  toggle: ButtonState
  on: boolean
  /** A remote branch already has the commit: amending it means a force push afterwards. */
  warning: string | null
  /** Amending with nothing staged: only the message changes. */
  rewordOnly: boolean
}

const props = defineProps<{
  draft: CommitDraft
  button: CommitButton
  /** Why the last commit failed (a hook's refusal, with the end of what it said); null when it didn't. */
  failure: string | null
  /** The commit is being made: the message can't change under it. */
  committing: boolean
  /** Another operation is running: nothing can be committed until it ends. */
  busy: boolean
  amend: AmendView
}>()

const emit = defineEmits<{
  draft: [draft: CommitDraft]
  commit: []
  dismissFailure: []
  /** "Amend last commit" ticked or unticked. */
  amend: [on: boolean]
}>()

/** The description is asked for, or there is one already: a saved draft's comes back open. */
const descriptionAsked = ref(false)
const descriptionShown = computed(() => descriptionAsked.value || props.draft.description !== '')
const description = ref<HTMLTextAreaElement | null>(null)

async function showDescription(): Promise<void> {
  descriptionAsked.value = true
  await nextTick()
  description.value?.focus()
}

function edit(field: keyof CommitDraft, event: Event): void {
  emit('draft', { ...props.draft, [field]: (event.target as HTMLInputElement | HTMLTextAreaElement).value })
}

/** Ctrl+Enter commits, from the summary or the description. */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  emit('commit')
}

/**
 * A button that can't commit now is `aria-disabled`, not `disabled`, as Fetch, Pull and Push are: it can be
 * focused, its tooltip says why, and pressing it says so too. Only a running operation disables it.
 */
const saying = computed(() => ({
  'aria-disabled': props.button.state.available ? undefined : ('true' as const),
  title: props.button.state.note ?? undefined,
}))

/**
 * The checkbox follows amend mode, not the click: the composable may refuse (and say why), so the box is put back as
 * amend mode says, and changes when amend mode does (ticked as soon as the last commit is being read).
 */
function toggleAmend(event: Event): void {
  const box = event.target as HTMLInputElement
  emit('amend', box.checked)
  box.checked = props.amend.on
}

/** Unavailable, the checkbox stays where the keyboard can reach it, and says why, as the button does. */
const amendSaying = computed(() => ({
  'aria-disabled': props.amend.toggle.available ? undefined : ('true' as const),
  title: props.amend.toggle.note ?? undefined,
}))

const progress = computed(() => (props.amend.on ? 'Amending…' : 'Committing…'))

const field =
  'box-border min-w-0 rounded-lg border border-gm-line-input bg-gm-code px-3 text-[13px] text-gm-text placeholder:text-gm-faint read-only:text-gm-muted'
</script>

<template>
  <div data-testid="uncommitted-details" class="flex min-w-0 flex-[1_1_420px] flex-col gap-2 self-stretch">
    <h2 class="sr-only">Uncommitted changes</h2>
    <div class="flex flex-wrap items-center gap-2">
      <GmIcon name="pencil" :size="15" class="flex-none text-gm-warn" />
      <input
        :value="draft.summary"
        type="text"
        aria-label="Commit summary"
        placeholder="Summary of the commit"
        spellcheck="true"
        autocomplete="off"
        :readonly="committing"
        :class="field"
        class="h-8 flex-[1_1_200px]"
        @input="edit('summary', $event)"
        @keydown="onKeydown"
      />
      <button
        v-if="!descriptionShown"
        type="button"
        class="inline-flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 text-[12px] text-gm-muted hover:bg-gm-hover hover:text-gm-text"
        @click="showDescription"
      >
        <GmIcon name="plus" :size="13" />
        Description
      </button>
      <label
        class="inline-flex h-8 flex-none items-center gap-1.5 text-[12px] whitespace-nowrap"
        :class="amend.toggle.available ? 'cursor-pointer text-gm-soft' : 'cursor-default text-gm-disabled'"
        :title="amend.toggle.note ?? undefined"
      >
        <input
          type="checkbox"
          data-testid="amend-toggle"
          class="accent-gm-accent"
          :checked="amend.on"
          :disabled="busy"
          v-bind="amendSaying"
          @change="toggleAmend"
        />
        Amend last commit
      </label>
      <button
        type="button"
        data-testid="commit-button"
        class="inline-flex h-8 max-w-full min-w-0 flex-none cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50"
        v-bind="saying"
        :disabled="busy"
        @click="emit('commit')"
      >
        <span class="truncate">{{ committing ? progress : button.label }}</span>
      </button>
    </div>
    <textarea
      v-if="descriptionShown"
      ref="description"
      :value="draft.description"
      aria-label="Commit description"
      placeholder="Description: why the change, what it leaves out (optional)"
      rows="3"
      spellcheck="true"
      :readonly="committing"
      :class="field"
      class="ml-[23px] resize-y py-1.5 leading-[18px]"
      @input="edit('description', $event)"
      @keydown="onKeydown"
    ></textarea>
    <p v-if="amend.on && amend.rewordOnly" data-testid="amend-note" class="m-0 ml-[23px] text-[12px] text-gm-muted">{{ REWORD_ONLY }}</p>
    <div
      v-if="amend.on && amend.warning"
      role="note"
      data-testid="amend-warning"
      class="ml-[23px] flex items-start gap-2 rounded-lg bg-gm-warn-bg px-3 py-2 text-[12px] leading-[18px] text-gm-warn"
    >
      <GmIcon name="warning" :size="14" class="mt-0.5 flex-none" />
      <p class="m-0 min-w-0 [overflow-wrap:anywhere]">{{ amend.warning }}</p>
    </div>
    <!-- A hook's refusal keeps git's lines as they were, so the end of what it said reads as it did in a terminal. On a
         short window the box gives up height before the message does, and its text, as tall as the box (stretched,
         not its own height), scrolls inside it rather than running past it into the header's clipped edge. -->
    <div
      v-if="failure"
      role="alert"
      data-testid="commit-failure"
      class="ml-[23px] flex min-h-0 items-stretch gap-2 rounded-lg bg-gm-warn-bg py-2 pr-2 pl-3 text-gm-warn"
    >
      <p class="m-0 max-h-[132px] min-w-0 flex-auto overflow-auto font-mono text-[11px] leading-[16px] whitespace-pre-wrap [overflow-wrap:anywhere] first-letter:uppercase">{{ failure }}</p>
      <button
        type="button"
        aria-label="Dismiss"
        class="flex size-6 flex-none cursor-pointer items-center justify-center self-start rounded-md border-0 bg-transparent text-gm-warn hover:bg-gm-hover"
        @click="emit('dismissFailure')"
      >
        <GmIcon name="remove" :size="13" />
      </button>
    </div>
  </div>
</template>
