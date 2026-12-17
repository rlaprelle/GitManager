// @vitest-environment node
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CLONE_CANCELLED, cloneCancelledGitStillRunning, cloneCancelledLeavingFiles } from '../../../../src/lib/clone'
import { type ClonePlan, cancelledCloneError, cloneInto, planClone, removeLeftovers } from '../cloneInto'
import { type StoppableProcess, stopProcessTree } from '../host/processTree'
import { GitError, type Stopping } from '../host/runGit'
import { type Fixtures, createFixtures, removeFixtures } from './fixtures'
import { onThisComputer } from './realGit'
import { NODE_FILES, thisComputer } from '../host/thisComputer'

// Cloning for real, with progress, is in the data-source contract (its clone group, run on real git by
// GitCliDataSource.contract.spec), and cancelling one in GitCliDataSource.reading.spec. These are the
// checks before git runs, and what a clone leaves behind when it doesn't finish.

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

const URL = 'https://example.invalid/team/tools.git'

let fixtures: Fixtures
let parents = 0
/** A folder of this test's own to clone into. */
let parent: string

beforeAll(async () => {
  fixtures = await createFixtures()
  vi.stubEnv('GIT_CONFIG_GLOBAL', join(fixtures.root, 'empty.gitconfig'))
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
})

afterAll(async () => {
  vi.unstubAllEnvs()
  if (fixtures) await removeFixtures(fixtures)
})

beforeEach(async () => {
  parent = join(fixtures.root, `clone-parent-${++parents}`)
  await mkdir(parent)
})

describe('planClone', () => {
  it('plans a new folder, named as asked, in the chosen folder', async () => {
    expect(await planClone(onThisComputer(parent), { url: `  ${URL} `, name: 'tools' })).toEqual({
      url: URL,
      name: 'tools',
      destination: join(parent, 'tools'),
      createsFolder: true,
    })
    await expect(stat(join(parent, 'tools'))).rejects.toThrow()
  })

  it('plans to fill an empty folder that is already there, without claiming to have made it', async () => {
    await mkdir(join(parent, 'tools'))
    expect(await planClone(onThisComputer(parent), { url: URL, name: 'tools' })).toMatchObject({ destination: join(parent, 'tools'), createsFolder: false })
  })

  it('refuses a URL or a name the clone rules refuse', async () => {
    await expect(planClone(onThisComputer(parent), { url: '--upload-pack=calc.exe', name: 'tools' })).rejects.toThrow(/isn’t a repository URL/)
    await expect(planClone(onThisComputer(parent), { url: URL, name: '..' })).rejects.toBeInstanceOf(GitError)
  })

  it('refuses when the chosen folder has gone since it was picked', async () => {
    await rm(parent, { recursive: true })
    await expect(planClone(onThisComputer(parent), { url: URL, name: 'tools' })).rejects.toThrow(`${parent} doesn’t exist any more; choose another folder`)
  })

  it('refuses a destination that already has something in it, or is a file', async () => {
    await mkdir(join(parent, 'taken'))
    await writeFile(join(parent, 'taken', 'notes.txt'), 'mine\n')
    await writeFile(join(parent, 'a-file'), 'mine\n')
    for (const name of ['taken', 'a-file']) {
      await expect(planClone(onThisComputer(parent), { url: URL, name }), name).rejects.toThrow(`${join(parent, name)} already exists and isn’t empty`)
    }
    expect(await readFile(join(parent, 'a-file'), 'utf8')).toBe('mine\n')
  })

  it('passes on a failure to look at the destination that it has no better words for', async () => {
    const noPermission = Object.assign(new Error('EACCES: permission denied, scandir'), { code: 'EACCES' })
    const refusedToLook = async () => {
      throw noPermission
    }
    await expect(planClone(onThisComputer(parent), { url: URL, name: 'tools' }, refusedToLook)).rejects.toBe(noPermission)
  })
})

