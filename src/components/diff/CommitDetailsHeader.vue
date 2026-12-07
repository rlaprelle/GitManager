<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Commit, CommitDetails, Signature } from '@/types/git'
import { committedApart, committedBySomeoneElse, messagePreview } from '@/lib/commitDetails'
import { commitDateLabel, shortHash } from '@/lib/format'
import type { ButtonState } from '@/lib/remoteButtons'
import GmIcon from '../GmIcon.vue'

const props = withDefaults(
  defineProps<{
    /** The selected commit's row in the history: enough to show at once, while its details load. */
    commit: Commit
    /** The commit's details; null while they load, or when they couldn't be. */
    details: CommitDetails | null
    now: Date
    /** Amend… for the checked-out branch's last commit, and whether it can be used; null for any other commit. */
    amend?: ButtonState | null
    /** An operation is running: Amend… waits for it, as the message box's checkbox does. */
    busy?: boolean
  }>(),
  { amend: null, busy: false },
)

const emit = defineEmits<{
  selectParent: [hash: string]
  copyHash: [hash: string]
  /** Amend…: this commit's message, in the message box, to reword or add to. */
  amend: []
}>()

const subject = computed(() => props.details?.subject ?? props.commit.message)
const author = computed<Signature>(() => props.details?.author ?? { name: props.commit.author, email: '', date: props.commit.date })
const committer = computed(() => (props.details && committedApart(props.details) ? props.details.committer : null))
const committerNamed = computed(() => props.details !== null && committedBySomeoneElse(props.details))
const preview = computed(() => messagePreview(props.details?.body ?? ''))

/** The whole message is open; a new commit (DiffPanel keys this on the hash) starts closed again. */
const wholeMessage = ref(false)

/** Local time in full, for the tooltip over a short date label. */
const fullDate = (iso: string) => new Date(iso).toLocaleString()

const quietButton =
  'inline-flex cursor-pointer items-center rounded-md border-0 bg-transparent p-0 text-gm-link hover:text-gm-link-hover hover:underline'
</script>

<template>
  <!-- Stretched to the header's height, which may be less than it needs: then the open message gives way. -->
  <div class="flex min-h-0 min-w-0 flex-[1_1_420px] flex-col gap-1 self-stretch" data-testid="commit-details">
    <h2 class="m-0 flex-none text-[14px] leading-5 font-semibold wrap-anywhere">{{ subject }}</h2>

    <p class="m-0 flex-none text-[12px] leading-[18px] text-gm-muted wrap-anywhere">
      <span class="text-gm-soft">{{ author.name }}</span>
      <span v-if="author.email"> &lt;{{ author.email }}&gt;</span>
      ·
      <time :datetime="author.date" :title="fullDate(author.date)">{{ commitDateLabel(author.date, now) }}</time>
      <template v-if="committer">
        · committed
        <time :datetime="committer.date" :title="fullDate(committer.date)">{{ commitDateLabel(committer.date, now) }}</time>
        <template v-if="committerNamed">
          by <span class="text-gm-soft">{{ committer.name }}</span> &lt;{{ committer.email }}&gt;
        </template>
      </template>
    </p>

    <div class="flex flex-none flex-wrap items-center gap-x-4 gap-y-1 text-[12px] leading-[18px]">
      <span class="inline-flex min-w-0 items-center gap-1.5">
        <span class="text-gm-muted">Commit</span>
        <span class="font-mono break-all text-gm-ref-local-text select-all" data-testid="commit-hash">{{
          details?.hash ?? shortHash(commit.hash)
        }}</span>
        <button
          v-if="details"
          type="button"
          aria-label="Copy the full hash"
          title="Copy the full hash"
          class="inline-flex size-6 flex-none cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-muted hover:bg-gm-hover hover:text-gm-text"
          @click="emit('copyHash', details.hash)"
        >
          <GmIcon name="copy" :size="14" />
        </button>
      </span>
      <span v-if="details && details.parents.length > 0" class="inline-flex flex-wrap items-center gap-x-2">
        <span class="text-gm-muted">{{ details.parents.length === 1 ? 'Parent' : 'Parents' }}</span>
        <button
          v-for="parent in details.parents"
          :key="parent"
          type="button"
          :aria-label="`Go to parent ${shortHash(parent)}`"
          :title="`Go to ${parent}`"
          class="font-mono"
          :class="quietButton"
          @click="emit('selectParent', parent)"
        >
          {{ shortHash(parent) }}
        </button>
      </span>
      <!-- Unavailable, it can still be focused and pressed, and says why, as Commit does. -->
      <button
        v-if="amend"
        type="button"
        data-testid="amend-commit"
        class="inline-flex h-6 flex-none cursor-pointer items-center gap-1.5 rounded-md border border-gm-line-strong bg-gm-raised px-2 text-[12px] text-gm-soft hover:bg-gm-hover hover:text-gm-text aria-disabled:cursor-default aria-disabled:text-gm-disabled aria-disabled:hover:bg-gm-raised disabled:cursor-default disabled:opacity-50"
        :aria-disabled="amend.available ? undefined : 'true'"
        :disabled="busy"
        :title="amend.note ?? 'Reword this commit, or add what is staged to it'"
        @click="emit('amend')"
      >
        <GmIcon name="pencil" :size="13" />
        Amend…
      </button>
    </div>

    <div v-if="details?.body" class="mt-0.5 flex min-h-0 flex-col items-start gap-1">
      <div
        v-if="wholeMessage"
        role="region"
        aria-label="Whole message"
        tabindex="0"
        data-testid="whole-message"
        class="max-h-[240px] min-h-[58px] w-full flex-[0_1_auto] overflow-auto rounded-md border border-gm-line bg-gm-code px-2.5 py-1.5 font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-gm-subtle wrap-anywhere"
      >{{ details.body }}</div>
      <p
        v-else
        data-testid="message-preview"
        class="m-0 min-h-[18px] flex-[0_1_auto] overflow-hidden font-mono text-[12px] leading-[18px] whitespace-pre-wrap text-gm-subtle wrap-anywhere"
      >{{ preview.text }}</p>
      <button v-if="preview.more" type="button" :aria-expanded="wholeMessage" class="flex-none text-[12px]" :class="quietButton" @click="wholeMessage = !wholeMessage">
        {{ wholeMessage ? 'Show less' : 'Show the whole message' }}
      </button>
    </div>
  </div>
</template>
