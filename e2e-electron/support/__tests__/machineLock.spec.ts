// @vitest-environment node
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { processIsRunning, withMachineLock } from '../machineLock'

let folder: string
const lockFile = () => join(folder, 'git-manager-test.lock')
const exists = (path: string) =>
  readFile(path).then(
    () => true,
    () => false,
  )
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
/** A lock file as another process would leave it. */
const heldBy = (pid: number, since = Date.now()) => writeFile(lockFile(), JSON.stringify({ pid, since }))

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'machine-lock-'))
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('withMachineLock', () => {
  it('holds the lock while the work runs, and lets go of it afterwards', async () => {
    const answer = await withMachineLock(
      'test',
      async () => {
        expect(JSON.parse(await readFile(lockFile(), 'utf8'))).toMatchObject({ pid: process.pid })
        return 'done'
      },
      { folder },
    )
    expect(answer).toBe('done')
    expect(await exists(lockFile())).toBe(false)
  })

  it('lets go of the lock when the work fails', async () => {
    await expect(withMachineLock('test', () => Promise.reject(new Error('broke')), { folder })).rejects.toThrow('broke')
    expect(await exists(lockFile())).toBe(false)
  })

  it('waits while a running process holds the lock, and takes it once that lets go', async () => {
    await heldBy(process.pid)
    let ran = false
    const waiting = withMachineLock('test', async () => void (ran = true), { folder, retryMs: 10 })
    await wait(200)
    expect(ran).toBe(false)

    await rm(lockFile())
    await waiting
    expect(ran).toBe(true)
  })

  it('breaks a lock whose process has gone', async () => {
    await heldBy(4242)
    const ran = await withMachineLock('test', async () => true, { folder, isRunning: (pid) => pid !== 4242 })
    expect(ran).toBe(true)
  })

  it('breaks a lock older than the limit, though its process runs', async () => {
    await heldBy(process.pid, Date.now() - 2_000)
    const ran = await withMachineLock('test', async () => true, { folder, staleAfterMs: 1_000 })
    expect(ran).toBe(true)
  })

  it('waits on a lock still being written, and breaks it only once its file is older than the limit', async () => {
    await writeFile(lockFile(), '')
    let ran = false
    const waiting = withMachineLock('test', async () => void (ran = true), { folder, retryMs: 10, staleAfterMs: 60_000 })
    await wait(200)
    expect(ran).toBe(false)

    const longAgo = new Date(Date.now() - 120_000)
    await utimes(lockFile(), longAgo, longAgo)
    await waiting
    expect(ran).toBe(true)
  })

  it('leaves alone a lock another process took after breaking this one', async () => {
    const other = JSON.stringify({ pid: 4242, since: Date.now() })
    await withMachineLock('test', () => writeFile(lockFile(), other), { folder })
    expect(await readFile(lockFile(), 'utf8')).toBe(other)
  })
})

describe('processIsRunning', () => {
  it('knows this process is running', () => {
    expect(processIsRunning(process.pid)).toBe(true)
  })

  it('knows a process that has exited is not', async () => {
    const child = spawn(process.execPath, ['-e', ''])
    await once(child, 'exit')
    expect(processIsRunning(child.pid!)).toBe(false)
  })
})
