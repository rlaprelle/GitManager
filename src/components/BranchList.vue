<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef, watch } from 'vue'
import type { ListedBranch, LocalBranch, RemoteBranch } from '@/types/git'
import { useFindBox } from '@/composables/useFindBox'
import { useListKeys } from '@/composables/useListKeys'
import { checkedOutRefusal } from '@/lib/deleteBranch'
import { isFinding, matchingBranches } from '@/lib/find'
import { shortHash, syncLabel } from '@/lib/format'
import { remoteNamesOf } from '@/lib/refs'
import { trackingLine, trackingMark, trackingOf, trackingSentence } from '@/lib/tracking'
import { checkoutHeldRefusal, deleteHeldRefusal, heldSentence } from '@/lib/worktrees'
import FindBox from './FindBox.vue'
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
    /** What is typed in the box that finds a branch: only the branches with every word of it in their names show. */
    findText?: string
  }>(),
  {
    canCheckout: true,
    checkoutableRemotes: () => [],
    busy: false,
    switching: false,
    deleting: null,
    canCreateBranch: true,
    canDelete: true,
    findText: '',
  },
)

const emit = defineEmits<{
  /** A branch was clicked, or pressed with Enter or Space: show its newest commit now. */
  select: [name: string]
  /** The arrow keys moved to a branch: select it at once, and show its newest commit when they stop. */
  move: [name: string]
  checkout: [name: string]
  checkoutRemote: [name: string]
  newBranch: []
  /** Checkout was pressed on a branch that can't be checked out here: `reason` says why. */
  checkoutRefused: [reason: string]
  delete: [branch: ListedBranch]
  /** Delete was pressed on a branch that can't be deleted: `reason` says why. */
  deleteRefused: [reason: string]
  /** What is typed in the find box changed. */
  find: [text: string]
}>()

/** The branches the find box leaves. Only which rows show: what a row says about tracking is worked out from every branch. */
const found = computed(() => matchingBranches({ local: props.localBranches, remote: props.remoteBranches }, props.findText))
const finding = computed(() => isFinding(props.findText))
const noMatch = computed(() =>
  finding.value && rowNames.value.length === 0 ? `No branches match “${props.findText.trim()}”` : '',
)

/**
 * Local and Remote are one list for the keys, the local branches first: Down from the last local branch
 * goes to the first remote one, and the selected branch, wherever it is, is the one Tab stop. They share
 * one selection, so two lists would leave one of them with a Tab stop that meant nothing. Every button
 * of a row takes the row's tabindex, Checkout and Delete too, though they are only on the selected row.
 */
const rowNames = computed(() => [...found.value.local, ...found.value.remote].map((branch) => branch.name))
const remoteRow = (index: number) => found.value.local.length + index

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

/** Why a local branch can't be checked out here, or null when it can: git allows a branch in one folder at a time. */
const whyNoCheckout = ({ name, checkedOutIn }: LocalBranch) => (checkedOutIn === undefined ? null : checkoutHeldRefusal(name, checkedOutIn))

/** Checkout on such a branch is `aria-disabled`, as Delete is on one that stays (`pressLocalDelete`). */
function pressLocalCheckout(branch: LocalBranch): void {
  const reason = whyNoCheckout(branch)
  if (reason === null) emit('checkout', branch.name)
  else emit('checkoutRefused', reason)
}

/** Like Checkout, Delete shows on the selected branch only. Where it can't be used it says why, rather than going missing. */
function offersDelete(name: string): boolean {
  return props.canDelete && name === props.selectedBranch
}

/**
 * Why a local branch can't be deleted, or null when it can. A remote branch always can be asked about: whether
 * it is its remote's default is the remote's to say, when the delete runs.
 */
function whyLocalStays({ name, checkedOutIn }: LocalBranch): string | null {
  if (name === props.currentBranch) return checkedOutRefusal(name)
  return checkedOutIn === undefined ? null : deleteHeldRefusal(name, checkedOutIn)
}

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
  const names = remoteNamesOf(found.value.remote, props.remotes)
  // A ref a removed remote left behind belongs to no remote: then there is no name to give.
  return names.length ? `Remote · ${names.join(', ')}` : 'Remote'
})

/**
 * Each local branch with what its row says about tracking: a mark where its counts would be ('local only'),
 * or a second line for what takes a branch's name to say ('tracks team/main'). `sentences` says the same in full, and
 * names the other folder that has the branch checked out.
 */
const localRows = computed(() =>
  found.value.local.map((branch) => {
    const tracking = trackingOf(branch, { remote: props.remoteBranches, remotes: props.remotes })
    const held = branch.checkedOutIn === undefined ? null : heldSentence(branch.checkedOutIn)
    const sentences = [trackingSentence(tracking), held].filter((sentence) => sentence !== null)
    return { branch, mark: trackingMark(tracking), line: trackingLine(tracking), sentences }
  }),
)

