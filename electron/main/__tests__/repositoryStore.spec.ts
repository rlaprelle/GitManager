// @vitest-environment node
import { access, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RENAME_LONGEST_WAIT_MS, RENAME_TOTAL_WAIT_MS, RepositoryStore } from '../repositoryStore'

let folder: string
let file: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'git-manager-store-'))
  file = join(folder, 'repositories.json')
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('RepositoryStore', () => {
  it('starts empty when there is no file yet', async () => {
    expect(await new RepositoryStore(file).list()).toEqual([])
  })

  /** Adds a folder and returns its entry. */
  const added = async (store: RepositoryStore, path: string) => (await store.add(path)).repository

  it('saves added repositories, so a new store (the next launch) sees them in order', async () => {
    const store = new RepositoryStore(file)
    const first = await added(store, 'C:\\dev\\api')
    const second = await added(store, 'C:\\dev\\web')
    expect(await new RepositoryStore(file).list()).toEqual([first, second])
    expect(first.id).not.toBe(second.id)
  })

  it('finds the existing entry when the same folder is added again, ignoring case and trailing slashes', async () => {
    const store = new RepositoryStore(file)
    expect(await store.add('C:\\dev\\api')).toMatchObject({ added: true })
    const first = (await store.list())[0]
    expect(await store.add('c:\\DEV\\api\\')).toEqual({ repository: first, added: false })
    expect(await store.list()).toHaveLength(1)
  })

  it('removes a repository by id and keeps the rest', async () => {
    const store = new RepositoryStore(file)
    const api = await added(store, 'C:\\dev\\api')
    const web = await added(store, 'C:\\dev\\web')
    await store.remove(api.id)
    expect(await new RepositoryStore(file).list()).toEqual([web])
  })

  it('loses no change when adds and removes overlap', async () => {
    const store = new RepositoryStore(file)
    const paths = ['C:\\dev\\api', 'C:\\dev\\web', 'C:\\dev\\docs']
    const [api, web, docs] = await Promise.all(paths.map((path) => added(store, path)))
    expect(await new RepositoryStore(file).list()).toEqual([api, web, docs])
    await Promise.all([store.remove(api!.id), store.remove(docs!.id)])
    expect(await new RepositoryStore(file).list()).toEqual([web])
  })

  it('keeps the backslash of a drive root, which without it means the current folder on that drive', async () => {
    const store = new RepositoryStore(file)
    const root = await added(store, 'D:\\')
    expect(root.path).toBe('D:\\')
    expect(await store.add('d:/')).toEqual({ repository: root, added: false })
  })

  it('carries on with the next change or read after one fails', async () => {
    await writeFile(file, '{ not json')
    const store = new RepositoryStore(file)
    await expect(store.add('C:\\dev\\api')).rejects.toThrow('repositories.json')
    await expect(store.list()).rejects.toThrow('repositories.json')
    await rm(file)
    expect(await store.list()).toEqual([])
    expect(await store.add('C:\\dev\\api')).toMatchObject({ added: true })
  })

  it('refuses to start over a file it cannot read, rather than overwrite the user’s list', async () => {
    await writeFile(file, '{ not json')
    const store = new RepositoryStore(file)
    await expect(store.list()).rejects.toThrow('repositories.json')
    await expect(store.add('C:\\dev\\api')).rejects.toThrow('repositories.json')
    expect(await readFile(file, 'utf8')).toBe('{ not json')
  })

  it('refuses a file that holds something other than a list of repositories, and leaves it as it is', async () => {
    for (const contents of ['{ "version": 1 }', '{ "repositories": "none" }', '[]']) {
      await writeFile(file, contents)
      const store = new RepositoryStore(file)
      await expect(store.list(), contents).rejects.toThrow(`Can’t read repositories.json in ${folder}`)
      await expect(store.add('C:\\dev\\api'), contents).rejects.toThrow('repositories.json')
      expect(await readFile(file, 'utf8')).toBe(contents)
    }
  })

  it('fails, rather than start an empty list, when the file is there but can’t be opened', async () => {
    // A folder where the file should be: reading it fails, and not because nothing is there.
    await mkdir(file)
    const store = new RepositoryStore(file)
    await expect(store.list()).rejects.toThrow()
    await expect(store.add('C:\\dev\\api')).rejects.toThrow()
  })

  describe('saving while another program has the file open', () => {
    /** The error Windows gives a rename onto a file another handle has open. */
    const failure = (code: string) => Object.assign(new Error(`${code}: rename failed`), { code })

    /** A rename that fails with each of `codes` in turn, then renames for real; it records each attempt. */
    function renameFailing(...codes: string[]) {
      const attempts: string[] = []
      const fake = async (from: string, to: string) => {
        attempts.push(from)
        const code = codes[attempts.length - 1]
        if (code) throw failure(code)
        await rename(from, to)
      }
      return { attempts, rename: fake }
    }

    /** A wait that returns at once and records how long it was asked to wait. */
    function recordedWait() {
      const waits: number[] = []
      return { waits, wait: async (ms: number) => void waits.push(ms) }
    }

    const exists = (path: string) => access(path).then(() => true, () => false)

    it('tries the rename again while the file is held open, and saves the list once it is let go', async () => {
      const held = renameFailing('EPERM', 'EPERM')
      // The real wait: two short ones.
      const store = new RepositoryStore(file, held.rename)
      const api = await added(store, 'C:\\dev\\api')
      expect(held.attempts).toHaveLength(3)
      expect(await new RepositoryStore(file).list()).toEqual([api])
    })

    it('tries again for each error Windows gives a file held open, waiting longer each time up to a limit', async () => {
      const held = renameFailing('EACCES', 'EBUSY', 'EPERM')
      const timer = recordedWait()
      const store = new RepositoryStore(file, held.rename, timer.wait)
      await added(store, 'C:\\dev\\api')
      expect(held.attempts).toHaveLength(4)
      expect(timer.waits).toHaveLength(3)
      expect(timer.waits[1]).toBeGreaterThan(timer.waits[0]!)
      expect(timer.waits[2]).toBeGreaterThan(timer.waits[1]!)
      expect(Math.max(...timer.waits)).toBeLessThanOrEqual(RENAME_LONGEST_WAIT_MS)
    })

    it('gives up with the last error once the time allowed runs out, leaving the old list and no temporary file', async () => {
      const store = new RepositoryStore(file)
      await added(store, 'C:\\dev\\api')
      const before = await readFile(file, 'utf8')
      const timer = recordedWait()
      const never = async () => {
        throw failure('EPERM')
      }
      const held = new RepositoryStore(file, never, timer.wait)
      await expect(held.add('C:\\dev\\web')).rejects.toMatchObject({ code: 'EPERM' })
      const waited = timer.waits.reduce((sum, ms) => sum + ms, 0)
      expect(waited).toBeLessThanOrEqual(RENAME_TOTAL_WAIT_MS)
      expect(waited).toBeGreaterThan(RENAME_TOTAL_WAIT_MS - RENAME_LONGEST_WAIT_MS)
      expect(Math.max(...timer.waits)).toBe(RENAME_LONGEST_WAIT_MS)
      expect(await readFile(file, 'utf8')).toBe(before)
      expect(await exists(`${file}.tmp`)).toBe(false)
    })

    it('fails at once on any other error, and the next read and change still go ahead', async () => {
      const full = renameFailing('ENOSPC')
      const timer = recordedWait()
      const store = new RepositoryStore(file, full.rename, timer.wait)
      await expect(store.add('C:\\dev\\api')).rejects.toMatchObject({ code: 'ENOSPC' })
      expect(full.attempts).toHaveLength(1)
      expect(timer.waits).toEqual([])
      expect(await exists(`${file}.tmp`)).toBe(false)
      expect(await store.list()).toEqual([])
      const api = await added(store, 'C:\\dev\\api')
      expect(await store.list()).toEqual([api])
    })

    it('reads the list only after a save in progress has finished, never the file it is replacing', async () => {
      let release = () => {}
      const renamed: string[] = []
      const slowRename = async (from: string, to: string) => {
        renamed.push(from)
        await new Promise<void>((resolve) => (release = resolve))
        await rename(from, to)
      }
      const store = new RepositoryStore(file, slowRename)
      const adding = added(store, 'C:\\dev\\api')
      await expect.poll(() => renamed).toHaveLength(1)
      let listed: unknown = null
      const listing = store.list().then((list) => (listed = list))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(listed).toBeNull()
      release()
      const api = await adding
      await listing
      expect(listed).toEqual([api])
    })

    // Only Windows refuses to rename onto a file another handle has open; elsewhere the first rename succeeds.
    it.skipIf(process.platform !== 'win32')('saves on Windows while a reader holds the file open, once it lets go', async () => {
      const store = new RepositoryStore(file)
      await added(store, 'C:\\dev\\api')
      const attempts: string[] = []
      const counted = new RepositoryStore(file, async (from, to) => {
        attempts.push(from)
        await rename(from, to)
      })
      const reader = await open(file, 'r')
      const adding = added(counted, 'C:\\dev\\web')
      await expect.poll(() => attempts.length).toBeGreaterThan(1)
      await reader.close()
      const web = await adding
      expect((await new RepositoryStore(file).list()).at(-1)).toEqual(web)
    })
  })
})
