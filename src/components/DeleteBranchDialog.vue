<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PendingDelete } from '@/composables/deleteFlow'
import { pluralize, shortHash } from '@/lib/format'
import { splitRemoteBranch } from '@/lib/refs'
import ConfirmDialog from './ConfirmDialog.vue'

const props = defineProps<{
  /** The delete waiting for an answer; null keeps the dialog closed. */
  pending: PendingDelete | null
}>()

const emit = defineEmits<{
  /** `alsoLocal`: delete a remote branch's local copy too. */
  confirm: [alsoLocal: boolean]
  cancel: []
}>()

const preview = computed(() => props.pending?.preview ?? null)
const name = computed(() => preview.value?.branch.name ?? '')
const localCopy = computed(() => preview.value?.localCopy ?? null)

/** The branch's name on the remote and the remote's, for a remote branch. */
const onRemote = computed(() => (preview.value?.branch.kind === 'remote' ? splitRemoteBranch(name.value) : null))

/** Never carried over from one branch to the next: deleting the copy is asked for each time. */
const alsoLocal = ref(false)
watch(
  () => props.pending,
  () => (alsoLocal.value = false),
)

const commitsLost = computed(() => (alsoLocal.value ? localCopy.value?.commitsLost : preview.value?.commitsLost) ?? 0)
const savedMerge = computed(() => (alsoLocal.value && props.pending?.savedMergeWithCopy) || (props.pending?.savedMerge ?? null))

/** The tips being deleted: how the commits can still be found afterwards. */
const oldTips = computed(() => {
  const tips = [preview.value?.tipHash, alsoLocal.value ? localCopy.value?.tipHash : undefined]
  return [...new Set(tips.filter((tip) => tip !== undefined))].map(shortHash).join(' and ')
})

const mono = 'font-mono text-gm-text'
</script>

<template>
  <ConfirmDialog
    :open="pending !== null"
    :title="`Delete ${name}?`"
    :confirm-label="alsoLocal ? 'Delete both' : 'Delete'"
    @confirm="emit('confirm', alsoLocal)"
    @cancel="emit('cancel')"
  >
    <div class="flex flex-col gap-3 wrap-anywhere">
      <p v-if="onRemote" class="m-0">
        This deletes <span :class="mono">{{ onRemote.branch }}</span> on <span :class="mono">{{ onRemote.remote }}</span
        >, for everyone who uses it. It can’t be undone from here.
      </p>
      <div v-if="localCopy">
        <label class="flex items-center gap-2" :class="localCopy.checkedOut ? 'text-gm-disabled' : 'cursor-pointer text-gm-text'">
          <input v-model="alsoLocal" type="checkbox" class="flex-none accent-gm-accent" :disabled="localCopy.checkedOut" />
          <span>Also delete local <span class="font-mono">{{ localCopy.name }}</span></span>
        </label>
        <p v-if="localCopy.checkedOut" class="m-0 mt-1 pl-[21px] text-[12px] text-gm-muted">It’s checked out, so it stays.</p>
      </div>
      <p v-if="commitsLost > 0" class="m-0 text-gm-warn" data-testid="commits-lost">
        {{ pluralize(commitsLost, 'commit is', 'commits are') }} on no other branch or tag. Afterwards only a hash finds
        {{ commitsLost === 1 ? 'it' : 'them' }}, and only for a while: <span class="font-mono">{{ oldTips }}</span
        >.
      </p>
      <p v-if="savedMerge" class="m-0 text-gm-warn" data-testid="saved-merge-lost">
        The choices you made merging <span class="font-mono">{{ savedMerge.branch }}</span> into
        <span class="font-mono">{{ savedMerge.into }}</span> will be dropped: that merge can no longer be finished.
      </p>
    </div>
  </ConfirmDialog>
</template>
