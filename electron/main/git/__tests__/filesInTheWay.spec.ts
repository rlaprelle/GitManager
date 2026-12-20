// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { firstInTheWay } from '../filesInTheWay'
import { anyCapitalsDisk } from './anyCapitalsDisk'

// What Discard finds in the way is discard.spec's, on this computer's own disk. This is only what a disk that finds a
// name in any capitals adds: git may list a file by another spelling than the one the disk has.

const RESTORING = [{ path: 'notes', change: 'notes', known: false }]

describe('firstInTheWay, where a name is found in any capitals', () => {
  /** A folder is where the file `notes` goes back to, holding one file, which the disk calls draft.txt. */
  async function folderInTheWay() {
    const folder = await mkdtemp(join(tmpdir(), 'git-manager-in-the-way-'))
    onTestFinished(() => rm(folder, { recursive: true }))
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
