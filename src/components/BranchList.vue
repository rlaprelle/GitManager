<script setup lang="ts">
import { computed, useId } from 'vue'
import type { ListedBranch, LocalBranch, RemoteBranch } from '@/types/git'
import { useListKeys } from '@/composables/useListKeys'
import { checkedOutRefusal } from '@/lib/deleteBranch'
import { shortHash, syncLabel } from '@/lib/format'
import { remoteNamesOf } from '@/lib/refs'
import { trackingLine, trackingMark, trackingOf, trackingSentence } from '@/lib/tracking'
import GmIcon from './GmIcon.vue'

const props = withDefaults(
  defineProps<{
    localBranches: LocalBranch[]
    remoteBranches: RemoteBranch[]
    /** The repository's remotes, by name: a branch that tracks nothing is only remarked on where there is one. */
    remotes: string[]
    currentBranch: string
    selectedBranch: string | null
    /** False hides Checkout (a host that can't switch branches). */
    canCheckout?: boolean
    /** Remote branches that can be checked out as a new local branch. */
    checkoutableRemotes?: string[]
    /** True while an operation runs: Checkout is disabled. */
    busy?: boolean
    /** True while a checkout runs: Checkout says so. */
    switching?: boolean
    /** The branch being deleted now, if any: its Delete says so. Not simply the selected row, which the user may change meanwhile. */
    deleting?: ListedBranch | null
    /** False hides New branch (a host that can't create one, or a repository with nothing to start it from). */
    canCreateBranch?: boolean
    /** False hides Delete (a host that can't delete branches). */
    canDelete?: boolean
  }>(),
  { canCheckout: true, checkoutableRemotes: () => [], busy: false, switching: false, deleting: null, canCreateBranch: true, canDelete: true },
)

const emit = defineEmits<{
  /** A branch was clicked, or pressed with Enter or Space: show its newest commit now. */
  select: [name: string]
  /** The arrow keys moved to a branch: select it at once, and show its newest commit when they stop. */
  move: [name: string]
  checkout: [name: string]
  checkoutRemote: [name: string]
  newBranch: []
  delete: [branch: ListedBranch]
  /** Delete was pressed on a branch that can't be deleted: `reason` says why. */
  deleteRefused: [reason: string]
}>()

/**
 * Local and Remote are one list for the keys, the local branches first: Down from the last local branch
 * goes to the first remote one, and the selected branch, wherever it is, is the one Tab stop. They share
 * one selection, so two lists would leave one of them with a Tab stop that meant nothing. Every button
 * of a row takes the row's tabindex, Checkout and Delete too, though they are only on the selected row.
 */
const rowNames = computed(() => [...props.localBranches, ...props.remoteBranches].map((branch) => branch.name))
const remoteRow = (index: number) => props.localBranches.length + index

const { onKeydown, scroller, tabindexOf } = useListKeys({
  count: () => rowNames.value.length,
  selected: () => (props.selectedBranch === null ? -1 : rowNames.value.indexOf(props.selectedBranch)),
  move: (index) => emit('move', rowNames.value[index]!),
})

/** Checkout shows on the selected branch only, so switching always takes a deliberate second click. */
function offersLocalCheckout(name: string): boolean {
  return props.canCheckout && name === props.selectedBranch && name !== props.currentBranch
}

function offersRemoteCheckout(name: string): boolean {
  return props.canCheckout && name === props.selectedBranch && props.checkoutableRemotes.includes(name)
}

/** Like Checkout, Delete shows on the selected branch only. Where it can't be used it says why, rather than going missing. */
function offersDelete(name: string): boolean {
  return props.canDelete && name === props.selectedBranch
}

/**
 * Why a local branch can't be deleted, or null when it can. A remote branch always can be asked about: whether
 * it is its remote's default is the remote's to say, when the delete runs.
 */
const whyLocalStays = (branch: LocalBranch) => (branch.name === props.currentBranch ? checkedOutRefusal(branch.name) : null)

/**
 * Delete on a branch that stays is `aria-disabled`, not `disabled`: a disabled button can't be focused, so the
 * reason (its tooltip) would be for the mouse alone. It stays in the tab order, and pressing it says why.
 */
function pressLocalDelete(branch: LocalBranch): void {
  const reason = whyLocalStays(branch)
  if (reason === null) emit('delete', { kind: 'local', name: branch.name })
  else emit('deleteRefused', reason)
}

const deleteLabel = (kind: ListedBranch['kind'], name: string) =>
  props.deleting?.kind === kind && props.deleting.name === name ? `Deleting ${name}…` : `Delete ${name}`

/**
 * The heading over the remote branches names the remotes they come from, by the repository's real remote names
 * ('team/sub', not 'team'). A remote with no branch here yet is left out: the heading labels the rows beneath it,
 * and it doesn't show at all when there are none, so naming such a remote would promise rows that aren't there.
 */
const remoteHeading = computed(() => {
  const names = remoteNamesOf(props.remoteBranches, props.remotes)
  // A ref a removed remote left behind belongs to no remote: then there is no name to give.
  return names.length ? `Remote · ${names.join(', ')}` : 'Remote'
})

