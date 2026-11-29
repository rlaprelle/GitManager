// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

// The release workflow's `node scripts/next-version.ts <bump>`, with the tags on its input: the
// input and the working-out are replaced, so what the script hands over and prints is what is checked.
const mocks = vi.hoisted(() => ({
  readFileSync: vi.fn(() => 'v0.3.0\n'),
  releaseVersion: vi.fn(() => '0.4.0'),
}))

vi.mock('node:fs', () => ({ readFileSync: mocks.readFileSync }))
vi.mock('../nextVersion.ts', () => ({ releaseVersion: mocks.releaseVersion }))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the next-version script', () => {
  it('works out the version from its argument and the tags on its input, and prints only that', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'scripts/next-version.ts', 'minor'])
    await import('../next-version')

    expect(mocks.readFileSync).toHaveBeenCalledWith(0, 'utf8')
    expect(mocks.releaseVersion).toHaveBeenCalledWith('minor', 'v0.3.0\n')
    expect(log).toHaveBeenCalledExactlyOnceWith('0.4.0')
  })
})
