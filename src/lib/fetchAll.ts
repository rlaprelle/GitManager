import type { FetchAllResult, FetchAllStep, Repository } from '@/types/git'
import type { NetworkTurns } from './networkTurns'

// Fetching every repository: which is fetched when, when the user is asked to sign in, and what ends it. Both data sources
// run this, each with its own way of fetching one remote (`FetchAllWork`), so they can't differ in any of it.
//
// First everything is fetched quietly, several repositories at a time, with no window allowed. What turns out to want a
// sign-in waits for the end. Then the user is asked for it one window at a time, and after each sign-in whatever waits for
// the same host is tried quietly again, since it has often become possible. A sign-in that isn't completed ends the asking
// for that host: the same window again, once for every repository, is what nobody wants.

/** How many repositories are fetched at once: enough that one slow server doesn't hold up the rest. */
export const FETCH_AT_ONCE = 4

/** A remote to fetch, and where its user would sign in (its host). */
export interface RemoteToFetch {
  name: string
  signInAt: string
}

/** A repository with something to fetch; its worktrees share its git folder, so they are fetched with it. */
export interface RepositoryToFetch {
  id: string
  /** Its turn in NetworkTurns, the same one that a fetch, pull or push in any of its folders takes. */
  turn: string
  remotes: readonly RemoteToFetch[]
}

/** How fetching one remote went. `needsSignIn`: it failed only because nobody was asked to sign in, or didn't. */
export type RemoteFetched = { ok: true } | { ok: false; needsSignIn: boolean; reason: string }

/** What a data source does its own way. */
export interface FetchAllWork {
  /** The list's repositories that can be read and have a remote. Aborting `signal` may cut it short. */
  repositories(signal: AbortSignal): Promise<RepositoryToFetch[]>
  /**
   * Fetches one remote. Never rejects: a failure is an answer. Unless the user `maySignIn`, nothing it starts may open a
   * window. Aborting `signal` stops it.
   */
  fetch(repoId: string, remote: RemoteToFetch, how: { maySignIn: boolean; signal: AbortSignal }): Promise<RemoteFetched>
  /**
   * Records how the repository's fetch ended and reads it again: itself, then its worktrees. Null when it has left the
   * list meanwhile.
   */
  ended(repoId: string, problem: string | null): Promise<Repository[] | null>
  /** Reads a repository again whose fetch didn't end, answering the same. */
  read(repoId: string): Promise<Repository[] | null>
  /** The ids of the repositories in the list now. */
  listed(): Promise<ReadonlySet<string>>
}

export const ALREADY_FETCHING_ALL = 'Every repository is already being fetched'

/** Why a repository wasn't fetched when its sign-in was cancelled or refused, or another's on that host was. */
export function notSignedIn(place: string): string {
  return `not signed in to ${place}`
}

/** The one run of it there may be at a time. */
export class FetchAll {
  private stopRunning: AbortController | null = null

  private running: Promise<unknown> = Promise.resolve()

  constructor(private readonly turns: NetworkTurns) {}

  async run(work: FetchAllWork, onStep: (step: FetchAllStep) => void): Promise<FetchAllResult> {
    if (this.stopRunning) throw new Error(ALREADY_FETCHING_ALL)
    const stop = new AbortController()
    this.stopRunning = stop
    // Over before `running` resolves, so that whoever waits for a cancel finds nothing running.
    const run = new FetchAllRun(work, this.turns, stop, onStep).toTheEnd().finally(() => {
      this.stopRunning = null
    })
    this.running = run.catch(() => {})
    return run
  }

  /** A run has begun that hasn't ended, or been stopped to the end. */
  get isRunning(): boolean {
    return this.stopRunning !== null
  }

  /** Stops the run, if there is one, and resolves once nothing of it is left running. */
  async cancel(): Promise<void> {
    this.stopRunning?.abort()
    await this.running
  }
}

/** A repository on its way through the run: the remotes still to fetch, and what went wrong with the others. */
interface Errand {
  repository: RepositoryToFetch
  left: RemoteToFetch[]
  problems: string[]
  /** One of its remotes has been fetched. */
  partlyFetched: boolean
}

class FetchAllRun {
  private errands: Errand[] = []

  private readonly endedOnes: Repository[] = []

  private readonly theirWorktrees: Repository[] = []

  private readonly signal: AbortSignal

  constructor(
    private readonly work: FetchAllWork,
    private readonly turns: NetworkTurns,
    private readonly stop: AbortController,
    private readonly tell: (step: FetchAllStep) => void,
  ) {
    this.signal = stop.signal
  }

  async toTheEnd(): Promise<FetchAllResult> {
    const repositories = await this.work.repositories(this.signal)
    if (this.signal.aborted) return { cancelled: true, total: 0, ended: [], worktrees: [], partlyFetched: [] }
    this.errands = repositories.map((repository) => ({ repository, left: [...repository.remotes], problems: [], partlyFetched: false }))
    for (const { id } of repositories) this.tell({ kind: 'waiting', repoId: id })
    await this.fetchQuietly(this.errands, () => true)
    await this.askForTheRest()
    return this.result()
  }

  private async result(): Promise<FetchAllResult> {
    // None, unless the run was stopped.
    const unfinished = this.errands.filter(({ left }) => left.length > 0)
    const listed = unfinished.length > 0 ? await this.work.listed() : new Set()
    const stillListed = unfinished.filter(({ repository }) => listed.has(repository.id))
    const partlyFetched: Repository[] = []
    await this.severalAtOnce(stillListed.filter((errand) => errand.partlyFetched), async ({ repository }) => {
      const now = await this.work.read(repository.id)
      if (now) partlyFetched.push(...now)
    })
    return {
      cancelled: this.signal.aborted,
      total: this.endedOnes.length + stillListed.length,
      ended: this.endedOnes,
      worktrees: this.theirWorktrees,
      partlyFetched,
    }
  }