describe('cloneInto', () => {
  const planFor = (name: string, createsFolder: boolean): ClonePlan => ({ url: URL, name, destination: join(parent, name), createsFolder })

  it('never starts git for a clone that was cancelled while its request was being checked', async () => {
    const cancelled = new AbortController()
    cancelled.abort()
    await expect(cloneInto(onThisComputer(parent), planFor('tools', true), cancelled.signal)).rejects.toThrow(CLONE_CANCELLED)
    expect(await readdir(parent)).toEqual([])
  })

  it('says what stopped git when git itself gave no reason', async () => {
    const plan = planFor('tools', true)
    await rm(parent, { recursive: true })
    // The folder to run in has gone, so git can't start: the same failure as a machine without git.
    await expect(cloneInto(onThisComputer(parent), plan, new AbortController().signal)).rejects.toThrow('Git is not installed, or not on the PATH')
  })

  describe('cancelled while git waits for the server', () => {
    /** Written by the stand-in ssh once git has started it. */
    let started: string
    /** The ssh command these tests replace, put back after each so that no later test inherits the stand-in. */
    let sshCommandBefore: string | undefined

    beforeEach(async () => {
      // A stand-in ssh that connects to nothing and waits, as a slow server would. It ends by itself
      // after a while: where the app only kills git (not Windows), nothing else would end it.
      started = join(parent, 'ssh-started').replaceAll('\\', '/')
      const waitingSsh = join(fixtures.root, `waiting-ssh-${parents}.sh`).replaceAll('\\', '/')
      await writeFile(waitingSsh, `#!/bin/sh\necho started > '${started}'\nsleep 20\n`)
      sshCommandBefore = process.env['GIT_SSH_COMMAND']
      process.env['GIT_SSH_COMMAND'] = `sh '${waitingSsh}'`
    })

    // Only this variable: the file's git settings (GIT_CONFIG_*) stay as beforeAll set them.
    afterEach(() => {
      if (sshCommandBefore === undefined) delete process.env['GIT_SSH_COMMAND']
      else process.env['GIT_SSH_COMMAND'] = sshCommandBefore
    })

    const gitHasStartedSsh = () =>
      vi.waitFor(async () => expect(await readFile(started, 'utf8')).toContain('started'), { timeout: 30_000, interval: 100 })

    it('empties a folder that was there before, and leaves the folder itself', async () => {
      const plan = planFor('ready', false)
      await mkdir(plan.destination)
      const stop = new AbortController()
      const clone = cloneInto(onThisComputer(parent), { ...plan, url: 'ssh://git@example.invalid/team/tools.git' }, stop.signal)
      await gitHasStartedSsh()
      // git has begun: the folder now holds the start of a repository.
      expect(await readdir(plan.destination)).not.toEqual([])

      stop.abort()
      await expect(clone).rejects.toThrow(CLONE_CANCELLED)
      expect(await readdir(plan.destination)).toEqual([])
    })

    it('removes a folder the clone made', async () => {
      const plan = planFor('fresh', true)
      const stop = new AbortController()
      const clone = cloneInto(onThisComputer(parent), { ...plan, url: 'ssh://git@example.invalid/team/tools.git' }, stop.signal)
      await gitHasStartedSsh()

      stop.abort()
      await expect(clone).rejects.toThrow(CLONE_CANCELLED)
      await expect(stat(plan.destination)).rejects.toThrow()
    })

    // A git still running could write again after a removal: "Clone cancelled" would then be untrue.
    it('leaves what a git that didn’t stop made, and names the folder', async () => {
      const plan = planFor('fresh', true)
      const stop = new AbortController()
      let stray: StoppableProcess | undefined
      const ignoresTheStop: Stopping = { stop: (child) => void (stray = child), exitWaitMs: 300 }
      // The host's own way of stopping git is the one a clone uses.
      const host = thisComputer({ trashItem: async () => {}, stopping: ignoresTheStop })
      const clone = cloneInto({ host, path: parent }, { ...plan, url: 'ssh://git@example.invalid/team/tools.git' }, stop.signal)
      clone.catch(() => {})
      try {
        await gitHasStartedSsh()

        stop.abort()
        await expect(clone).rejects.toThrow(cloneCancelledGitStillRunning(plan.destination))
        expect(await readdir(plan.destination)).not.toEqual([])
      } finally {
        // Aborting is what hands this test git (ignoresTheStop), so it comes first even when the test failed early.
        if (!stop.signal.aborted) stop.abort()
        // End git and the stand-in ssh it started, as the app's own stop does. Killing git alone would leave
        // the ssh running in this test's folder, which Windows then refuses to delete when the file's fixtures go.
        if (stray) {
          stopProcessTree(stray)
          await vi.waitFor(() => expect(stray!.exitCode ?? stray!.signalCode).not.toBeNull(), { timeout: 30_000, interval: 100 })
        }
      }
    })
  })
})

describe('cancelledCloneError', () => {
  const planFor = (name: string, createsFolder: boolean): ClonePlan => ({ url: URL, name, destination: join(parent, name), createsFolder })
  const stillHeld = async () => {
    throw Object.assign(new Error('EBUSY: resource busy or locked, rmdir'), { code: 'EBUSY' })
  }

  it('says only that the clone was cancelled when everything it made is gone', async () => {
    const plan = planFor('fresh', true)
    await mkdir(plan.destination)
    expect((await cancelledCloneError(plan, (made) => removeLeftovers(made, NODE_FILES))).message).toBe(CLONE_CANCELLED)
    expect(await readdir(parent)).toEqual([])
  })

  it('names the folder when something it made couldn’t be removed, whichever kind of folder it was', async () => {
    for (const plan of [planFor('fresh', true), planFor('ready', false)]) {
      const error = await cancelledCloneError(plan, stillHeld)
      expect(error).toBeInstanceOf(GitError)
      expect(error.message).toBe(cloneCancelledLeavingFiles(plan.destination))
    }
  })
})

// Killed outright (Windows), git leaves the start of a repository behind; told to stop (elsewhere), it
// tidies up itself. So what the app removes is checked here on files a killed git would have left.
describe('removeLeftovers', () => {
  const planFor = (name: string, createsFolder: boolean): ClonePlan => ({ url: URL, name, destination: join(parent, name), createsFolder })

  /** The start of a repository, as a clone leaves it when git is killed part-way. */
  async function halfMadeCloneIn(destination: string): Promise<void> {
    await mkdir(join(destination, '.git', 'objects'), { recursive: true })
    await writeFile(join(destination, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    await writeFile(join(destination, 'README.md'), '# Half checked out\n')
  }

  it('removes the folder the clone made, with everything in it', async () => {
    const plan = planFor('fresh', true)
    await halfMadeCloneIn(plan.destination)
    await removeLeftovers(plan, NODE_FILES)
    expect(await readdir(parent)).toEqual([])
  })

  it('empties a folder that was there before the clone, and leaves the folder', async () => {
    const plan = planFor('ready', false)
    await halfMadeCloneIn(plan.destination)
    await removeLeftovers(plan, NODE_FILES)
    expect(await readdir(parent)).toEqual(['ready'])
    expect(await readdir(plan.destination)).toEqual([])
  })

  it('has nothing to do when the folder has already gone, whichever kind it was', async () => {
    await expect(removeLeftovers(planFor('gone', true), NODE_FILES)).resolves.toBeUndefined()
    await expect(removeLeftovers(planFor('gone', false), NODE_FILES)).resolves.toBeUndefined()
    expect(await readdir(parent)).toEqual([])
  })
})
