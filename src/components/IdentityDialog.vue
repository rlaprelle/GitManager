<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { IdentityQuestion } from '@/composables/stagingFlow'
import type { CommitIdentity } from '@/types/git'
import GmIcon from './GmIcon.vue'

// Asked when git doesn't know who is committing: the name and email every commit records. They are saved in git's
// global config, so every repository on this computer (and git in a terminal) uses them from then on; the dialog
// says so, since that reaches beyond the repository open here.

const props = withDefaults(
  defineProps<{
    /** The questions, started from what git's config has; null when none are asked. */
    question: IdentityQuestion | null
    /** The answers are being saved and the commit made: the form is locked. */
    saving: boolean
    /** What the answers are for: the last commit is being amended, not a new one made. */
    amending?: boolean
  }>(),
  { amending: false },
)

const emit = defineEmits<{ save: [identity: CommitIdentity]; cancel: [] }>()

const name = ref('')
const email = ref('')
const open = computed(() => props.question !== null)

function submit(): void {
  emit('save', { name: name.value, email: email.value })
}

const dialog = ref<HTMLDialogElement | null>(null)

// A native modal dialog, as NewBranchDialog: focus stays inside, and Esc (its cancel event) closes it,
// except while the answers are being saved.
function sync(): void {
  const element = dialog.value
  if (!element || element.open === open.value) return
  if (open.value) {
    name.value = props.question!.name
    email.value = props.question!.email
    element.showModal()
  } else element.close()
}

function onEscape(event: Event): void {
  event.preventDefault()
  if (!props.saving) emit('cancel')
}

// Esc pressed again and again gets past a refused cancel: the browser closes the dialog itself on the
// third press, and the app wouldn't know. While it is meant to be open, it goes straight back up.
function onClosed(): void {
  const element = dialog.value
  if (open.value && element && !element.open) element.showModal()
}

watch(open, sync)
onMounted(sync)

const input =
  'box-border h-9 w-full min-w-0 rounded-lg border border-gm-line-input bg-gm-code px-3 text-[13px] text-gm-text disabled:text-gm-disabled'
const label = 'flex flex-col gap-1.5 text-[12px] text-gm-soft'
const secondaryButton =
  'inline-flex h-9 flex-none cursor-pointer items-center gap-2 rounded-lg border border-gm-line-strong bg-gm-main px-3.5 text-gm-text hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled'
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="identity-title"
    aria-describedby="identity-where"
    class="m-auto w-[min(480px,calc(100vw-32px))] rounded-xl border border-gm-line-strong bg-gm-raised p-0 text-[13px] text-gm-text shadow-2xl backdrop:bg-gm-backdrop"
    @cancel="onEscape"
    @close="onClosed"
  >
    <form class="flex flex-col" novalidate @submit.prevent="submit">
      <div class="flex flex-col gap-4 p-5">
        <div class="flex items-center gap-3">
          <span class="flex size-8 flex-none items-center justify-center rounded-lg bg-gm-selected text-gm-accent">
            <GmIcon name="pencil" :size="17" />
          </span>
          <h2 id="identity-title" class="m-0 text-[15px] font-semibold">Who is committing?</h2>
        </div>
        <p id="identity-where" class="m-0 leading-[1.5] text-gm-muted">
          Git records a name and an email with every commit, and doesn’t know yours yet. They’ll be saved in your
          global git config, so every repository on this computer uses them, and git in a terminal too.
        </p>

        <label :class="label">
          Name
          <input v-model="name" type="text" :class="input" autocomplete="name" autofocus :disabled="saving" />
        </label>
        <label :class="label">
          Email
          <input v-model="email" type="email" :class="input" autocomplete="email" spellcheck="false" :disabled="saving" />
        </label>

        <p v-if="question?.error" class="m-0 rounded-lg bg-gm-warn-bg px-3 py-2 leading-[1.5] text-gm-warn [overflow-wrap:anywhere] first-letter:uppercase" role="alert">
          {{ question.error }}
        </p>
      </div>

      <div class="flex justify-end gap-2 border-t border-gm-line px-5 py-3">
        <button type="button" :class="secondaryButton" :disabled="saving" @click="emit('cancel')">Cancel</button>
        <button
          type="submit"
          class="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-gm-accent px-3.5 font-semibold text-gm-on-accent disabled:cursor-default disabled:opacity-50"
          :disabled="saving"
        >
          <template v-if="amending">{{ saving ? 'Amending…' : 'Save and amend' }}</template>
          <template v-else>{{ saving ? 'Committing…' : 'Save and commit' }}</template>
        </button>
      </div>
    </form>
  </dialog>
</template>
