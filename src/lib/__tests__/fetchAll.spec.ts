import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchAllStep, Repository } from '@/types/git'
import { ALREADY_FETCHING_ALL, FETCH_AT_ONCE, FetchAll, type FetchAllWork, type RemoteFetched, type RepositoryToFetch, notSignedIn } from '../fetchAll'
import { NetworkTurns } from '../networkTurns'

const FETCHED: RemoteFetched = { ok: true }
const WANTS_SIGN_IN: RemoteFetched = { ok: false, needsSignIn: true, reason: 'could not read Username' }
const failed = (reason: string): RemoteFetched => ({ ok: false, needsSignIn: false, reason })

/** Remotes that behave as a test says, and a record of what was asked of them. */
class PretendRemotes implements FetchAllWork {
  readonly list: RepositoryToFetch[] = []
  /** What each fetch answers, by 'repository/remote'; one nobody spoke of works. */
  readonly answers = new Map<string, (maySignIn: boolean) => RemoteFetched | Promise<RemoteFetched>>()
  /** 'tools/origin', or 'tools/origin asking' when a window was allowed, in the order they began. */
  readonly asked: string[] = []
  readonly removed = new Set<string>()
  /** The worktrees of a repository, by its id. */
  readonly worktrees = new Map<string, string[]>()
  /** Those read again without having ended. */
  readonly readAgain: string[] = []
  readonly signals: AbortSignal[] = []
  running = 0
  mostAtOnce = 0

  add(id: string, hosts: Record<string, string> = { origin: 'example.com' }, turn = id): this {
    this.list.push({ id, turn, remotes: Object.entries(hosts).map(([name, signInAt]) => ({ name, signInAt })) })
    return this
  }

  /** Works only once the user has signed in, which `signIn` says the outcome of. */
  private(id: string, signIn: () => RemoteFetched = () => FETCHED): this {
    this.add(id)
    this.answers.set(`${id}/origin`, (maySignIn) => (maySignIn ? signIn() : WANTS_SIGN_IN))
    return this
  }

  async repositories() {
    return this.list
  }

  async fetch(repoId: string, remote: { name: string }, { maySignIn, signal }: { maySignIn: boolean; signal: AbortSignal }) {
    this.signals.push(signal)
    this.asked.push(`${repoId}/${remote.name}${maySignIn ? ' asking' : ''}`)
    this.mostAtOnce = Math.max(this.mostAtOnce, ++this.running)
    await Promise.resolve()
    const answer = await (this.answers.get(`${repoId}/${remote.name}`)?.(maySignIn) ?? FETCHED)
    this.running--
    return answer
  }

  async listed() {
    return new Set(this.list.map(({ id }) => id).filter((id) => !this.removed.has(id)))
  }

  async read(id: string) {
    this.readAgain.push(id)
    return this.ended(id, null)
  }

  async ended(id: string, fetchProblem: string | null) {
    if (this.removed.has(id)) return null
    const worktrees = (this.worktrees.get(id) ?? []).map((worktree) => ({ id: worktree, name: worktree, worktreeOf: id, fetchProblem: null }))
    return [{ id, name: id, worktreeOf: null, fetchProblem }, ...worktrees] as Repository[]
  }
}

