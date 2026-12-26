// @vitest-environment node
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RepositoryFamily } from '../../git/worktrees'
import { folderId, listedFolders } from '../listedFolders'
import type { StoredRepository } from '../RepositoryLibrary'

const at = (...names: string[]) => join('/dev', ...names)
const saved = (id: string, path = at(id)): StoredRepository => ({ id, path })
const family = (main: string | null, ...worktrees: string[]): RepositoryFamily => ({ commonDir: join(main ?? at('bare'), '.git'), main, worktrees })

/** The rows for these entries, each with what git says of it (null: it can't be read). */
function rowsFor(...entries: [StoredRepository, RepositoryFamily | null][]) {
  return listedFolders(entries.map(([entry]) => entry), new Map(entries.map(([entry, itsFamily]) => [entry.id, itsFamily])))
}

const shown = (rows: ReturnType<typeof listedFolders>) => rows.map(({ id, path, worktreeOf }) => [id, path, worktreeOf])

describe('the rows for the saved folders', () => {
  it('are a repository and then its worktrees, where the repository was saved', () => {
    const app = family(at('app'), at('one'), at('two'))
    expect(rowsFor([saved('first'), family(at('first'))], [saved('app'), app], [saved('last'), family(at('last'))])).toEqual([
      { id: 'first', path: at('first'), worktreeOf: null, commonDir: at('first', '.git') },
      { id: 'app', path: at('app'), worktreeOf: null, commonDir: app.commonDir },
      { id: folderId(at('one')), path: at('one'), worktreeOf: 'app', commonDir: app.commonDir },
      { id: folderId(at('two')), path: at('two'), worktreeOf: 'app', commonDir: app.commonDir },
      { id: 'last', path: at('last'), worktreeOf: null, commonDir: at('last', '.git') },
    ])
  })

  it('have a worktree saved with its repository once, under it and by its own id, whichever was saved first', () => {
    const app = family(at('app'), at('one'), at('two'))
    const rows = [
      ['app', at('app'), null],
      [folderId(at('one')), at('one'), 'app'],
      ['two', at('two'), 'app'],
    ]
    expect(shown(rowsFor([saved('app'), app], [saved('two'), app]))).toEqual(rows)
    expect(shown(rowsFor([saved('two'), app], [saved('app'), app]))).toEqual(rows)
  })

  it('have the repository of saved worktrees, once, when it isn’t saved itself', () => {
    const app = family(at('app'), at('one'), at('two'))
    const appId = folderId(at('app'))
    expect(shown(rowsFor([saved('two'), app], [saved('one'), app]))).toEqual([
      [appId, at('app'), null],
      ['one', at('one'), appId],
      ['two', at('two'), appId],
    ])
  })

  it('are the saved folders alone where git names no main one', () => {
    expect(shown(rowsFor([saved('one'), family(null)], [saved('two'), family(null)]))).toEqual([
      ['one', at('one'), null],
      ['two', at('two'), null],
    ])
  })

  it('have a saved submodule’s worktree under it, though git names no main folder when asked from the worktree', () => {
    const core = family(at('core'), at('one'))
    expect(shown(rowsFor([saved('one'), { ...core, main: null, worktrees: [] }], [saved('core'), core]))).toEqual([
      ['core', at('core'), null],
      ['one', at('one'), 'core'],
    ])
  })

  it('keep a folder git can’t read: under the repository that lists it, or by itself', () => {
    const app = family(at('app'), at('lost'))
    expect(shown(rowsFor([saved('lost'), null], [saved('app'), app]))).toEqual([
      ['app', at('app'), null],
      ['lost', at('lost'), 'app'],
    ])
    expect(rowsFor([saved('lost'), null])).toEqual([{ ...saved('lost'), worktreeOf: null, commonDir: null }])
  })

  it('keep a saved worktree its repository doesn’t list, as one moved by hand', () => {
    const app = family(at('app'), at('before'))
    expect(shown(rowsFor([saved('app'), app], [saved('moved'), app]))).toEqual([
      ['app', at('app'), null],
      [folderId(at('before')), at('before'), 'app'],
      ['moved', at('moved'), 'app'],
    ])
  })

  it('have a folder once when a repository still lists a worktree where another repository is now', () => {
    const app = family(at('app'), at('reused'))
    const reused = family(at('reused'))
    expect(shown(rowsFor([saved('app'), app], [saved('reused'), reused]))).toEqual([
      ['app', at('app'), null],
      ['reused', at('reused'), null],
    ])
    const ofBare = { ...family(null), commonDir: at('other.git') }
    expect(shown(rowsFor([saved('app'), app], [saved('reused'), ofBare]))).toEqual([
      ['app', at('app'), null],
      ['reused', at('reused'), null],
    ])
  })

  it('are one repository’s when its folders name its git folder or its main folder differently', () => {
    const app = family(at('app'), at('one'))
    const linked = { ...app, commonDir: at('elsewhere') }
    expect(shown(rowsFor([saved('app'), app], [saved('one'), linked]))).toEqual([
      ['app', at('app'), null],
      ['one', at('one'), 'app'],
    ])
  })

  it('are only those of the entries that were read, with the ids of all that are saved', () => {
    const app = family(at('app'), at('one'))
    const all = [saved('first'), saved('one'), saved('app')]
    expect(shown(listedFolders(all, new Map([['app', app]])))).toEqual([
      ['app', at('app'), null],
      ['one', at('one'), 'app'],
    ])
  })
})

describe('the id of a folder that isn’t saved', () => {
  it('is the same however the folder is written, and another for another folder', () => {
    expect(folderId(join('C:', 'Dev', 'App'))).toBe(folderId('c:/dev/app/'))
    expect(folderId('c:/dev/app')).toMatch(/^folder-[0-9a-f]{32}$/)
    expect(folderId('c:/dev/app')).not.toBe(folderId('c:/dev/api'))
  })
})
