import { createHash } from 'node:crypto'
import { folderKey } from '../folders'
import type { RepositoryFamily } from '../git/worktrees'
import type { StoredRepository } from './RepositoryLibrary'

/** A row of the list: a folder the user added, or one of its repository's that git named. */
export interface ListedFolder extends StoredRepository {
  /** The id of the repository this is a worktree of; null for one of its own. */
  worktreeOf: string | null
  /** The git folder it shares with its repository's other folders; null when git couldn't read it. */
  commonDir: string | null
}

/** A repository whose main folder git named. */
interface Group extends RepositoryFamily {
  main: string
}

type Families = ReadonlyMap<string, RepositoryFamily | null>

/**
 * The rows for the entries in `families` (null: git can't read it): each repository where the first saved of its folders
 * is, then its worktrees. Ids come from all of `saved`; a folder that isn't in it gets `folderId`. An entry git names no
 * main folder for is a row by itself, unless its repository is here and lists it.
 */
export function listedFolders(saved: readonly StoredRepository[], families: Families): ListedFolder[] {
  const read = saved.filter(({ id }) => families.has(id))
  const owners = ownersOf(read, families)
  const idByFolder = new Map(saved.map(({ id, path }) => [folderKey(path), id]))
  const idOf = (path: string) => idByFolder.get(folderKey(path)) ?? folderId(path)

  const rowsOf = (group: Group): ListedFolder[] => {
    const { main, commonDir } = group
    const owned = [main, ...group.worktrees, ...read.map(({ path }) => path)].filter((path) => owners.get(folderKey(path)) === group)
    const [, ...worktrees] = new Map(owned.map((path) => [folderKey(path), path])).values()
    const worktreeOf = idOf(main)
    return [
      { id: worktreeOf, path: main, worktreeOf: null, commonDir },
      ...worktrees.map((path) => ({ id: idOf(path), path, worktreeOf, commonDir })),
    ]
  }

  const placed = new Set<Group>()
  return read.flatMap((entry) => {
    const group = owners.get(folderKey(entry.path))
    if (!group) return [{ ...entry, worktreeOf: null, commonDir: families.get(entry.id)?.commonDir ?? null }]
    if (placed.has(group)) return []
    placed.add(group)
    return rowsOf(group)
  })
}

/**
 * Which repository each folder is a row of, by `folderKey`; null for one by itself. What git says when asked in a folder
 * goes before what another repository lists: git goes on listing a worktree after something else has taken its place.
 */
function ownersOf(read: readonly StoredRepository[], families: Families): Map<string, Group | null> {
  const groups = groupsOf(read, families)
  const owners = new Map<string, Group | null>()
  const claim = (path: string, group: Group | null) => {
    if (!owners.has(folderKey(path))) owners.set(folderKey(path), group)
  }
  for (const group of new Set(groups.values())) claim(group.main, group)
  for (const { id, path } of read) {
    const family = families.get(id)
    if (family) claim(path, groups.get(gitFolderKey(family)) ?? null)
  }
  for (const group of new Set(groups.values())) for (const path of group.worktrees) claim(path, group)
  return owners
}

/**
 * The repositories whose main folder is known, by their git folder and by that main folder: a link can make two of its
 * folders name either one differently.
 */
function groupsOf(read: readonly StoredRepository[], families: Families): Map<string, Group> {
  const groups = new Map<string, Group>()
  for (const { id } of read) {
    const family = families.get(id)
    if (!family || family.main === null) continue
    const keys = [gitFolderKey(family), `main ${folderKey(family.main)}`]
    const group = keys.map((key) => groups.get(key)).find(Boolean) ?? { ...family, main: family.main }
    for (const key of keys) groups.set(key, group)
  }
  return groups
}

const gitFolderKey = ({ commonDir }: RepositoryFamily) => `git ${folderKey(commonDir)}`

/** The same for a folder at every start, so that what the app remembers of it by id is found again. */
export function folderId(path: string): string {
  return `folder-${createHash('sha256').update(folderKey(path)).digest('hex').slice(0, 32)}`
}