  /** Does `work` for each, several at once. */
  private async severalAtOnce<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
    const queue = [...items]
    await this.sideBySide(async () => {
      while (queue.length > 0) await work(queue.shift()!)
    })
  }

  /**
   * Runs several of the same work beside each other. When one throws, the run is stopped, and has failed only once all
   * have ended: a run that is over can't be cancelled any more, so nothing of it may still be fetching.
   */
  private async sideBySide(work: () => Promise<void>): Promise<void> {
    const stoppingAll = async () => {
      try {
        await work()
      } catch (error) {
        this.stop.abort()
        throw error
      }
    }
    const ended = await Promise.allSettled(Array.from({ length: FETCH_AT_ONCE }, stoppingAll))
    const failed = ended.find((one) => one.status === 'rejected')
    if (failed) throw failed.reason
  }

  /** Fetches the remotes `due` of each, several repositories at once, each as soon as its turn is free. */
  private async fetchQuietly(errands: readonly Errand[], due: (remote: RemoteToFetch) => boolean): Promise<void> {
    const queue = [...errands]
    await this.sideBySide(async () => {
      while (queue.length > 0 && !this.signal.aborted) {
        const next = queue.findIndex(({ repository }) => !this.turns.isTaken(repository.turn))
        if (next < 0) await this.turns.whenOneEnds(this.signal)
        else await this.tryQuietly(queue.splice(next, 1)[0]!, due)
      }
    })
  }

  private async tryQuietly(errand: Errand, due: (remote: RemoteToFetch) => boolean): Promise<void> {
    const endTurn = this.turns.take(errand.repository.turn)!
    try {
      this.tell({ kind: 'fetching', repoId: errand.repository.id })
      for (const remote of errand.left.filter(due)) {
        const fetched = await this.fetchOne(errand, remote, false)
        if (fetched.ok || !fetched.needsSignIn) this.settle(errand, remote, fetched)
      }
    } finally {
      endTurn()
    }
    await this.endOrWait(errand)
  }

  /** One window at a time, until no remote waits for a sign-in. Each round settles at least one. */
  private async askForTheRest(): Promise<void> {
    for (;;) {
      const errand = this.errands.find(({ left }) => left.length > 0)
      const endTurn = errand && (await this.turnOf(errand))
      if (!endTurn) return
      const remote = errand.left[0]!
      const fetched = await this.askToSignIn(errand, remote).finally(endTurn)
      await (!fetched.ok && fetched.needsSignIn ? this.giveUpOn(remote.signInAt) : this.goOnAfterSignIn(errand, remote, fetched))
    }
  }

  private async askToSignIn(errand: Errand, remote: RemoteToFetch): Promise<RemoteFetched> {
    this.tell({ kind: 'signing-in', repoId: errand.repository.id })
    return this.fetchOne(errand, remote, true)
  }

  /** The repository's turn once it is free; null when the run is stopped first. */
  private async turnOf({ repository }: Errand): Promise<(() => void) | null> {
    while (!this.signal.aborted) {
      const endTurn = this.turns.take(repository.turn)
      if (endTurn) return endTurn
      await this.turns.whenOneEnds(this.signal)
    }
    return null
  }

  private async goOnAfterSignIn(errand: Errand, remote: RemoteToFetch, fetched: RemoteFetched): Promise<void> {
    this.settle(errand, remote, fetched)
    await this.endOrWait(errand)
    const there = (other: RemoteToFetch) => other.signInAt === remote.signInAt
    await this.fetchQuietly(this.errands.filter(({ left }) => left.some(there)), there)
  }

  private async giveUpOn(place: string): Promise<void> {
    if (this.signal.aborted) return
    const waiting = this.errands.filter(({ left }) => left.some((remote) => remote.signInAt === place))
    for (const errand of waiting) {
      errand.left = errand.left.filter((remote) => remote.signInAt !== place)
      errand.problems.push(notSignedIn(place))
    }
    await this.severalAtOnce(waiting, (errand) => this.endOrWait(errand))
  }

  private async fetchOne({ repository }: Errand, remote: RemoteToFetch, maySignIn: boolean): Promise<RemoteFetched> {
    if (this.signal.aborted) return STOPPED
    const fetched = await this.work.fetch(repository.id, remote, { maySignIn, signal: this.signal })
    // Stopped halfway, it has no outcome of its own to report. One that had just worked has.
    return this.signal.aborted && !fetched.ok ? STOPPED : fetched
  }

  private settle(errand: Errand, remote: RemoteToFetch, fetched: RemoteFetched): void {
    errand.left = errand.left.filter((other) => other !== remote)
    if (fetched.ok) {
      errand.partlyFetched = true
      return
    }
    const onlyRemote = errand.repository.remotes.length === 1
    errand.problems.push(onlyRemote ? fetched.reason : `${remote.name}: ${fetched.reason}`)
  }

  /** Its turn is over by now: whoever hears that it has ended may start something else in it at once. */
  private async endOrWait(errand: Errand): Promise<void> {
    const { id } = errand.repository
    if (errand.left.length > 0) {
      if (!this.signal.aborted) this.tell({ kind: 'waiting', repoId: id })
      return
    }
    const rows = await this.work.ended(id, errand.problems.join('; ') || null)
    if (rows === null) return
    const [repository, ...worktrees] = rows
    this.endedOnes.push(repository!)
    this.theirWorktrees.push(...worktrees)
    this.tell({ kind: 'ended', repository: repository!, worktrees })
  }
}

/** A fetch the user stopped: it stays among those still to do, so it ends neither fetched nor failed. */
const STOPPED: RemoteFetched = { ok: false, needsSignIn: true, reason: '' }
