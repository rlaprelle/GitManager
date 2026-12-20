<script setup lang="ts">
import { FILTERS, type FilterCounts, type RepositoryFilter, filterName } from '@/lib/repositoryFilter'
import GmIcon, { type IconName } from './GmIcon.vue'

const props = defineProps<{
  counts: FilterCounts
  /** The one that is on, or null. */
  filter: RepositoryFilter | null
}>()

const emit = defineEmits<{
  /** A filter to turn on in place of any other, or null to show everything again. */
  choose: [filter: RepositoryFilter | null]
}>()

/** The arrows point as the ones on the rows do: up is to push. 'Any' is the word itself. */
const ICONS: Readonly<Record<Exclude<RepositoryFilter, 'any'>, IconName>> = {
  changes: 'pencil',
  push: 'arrow-up',
  pull: 'arrow-down',
  problem: 'warning',
}

function toggle(filter: RepositoryFilter): void {
  emit('choose', filter === props.filter ? null : filter)
}

/** On, a button has the accent for its colour, which is the focus ring's: there the ring is dark, with the accent around it. */
const ON = 'border-gm-accent bg-gm-accent font-semibold text-gm-on-accent focus-visible:-outline-offset-3 focus-visible:outline-gm-on-accent'

function look(filter: RepositoryFilter): string {
  if (filter === props.filter) return ON
  if (props.counts[filter] === 0) return 'border-gm-line bg-transparent text-gm-faint hover:bg-gm-hover'
  return 'border-gm-chip-line bg-gm-chip text-gm-chip-text hover:bg-gm-hover'
}
</script>

<template>
  <!-- Buttons that are pressed or not, rather than radio buttons, since the one that is on can be taken off. -->
  <div role="group" aria-label="Filter repositories" class="mx-2 mb-2 flex flex-none gap-[3px]">
    <!-- The padding is the least there can be, for counts of three digits: the buttons share what is left of the line. -->
    <button
      v-for="each in FILTERS"
      :key="each"
      type="button"
      :aria-pressed="each === filter"
      :aria-label="filterName(each, counts[each])"
      :title="filterName(each, counts[each])"
      :data-empty="counts[each] === 0"
      class="inline-flex h-6 flex-auto cursor-pointer items-center justify-center gap-[3px] rounded-md border px-0.5 text-[11px] whitespace-nowrap"
      :class="look(each)"
      @click="toggle(each)"
    >
      <template v-if="each === 'any'">Any</template>
      <GmIcon v-else :name="ICONS[each]" :size="12" class="flex-none" />
      {{ counts[each] }}
    </button>
  </div>
</template>
