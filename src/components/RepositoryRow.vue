<script setup lang="ts">
import { computed } from 'vue'
import type { Repository } from '@/types/git'
import { headLabel, pluralize } from '@/lib/format'
import { type RepositoryView, repositoryDetails, repositoryRowName } from '@/lib/repositoryList'
import { repositoryMark } from '@/lib/tracking'
import GmIcon from './GmIcon.vue'

const props = defineProps<{
  repository: Repository
  selected: boolean
  pinned: boolean
  view: RepositoryView
  /** Shared by the row's buttons: they are one Tab stop of the list (`useListKeys`). */
  tabindex: 0 | -1
}>()

defineEmits<{ select: []; togglePin: []; remove: [] }>()

const compact = computed(() => props.view === 'compact')
/** How the checked-out branch stands with its remote, as the branch list marks it. */
const mark = computed(() => props.repository.sync && repositoryMark(props.repository.sync))
const pinLabel = computed(() => `${props.pinned ? 'Unpin' : 'Pin'} ${props.repository.name}`)

/**
 * Shown under the mouse or with the keyboard's focus. Not with any focus: a click leaves it on the row, which would hide
 * the open repository's count until something else is clicked.
 */
const shownWhenWanted = 'opacity-0 group-has-[:focus-visible]:opacity-100 group-hover:opacity-100'

/**
 * The buttons take the marks' place, however wide that is. The box that holds the branch and the marks keeps its size, so
 * the name never moves: the marks are only hidden, and the branch leaves the flow, to end where the buttons begin.
 */
const marks = 'flex-none whitespace-nowrap group-has-[:focus-visible]:invisible group-hover:invisible'
const besideButtons =
  'group-has-[:focus-visible]:absolute group-has-[:focus-visible]:inset-x-0 group-has-[:focus-visible]:pr-12 group-hover:absolute group-hover:inset-x-0 group-hover:pr-12'

const action =
  'inline-flex cursor-pointer items-center justify-center border-0 bg-transparent text-gm-muted hover:bg-gm-hover hover:text-gm-text focus-visible:opacity-100'
</script>

<!--
  A row is a button that opens the repository with others beside it, each in a cell of its own: buttons can't be nested.
  Its name is the same in both views, and its title, which is also its description, says what a compact row can't.
-->
<template>
  <div role="row" data-list-row class="group relative">
    <div role="gridcell">
      <button
        type="button"
        :tabindex="tabindex"
        class="gm-row-hover w-full cursor-pointer rounded-lg border-0 text-left text-gm-text"
        :class="[selected ? 'bg-gm-selected' : 'bg-transparent', compact ? 'flex h-7 items-center gap-2 pr-2 pl-2.5' : 'flex items-start gap-2.5 px-2.5 py-2']"
        :aria-label="repositoryRowName(repository)"
        :title="repositoryDetails(repository)"
        :aria-pressed="selected"
        @click="$emit('select')"
      >
        <template v-if="compact">
          <span class="min-w-0 flex-[0_1_auto] truncate font-semibold" :class="repository.problem && 'text-gm-muted'">{{ repository.name }}</span>
          <span class="relative flex flex-[1_1000_0] items-center gap-2">
            <span class="h-7 w-0 flex-auto text-[12px] leading-7" :class="repository.problem ? 'min-w-20 text-gm-warn' : 'min-w-11 text-gm-muted'">
              <span class="block truncate" :class="[besideButtons, repository.problem && 'pr-6']">{{ repository.problem ?? headLabel(repository.currentBranch) }}</span>
            </span>
            <span v-if="mark" class="text-[11px]" :class="[marks, mark.tone === 'muted' ? 'text-gm-muted' : 'text-gm-warn']" data-testid="sync-mark" :data-kind="mark.tone">
              {{ mark.text }}
            </span>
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
          <GmIcon :name="pinned ? 'pin' : 'folder'" :stroke-width="1.8" class="mt-px flex-none text-gm-muted" />
          <span class="flex min-w-0 flex-auto flex-col gap-[3px]">
            <span class="flex items-center justify-between gap-2">
              <span class="truncate font-semibold" :class="repository.problem && 'text-gm-muted'">{{ repository.name }}</span>
              <span
                v-if="repository.changedFileCount > 0"
                class="flex-none rounded-full bg-gm-warn-bg px-[7px] py-px text-[11px] text-gm-warn"
                data-testid="changed-count"
              >
                {{ repository.changedFileCount }} changed
              </span>
            </span>
            <span class="truncate font-mono text-[11px] text-gm-faint">{{ repository.path }}</span>
            <span v-if="repository.problem" class="truncate pr-6 text-[12px] text-gm-warn group-has-[:focus-visible]:pr-12 group-hover:pr-12">{{ repository.problem }}</span>
            <span v-else class="relative flex items-center gap-2">
              <span class="h-[18px] w-0 flex-auto text-[12px] leading-[18px] text-gm-muted">
                <span class="block truncate" :class="besideButtons">
                  on {{ headLabel(repository.currentBranch) }}<span v-if="repository.stashCount > 0" data-testid="repo-stashes"> · {{ pluralize(repository.stashCount, 'stash', 'stashes') }}</span>
                </span>
              </span>
              <span v-if="mark" class="text-[11px]" :class="[marks, mark.tone === 'muted' ? 'text-gm-muted' : 'text-gm-warn']" data-testid="sync-mark" :data-kind="mark.tone">
                {{ mark.text }}
              </span>
            </span>
          </span>
        </template>
      </button>
    </div>
    <div role="none" class="absolute flex gap-0.5" :class="compact ? 'top-[3px] right-1.5' : 'right-1.5 bottom-1.5'">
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
</template>
