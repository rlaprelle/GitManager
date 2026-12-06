<script setup lang="ts">
import { shortHash } from '@/lib/format'

/**
 * A submodule's diff: the commit the last commit recorded for it, the one checked out in it now, and whether
 * its own files have changes. Its files are another repository's, so they aren't listed.
 */
defineProps<{ from: string | null; to: string | null; changesInside: boolean }>()
</script>

<template>
  <div data-testid="submodule-change" class="flex flex-col gap-3 px-4 py-3 font-sans text-[12px]">
    <p class="m-0 text-gm-muted">A submodule: a repository of its own inside this one, so its files aren’t listed here.</p>
    <dl class="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5">
      <dt class="text-gm-muted">In the last commit</dt>
      <dd class="m-0 font-mono text-gm-code-text" data-testid="submodule-from" :title="from ?? undefined">
        {{ from ? shortHash(from) : 'Not there: added since' }}
      </dd>
      <dt class="text-gm-muted">Checked out now</dt>
      <dd class="m-0 font-mono text-gm-code-text" data-testid="submodule-to" :title="to ?? undefined">
        {{ to ? shortHash(to) : 'Not there: removed since' }}
      </dd>
      <dt class="text-gm-muted">Its own files</dt>
      <dd class="m-0" :class="changesInside ? 'text-gm-warn' : 'text-gm-code-text'">
        {{ changesInside ? 'Have uncommitted changes' : 'No changes' }}
      </dd>
    </dl>
  </div>
</template>
