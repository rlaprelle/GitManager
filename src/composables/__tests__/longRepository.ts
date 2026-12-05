import { sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository } from '@/data/sampleTypes'

/** A repository with `count` commits in a line, newest first: c<count-1> … c0, each the parent of the one above. */
export function longRepository(id: string, count: number): SampleRepository {
  const commits = Array.from({ length: count }, (_, i) => {
    const n = count - 1 - i
    return {
      hash: `c${n}`,
      parents: n > 0 ? [`c${n - 1}`] : [],
      message: `Commit ${n}`,
      author: 'You',
      date: new Date(Date.UTC(2026, 0, 1) + n * 60_000).toISOString(),
      refs: [],
      files: [],
    }
  })
  return {
    ...structuredClone(sampleRepositories[0]!),
    id,
    name: id,
    currentBranch: 'main',
    localBranches: [{ name: 'main', ahead: 0, behind: 0, tipHash: commits[0]!.hash, upstream: null }],
    remoteBranches: [],
    commits,
  }
}
