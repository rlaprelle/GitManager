// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type { Stats } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { GitHost } from '../../git/host/GitHost'
import { thisComputer } from '../../git/host/thisComputer'
import { type AddedRepository, type RepositoryCatalog, RepositoryLibrary, type StoredRepository } from '../RepositoryLibrary'

// The library on its own, with a catalog and pickers made here: no git runs in any of these tests.

let root: string

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'repository-library-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

function catalogOf(initial: StoredRepository[]): RepositoryCatalog {
  let repositories = [...initial]
  const add = (path: string): AddedRepository => {
    const repository = { id: `added-${repositories.length}`, path }
    repositories = [...repositories, repository]
    return { repository, added: true }
  }
  return {
    list: async () => repositories,
    add: async (path) => add(path),
    addAll: async (paths) => paths.map(add),
    remove: async (id) => {
      repositories = repositories.filter((repo) => repo.id !== id)
    },
  }
}

const noPicker = { chooseFolder: async () => null }

const here = thisComputer({
  trashItem: async () => {
    throw new Error('Nothing is discarded here')
  },
})
const onThisComputer = () => here

describe('RepositoryLibrary', () => {
  it('turns an id into its folder, and refuses an id the list hasn’t got or a folder that has gone', async () => {
    const gone = join(root, 'gone')
    const library = new RepositoryLibrary(catalogOf([{ id: 'here', path: root }, { id: 'gone', path: gone }]), noPicker, onThisComputer)

    expect(await library.folderOf('here')).toEqual({ host: here, path: root })
    await expect(library.folderOf('elsewhere')).rejects.toThrow('Unknown repository: elsewhere')
    await expect(library.folderOf('gone')).rejects.toThrow(`Folder not found: ${gone}`)
  })

  it('removes an entry and answers what it was', async () => {
    const library = new RepositoryLibrary(catalogOf([{ id: 'here', path: root }]), noPicker, onThisComputer)

    expect(await library.remove('here')).toEqual({ id: 'here', path: root })
    expect(await library.list()).toEqual([])
  })

  it('refuses to clone before a folder is chosen, and runs one clone at a time', async () => {
    const library = new RepositoryLibrary(catalogOf([]), { chooseFolder: async () => root }, onThisComputer)
    const neverRuns = async () => {
      throw new Error('cloned')
    }
    await expect(library.clone(neverRuns)).rejects.toThrow('Choose a folder to clone into first')

    await library.chooseCloneFolder()
    let finish: (folder: string) => void = () => {}
    const first = library.clone(async (parent) => new Promise<string>((resolve) => (finish = () => resolve(join(parent.path, 'one')))))
    await expect(library.clone(neverRuns)).rejects.toThrow('A clone is already running')

    finish(join(root, 'one'))
    expect(await first).toEqual({ id: 'added-0', path: join(root, 'one') })
  })

  it('aborts the running clone’s signal on cancel, and lets another start once it has ended', async () => {
    const library = new RepositoryLibrary(catalogOf([]), { chooseFolder: async () => root }, onThisComputer)
    await library.chooseCloneFolder()
    const cancelled = library.clone(
      (_parent, signal) => new Promise<string>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))),
    )
    library.cancelClone()
    await expect(cancelled).rejects.toThrow('stopped')

    expect((await library.clone(async (parent) => join(parent.path, 'two'))).path).toBe(join(root, 'two'))
  })

  it('answers a picked file’s path by its id, and refuses an id it never gave', async () => {
    const picked = join(root, 'picked.txt')
    const library = new RepositoryLibrary(catalogOf([]), { chooseFolder: async () => null, chooseFile: async () => picked }, onThisComputer)

    const file = await library.chooseCompareFile()
    expect(library.pickedFileOf(file!.fileId)).toEqual({ host: here, path: picked })
    expect(() => library.pickedFileOf('another')).toThrow('That file is no longer chosen; choose it again')
  })

  it('gives each folder the host its path chooses, for a repository, a folder to clone into and a picked file', async () => {
    // Its files have the repository's folder, which this computer's disk doesn't.
    const elsewhere = {
      ...here,
      name: 'elsewhere',
      files: { ...here.files, stat: async () => ({ isDirectory: () => true }) as Stats },
    } satisfies GitHost
    const chooseHost = (path: string) => (path.includes('elsewhere') ? elsewhere : here)
    const away = join(root, 'elsewhere')
    const library = new RepositoryLibrary(
      catalogOf([{ id: 'away', path: away }]),
      { chooseFolder: async () => away, chooseFile: async () => join(away, 'picked.txt') },
      chooseHost,
    )
    await library.chooseCloneFolder()
    let cloneHost: GitHost | null = null
    await library.clone(async (parent) => {
      cloneHost = parent.host
      return join(parent.path, 'clone')
    })
    const file = await library.chooseCompareFile()

    expect(library.at(root).host).toBe(here)
    expect(cloneHost).toBe(elsewhere)
    expect(library.pickedFileOf(file!.fileId).host).toBe(elsewhere)
    // The host's own files say whether the folder is there.
    expect(await library.folderOf('away')).toEqual({ host: elsewhere, path: away })
  })

  it('offers no picked file where there is no file picker', async () => {
    expect(await new RepositoryLibrary(catalogOf([]), noPicker, onThisComputer).chooseCompareFile()).toBeNull()
  })
})