/**
 * The tooltip of a row that has something to say about its branch: the branch's name, which the row may
 * have cut short, then the sentences. It is the whole row's, the name included: a tooltip on the name
 * alone would be the one shown there, and the sentences would be hidden wherever the pointer is likeliest.
 */
const rowTitle = (name: string, sentences: string[]) => [name, ...sentences].join('\n')

/**
 * Same muted mono as the history's hash column, so a branch can be matched to its commit by eye. Where the
 * selected row's buttons squeeze it, the hash gives way: the name says which branch they are about.
 */
const hashLabel = 'flex-none font-mono text-[11px] text-gm-subtle'

/** What a row leaves out where its buttons squeeze it: its hash, and the icon of a branch checked out elsewhere, which its Checkout says. */
const hiddenWhereNarrow = '@max-[160px]:hidden'

/** The checked-out branch's row has its badge and sync state to fit in too, so its hash goes sooner. */
const hashGivesWay = (name: string) => (name === props.currentBranch ? '@max-[220px]:hidden' : hiddenWhereNarrow)

/**
 * The hash is the button's description, not part of its name: the name stays the branch (plus HEAD and
 * sync state), so a screen reader says "main" first and finding a branch by name doesn't need its hash.
 */
const listId = useId()
/** Names the pane by its heading, a region of its own. */
const headingId = useId()
const hashId = (side: 'local' | 'remote', index: number) => `${listId}-${side}-hash-${index}`

/** A branch's own button, once it is drawn, if it is shown. */
function buttonOf(name: string | undefined): HTMLButtonElement | null | undefined {
  const rows = scroller.value?.querySelectorAll('[data-list-row]')
  return rows?.[rowNames.value.findIndex((shown) => shown === name)]?.querySelector('button')
}

async function focusBranch(name: string | undefined): Promise<void> {
  await nextTick()
  const button = buttonOf(name)
  button?.scrollIntoView?.({ block: 'nearest' })
  button?.focus({ preventScroll: true })
}

/** The box that finds a branch: on screen only when wanted, and gone again once it has found one. */
const {
  shown: findShown,
  box: findBox,
  open: openFind,
  close: closeFind,
  toggle: toggleFind,
} = useFindBox({ clear: () => emit('find', ''), startsShown: props.findText !== '' })
defineExpose({ openFind })

/** The branch the keys start from: the selected one, or the first shown (a detached HEAD selects none). */
const startingBranch = () => props.selectedBranch ?? rowNames.value[0]

const searchButton = useTemplateRef<HTMLButtonElement>('searchButton')

/** Esc in the empty box: the box goes, and the keyboard to the list, or to the search button when it has no branch. */
async function closeToList(): Promise<void> {
  closeFind()
  const name = startingBranch()
  if (name === undefined) searchButton.value?.focus()
  else await focusBranch(name)
}

// What is found starts at its first match, the one Enter selects; with the text gone, the selected branch is shown again.
// After the rows are drawn ('post'), and only while the list is: there is always a scroller then.
watch(
  () => props.findText,
  () => {
    if (finding.value) scroller.value!.scrollTop = 0
    else buttonOf(startingBranch())?.scrollIntoView?.({ block: 'nearest' })
  },
  { flush: 'post' },
)

/** Enter in the box: selects the first match (never checks it out), and shows it among all the others again, the box gone. */
function selectFirstMatch(): void {
  const [first] = rowNames.value
  if (!finding.value || first === undefined) return
  emit('select', first)
  closeFind()
  void focusBranch(first)
}

/** Down in the box: to the first match, as if the keys had moved there. With nothing typed, to the selected branch. */
function goToMatches(): void {
  const [first] = rowNames.value
  if (finding.value && first !== undefined && first !== props.selectedBranch) emit('move', first)
  void focusBranch(finding.value ? first : startingBranch())
}

/** Esc on a row clears the text, showing every branch again; in the box, the box has its own say. */
function onEscape(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (props.findText !== '') emit('find', '')
}

const iconButton =
  'inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-gm-soft hover:bg-gm-hover disabled:cursor-default disabled:text-gm-disabled disabled:hover:bg-transparent aria-disabled:cursor-default aria-disabled:text-gm-disabled aria-disabled:hover:bg-transparent'

