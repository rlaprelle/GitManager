<script setup lang="ts">
import { computed } from 'vue'
import type { Repository } from '@/types/git'
import { headLabel, pluralize } from '@/lib/format'
import { FETCH_STEP_LABELS, type FetchStep } from '@/lib/fetchAllWords'
import { type RepositoryView, repositoryDetails, repositoryRowName } from '@/lib/repositoryList'
import { worktreesLabel } from '@/lib/worktrees'
import GmIcon from './GmIcon.vue'
import RepositoryMarks from './RepositoryMarks.vue'

const props = defineProps<{
  repository: Repository
  selected: boolean
  pinned: boolean
  view: RepositoryView
  /** Where it is while every repository is fetched: shown instead of its marks. */
  fetchStep?: FetchStep
  /** For a worktree, the name of the repository it is listed under. */
  repositoryName?: string
  /** How many worktrees can be folded away under it: none, and there is no button for them. */
  worktreeCount?: number
  /** Whether they show. */
  unfolded?: boolean
  /** Shared by the row's buttons: they are one Tab stop of the list (`useListKeys`). */
  tabindex: 0 | -1
}>()

defineEmits<{ select: []; togglePin: []; remove: []; toggleFold: [] }>()

const compact = computed(() => props.view === 'compact')
const isWorktree = computed(() => props.repository.worktreeOf !== null)
const rowName = computed(() =>
  repositoryRowName(props.repository, {
    fetching: props.fetchStep && FETCH_STEP_LABELS[props.fetchStep],
    repositoryName: props.repositoryName,
    worktreeCount: props.worktreeCount,
  }),
)
const pinLabel = computed(() => `${props.pinned ? 'Unpin' : 'Pin'} ${props.repository.name}`)

/**
 * Shown under the mouse or with the keyboard's focus. Not with any focus: a click leaves it on the row, which would hide
 * the open repository's count until something else is clicked.
 */
const shownWhenWanted = 'opacity-0 group-has-[:focus-visible]:opacity-100 group-hover:opacity-100'

/**
 * The buttons take the marks' place, however wide that is. The box that holds the branch and the marks keeps its size, so
 * the name never moves: the marks are only hidden, and the branch leaves the flow, to end where the buttons begin. A
 * worktree has no such buttons (it is listed with its repository), so nothing gives way.
 */
const marks = computed(() => ['flex-none whitespace-nowrap', !isWorktree.value && 'group-has-[:focus-visible]:invisible group-hover:invisible'])
const besideButtons = computed(
  () =>
    !isWorktree.value &&
    'group-has-[:focus-visible]:absolute group-has-[:focus-visible]:inset-x-0 group-has-[:focus-visible]:pr-12 group-hover:absolute group-hover:inset-x-0 group-hover:pr-12',
)
const nameLook = computed(() => [isWorktree.value ? 'font-medium' : 'font-semibold', props.repository.problem ? 'text-gm-muted' : isWorktree.value && 'text-gm-soft'])

/**
 * The least of the branch that is left beside a long name. A worktree is often called after its repository, so only the end
 * of its name tells it from the others: its branch gives way down to its ellipsis before the name is cut.
 */
const leastOfBranch = computed(() => (props.repository.problem ? 'min-w-20' : isWorktree.value ? 'min-w-3' : 'min-w-11'))

/** A worktree stands in from its repository, beside a line that runs on over the gap between the rows. */
const indent = computed(
  () =>
    isWorktree.value &&
    `pl-4 before:absolute before:bottom-0 before:left-[15px] before:w-px before:bg-gm-line-strong before:content-[''] ${compact.value ? 'before:-top-px' : 'before:-top-0.5'}`,
)

const action =
  'inline-flex cursor-pointer items-center justify-center border-0 bg-transparent text-gm-muted hover:bg-gm-hover hover:text-gm-text focus-visible:opacity-100'
</script>

<!--
  A row is a button that opens the repository with others beside it, each in a cell of its own: buttons can't be nested.
  Its name is the same in both views, and its title, which is also its description, says what a compact row can't.
  The button for its worktrees has a place of its own at the row's end, which the others stay clear of however wide it is.
