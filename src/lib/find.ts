/** The words of a text typed in a find box; none when nothing is being looked for. */
function wordsOf(text: string): string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean)
}

/** Whether the text typed looks for anything: spaces alone don't. */
export function isFinding(text: string): boolean {
  return wordsOf(text).length > 0
}

/** Whether every word of `text` is somewhere in `where`, whatever the capitals. */
export function hasEveryWord(where: string, text: string): boolean {
  const lower = where.toLowerCase()
  return wordsOf(text).every((word) => lower.includes(word))
}

/**
 * The branches with every word of `text` in their names, local and remote apart and each in its order. A remote
 * branch is matched by its name as listed ('origin/topic'), so the remote's name finds it too.
 */
export function matchingBranches<L extends { name: string }, R extends { name: string }>(
  branches: { local: readonly L[]; remote: readonly R[] },
  text: string,
): { local: L[]; remote: R[] } {
  const matches = (branch: { name: string }) => !isFinding(text) || hasEveryWord(branch.name, text)
  return { local: branches.local.filter(matches), remote: branches.remote.filter(matches) }
}
