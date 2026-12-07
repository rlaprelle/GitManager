<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import type { CommitDraft } from '@/composables/commitDrafts'
import type { CommitButton } from '@/lib/commit'
import GmIcon from '../GmIcon.vue'

// The commit message, at the top of the diff area while the Uncommitted changes row is selected: a one-line
// summary, a description on demand, and the button that commits what is staged, naming the branch. The message
// is the composable's (kept per repository while it is written); this only edits it.
// A later amend mode (rewording the last commit) belongs here too: it would start the box from that commit's message.

const props = defineProps<{
  draft: CommitDraft
  button: CommitButton
  /** Why the last commit failed (a hook's refusal, with the end of what it said); null when it didn't. */
  failure: string | null
  /** The commit is being made: the message can't change under it. */
  committing: boolean
  /** Another operation is running: nothing can be committed until it ends. */
  busy: boolean
}>()

const emit = defineEmits<{
  draft: [draft: CommitDraft]
  commit: []
  dismissFailure: []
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
      <button
        type="button"
        data-testid="commit-button"
        class="inline-flex h-8 max-w-full min-w-0 flex-none cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-50 aria-disabled:cursor-default aria-disabled:opacity-50"
        v-bind="saying"
        :disabled="busy"
        @click="emit('commit')"
      >
        <span class="truncate">{{ committing ? 'Committing…' : button.label }}</span>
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