-->
<template>
  <div role="row" data-list-row class="group relative flex rounded-lg" :class="[selected && 'bg-gm-selected', indent]">
    <div role="none" class="relative min-w-0 flex-auto">
      <div role="gridcell">
        <button
          type="button"
          :tabindex="tabindex"
          class="gm-row-hover w-full cursor-pointer rounded-lg border-0 bg-transparent text-left text-gm-text"
          :class="compact ? 'flex h-7 items-center gap-2 pr-2 pl-2.5' : 'flex items-start gap-2.5 px-2.5 py-2'"
          :aria-label="rowName"
          :title="repositoryDetails(repository, { repositoryName })"
          :aria-pressed="selected"
          @click="$emit('select')"
        >
          <template v-if="compact">
            <span class="min-w-0 flex-[0_1_auto] truncate" :class="nameLook">{{ repository.name }}</span>
            <span class="relative flex flex-[1_1000_0] items-center gap-2">
              <span class="h-7 w-0 flex-auto text-[12px] leading-7" :class="[leastOfBranch, repository.problem ? 'text-gm-warn' : 'text-gm-muted']">
                <span class="block truncate" :class="[besideButtons, repository.problem && !isWorktree && 'pr-6']">{{ repository.problem ?? headLabel(repository.currentBranch) }}</span>
              </span>
              <RepositoryMarks :class="marks" :repository="repository" :fetch-step="fetchStep" />
              <span
                v-if="repository.changedFileCount > 0"
                class="rounded-full bg-gm-warn-bg px-1.5 py-px text-[11px] text-gm-warn"
                :class="marks"
                data-testid="changed-count"
              >
                {{ repository.changedFileCount }}
              </span>
            </span>
          </template>

          <template v-else>
            <GmIcon :name="pinned && !isWorktree ? 'pin' : 'folder'" :stroke-width="1.8" class="mt-px flex-none text-gm-muted" />
            <span class="flex min-w-0 flex-auto flex-col gap-[3px]">
              <span class="flex items-center justify-between gap-2">
                <span class="truncate" :class="nameLook">{{ repository.name }}</span>
                <span
                  v-if="repository.changedFileCount > 0"
                  class="flex-none rounded-full bg-gm-warn-bg px-[7px] py-px text-[11px] text-gm-warn"
                  data-testid="changed-count"
                >
                  {{ repository.changedFileCount }} changed
                </span>
              </span>
              <span class="truncate font-mono text-[11px] text-gm-faint">{{ repository.path }}</span>
              <span v-if="repository.problem" class="truncate text-[12px] text-gm-warn" :class="!isWorktree && 'pr-6 group-has-[:focus-visible]:pr-12 group-hover:pr-12'">{{ repository.problem }}</span>
              <span v-else class="relative flex items-center gap-2">
                <span class="h-[18px] w-0 flex-auto text-[12px] leading-[18px] text-gm-muted">
                  <span class="block truncate" :class="besideButtons">
                    on {{ headLabel(repository.currentBranch) }}<span v-if="repository.stashCount > 0" data-testid="repo-stashes"> · {{ pluralize(repository.stashCount, 'stash', 'stashes') }}</span>
                  </span>
                </span>
                <RepositoryMarks :class="marks" :repository="repository" :fetch-step="fetchStep" />
              </span>
            </span>
          </template>
        </button>
      </div>
      <div v-if="!isWorktree" role="none" class="absolute flex gap-0.5" :class="compact ? 'top-[3px] right-1.5' : 'right-1.5 bottom-1.5'">
        <div role="gridcell" class="flex">
          <button
            type="button"
            :tabindex="tabindex"
            :aria-label="pinLabel"
            :title="pinned ? `Unpin ${repository.name}` : `Keep ${repository.name} at the top of the list`"
            :class="[action, shownWhenWanted, compact ? 'size-[22px] rounded-[5px]' : 'size-6 rounded-md']"
            @click="$emit('togglePin')"
          >
            <GmIcon name="pin" :size="14" />
          </button>
        </div>
        <div role="gridcell" class="flex">
          <!-- Always in sight on a repository that can't be read, since removing it is the fix. -->
          <button
            type="button"
            :tabindex="tabindex"
            :aria-label="`Remove ${repository.name} from the list`"
            :title="`Remove ${repository.name} from the list`"
            :class="[action, repository.problem ? 'opacity-100' : shownWhenWanted, compact ? 'size-[22px] rounded-[5px]' : 'size-6 rounded-md']"
            @click="$emit('remove')"
          >
            <GmIcon name="remove" :size="14" />
          </button>
        </div>
      </div>
    </div>
    <div v-if="worktreeCount" role="gridcell" class="mr-0.5 flex flex-none" :class="compact ? 'self-center' : 'mb-1.5 self-end'">
      <button
        type="button"
        :tabindex="tabindex"
        :aria-label="worktreesLabel(repository.name)"
        :aria-expanded="unfolded"
        :title="pluralize(worktreeCount, 'worktree', 'worktrees')"
        class="gap-1 px-1.5 text-[12px]"
        :class="[action, compact ? 'h-[22px] rounded-[5px]' : 'h-6 rounded-md']"
        @click="$emit('toggleFold')"
      >
        {{ worktreeCount }}
        <GmIcon :name="unfolded ? 'chevron-down' : 'chevron-right'" :size="13" />
      </button>
    </div>
  </div>
</template>
