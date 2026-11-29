import { describe, expect, it, vi } from 'vitest'
import { SAMPLE_COMPARE_PATHS } from '@/data/sampleRepositories'
import type { AppOptions } from '@/mountApp'
import { ALL_OPERATIONS } from '@/services/GitDataSource'
import { MockGitDataSource } from '@/services/MockGitDataSource'

// The browser entry (index.html). Mounting itself is mountApp's, tested in mountApp.spec.
const mounts = vi.hoisted(() => ({ mountApp: vi.fn(), mountGitRequired: vi.fn() }))
vi.mock('@/mountApp', () => mounts)

describe('the browser entry', () => {
  it('shows the app on the sample repositories, with every operation, and nothing that needs the desktop', async () => {
    await import('../main')
    expect(mounts.mountApp).toHaveBeenCalledTimes(1)
    expect(mounts.mountGitRequired).not.toHaveBeenCalled()

    const [options] = mounts.mountApp.mock.calls[0] as [AppOptions]
    expect(options.source).toBeInstanceOf(MockGitDataSource)
    expect((await options.source.listRepositories()).map((repository) => repository.name)).toContain('inventory-service')
    expect(options.comparePaths).toEqual(SAMPLE_COMPARE_PATHS)
    expect(options.operations).toEqual(ALL_OPERATIONS)
    // No installed app to update, and no file picker: both are the desktop's.
    expect(options.updates).toBeUndefined()
    expect(options.canChooseFiles).toBeUndefined()
  })
})
