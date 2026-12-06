// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'

// `node scripts/compare-runs.ts <before> <after>`: the file reads and the working-out are replaced, so
// what the script hands over, prints and exits with is what is checked.
const mocks = vi.hoisted(() => ({
  readFileSync: vi.fn(() => '{}'),
  compareRecordedRuns: vi.fn(() => ({ report: 'Nothing lost.', exitCode: 1 })),
}))

vi.mock('node:fs', () => ({ readFileSync: mocks.readFileSync }))
vi.mock('../compareRuns.ts', () => ({ compareRecordedRuns: mocks.compareRecordedRuns }))

afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

describe('the compare-runs script', () => {
  it('compares the two folders it is given, prints the report and exits with its code', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'scripts/compare-runs.ts', 'before', 'after'])
    await import('../compare-runs')

    expect(mocks.compareRecordedRuns).toHaveBeenCalledWith(expect.any(Function), 'before', 'after', expect.any(Function))
    expect(log).toHaveBeenCalledExactlyOnceWith('Nothing lost.')
    expect(process.exitCode).toBe(1)

    const [read, , , nameOf] = mocks.compareRecordedRuns.mock.calls[0] as unknown as [(folder: string, file: string) => string, unknown, unknown, (path: string) => string]
    expect(read('before', 'unit.json')).toBe('{}')
    expect(mocks.readFileSync).toHaveBeenCalledWith(expect.stringMatching(/before[\\/]unit\.json$/), 'utf8')
    expect(nameOf(`${process.cwd()}/src/a.ts`).replaceAll('\\', '/')).toBe('src/a.ts')
  })
})
