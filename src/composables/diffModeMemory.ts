import { type TextStorage, browserStorage, keptText } from './browserStorage'
import type { DiffMode } from './useGitManager'

export const DIFF_MODE_KEY = 'gm.diffMode'

/** Which of the two diff views the user chose last, kept across restarts. */
export interface DiffModeMemory {
  load(): DiffMode
  save(mode: DiffMode): void
}

export function diffModeMemory(storage: TextStorage | null = browserStorage()): DiffModeMemory {
  const saved = keptText(DIFF_MODE_KEY, storage)
  return {
    load: () => (saved.load() === 'simple' ? 'simple' : 'git'),
    save: (mode) => saved.save(mode),
  }
}
