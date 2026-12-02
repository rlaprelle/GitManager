<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PendingDelete } from '@/composables/deleteFlow'
import { pluralize, shortHash } from '@/lib/format'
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

const isRemote = computed(() => preview.value?.branch.kind === 'remote')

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
      <p v-if="isRemote" class="m-0">
        This deletes <span class="font-mono text-gm-text">{{ name }}</span> on the remote itself, for everyone who uses it. It
        can’t be undone from here.
      </p>
      <p v-if="pending?.listedAsDefault" class="m-0 text-gm-warn" data-testid="listed-as-default">
        This repository has <span class="font-mono">{{ name }}</span> down as its remote’s default branch. The remote is asked
        first: if it still is, nothing is deleted.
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
      <!-- Two connections: the remote is asked for its default branch, then sent the delete. Each may need a sign-in. -->
      <p v-if="isRemote" class="m-0 text-[12px] text-gm-muted" data-testid="may-sign-in">
        Git may ask you to sign in, possibly twice: once to check the branch on the remote, and once to delete it.
      </p>
    </div>
  </ConfirmDialog>
</template>
