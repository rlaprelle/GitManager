/**
 * Whose turn it is to talk to a repository's remotes. Two fetches, or a fetch and a push, in one repository at the same
 * time would write the same remote branches and take each other's locks, so each data source keeps one of these, and
 * everything that uses the network in a repository takes its turn here first.
 */
export class NetworkTurns {
  private readonly taken = new Set<string>()

  /** Those waiting for any turn to end. */
  private waiting: (() => void)[] = []

  isTaken(turn: string): boolean {
    return this.taken.has(turn)
  }

  /** Takes a turn that is free, answering the function that ends it; null when someone has it. */
  take(turn: string): (() => void) | null {
    if (this.taken.has(turn)) return null
    this.taken.add(turn)
    return () => {
      this.taken.delete(turn)
      const woken = this.waiting
      this.waiting = []
      for (const wake of woken) wake()
    }
  }

  /** Resolves when a turn ends, whichever it is, or when `signal` aborts. */
  whenOneEnds(signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve()
      const wake = () => {
        signal.removeEventListener('abort', wake)
        resolve()
      }
      signal.addEventListener('abort', wake, { once: true })
      this.waiting.push(wake)
    })
  }
}
