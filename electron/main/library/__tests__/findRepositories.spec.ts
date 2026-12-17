// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DISK, type Disk, type FoundFolder, findRepositories } from '../findRepositories'

let root: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'git-manager-find-')))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** Makes folders that look like repositories to the search (a `.git` with a HEAD), without running git for each. */
async function repositories(...paths: string[]): Promise<void> {
  for (const path of paths) await file(join(path, '.git', 'HEAD'), 'ref: refs/heads/main\n')
}

async function file(path: string, text = ''): Promise<void> {
  await mkdir(join(root, path, '..'), { recursive: true })
  await writeFile(join(root, path), text)
}

/** Searches `folder`; what it found, by path from there with '/', in the order it was heard. */
async function search(folder = root, disk: Disk = DISK) {
  const batches: FoundFolder[][] = []
  const { unreadable } = await findRepositories(folder, { onFound: (found) => batches.push(found), signal: new AbortController().signal, disk })
  const found = batches.flat()
  return { batches, found, unreadable, paths: found.map(({ path }) => relative(folder, path).split(sep).join('/')) }
}

describe('findRepositories', () => {
  it('finds repositories at any depth, the nearest first and by name among those equally deep', async () => {
    await repositories('tools-10', 'Tools-2', 'deep/er/still/buried', 'deep/api', 'work/api')
    await file('notes/readme.txt')
    expect(await search()).toMatchObject({ paths: ['Tools-2', 'tools-10', 'deep/api', 'work/api', 'deep/er/still/buried'], unreadable: 0 })
  })

  it('doesn’t look inside a repository it found', async () => {
    await repositories('app', 'app/vendor/library')
    expect((await search()).paths).toEqual(['app'])
  })

  it('passes over packages, other programs’ data, Windows’ own folders and folders starting with a dot', async () => {
    await repositories('node_modules/pkg', 'AppData/Local/tool', '$Recycle.Bin/S-1/app', 'System Volume Information/app', '.cache/app', 'kept/app')
    expect((await search()).paths).toEqual(['kept/app'])
  })

  it('searches a folder of such a name when it is the one chosen', async () => {
    await repositories('.dotted/app')
    expect((await search(join(root, '.dotted'))).paths).toEqual(['app'])
  })

  it('doesn’t go through a link, which could lead round in a circle', async () => {
    await repositories('real/app')
    // A junction on Windows, which needs no rights; elsewhere the kind is ignored.
    await symlink(root, join(root, 'real', 'round'), 'junction')
    await symlink(join(root, 'real', 'app'), join(root, 'shortcut'), 'junction')
    expect((await search()).paths).toEqual(['real/app'])
  })

  it('looks in a folder that is only listed as a link, as OneDrive’s is', async () => {
    await repositories('OneDrive/app', 'lost/app')
    const listedAsLink: Disk = {
      ...DISK,
      isRealFolder: async (path) => {
        if (path === join(root, 'lost')) throw new Error('gone meanwhile')
        return DISK.isRealFolder(path)
      },
      entries: async (folder) =>
        (await DISK.entries(folder)).map((entry) =>
          entry.name === 'OneDrive' || entry.name === 'lost' ? { name: entry.name, isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true } : entry,
        ),
    }
    expect((await search(root, listedAsLink)).paths).toEqual(['OneDrive/app'])
  })

  it('reads a .git file that is only listed as a link, as some programs that keep files online list theirs', async () => {
    await repositories('app')
    await file('app/.git/worktrees/app-hotfix/HEAD', 'ref: refs/heads/hotfix\n')
    await file('app-hotfix/.git', `gitdir: ${join(root, 'app', '.git', 'worktrees', 'app-hotfix')}\n`)
    const listedAsLink: Disk = {
      ...DISK,
      entries: async (folder) =>
        (await DISK.entries(folder)).map((entry) =>
          entry.isFile() ? { name: entry.name, isDirectory: () => false, isFile: () => false, isSymbolicLink: () => true } : entry,
        ),
    }
    expect((await search(root, listedAsLink)).found).toEqual([
      { path: join(root, 'app'), worktreeOf: null },
      { path: join(root, 'app-hotfix'), worktreeOf: 'app' },
    ])
  })

  it('counts the folders it can’t read, and goes on past them', async () => {
    await repositories('a/app', 'locked/app', 'z/app')
    const refused = Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' })
    const gone = Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' })
    await mkdir(join(root, 'moved-meanwhile'))
    const partlyLocked: Disk = {
      ...DISK,
      entries: async (folder) => {
        if (folder === join(root, 'locked')) throw refused
        if (folder === join(root, 'moved-meanwhile')) throw gone
        return DISK.entries(folder)
      },
    }
    expect(await search(root, partlyLocked)).toMatchObject({ paths: ['a/app', 'z/app'], unreadable: 1 })
  })

  it.each([
    ['EPERM', 'can’t be read: Windows doesn’t let you open it'],
    ['ENOENT', 'isn’t there any more'],
    ['EIO', 'can’t be read: EIO, really'],
  ])('rejects, saying why, when the folder itself can’t be read (%s)', async (code, words) => {
    const broken: Disk = { ...DISK, entries: async () => Promise.reject(Object.assign(new Error(`${code}, really`), { code })) }
    await expect(search(root, broken)).rejects.toThrow(`${root} ${words}`)
  })

  it('tells what it found as it goes, not all at the end, and stops where it is when told to', async () => {
    await repositories(...Array.from({ length: 40 }, (_, number) => `app-${number}`))
    const { batches } = await search()
    expect(batches.length).toBeGreaterThan(1)
    expect(batches.flat()).toHaveLength(40)

    const stop = new AbortController()
    const heard: FoundFolder[] = []
    await findRepositories(root, {
      onFound: (found) => {
        heard.push(...found)
        stop.abort()
      },
      signal: stop.signal,
    })
    expect(heard).toEqual(batches[0])
  })

  it('takes no folder for a repository whose .git leads nowhere, and still looks inside it', async () => {
    await file('empty/.git/leftover')
    await repositories('empty/app')
    await file('stale/.git', `gitdir: ${join(root, 'gone', '.git', 'worktrees', 'stale')}\n`)
    await file('garbled/.git', 'not what git writes')
    expect((await search()).paths).toEqual(['empty/app'])
  })

  const git = (...args: string[]) =>
    promisify(execFile)('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
      cwd: root,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(root, 'no.gitconfig') },
    })

  it('finds the worktrees kept beside a bare repository, and not the folder that only holds them', async () => {
    await git('init', '--quiet', '.source')
    await git('-C', '.source', 'commit', '--quiet', '--allow-empty', '-m', 'Start')
    await git('clone', '--quiet', '--bare', '.source', 'inside/.bare')
    await file('inside/.git', 'gitdir: ./.bare\n')
    await git('-C', 'inside', 'worktree', 'add', '--quiet', '--detach', 'main')
    await git('clone', '--quiet', '--bare', '.source', 'as-git/.git')
    await git('-C', 'as-git', 'worktree', 'add', '--quiet', '--detach', 'next')
    // Where git keeps this setting once one of its worktrees has settings of its own.
    await git('-C', 'as-git/.git', 'config', 'extensions.worktreeConfig', 'true')
    await git('-C', 'as-git/.git', 'config', '--worktree', 'core.bare', 'true')
    await git('-C', 'as-git/.git', 'config', '--local', '--unset', 'core.bare')
    const { found, paths } = await search()
    expect(paths).toEqual(['as-git/next', 'inside/main'])
    expect(found.map(({ worktreeOf }) => worktreeOf)).toEqual(['as-git', 'inside'])
  })

  it('takes a repository for what it is when its folder is called worktrees', async () => {
    await repositories('worktrees')
    expect((await search()).found).toEqual([{ path: join(root, 'worktrees'), worktreeOf: null }])
  })

  it('knows git’s own worktrees and repositories whose .git is a file apart', async () => {
    await git('init', '--quiet', 'app')
    await git('-C', 'app', 'commit', '--quiet', '--allow-empty', '-m', 'Start')
    await git('-C', 'app', 'worktree', 'add', '--quiet', '../app-hotfix')
    await git('init', '--quiet', '--separate-git-dir', join(root, '.kept-elsewhere'), 'apart')
    await git('clone', '--quiet', '--bare', 'app', '.bare.git')
    await git('-C', '.bare.git', 'worktree', 'add', '--quiet', '--detach', join(root, 'of-a-bare-one'))
    await git('clone', '--quiet', '--bare', 'app', 'plain.git')

    const { found, paths } = await search()
    expect(paths).toEqual(['apart', 'app', 'app-hotfix', 'of-a-bare-one'])
    expect(found.map(({ worktreeOf }) => worktreeOf)).toEqual([null, null, 'app', '.bare'])
  })
})