const checkoutButton =
  'h-7 cursor-pointer rounded-md border border-gm-checkout-line bg-gm-checkout px-2.5 text-[12px] text-gm-chip-text disabled:cursor-default disabled:text-gm-disabled aria-disabled:cursor-default aria-disabled:text-gm-disabled'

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
    :aria-labelledby="headingId"
    class="flex min-h-0 flex-auto flex-col border-t border-gm-line pt-3 max-[860px]:max-h-[440px] min-[860px]:min-h-[156px] min-[860px]:basis-0"
    @keydown.esc="onEscape"
  >
    <!-- Only the rows scroll: the heading and its buttons stay in sight however long the list is. -->
    <div class="flex flex-none items-center justify-between px-4 pb-2">
      <h2 :id="headingId" class="m-0 text-[11px] font-semibold tracking-[0.08em] text-gm-muted uppercase">Branches</h2>
      <div class="flex items-center gap-0.5">
        <button
          ref="searchButton"
          type="button"
          aria-label="Find a branch"
          aria-keyshortcuts="Control+B"
          :aria-expanded="findShown"
          title="Find a branch (Ctrl+B)"
          :class="iconButton"
          @click="toggleFind"
        >
          <GmIcon name="find" />
        </button>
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
    </div>

    <FindBox
      v-if="findShown"
      ref="findBox"
      :text="findText"
      label="Find a branch"
      hint="Ctrl B"
      :no-match="noMatch"
      @find="$emit('find', $event)"
      @enter="selectFirstMatch"
      @down="goToMatches"
      @close="closeToList"
    />

    <!--
      Two grids, one under each heading, so that a screen reader says which kind of branch a row is and
      its place among them; one list for the keys, which are heard here, on what holds both. A grid, not
      a listbox: a row has Checkout and Delete beside the button that selects it. Each button is a cell.
    -->
    <div ref="scroller" class="min-h-0 flex-auto overflow-auto px-2 pb-3" @keydown="onKeydown">
      <h3 v-if="found.local.length" class="mt-1 mb-1 px-2 text-[12px] font-semibold text-gm-soft">Local</h3>
      <div v-if="found.local.length" role="grid" aria-label="Local branches" class="flex flex-col gap-0.5">
        <div
          v-for="({ branch, mark, line, sentences }, index) in localRows"
          :key="branch.name"
          role="row"
          data-list-row
          class="flex items-center gap-1 rounded-lg"
          :class="branch.name === selectedBranch ? 'bg-gm-selected' : 'bg-transparent'"
        >
          <!--
            What the row says of its branch is for the eye (the mark, the second line, the icon) and in whole
            sentences for a screen reader and the tooltip, so the words themselves are kept out of the name.
          -->
          <div role="gridcell" :class="branchCell">
            <button
              type="button"
              :tabindex="tabindexOf(index)"
              class="gm-row-hover @container flex min-w-0 flex-auto cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 py-[7px] text-left text-gm-text"
              :aria-pressed="branch.name === selectedBranch"
              :aria-describedby="hashId('local', index)"
              :title="sentences.length ? rowTitle(branch.name, sentences) : undefined"
              @click="$emit('select', branch.name)"
            >
              <GmIcon name="branch" :size="14" class="flex-none text-gm-muted" />
              <!--
                The name, and the mark where the counts would be. The mark never squeezes the name: where the two
                don't fit side by side it goes under the name, which is where the second line always is.
              -->
              <span class="flex min-w-0 flex-auto flex-wrap items-center justify-between gap-x-2">
                <span class="flex min-w-0 items-center gap-2">
                  <span class="truncate font-mono text-[12px]" :title="sentences.length ? undefined : branch.name">{{ branch.name }}</span>
                  <span
                    v-if="branch.name === currentBranch"
                    class="flex-none rounded bg-gm-accent px-1.5 py-px text-[10px] font-bold tracking-[0.04em] text-gm-on-accent"
                  >
                    HEAD
                  </span>
                  <GmIcon v-if="branch.checkedOutIn !== undefined" name="worktree" :size="13" class="flex-none text-gm-muted" :class="hiddenWhereNarrow" data-testid="branch-held" />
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
              <span v-if="sentences.length" class="sr-only">{{ sentences.join('. ') }}</span>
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
              :aria-disabled="whyNoCheckout(branch) ? 'true' : undefined"
              :title="whyNoCheckout(branch) ?? undefined"
              @click="pressLocalCheckout(branch)"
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

      <h3 v-if="found.remote.length" class="mt-3.5 mb-1 px-2 text-[12px] font-semibold text-gm-soft">{{ remoteHeading }}</h3>
      <div v-if="found.remote.length" role="grid" aria-label="Remote branches" class="flex flex-col gap-0.5">
        <div
          v-for="(branch, index) in found.remote"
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
                :class="[hashLabel, hiddenWhereNarrow]"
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