/**
 * Each local branch with what its row says about tracking: a mark where its counts would be ('local only'),
 * or a second line for what takes a branch's name to say ('tracks team/main'), and the sentence behind either.
 */
const localRows = computed(() =>
  props.localBranches.map((branch) => {
    const tracking = trackingOf(branch, { remote: props.remoteBranches, remotes: props.remotes })
    return { branch, mark: trackingMark(tracking), line: trackingLine(tracking), sentence: trackingSentence(tracking) }
  }),
)

/**
 * The tooltip of a row that has something to say about tracking: the branch's name, which the row may
 * have cut short, then the sentence. It is the whole row's, the name included: a tooltip on the name
 * alone would be the one shown there, and the sentence would be hidden wherever the pointer is likeliest.
 */
const rowTitle = (name: string, sentence: string) => `${name}\n${sentence}`

/**
 * Same muted mono as the history's hash column, so a branch can be matched to its commit by eye. Where the
 * selected row's buttons squeeze it, the hash gives way: the name says which branch they are about.
 */
const hashLabel = 'flex-none font-mono text-[11px] text-gm-subtle'

/** The checked-out branch's row has its badge and sync state to fit in too, so its hash goes sooner. */
const hashGivesWay = (name: string) => (name === props.currentBranch ? '@max-[220px]:hidden' : '@max-[160px]:hidden')

/**
 * The hash is the button's description, not part of its name: the name stays the branch (plus HEAD and
 * sync state), so a screen reader says "main" first and finding a branch by name doesn't need its hash.
 */
const listId = useId()
const hashId = (side: 'local' | 'remote', index: number) => `${listId}-${side}-hash-${index}`

const iconButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-transparent aria-disabled:cursor-default aria-disabled:text-gm-disabled aria-disabled:hover:bg-transparent'

const checkoutButton =
  'h-7 cursor-pointer rounded-md border border-gm-checkout-line bg-gm-checkout px-2.5 text-[12px] text-gm-chip-text disabled:cursor-default disabled:text-gm-disabled'

/**
 * A row's cells: the branch's own button, which takes the room, then Checkout and Delete where they are
 * offered. Each is a flex box of one button, so the button sits in it exactly as it sat in the row.
 */
const branchCell = 'flex min-w-0 flex-auto'
const checkoutCell = 'flex flex-none last:mr-1'
const deleteCell = 'mr-1 flex flex-none'
</script>

