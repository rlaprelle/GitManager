<script setup lang="ts">
export type IconName =
  | 'logo'
  | 'branch'
  | 'remote-branch'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'trash'
  | 'plus'
  | 'minus'
  | 'folder'
  | 'compare'
  | 'back'
  | 'swap'
  | 'remove'
  | 'warning'
  | 'clone'
  | 'merge'
  | 'arrow-right'
  | 'arrow-left'
  | 'arrow-up'
  | 'arrow-down'
  | 'chevron-right'
  | 'chevron-down'
  | 'check'
  | 'info'
  | 'copy'
  | 'pencil'
  | 'undo'
  | 'stash'
  | 'list-options'
  | 'pin'
  | 'find'
  | 'worktree'

withDefaults(defineProps<{ name: IconName; size?: number; strokeWidth?: number }>(), {
  size: 16,
  strokeWidth: 2,
})
</script>

<!-- Stroke icons from the design; colour follows the surrounding text colour. -->
<template>
  <svg
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    aria-hidden="true"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <template v-if="name === 'logo'">
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="6" cy="18" r="2.5" />
      <circle cx="18" cy="9" r="2.5" />
      <path d="M6 8.5v7" />
      <path d="M18 11.5c0 4-6 3-11 5" />
    </template>
    <template v-else-if="name === 'branch'">
      <circle cx="6" cy="5" r="2" />
      <circle cx="6" cy="19" r="2" />
      <circle cx="18" cy="7" r="2" />
      <path d="M6 7v10" />
      <path d="M18 9c0 5-6 4-12 8" />
    </template>
    <template v-else-if="name === 'remote-branch'">
      <path d="M4 15a4 4 0 0 1 3-6.9A5 5 0 0 1 16.6 9 3.5 3.5 0 0 1 19 15.8" />
      <path d="M12 12v8" />
      <path d="M9 17l3 3 3-3" />
    </template>
    <template v-else-if="name === 'fetch'">
      <path d="M20 12a8 8 0 1 1-2.3-5.7" />
      <path d="M20 4v5h-5" />
    </template>
    <template v-else-if="name === 'pull'">
      <path d="M12 4v13" />
      <path d="M6 11l6 6 6-6" />
      <path d="M5 20h14" />
    </template>
    <template v-else-if="name === 'push'">
      <path d="M12 20V7" />
      <path d="M6 13l6-6 6 6" />
      <path d="M5 4h14" />
    </template>
    <template v-else-if="name === 'warning'">
      <path d="M12 4 2.5 20h19L12 4z" />
      <path d="M12 10v4.5" />
      <path d="M12 17.5h.01" />
    </template>
    <template v-else-if="name === 'remove'">
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </template>
    <template v-else-if="name === 'trash'">
      <path d="M4 7h16" />
      <path d="M9 7V4.5h6V7" />
      <path d="M6.5 7l1 13h9l1-13" />
      <path d="M10 11v5.5" />
      <path d="M14 11v5.5" />
    </template>
    <template v-else-if="name === 'plus'">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </template>
    <template v-else-if="name === 'minus'">
      <path d="M5 12h14" />
    </template>
    <template v-else-if="name === 'folder'">
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
    </template>
    <template v-else-if="name === 'clone'">
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z" />
      <path d="M12 10.5v6" />
      <path d="M9.5 14l2.5 2.5 2.5-2.5" />
    </template>
    <template v-else-if="name === 'compare'">
      <rect x="3" y="4" width="7.5" height="16" rx="1.5" />
      <rect x="13.5" y="4" width="7.5" height="16" rx="1.5" />
    </template>
    <template v-else-if="name === 'back'">
      <path d="M15 6l-6 6 6 6" />
    </template>
    <template v-else-if="name === 'merge'">
      <circle cx="6" cy="5" r="2" />
      <circle cx="6" cy="19" r="2" />
      <circle cx="18" cy="12" r="2" />
      <path d="M6 7v10" />
      <path d="M6 8c0 3 5 4 10 4" />
    </template>
    <template v-else-if="name === 'arrow-right'">
      <path d="M5 12h14" />
      <path d="M13 6l6 6-6 6" />
    </template>
    <template v-else-if="name === 'arrow-left'">
      <path d="M19 12H5" />
      <path d="M11 6l-6 6 6 6" />
    </template>
    <template v-else-if="name === 'arrow-up'">
      <path d="M12 20V5" />
      <path d="M6 11l6-6 6 6" />
    </template>
    <template v-else-if="name === 'arrow-down'">
      <path d="M12 4v15" />
      <path d="M6 13l6 6 6-6" />
    </template>
    <template v-else-if="name === 'chevron-right'">
      <path d="M9 6l6 6-6 6" />
    </template>
    <template v-else-if="name === 'chevron-down'">
      <path d="M6 9l6 6 6-6" />
    </template>
    <template v-else-if="name === 'check'">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </template>
    <template v-else-if="name === 'info'">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5.5" />
      <path d="M12 7.5h.01" />
    </template>
    <template v-else-if="name === 'pencil'">
      <path d="M4 20h4L18.5 9.5a2.828 2.828 0 1 0-4-4L4 16v4" />
      <path d="M13.5 6.5l4 4" />
    </template>
    <template v-else-if="name === 'copy'">
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v9A1.5 1.5 0 0 0 5 15.5h3.5" />
    </template>
    <template v-else-if="name === 'swap'">
      <path d="M4 8h14" />
      <path d="M14 4l4 4-4 4" />
      <path d="M20 16H6" />
      <path d="M10 12l-4 4 4 4" />
    </template>
    <template v-else-if="name === 'undo'">
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </template>
    <template v-else-if="name === 'find'">
      <circle cx="11" cy="11" r="6" />
      <path d="M20 20l-4.5-4.5" />
    </template>
    <template v-else-if="name === 'pin'">
      <path d="M9 4h6" />
      <path d="M10 4v6l-3 4h10l-3-4V4" />
      <path d="M12 14v6" />
    </template>
    <template v-else-if="name === 'list-options'">
      <path d="M4 7h10" />
      <path d="M18 7h2" />
      <circle cx="16" cy="7" r="2" />
      <path d="M4 17h2" />
      <path d="M10 17h10" />
      <circle cx="8" cy="17" r="2" />
    </template>
    <template v-else-if="name === 'worktree'">
      <path d="M5 3v12.5a2.5 2.5 0 0 0 2.5 2.5H13" />
      <path d="M5 8h8" />
      <rect x="13" y="4.5" width="8" height="7" rx="1.5" />
      <rect x="13" y="14.5" width="8" height="7" rx="1.5" />
    </template>
    <template v-else-if="name === 'stash'">
      <path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10H4z" />
      <path d="M5 10v8.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V10" />
      <path d="M9.5 14h5" />
    </template>
  </svg>
</template>
