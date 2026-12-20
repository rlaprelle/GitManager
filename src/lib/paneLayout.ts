/** The panes a divider resizes. */
export type Pane = 'sidebar' | 'repositories' | 'stashes' | 'diff' | 'fileList'

/** A dragged size per pane, in px; null keeps the pane's own default layout. */
export type PaneSizes = Record<Pane, number | null>

export const NO_PANE_SIZES: Readonly<PaneSizes> = {
  sidebar: null,
  repositories: null,
  stashes: null,
  diff: null,
  fileList: null,
}

const PANES = Object.keys(NO_PANE_SIZES) as Pane[]

/** The least height of Stashes (px): its heading and one whole stash. */
const STASHES_MIN = 120

/** Of Branches: its heading, the box to find one, Local and one whole branch, a second line included. */
const BRANCHES_MIN = 156

/** And of Repositories: its heading, the box to find one, the filters and one whole detailed row. */
const REPOSITORIES_MIN = 188

/**
 * Each pane's smallest size, and the space its neighbour keeps however far the divider moves (px).
 * The reserves are what the neighbour needs not to break: the main area's file list and diff side by
 * side (720), the diff column beside the file list (480), History's own minimum (220), Branches' own.
 */
export const PANE_LIMITS: Readonly<Record<Pane, { min: number; reserve: number }>> = {
  // The sidebar's least width keeps Repositories' heading whole: its name and four buttons.
  sidebar: { min: 250, reserve: 720 },
  repositories: { min: REPOSITORIES_MIN, reserve: BRANCHES_MIN },
  stashes: { min: STASHES_MIN, reserve: BRANCHES_MIN },
  diff: { min: 240, reserve: 220 },
  fileList: { min: 160, reserve: 480 },
}

/**
 * A pane's size kept within its minimum and what its neighbour keeps of the `room` the two have between them; the
 * minimum wins if both can't fit.
 */
export function clampPaneSize(size: number, min: number, room: number, reserve: number): number {
  return Math.round(Math.max(min, Math.min(size, room - reserve)))
}

/**
 * Which pane a divider resizes: the one before it (sidebar, repositories, file list) grows as the
 * divider moves right or down; the one after it (the stashes, the diff panel) shrinks.
 */
export type DividerControls = 'previous' | 'next'

export function sizeAfterMove(startSize: number, movedBy: number, controls: DividerControls): number {
  return controls === 'previous' ? startSize + movedBy : startSize - movedBy
}

/** ARIA's naming: a vertical separator sits between left and right panes, a horizontal one between top and bottom. */
export type DividerOrientation = 'vertical' | 'horizontal'

const KEY_STEP = 16
const LARGE_KEY_STEP = 64

/** How far an arrow key moves a divider along its axis (px, positive is right or down), or null for any other key. */
export function arrowKeyStep(key: string, shiftKey: boolean, orientation: DividerOrientation): number | null {
  const [back, forward] = orientation === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  const step = shiftKey ? LARGE_KEY_STEP : KEY_STEP
  if (key === forward) return step
  if (key === back) return -step
  return null
}

/** Saved sizes from storage. Anything unreadable leaves that pane, or every pane, at its default. */
export function parsePaneSizes(text: string | null): PaneSizes {
  const saved = parseObject(text)
  const sizes: PaneSizes = { ...NO_PANE_SIZES }
  for (const pane of PANES) {
    const value = saved[pane]
    // A minimum may have been raised since the size was saved (the sidebar's was, to fit four buttons in a heading).
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) sizes[pane] = Math.max(PANE_LIMITS[pane].min, Math.round(value))
  }
  return sizes
}

function parseObject(text: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text ?? '')
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** The sized panes only, so a pane put back to its default leaves nothing behind. */
export function serializePaneSizes(sizes: PaneSizes): string {
  return JSON.stringify(Object.fromEntries(PANES.filter((pane) => sizes[pane] !== null).map((pane) => [pane, sizes[pane]])))
}