<template>
  <!--
    On the desktop it has what the lists above and below leave it, not a height of its own content (basis-0): a long
    list of branches would otherwise take height from them, and give it back, as either boundary moves.
  -->
  <section
    class="flex min-h-0 flex-auto flex-col border-t border-gm-line pt-3 max-[860px]:max-h-[440px] min-[860px]:min-h-[120px] min-[860px]:basis-0"
  >
    <!-- Only the rows scroll: the heading and its button stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">Branches</h2>
      <button
        v-if="canCreateBranch"
        type="button"
        aria-label="New branch…"
        title="Create a new branch"
        :class="iconButton"
        :disabled="busy"
        @click="$emit('newBranch')"
      >
        <GmIcon name="plus" />
      </button>
    </div>

    <!--
      Two grids, one under each heading, so that a screen reader says which kind of branch a row is and
      its place among them; one list for the keys, which are heard here, on what holds both. A grid, not
      a listbox: a row has Checkout and Delete beside the button that selects it. Each button is a cell.
    -->
    <div ref="scroller" class="min-h-0 flex-auto overflow-auto px-2 pb-3" @keydown="onKeydown">
      <h3 v-if="localBranches.length" class="mt-1 mb-1 px-2 text-[12px] font-semibold text-gm-soft">Local</h3>
      <div v-if="localBranches.length" role="grid" aria-label="Local branches" class="flex flex-col gap-0.5">
        <div
          v-for="({ branch, mark, line, sentence }, index) in localRows"
          :key="branch.name"
          role="row"
          data-list-row
          class="flex items-center gap-1 rounded-lg"
          :class="branch.name === selectedBranch ? 'bg-gm-selected' : 'bg-transparent'"
        >
          <!--
            What the row says about tracking is words for the eye (the mark, the second line) and a whole
            sentence for a screen reader and the tooltip, so the words themselves are kept out of the name.
          -->
          <div role="gridcell" :class="branchCell">
            <button
              type="button"
              :tabindex="tabindexOf(index)"
              class="gm-row-hover @container flex min-w-0 flex-auto cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left text-gm-text"
              :aria-pressed="branch.name === selectedBranch"
              :aria-describedby="hashId('local', index)"
              :title="sentence ? rowTitle(branch.name, sentence) : undefined"
              @click="$emit('select', branch.name)"
            >
              <GmIcon name="branch" :size="14" class="flex-none text-gm-muted" />
              <!--
                The name, and the mark where the counts would be. The mark never squeezes the name: where the two
                don't fit side by side it goes under the name, which is where the second line always is.
              -->
              <span class="flex min-w-0 flex-auto flex-wrap items-center justify-between gap-x-2">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="truncate font-mono text-[12px]" :title="sentence ? undefined : branch.name">{{ branch.name }}</span>
                  <span
                    v-if="branch.name === currentBranch"
                    class="flex-none rounded bg-gm-accent px-1.5 py-px text-[10px] font-bold tracking-[0.04em] text-gm-on-accent"
                  >
                    HEAD
                  </span>
                </span>
                <span
                  v-if="mark"
                  class="flex-none text-[11px]"
                  :class="mark.tone === 'muted' ? 'text-gm-muted' : 'text-gm-warn'"
                  aria-hidden="true"
                  data-testid="branch-tracking"
                  :data-kind="mark.tone"
                >
                  {{ mark.text }}
                </span>
                <span v-if="line" class="basis-full truncate text-[11px] text-gm-muted" aria-hidden="true" data-testid="branch-tracking">
                  {{ line }}
                </span>
              </span>
              <!-- Only when there are counts to show: an empty one would still take a gap of the row. -->
              <span v-if="!mark && syncLabel(branch)" class="flex-none text-[11px] text-gm-warn">{{ syncLabel(branch) }}</span>
              <span v-if="sentence" class="sr-only">{{ sentence }}</span>
              <span
                :id="hashId('local', index)"
                data-testid="branch-hash"
                aria-hidden="true"
                :class="[hashLabel, hashGivesWay(branch.name)]"
                :title="branch.tipHash"
              >
                {{ shortHash(branch.tipHash) }}
              </span>
            </button>
          </div>
          <div v-if="offersLocalCheckout(branch.name)" role="gridcell" :class="checkoutCell">
            <button
              type="button"
              :tabindex="tabindexOf(index)"
              :class="checkoutButton"
              :disabled="busy"
              @click="$emit('checkout', branch.name)"
            >
              {{ switching ? 'Switching…' : 'Checkout' }}
            </button>
          </div>
          <div v-if="offersDelete(branch.name)" role="gridcell" :class="deleteCell">
            <button
              type="button"
              :tabindex="tabindexOf(index)"
              :aria-label="whyLocalStays(branch) ? `Delete ${branch.name}` : deleteLabel('local', branch.name)"
              :title="whyLocalStays(branch) ?? deleteLabel('local', branch.name)"
              :class="iconButton"
              :disabled="busy"
              :aria-disabled="whyLocalStays(branch) ? 'true' : undefined"
              @click="pressLocalDelete(branch)"
            >
              <GmIcon name="trash" :size="15" />
            </button>
          </div>
        </div>
      </div>

      <h3 v-if="remoteBranches.length" class="mt-3.5 mb-1 px-2 text-[12px] font-semibold text-gm-soft">{{ remoteHeading }}</h3>
      <div v-if="remoteBranches.length" role="grid" aria-label="Remote branches" class="flex flex-col gap-0.5">
        <div
          v-for="(branch, index) in remoteBranches"
          :key="branch.name"
          role="row"
          data-list-row
          class="flex items-center gap-1 rounded-lg"
          :class="branch.name === selectedBranch ? 'bg-gm-selected' : 'bg-transparent'"
        >
          <div role="gridcell" :class="branchCell">
            <button
              type="button"
              :tabindex="tabindexOf(remoteRow(index))"
              class="gm-row-hover @container flex min-w-0 flex-auto cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left text-gm-soft"
              :aria-pressed="branch.name === selectedBranch"
              :aria-describedby="hashId('remote', index)"
              @click="$emit('select', branch.name)"
            >
              <GmIcon name="remote-branch" :size="14" class="flex-none text-gm-faint" />
              <span class="truncate font-mono text-[12px]" :title="branch.name">{{ branch.name }}</span>
              <span
                :id="hashId('remote', index)"
                data-testid="branch-hash"
                aria-hidden="true"
                :class="[hashLabel, '@max-[160px]:hidden']"
                class="ml-auto"
                :title="branch.tipHash"
              >
                {{ shortHash(branch.tipHash) }}
              </span>
            </button>
          </div>
          <div v-if="offersRemoteCheckout(branch.name)" role="gridcell" :class="checkoutCell">
            <button
              type="button"
              :tabindex="tabindexOf(remoteRow(index))"
              :class="checkoutButton"
              :disabled="busy"
              :title="`Create a local branch that tracks ${branch.name}, and switch to it`"
              @click="$emit('checkoutRemote', branch.name)"
            >
              {{ switching ? 'Switching…' : 'Checkout' }}
            </button>
          </div>
          <div v-if="offersDelete(branch.name)" role="gridcell" :class="deleteCell">
            <button
              type="button"
              :tabindex="tabindexOf(remoteRow(index))"
              :aria-label="deleteLabel('remote', branch.name)"
              :title="deleteLabel('remote', branch.name)"
              :class="iconButton"
              :disabled="busy"
              @click="emit('delete', { kind: 'remote', name: branch.name })"
            >
              <GmIcon name="trash" :size="15" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