describe('FetchAll', () => {
  let remotes: PretendRemotes
  let turns: NetworkTurns
  let all: FetchAll
  let steps: string[]

  beforeEach(() => {
    remotes = new PretendRemotes()
    turns = new NetworkTurns()
    all = new FetchAll(turns)
    steps = []
  })

  const note = (step: FetchAllStep) => {
    steps.push(step.kind === 'ended' ? `${step.repository.id} ${step.repository.fetchProblem ?? 'fetched'}` : `${step.repoId} ${step.kind}`)
  }
  const run = () => all.run(remotes, note)
  const outcomes = (ended: Repository[]) => Object.fromEntries(ended.map(({ id, fetchProblem }) => [id, fetchProblem]))

  it('fetches every repository, saying where each is', async () => {
    remotes.add('one').add('two')
    const result = await run()
    expect(result).toMatchObject({ cancelled: false, total: 2 })
    expect(outcomes(result.ended)).toEqual({ one: null, two: null })
    expect(steps).toEqual(['one waiting', 'two waiting', 'one fetching', 'two fetching', 'one fetched', 'two fetched'])
  })

  it('answers a repository’s worktrees with it, counting only the repository', async () => {
    remotes.add('tools').add('alone')
    remotes.worktrees.set('tools', ['tools-hotfix', 'tools-spike'])
    const ended: Record<string, string[]> = {}
    const result = await all.run(remotes, (step) => {
      if (step.kind === 'ended') ended[step.repository.id] = step.worktrees.map(({ id }) => id)
    })
    expect(ended).toEqual({ tools: ['tools-hotfix', 'tools-spike'], alone: [] })
    expect(result.total).toBe(2)
    expect(result.ended.map(({ id }) => id)).toEqual(['tools', 'alone'])
    expect(result.worktrees.map(({ id }) => id)).toEqual(['tools-hotfix', 'tools-spike'])
  })

  it('goes on past a failure, and says why each failed', async () => {
    remotes.add('broken').add('fine')
    remotes.answers.set('broken/origin', () => failed('no such host'))
    expect(outcomes((await run()).ended)).toEqual({ broken: 'no such host', fine: null })
  })

  it('has nothing to do for a list with nothing to fetch', async () => {
    expect(await run()).toEqual({ cancelled: false, total: 0, ended: [], worktrees: [], partlyFetched: [] })
  })

  it('never fetches more than so many at once', async () => {
    for (let i = 0; i < 11; i++) remotes.add(`repo-${i}`)
    expect((await run()).ended).toHaveLength(11)
    expect(remotes.mostAtOnce).toBe(FETCH_AT_ONCE)
  })

  it('fetches a repository’s remotes one after the other, naming the one that failed', async () => {
    remotes.add('tools', { origin: 'example.com', upstream: 'example.org', fork: 'example.net' })
    remotes.answers.set('tools/upstream', () => failed('gone'))
    remotes.answers.set('tools/fork', () => failed('refused'))
    expect(outcomes((await run()).ended)).toEqual({ tools: 'upstream: gone; fork: refused' })
    expect(remotes.asked).toEqual(['tools/origin', 'tools/upstream', 'tools/fork'])
    expect(remotes.mostAtOnce).toBe(1)
  })

  describe('signing in', () => {
    it('asks only once everything that needs no sign-in has been fetched', async () => {
      remotes.private('secret').add('open-1').add('open-2')
      expect(outcomes((await run()).ended)).toEqual({ secret: null, 'open-1': null, 'open-2': null })
      expect(remotes.asked).toEqual(['secret/origin', 'open-1/origin', 'open-2/origin', 'secret/origin asking'])
      expect(steps.filter((step) => step.startsWith('secret'))).toEqual([
        'secret waiting',
        'secret fetching',
        'secret waiting',
        'secret signing-in',
        'secret fetched',
      ])
    })

    it('tries the others on the host quietly after a sign-in, before asking anything else', async () => {
      let signedIn = false
      for (const id of ['a', 'b', 'c']) {
        remotes.add(id)
        remotes.answers.set(`${id}/origin`, (maySignIn) => {
          signedIn ||= maySignIn
          return signedIn ? FETCHED : WANTS_SIGN_IN
        })
      }
      remotes.add('elsewhere', { origin: 'example.org' })
      remotes.answers.set('elsewhere/origin', (maySignIn) => (maySignIn ? FETCHED : WANTS_SIGN_IN))
      const { ended } = await run()
      expect(outcomes(ended)).toEqual({ a: null, b: null, c: null, elsewhere: null })
      expect(remotes.asked.slice(4)).toEqual(['a/origin asking', 'b/origin', 'c/origin', 'elsewhere/origin asking'])
    })

    it('asks again for each repository a sign-in didn’t help, one window at a time', async () => {
      remotes.private('a').private('b').private('c')
      expect(outcomes((await run()).ended)).toEqual({ a: null, b: null, c: null })
      expect(remotes.asked.filter((asked) => asked.endsWith('asking'))).toEqual(['a/origin asking', 'b/origin asking', 'c/origin asking'])
    })

    it('asks no more for a host whose sign-in was cancelled, and goes on with the others', async () => {
      remotes.private('a', () => WANTS_SIGN_IN).private('b')
      remotes.add('elsewhere', { origin: 'example.org' })
      remotes.answers.set('elsewhere/origin', (maySignIn) => (maySignIn ? FETCHED : WANTS_SIGN_IN))
      expect(outcomes((await run()).ended)).toEqual({ a: notSignedIn('example.com'), b: notSignedIn('example.com'), elsewhere: null })
      expect(remotes.asked).not.toContain('b/origin asking')
    })

    it('says what else went wrong in a repository whose sign-in was cancelled', async () => {
      remotes.add('tools', { origin: 'example.com', mirror: 'example.com', upstream: 'example.org' })
      remotes.answers.set('tools/origin', () => WANTS_SIGN_IN)
      remotes.answers.set('tools/mirror', () => WANTS_SIGN_IN)
      remotes.answers.set('tools/upstream', () => failed('gone'))
      expect(outcomes((await run()).ended)).toEqual({ tools: 'upstream: gone; not signed in to example.com' })
    })

    it('says what went wrong after the sign-in, when something did', async () => {
      remotes.private('a', () => failed('the server hung up'))
      expect(outcomes((await run()).ended)).toEqual({ a: 'the server hung up' })
    })

    it('goes back to waiting while another of its remotes wants a sign-in elsewhere', async () => {
      remotes.add('tools', { origin: 'example.com', upstream: 'example.org' })
      for (const remote of ['origin', 'upstream']) remotes.answers.set(`tools/${remote}`, (maySignIn) => (maySignIn ? FETCHED : WANTS_SIGN_IN))
      expect(outcomes((await run()).ended)).toEqual({ tools: null })
      expect(steps.slice(-4)).toEqual(['tools signing-in', 'tools waiting', 'tools signing-in', 'tools fetched'])
    })
  })

  describe('turns', () => {
    it('fetches the others first while something else is under way in a repository, then it', async () => {
      const endPull = turns.take('busy')!
      remotes.add('busy').add('free')
      remotes.answers.set('free/origin', () => {
        expect(steps).not.toContain('busy fetching')
        return FETCHED
      })
      const running = run()
      await expect.poll(() => steps).toContain('free fetched')
      endPull()
      expect(outcomes((await running).ended)).toEqual({ busy: null, free: null })
    })

    it('waits for its turn before asking for a sign-in', async () => {
      remotes.private('secret')
      let endPull = () => {}
      const result = all.run(remotes, (step) => {
        note(step)
        // Back to waiting after the quiet try: a pull begins.
        if (steps.length === 3) endPull = turns.take('secret')!
      })
      await expect.poll(() => steps).toHaveLength(3)
      await new Promise((resolve) => setTimeout(resolve))
      expect(remotes.asked).toEqual(['secret/origin'])
      endPull()
      expect(outcomes((await result).ended)).toEqual({ secret: null })
    })

    it('never fetches two entries that share a repository at once', async () => {
      remotes.add('main', undefined, 'shared').add('worktree', undefined, 'shared')
      expect((await run()).ended).toHaveLength(2)
      expect(remotes.mostAtOnce).toBe(1)
    })

    it('has ended a repository’s turn by the time it says so', async () => {
      remotes.add('tools').private('secret')
      const free: boolean[] = []
      await all.run(remotes, (step) => {
        if (step.kind === 'ended') free.push(!turns.isTaken(step.repository.id))
      })
      expect(free).toEqual([true, true])
    })
  })

  describe('cancelling', () => {
    it('keeps what was fetched, starts nothing more, and reports nothing of what it stopped', async () => {
      for (let i = 0; i < 8; i++) remotes.add(`repo-${i}`)
      // The first works; the next three hang until they are stopped.
      for (const i of [1, 2, 3, 4]) {
        remotes.answers.set(`repo-${i}/origin`, () => new Promise((resolve) => stops.push(() => resolve(failed('Git was stopped')))))
      }
      const stops: (() => void)[] = []
      const running = run()
      await expect.poll(() => stops).toHaveLength(4)
      const cancelled = all.cancel()
      for (const stop of stops) stop()
      await cancelled
      const result = await running
      expect(result).toMatchObject({ cancelled: true, total: 8 })
      expect(outcomes(result.ended)).toMatchObject({ 'repo-0': null })
      expect(result.ended.every(({ fetchProblem }) => fetchProblem === null)).toBe(true)
      expect([...turns['taken']]).toEqual([])
    })

    it('counts a fetch that had just worked', async () => {
      remotes.add('tools')
      remotes.answers.set('tools/origin', async () => {
        void all.cancel()
        return FETCHED
      })
      expect(await run()).toMatchObject({ cancelled: true, ended: [{ id: 'tools', fetchProblem: null }] })
    })

    it('doesn’t fetch the repository’s other remotes', async () => {
      remotes.add('tools', { origin: 'example.com', upstream: 'example.org' })
      remotes.answers.set('tools/origin', async () => {
        void all.cancel()
        return FETCHED
      })
      expect((await run()).ended).toEqual([])
      expect(remotes.asked).toEqual(['tools/origin'])
    })

    it('answers, apart, the repositories some of whose remotes had been fetched, as they are now', async () => {
      remotes.add('half', { origin: 'example.com', upstream: 'example.org' }).add('failed', { origin: 'example.com', upstream: 'example.org' })
      remotes.worktrees.set('half', ['half-worktree'])
      remotes.answers.set('failed/origin', () => failed('gone'))
      for (const id of ['half', 'failed']) {
        remotes.answers.set(`${id}/upstream`, async () => {
          void all.cancel()
          return failed('Git was stopped')
        })
      }
      const result = await run()
      expect(result).toMatchObject({ cancelled: true, total: 2, ended: [] })
      expect(result.partlyFetched.map(({ id }) => id)).toEqual(['half', 'half-worktree'])
      expect(remotes.readAgain).toEqual(['half'])
    })

    it('answers nothing of one that leaves the list just as it is read again', async () => {
      remotes.add('half', { origin: 'example.com', upstream: 'example.org' })
      remotes.answers.set('half/origin', async () => (void all.cancel(), FETCHED))
      remotes.read = async () => null
      expect((await run()).partlyFetched).toEqual([])
    })

    it('tells nothing and starts nothing once it is cancelled while the list is being read', async () => {
      remotes.add('a').add('b')
      let given: AbortSignal | undefined
      remotes.repositories = async (signal?: AbortSignal) => {
        given = signal
        void all.cancel()
        return remotes.list
      }
      expect(await run()).toEqual({ cancelled: true, total: 0, ended: [], worktrees: [], partlyFetched: [] })
      expect(given?.aborted).toBe(true)
      expect(steps).toEqual([])
      expect(remotes.asked).toEqual([])
    })

    it('no longer counts one taken off the list before its turn', async () => {
      remotes.private('secret').private('removed')
      const result = await all.run(remotes, (step) => {
        if (step.kind !== 'signing-in') return
        remotes.removed.add('removed')
        void all.cancel()
      })
      expect(result).toMatchObject({ cancelled: true, total: 1 })
    })

    it('closes the sign-in under way, and reports nobody as not signed in', async () => {
      remotes.private('a', () => {
        void all.cancel()
        return WANTS_SIGN_IN
      })
      remotes.private('b')
      expect(await run()).toEqual({ cancelled: true, total: 2, ended: [], worktrees: [], partlyFetched: [] })
      expect(remotes.asked).not.toContain('b/origin asking')
    })

    it('ends the wait for a turn', async () => {
      turns.take('busy')
      remotes.add('busy')
      const running = run()
      await expect.poll(() => steps).toEqual(['busy waiting'])
      await all.cancel()
      expect(await running).toEqual({ cancelled: true, total: 1, ended: [], worktrees: [], partlyFetched: [] })
    })

    // Closing the app cancels a run and quits again once cancelling is over, which must then find nothing running.
    it('is over once cancelling is, whatever was running', async () => {
      remotes.add('tools')
      remotes.answers.set('tools/origin', () => new Promise((resolve) => stops.push(() => resolve(failed('Git was stopped')))))
      const stops: (() => void)[] = []
      const running = run()
      await expect.poll(() => stops).toHaveLength(1)
      const cancelled = all.cancel().then(() => all.isRunning)
      stops[0]!()
      expect(await cancelled).toBe(false)
      await running
    })

    it('does nothing when nothing runs', async () => {
      await all.cancel()
      remotes.add('tools')
      expect(await run()).toMatchObject({ cancelled: false, total: 1 })
    })
  })

  describe('when something in it throws, as telling a window that is closing may', () => {
    const closed = new Error('Object has been destroyed')
    const throwingAt = (kind: FetchAllStep['kind']) =>
      all.run(remotes, (step) => {
        note(step)
        if (step.kind === kind) throw closed
      })

    it.each(['fetching', 'signing-in', 'ended'] as const)('leaves no turn taken when it was telling “%s”, and can run again', async (kind) => {
      remotes.private('secret')
      await expect(throwingAt(kind)).rejects.toThrow(closed)
      expect(turns.isTaken('secret')).toBe(false)
      expect((await run()).ended).toHaveLength(1)
    })

    it('stops the others, and is over only once they have ended, so that a cancel or closing the app still reaches them', async () => {
      remotes.add('broken').add('slow').add('later')
      let end = () => {}
      remotes.answers.set('slow/origin', () => new Promise((resolve) => (end = () => resolve(failed('Git was stopped')))))
      const run = all.run(remotes, (step) => {
        note(step)
        if (step.kind === 'ended' && step.repository.id === 'broken') throw closed
      })
      const ended = vi.fn()
      run.catch(ended)
      await expect.poll(() => steps).toContain('broken fetched')
      await new Promise((resolve) => setTimeout(resolve))
      expect(remotes.signals.every((signal) => signal.aborted)).toBe(true)
      expect(all.isRunning).toBe(true)
      expect(ended).not.toHaveBeenCalled()
      end()
      await expect(run).rejects.toThrow(closed)
      expect(all.isRunning).toBe(false)
      expect(['broken', 'slow', 'later'].filter((turn) => turns.isTaken(turn))).toEqual([])
    })
  })

  it('leaves out a repository taken off the list meanwhile', async () => {
    remotes.add('removed').add('kept')
    remotes.removed.add('removed')
    expect(await run()).toMatchObject({ total: 1, ended: [{ id: 'kept' }] })
    expect(steps).not.toContain('removed fetched')
  })

  it('runs once at a time, and again after that, whether it worked or not', async () => {
    remotes.add('tools')
    const first = run()
    await expect(run()).rejects.toThrow(ALREADY_FETCHING_ALL)
    await first
    const broken = { ...remotes, repositories: () => Promise.reject(new Error('no list')) } as unknown as FetchAllWork
    await expect(all.run(broken, note)).rejects.toThrow('no list')
    await all.cancel()
    expect((await run()).ended).toHaveLength(1)
  })
})
