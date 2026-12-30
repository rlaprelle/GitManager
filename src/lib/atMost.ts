/**
 * Does `work` for every item, with never more than `limit` of them under way, and answers in the items' order. As
 * with Promise.all, the first failure is the whole's; no item is started after it.
 *
 * For work that starts processes: each is started on the main process's own thread, so a long list started all at
 * once would freeze every window until the last had begun.
 */
export async function mapAtMost<T, R>(limit: number, items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const answers = new Array<R>(items.length)
  const waiting = items.entries()
  let failed = false

  async function workThroughTheRest(): Promise<void> {
    for (const [index, item] of waiting) {
      if (failed) return
      try {
        answers[index] = await work(item)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, workThroughTheRest))
  return answers
}

/** One limit for everything given to it, however many lists are worked through at the same time. */
export class AtMost {
  private underWay = 0

  private readonly waiting: (() => void)[] = []

  constructor(private readonly limit: number) {}

  /** `mapAtMost`, sharing the limit. `work` must not itself wait for more work here, which might never get a place. */
  map<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
    return mapAtMost(this.limit, items, (item) => this.inItsPlace(() => work(item)))
  }

  private async inItsPlace<R>(work: () => Promise<R>): Promise<R> {
    if (this.underWay < this.limit) this.underWay++
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      return await work()
    } finally {
      const next = this.waiting.shift()
      // The place goes straight to the next, so that none who comes meanwhile takes it.
      if (next) next()
      else this.underWay--
    }
  }
}
