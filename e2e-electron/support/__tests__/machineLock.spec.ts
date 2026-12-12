// @vitest-environment node
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { lockAddress, withMachineLock } from '../machineLock'

// The locks are the machine's, so each test takes one of its own, never the one a real run of the desktop suite
// may be holding at the same moment.
let taken = 0
const freshName = () => `unit-test-${process.pid}-${++taken}`

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Whether another process could take the lock now: listens on its address and lets go again at once. */
function isFree(name: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', (error: NodeJS.ErrnoException) => (error.code === 'EADDRINUSE' ? resolve(false) : reject(error)))
    server.listen(lockAddress(name), () => server.close(() => resolve(true)))
  })
}

/** Holds the lock until the answer's `release` is called. */
function holdUntilReleased(name: string) {
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  let holding!: () => void
  const held = new Promise<void>((resolve) => (holding = resolve))
  const done = withMachineLock(name, async () => {
    holding()
    await released
  })
  return { held, release, done }
}

describe('withMachineLock', () => {
  it('holds the lock while the work runs, and lets go of it afterwards', async () => {
    const name = freshName()
    const answer = await withMachineLock(name, async () => {
      expect(await isFree(name)).toBe(false)
      return 'done'
    })
    expect(answer).toBe('done')
    expect(await isFree(name)).toBe(true)
  })

  it('lets go of the lock when the work fails', async () => {
    const name = freshName()
    await expect(withMachineLock(name, () => Promise.reject(new Error('broke')))).rejects.toThrow('broke')
    expect(await isFree(name)).toBe(true)
  })

  it('lets two waiters in one at a time, and only after the holder lets go', async () => {
    const name = freshName()
    const holder = holdUntilReleased(name)
    await holder.held

    const events: string[] = []
    const waiter = (who: string) =>
      withMachineLock(name, async () => {
        events.push(`${who} in`)
        await wait(150)
        events.push(`${who} out`)
      })
    const both = Promise.all([waiter('A'), waiter('B')])
    await wait(300)
    expect(events).toEqual([])

    holder.release()
    await holder.done
    await both
    expect(events).toHaveLength(4)
    expect(events[1]).toBe(events[0]!.replace('in', 'out'))
    expect(events[3]).toBe(events[2]!.replace('in', 'out'))
  })

  it('takes a lock whose holder ended without letting go', async () => {
    const name = freshName()
    // JSON-encoded so an abstract socket's leading NUL on Linux isn't passed raw in argv (POSIX refuses NUL in args).
    const holderScript = "require('node:net').createServer().listen(JSON.parse(process.argv[1]), () => console.log('held'))"
    const holder = spawn(process.execPath, ['-e', holderScript, JSON.stringify(lockAddress(name))])
    try {
      const [output] = (await once(holder.stdout, 'data')) as [Buffer]
      expect(output.toString().trim()).toBe('held')

      let ran = false
      const waiting = withMachineLock(name, async () => void (ran = true))
      await wait(300)
      expect(ran).toBe(false)

      holder.kill()
      await once(holder, 'exit')
      await waiting
      expect(ran).toBe(true)
    } finally {
      holder.kill()
    }
  })

  it('lets go of the lock even while something is connected to it', async () => {
    const name = freshName()
    await withMachineLock(name, async () => {
      const visitor = connect(lockAddress(name))
      await once(visitor, 'connect')
      await once(visitor, 'close')
    })
    expect(await isFree(name)).toBe(true)
  })

  it('fails, rather than waiting for ever, when the lock can’t be made at all', async () => {
    let ran = false
    // A path inside a folder that doesn't exist fails on Linux too (libuv truncates overlong abstract socket names).
    const impossible = process.platform === 'win32' ? undefined : () => '/no-such-folder-for-git-manager-lock/lock'
    await expect(withMachineLock('x'.repeat(1_000), async () => void (ran = true), impossible)).rejects.toThrow()
    expect(ran).toBe(false)
  })
})

describe('lockAddress', () => {
  it('is a named pipe on Windows', () => {
    expect(lockAddress('e2e-clipboard', 'win32')).toBe('\\\\.\\pipe\\git-manager-e2e-clipboard')
  })

  it('is an abstract socket elsewhere, which has no file to be left behind', () => {
    expect(lockAddress('e2e-clipboard', 'linux')).toBe('\0git-manager-e2e-clipboard')
  })
})
