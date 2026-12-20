// @vitest-environment node
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { firstInTheWay } from '../filesInTheWay'
import { anyCapitalsDisk } from './anyCapitalsDisk'
import { createScratchRepository } from './fixtures'
import { fixtures, useRealGit } from './realGit'

// What Discard finds in the way is discard.spec's, on this computer's own disk. This is only what a disk that finds a
// name in any capitals adds: git may list a file by another spelling than the one the disk has.

useRealGit()

let count = 0

const RESTORING = [{ path: 'notes', change: 'notes', known: false }]

describe('firstInTheWay, where a name is found in any capitals', () => {
  /** A folder is where the file `notes` goes back to, holding one file, which the disk calls draft.txt. */
  async function folderInTheWay() {
    const folder = await createScratchRepository(fixtures, `capitals-in-the-way-${++count}`)
    await mkdir(join(folder, 'notes'))
    await writeFile(join(folder, 'notes', 'draft.txt'), 'mine\n')
    return anyCapitalsDisk(folder)
  }

  it('knows a file that is leaving by the name the disk has, however git lists it', async () => {
    expect(await firstInTheWay(await folderInTheWay(), RESTORING, ['notes/Draft.txt'])).toBeNull()
  })

  it('still names a file that isn’t the one leaving', async () => {
    const inTheWay = await firstInTheWay(await folderInTheWay(), RESTORING, ['notes/Draft'])
    expect(inTheWay).toEqual({ change: 'notes', inTheWay: 'notes/draft.txt' })
  })
})
