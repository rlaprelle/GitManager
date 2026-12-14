// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ownNameOf } from '../folderSearch'

// Searching, and what is remembered of it, is tested through GitCliDataSource (the contract, and its reading spec).
describe('ownNameOf', () => {
  it('names a folder as the disk does', async () => {
    expect(await ownNameOf('C:\\DEV~1', async () => 'C:\\development')).toBe('C:\\development')
  })

  it('keeps the letter of a mapped drive, whose own name git would take for somebody else’s folder', async () => {
    expect(await ownNameOf('Z:\\dev', async () => '\\\\server\\share\\dev')).toBe('Z:\\dev')
  })

  it('keeps a name it can’t look up', async () => {
    expect(await ownNameOf('C:\\gone', async () => Promise.reject(new Error('ENOENT')))).toBe('C:\\gone')
  })
})
