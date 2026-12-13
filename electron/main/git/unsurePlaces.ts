import type { UnsurePlace } from '../../../src/types/git'
import type { MergeMessage, MergedTree } from './merge'
import { runGit } from './runGit'

/*
 * A file one branch put in a folder that the other branch moved. Git merges it, but stops to ask where it belongs:
 * either it has put the file in the folder's new place and wants that confirmed, or it couldn't tell and left the
 * file where it was. It says which only in its messages, whose types are the same in every language and version.
 */

const FOLLOWS_ITS_FOLDER = 'directory rename suggested'
const FOLDER_SPLIT_UP = 'directory rename unclear split'
/** Where it would go there is a file already, or another file would go there too. */
const NO_ROOM_FOR_IT = ['file in way of directory rename', 'directory rename collision']

/** Which files git wasn't sure where to put in a merge, and where they are in the merged tree. */
export async function unsurePlacesIn(folder: string, { tree, messages }: MergedTree): Promise<UnsurePlace[]> {
  return (await Promise.all(messages.map((message) => placesIn(folder, tree, message)))).flat()
}

/**
 * Whether where this file goes is all that git asks about it. Git lists such a file among the conflicted ones, but its
 * text is merged: had it clashed, or had a side deleted it, git would have a message about that too.
 */
export function isOnlyUnsurelyPlaced(messages: MergeMessage[], path: string): boolean {
  const asked = messages.filter((message) => message.paths.includes(path)).flatMap((message) => conflictKind(message) ?? [])
  return asked.length > 0 && asked.every((kind) => kind === FOLLOWS_ITS_FOLDER)
}

async function placesIn(folder: string, tree: string, message: MergeMessage): Promise<UnsurePlace[]> {
  const kind = conflictKind(message)
  const place = message.paths[0]!
  const files = message.paths.slice(1)
  if (kind === FOLLOWS_ITS_FOLDER) return files.map((path) => ({ path, goesTo: place }))
  if (kind === FOLDER_SPLIT_UP) return (await filesUnder(folder, tree, place)).map(staying)
  return kind !== null && NO_ROOM_FOR_IT.includes(kind) ? files.map(staying) : []
}

const staying = (path: string): UnsurePlace => ({ path, goesTo: null })

/** 'CONFLICT (contents)' → 'contents', written by git with the space or without; null for a message about no conflict. */
function conflictKind({ type }: MergeMessage): string | null {
  return /^CONFLICT ?\((.+)\)$/.exec(type)?.[1] ?? null
}

/** Git names only the folder it couldn't follow. The branch that split it up left nothing in it, so what is there is new. */
async function filesUnder(folder: string, tree: string, path: string): Promise<string[]> {
  const listing = await runGit(folder, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', tree, '--', `${path}/`])
  return listing.split('\0').filter(Boolean)
}
