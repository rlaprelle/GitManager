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
