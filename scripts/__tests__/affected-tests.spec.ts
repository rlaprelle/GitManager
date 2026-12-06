// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AffectedTestsHost } from '../affectedTests'

// `npm run test:affected [-- <base>]`: git, the folders, the console, the shell and the working-out are
// replaced, so what the script hands over is what is checked.
const mocks = vi.hoisted(() => ({
  execFileSync: vi.fn(() => 'output'),
  spawnSync: vi.fn(() => ({ status: 4 })),
  readdirSync: vi.fn(() => ['a.spec.ts']),
  runAffectedTests: vi.fn(() => 2),
}))

vi.mock('node:child_process', () => ({ execFileSync: mocks.execFileSync, spawnSync: mocks.spawnSync }))
vi.mock('node:fs', () => ({ readdirSync: mocks.readdirSync }))
vi.mock('../affectedTests.ts', () => ({ runAffectedTests: mocks.runAffectedTests }))

afterEach(() => {
  vi.restoreAllMocks()
  process.exitCode = undefined
})

describe('the affected-tests script', () => {
  it('runs the affected tests from its argument, through git, the folders, the console and a shell, and exits with their code', async () => {
    vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'scripts/affected-tests.ts', 'main'])
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await import('../affected-tests')

    expect(process.exitCode).toBe(2)
    const [host, base] = mocks.runAffectedTests.mock.calls[0] as unknown as [AffectedTestsHost, string]
    expect(base).toBe('main')
    expect(host.git(['status'])).toBe('output')
    expect(mocks.execFileSync).toHaveBeenCalledWith('git', ['status'], { encoding: 'utf8' })
    expect(host.filesIn('e2e')).toEqual(['a.spec.ts'])
    expect(mocks.readdirSync).toHaveBeenCalledWith('e2e')
    host.print('chosen')
    expect(log).toHaveBeenCalledWith('chosen')
    expect(host.run('npx vitest run')).toBe(4)
    expect(mocks.spawnSync).toHaveBeenCalledWith('npx vitest run', { shell: true, stdio: 'inherit' })
  })
})
