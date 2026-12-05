// What both data sources say about the uncommitted changes, written once so the mock and real git can't drift apart.

/** A path asked about that has no uncommitted changes (any more). */
export function noUncommittedChanges(path: string): string {
  return `${path} has no uncommitted changes`
}
