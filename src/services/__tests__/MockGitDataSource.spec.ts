import { describe, expect, it } from 'vitest'
import { SAMPLE_COMPARE_PATHS, sampleRepositories } from '@/data/sampleRepositories'
import type { SampleRepository } from '@/data/sampleTypes'
import { unfinishedCommitReason } from '@/lib/commit'
import { MockGitDataSource } from '../MockGitDataSource'
import { describeGitDataSourceContract } from './gitDataSourceContract'
import { NO_COMMIT_YET } from '@/lib/commit'
import { NO_BRANCH_CHECKED_OUT } from '@/lib/remoteButtons'

describeGitDataSourceContract('MockGitDataSource', {
  repositories: async () => ({
    source: new MockGitDataSource(),
    comparePaths: SAMPLE_COMPARE_PATHS,
    compareBranches: { left: 'main', right: 'origin/release/2.4', path: 'pom.xml' },
  }),
  // inventory-service has feature/stock-reservations checked out, and no local release/2.4.
  checkout: async () => ({
    source: new MockGitDataSource(),
    repoId: 'inventory',
    otherLocal: 'main',
    remoteOnly: 'origin/release/2.4',
    remoteDefault: 'origin/main',
  }),
  // The samples live in the folder the mock "picks", so their names are taken.
  clone: async () => ({ source: new MockGitDataSource(undefined, 0), url: 'https://example.com/team/tools.git', takenName: 'pricing-api' }),
  // inventory-service: main clashes with the checked-out feature branch, and already contains the bugfix branch.
  merge: async () => {
    const source = new MockGitDataSource()
    return {
      source,
      repoId: 'inventory',
      conflicting: 'main',
      clean: 'bugfix/sku-null-check',
      upToDate: 'origin/feature/stock-reservations',
      fastForward: async () => {
        await source.checkout('inventory', { local: 'bugfix/sku-null-check' })
        return 'main'
      },
    }
  },
  // storefront-web has one uncommitted change of each kind, some staged, on develop.
  staging: async ({ identity }) => {
    const source = new MockGitDataSource(undefined, 0, identity ? { name: 'Sam Rivera', email: 'sam@example.com' } : null)
    // develop tracks origin/develop, which a push moves to its last commit.
    const pushed = async () => (await source.push('storefront', 'develop'), 'origin/develop')
    return { source, repoId: 'storefront', branch: 'develop', pushed }
  },
})

/** A source on its own copy of the samples, with inventory-service (the first) changed "outside the app". */
function sourceWithInventory(change: (inventory: SampleRepository) => void): MockGitDataSource {
  const repositories = structuredClone(sampleRepositories)
  change(repositories[0]!)
  return new MockGitDataSource(repositories)
}

describe('MockGitDataSource clone', () => {
  it('stops a running clone when cancelled, listing nothing', async () => {
    const source = new MockGitDataSource(undefined, 5)
    await source.chooseCloneFolder()
    const before = (await source.listRepositories()).length
    const clone = source.cloneRepository({ url: 'https://example.com/tools.git', name: 'tools' })
    await source.cancelClone()
    await expect(clone).rejects.toThrow('Clone cancelled')
    expect(await source.listRepositories()).toHaveLength(before)
  })

  it('runs one clone at a time', async () => {
    const source = new MockGitDataSource(undefined, 5)
    await source.chooseCloneFolder()
    const first = source.cloneRepository({ url: 'https://example.com/a.git', name: 'a' })
    await expect(source.cloneRepository({ url: 'https://example.com/b.git', name: 'b' })).rejects.toThrow(
      'A clone is already running',
    )
    await first
  })
})

describe('MockGitDataSource checkout', () => {
  it('reports the sample’s uncommitted changes as coming along', async () => {
    const result = await new MockGitDataSource().checkout('storefront', { local: 'main' })
    expect(result).toEqual({ kind: 'switched', branch: 'main', message: 'Switched to main; 7 uncommitted changes came along' })
  })

  it('never changes the sample data, or another source', async () => {
    await new MockGitDataSource().checkout('inventory', { remote: 'origin/release/2.4' })
    expect(sampleRepositories[0]!.currentBranch).toBe('feature/stock-reservations')
    expect(sampleRepositories[0]!.localBranches.map((branch) => branch.name)).not.toContain('release/2.4')
    const other = await new MockGitDataSource().listRepositories()
    expect(other[0]!.currentBranch).toBe('feature/stock-reservations')
  })

  it('refuses a remote branch that isn’t origin’s, the samples’ only remote, and changes nothing', async () => {
    const source = sourceWithInventory((inventory) => inventory.remoteBranches.push({ name: 'upstream/topic', tipHash: 'c81f5a3' }))
    await expect(source.checkout('inventory', { remote: 'upstream/topic' })).rejects.toThrow('upstream/topic belongs to no remote')
    expect((await source.listRepositories())[0]!.currentBranch).toBe('feature/stock-reservations')
    expect((await source.getBranches('inventory')).local.map((branch) => branch.name)).not.toContain('topic')
  })
})

describe('MockGitDataSource creating branches', () => {
  it('finds no twin in a branch of a remote that isn’t origin, the samples’ only remote, as real git finds none', async () => {
    const source = sourceWithInventory((inventory) => inventory.remoteBranches.push({ name: 'upstream/topic', tipHash: 'c81f5a3' }))
    await source.createBranch('inventory', { name: 'topic', start: { kind: 'local', name: 'main' }, checkout: false })
    expect((await source.getBranches('inventory')).local.map((branch) => branch.name)).toContain('topic')
  })
})

describe('MockGitDataSource deleting branches', () => {
  const stock = { kind: 'local', name: 'feature/stock-reservations' } as const
  const originStock = { kind: 'remote', name: 'origin/feature/stock-reservations' } as const

  it('takes a branch’s unpushed commits out of the history with it', async () => {
    const source = new MockGitDataSource()
    await source.checkout('inventory', { local: 'main' })
    const { commitsLost, tipHash } = await source.previewDelete('inventory', stock)
    expect(commitsLost).toBe(2)
    await source.deleteBranch('inventory', { branch: stock, tipHash })
    const hashes = (await source.getHistory('inventory', 100)).commits.map((commit) => commit.hash)
    expect(hashes).not.toContain('9f3a1c2')
    expect(hashes).not.toContain('4e7b0d9')
    expect(hashes).toContain('a07c3be')
  })

  it('counts what deleting both a remote branch and its local copy would lose', async () => {
    const source = new MockGitDataSource()
    const copyOf = async () => (await source.previewDelete('inventory', originStock)).localCopy
    // Nothing while it's checked out: HEAD keeps the commits.
    expect(await copyOf()).toMatchObject({ name: stock.name, checkedOut: true, commitsLost: 0 })
    await source.checkout('inventory', { local: 'main' })
    expect(await copyOf()).toMatchObject({ name: stock.name, checkedOut: false, commitsLost: 3 })
  })

  it('leaves the local copy of a deleted remote branch ahead of nothing', async () => {
    const source = new MockGitDataSource()
    const { tipHash } = await source.previewDelete('inventory', originStock)
    await source.deleteBranch('inventory', { branch: originStock, tipHash })
    const { local } = await source.getBranches('inventory')
    expect(local.find((branch) => branch.name === stock.name)).toMatchObject({ ahead: 0, behind: 0 })
  })
})

describe('MockGitDataSource fetch, pull and push', () => {
  const labelsOf = async (source: MockGitDataSource, hash: string) =>
    (await source.getHistory('inventory', 50)).commits.find((commit) => commit.hash === hash)!.refs

  it('pushes the checked-out branch’s commits, moving origin’s label to its tip', async () => {
    const source = new MockGitDataSource()
    expect(await source.push('inventory', 'feature/stock-reservations')).toEqual({
      message: 'Pushed 2 commits to origin/feature/stock-reservations',
    })
    expect(await labelsOf(source, '9f3a1c2')).toEqual(['feature/stock-reservations', 'origin/feature/stock-reservations'])
    expect(await labelsOf(source, 'a07c3be')).toEqual([])
    const { remote } = await source.getBranches('inventory')
    expect(remote.find((branch) => branch.name === 'origin/feature/stock-reservations')!.tipHash).toBe('9f3a1c2')
  })

  it('pushes a branch that tracks nothing to origin as a new branch, which it then tracks', async () => {
    const localOnly = sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/main')
      inventory.localBranches[1]!.upstream = null
    })
    expect(await localOnly.push('inventory', 'main')).toEqual({
      message: 'Pushed main to origin as a new branch; it now tracks origin/main',
    })
    const { local, remote } = await localOnly.getBranches('inventory')
    expect(remote.map((branch) => branch.name)).toContain('origin/main')
    expect(local[1]).toMatchObject({ name: 'main', upstream: { name: 'origin/main', kind: 'remote', gone: false } })
  })

  it('pushes a branch that isn’t tracking origin’s branch of its name onto that branch, which it then tracks', async () => {
    const notTracking = sourceWithInventory((inventory) => (inventory.localBranches[1]!.upstream = null))
    const remoteBranches = (await notTracking.getBranches('inventory')).remote.length
    expect(await notTracking.push('inventory', 'main')).toEqual({ message: 'Pushed main to origin/main, which it now tracks' })
    const { local, remote } = await notTracking.getBranches('inventory')
    expect(remote).toHaveLength(remoteBranches)
    expect(local[1]).toMatchObject({ name: 'main', upstream: { name: 'origin/main', kind: 'remote', gone: false } })
  })

  it('pulls nothing new from the sample remote', async () => {
    expect(await new MockGitDataSource().pull('inventory', 'feature/stock-reservations')).toEqual({
      message: 'Already up to date with origin/feature/stock-reservations',
    })
  })

  it('offers origin’s branch to merge, changing nothing, when both it and the local branch have new commits', async () => {
    const source = sourceWithInventory((inventory) => (inventory.localBranches[0]!.behind = 3))
    expect(await source.pull('inventory', 'feature/stock-reservations')).toEqual({
      message:
        'feature/stock-reservations and origin/feature/stock-reservations both have new commits, so Pull can’t just move feature/stock-reservations forward',
      mergeable: 'origin/feature/stock-reservations',
    })
    expect((await source.getBranches('inventory')).local[0]).toMatchObject({ name: 'feature/stock-reservations', ahead: 2, behind: 3 })
  })

  it('pulls the commits a branch is behind by, which is then behind by nothing', async () => {
    const source = sourceWithInventory((inventory) => (inventory.localBranches[1]!.behind = 2))
    await source.checkout('inventory', { local: 'main' })
    expect(await source.pull('inventory', 'main')).toEqual({ message: 'Pulled 2 commits from origin/main' })
    expect((await source.getBranches('inventory')).local[1]).toMatchObject({ name: 'main', behind: 0 })
  })

  it('refuses to pull a branch that is local only, in its Pull button’s words', async () => {
    const source = sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/feature/stock-reservations')
      inventory.localBranches[0]!.upstream = null
    })
    await expect(source.pull('inventory', 'feature/stock-reservations')).rejects.toThrow(
      'feature/stock-reservations is local only, so there is nothing to pull',
    )
  })

  it('refuses to pull a branch that isn’t tracking origin’s branch of its name', async () => {
    const source = sourceWithInventory((inventory) => (inventory.localBranches[0]!.upstream = null))
    await expect(source.pull('inventory', 'feature/stock-reservations')).rejects.toThrow(
      'feature/stock-reservations isn’t tracking origin/feature/stock-reservations, so there is nothing to pull',
    )
  })

  it('refuses to pull a branch whose remote branch was deleted', async () => {
    const source = sourceWithInventory((inventory) => {
      inventory.remoteBranches = inventory.remoteBranches.filter((branch) => branch.name !== 'origin/feature/stock-reservations')
      inventory.localBranches[0]!.upstream = { name: 'origin/feature/stock-reservations', kind: 'remote', gone: true }
    })
    await expect(source.pull('inventory', 'feature/stock-reservations')).rejects.toThrow(
      'origin/feature/stock-reservations was deleted',
    )
  })

  it('refuses to pull when no branch is checked out', async () => {
    const detached = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    await expect(detached.pull('inventory', 'main')).rejects.toThrow('No branch is checked out')
  })

  it('never changes the sample data', async () => {
    const lastFetch = sampleRepositories[0]!.lastFetch
    await new MockGitDataSource().push('inventory', 'feature/stock-reservations')
    await new MockGitDataSource().fetch('inventory')
    expect(sampleRepositories[0]!.localBranches[0]).toMatchObject({ name: 'feature/stock-reservations', ahead: 2 })
    expect(sampleRepositories[0]!.commits[0]!.refs).toEqual(['feature/stock-reservations'])
    expect(sampleRepositories[0]!.lastFetch).toBe(lastFetch)
  })
})

describe('MockGitDataSource merging', () => {
  it('names the files that still have conflicts, one or several', async () => {
    const source = new MockGitDataSource()
    const preview = await source.previewMerge('inventory', 'main')
    expect(preview.conflicts).toEqual(['src/main/resources/application.yml', 'pom.xml'])
    await expect(source.merge('inventory', preview, [])).rejects.toThrow(
      'src/main/resources/application.yml, pom.xml still have conflicts to resolve',
    )
    await expect(source.merge('inventory', preview, [{ path: 'pom.xml', text: '<project/>\n' }])).rejects.toThrow(
      'src/main/resources/application.yml still has conflicts to resolve',
    )
  })

  it('has no conflicted files to give for a merge that is clean', async () => {
    const source = new MockGitDataSource()
    const preview = await source.previewMerge('inventory', 'bugfix/sku-null-check')
    expect(preview).toMatchObject({ outcome: 'merge-commit', conflicts: [] })
    expect(await source.getMergeConflicts('inventory', preview)).toEqual([])
  })

  it('refuses to preview a merge when no branch is checked out to merge into', async () => {
    const detached = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    await expect(detached.previewMerge('inventory', 'main')).rejects.toThrow(
      'no branch is checked out: check out the branch to merge into first',
    )
  })
})

describe('MockGitDataSource staging a block of a file', () => {
  it('refuses one of several runs of a sample that has only its diff, with no texts to apply it to', async () => {
    const repositories = structuredClone(sampleRepositories)
    const storefront = repositories.find((repo) => repo.id === 'storefront')!
    const hunk = { oldStart: 1, newStart: 1, context: '', lines: ['-a', '+b', ' c', '-d'] }
    storefront.workingTree = [
      {
        path: 'notes.txt',
        status: 'M',
        kind: 'file',
        untracked: false,
        staged: 'none',
        stagedHalf: null,
        unstagedHalf: { status: 'M' },
        conflicted: false,
        diff: { kind: 'hunks', hunks: [hunk] },
      },
    ]
    const source = new MockGitDataSource(repositories)
    await expect(source.stageRun('storefront', { path: 'notes.txt', hunk, run: { start: 3, end: 4 } })).rejects.toThrow(
      'The samples have only the diff of notes.txt',
    )
  })
})

describe('MockGitDataSource amending', () => {
  it('refuses to preview an amend with no branch checked out, and on a branch the samples don’t list', async () => {
    const detached = sourceWithInventory((inventory) => (inventory.currentBranch = null))
    await expect(detached.previewAmend('inventory')).rejects.toThrow(NO_BRANCH_CHECKED_OUT)
    const unborn = sourceWithInventory((inventory) => (inventory.currentBranch = 'new-start'))
    await expect(unborn.previewAmend('inventory')).rejects.toThrow(NO_COMMIT_YET)
  })

  it('keeps the amended commit while another local branch still has it, counting nothing new against a branch that tracks nothing', async () => {
    const source = sourceWithInventory((inventory) => {
      const checkedOut = inventory.localBranches.find((local) => local.name === inventory.currentBranch)!
      inventory.localBranches.push({ name: 'copy', ahead: 0, behind: 0, tipHash: checkedOut.tipHash, upstream: null })
      checkedOut.upstream = null
    })
    const [repo] = await source.listRepositories()
    const before = (await source.getBranches('inventory')).local.find((branch) => branch.name === repo!.currentBranch)!
    const { hash } = await source.previewAmend('inventory')
    await source.setCommitIdentity('inventory', { name: 'Sam', email: 'sam@example.com' })
    await source.commit('inventory', { message: 'Reworded', branch: repo!.currentBranch!, amend: hash })
    const { commits } = await source.getHistory('inventory', 100)
    expect(commits.map((commit) => commit.hash)).toContain(hash)
    const local = (await source.getBranches('inventory')).local.find((branch) => branch.name === repo!.currentBranch)
    expect(local).toMatchObject({ ahead: before.ahead, behind: before.behind })
  })
})

describe('MockGitDataSource committing', () => {
  it('refuses while git is in the middle of something, as git and the Commit button do', async () => {
    const source = new MockGitDataSource(undefined, 0, { name: 'Sam Rivera', email: 'sam@example.com' })
    source.getUnfinishedOperation = async () => 'merge'
    await expect(source.commit('storefront', { message: 'Summary', branch: 'develop' })).rejects.toThrow(unfinishedCommitReason('merge'))
  })

  it('refuses to amend, or to read the commit to amend, while git is in the middle of something', async () => {
    const source = new MockGitDataSource(undefined, 0, { name: 'Sam Rivera', email: 'sam@example.com' })
    const { hash } = await source.previewAmend('storefront')
    source.getUnfinishedOperation = async () => 'rebase'
    await expect(source.previewAmend('storefront')).rejects.toThrow(unfinishedCommitReason('rebase'))
    await expect(source.commit('storefront', { message: 'Summary', branch: 'develop', amend: hash })).rejects.toThrow(unfinishedCommitReason('rebase'))
  })
})

describe('MockGitDataSource discarding, stashing, and blocked checkout/pull', () => {
  it('covers discard and discardRun validation, whole-unstaged discard, and untracked/unfinished refusals', async () => {
    const repos = structuredClone(sampleRepositories)
    const storefront = repos.find((r) => r.id === 'storefront')!
    const source = new MockGitDataSource(repos, 0)

    await expect(source.discard('storefront', [])).rejects.toThrow('No files were named')
    await expect(source.discard('storefront', ['no-such-file.ts'])).rejects.toThrow('no-such-file.ts')
    await expect(source.discard('storefront', ['vendor/design-tokens'])).rejects.toThrow('submodule')

    // Discarding an untracked file's run is refused.
    const untrackedDiff = await source.getWorkingTreeDiff('storefront', '.env.example', 'unstaged')
    if (untrackedDiff.kind === 'hunks') {
      await expect(
        source.discardRun('storefront', { path: '.env.example', hunk: untrackedDiff.hunks[0]!, run: { start: 0, end: 1 } }),
      ).rejects.toThrow('untracked file')
    }

    // Discarding the sole run of a partly staged file without `texts` keeps its staged half.
    const noTextsDiff = { oldStart: 1, newStart: 1, context: '', lines: [' a', '-b', '+c'] }
    storefront.workingTree.push({
      path: 'partly-no-texts.txt',
      status: 'M',
      kind: 'file',
      untracked: false,
      staged: 'part',
      stagedHalf: { status: 'M' },
      unstagedHalf: { status: 'M' },
      conflicted: false,
      diff: { kind: 'hunks', hunks: [noTextsDiff] },
      unstagedDiff: { kind: 'hunks', hunks: [noTextsDiff] },
    })
    await source.discardRun('storefront', { path: 'partly-no-texts.txt', hunk: noTextsDiff, run: { start: 1, end: 3 } })
    const kept = (await source.getWorkingTreeFiles('storefront')).find((c) => c.path === 'partly-no-texts.txt')
    expect(kept?.staged).toBe('all')

    // Discarding a run on a binary sample file (diff.kind !== 'hunks') refuses via hunksOf fallback.
    storefront.workingTree.push({
      path: 'logo.bin',
      status: 'M',
      kind: 'file',
      untracked: false,
      staged: 'none',
      stagedHalf: null,
      unstagedHalf: { status: 'M' },
      conflicted: false,
      diff: { kind: 'folder', files: [], more: 0 },
    })
    await expect(
      source.discardRun('storefront', { path: 'logo.bin', hunk: noTextsDiff, run: { start: 1, end: 3 } }),
    ).rejects.toThrow('has changed since its diff was shown')

    // Discarding the sole run of an unstaged-only file drops it completely.
    const themeDiff = await source.getWorkingTreeDiff('storefront', 'src/styles/theme.css', 'unstaged')
    if (themeDiff.kind === 'hunks') {
      await source.discardRun('storefront', { path: 'src/styles/theme.css', hunk: themeDiff.hunks[0]!, run: { start: 1, end: 4 } })
    }
    expect((await source.getWorkingTreeFiles('storefront')).some((c) => c.path === 'src/styles/theme.css')).toBe(false)

    // Unfinished merge blocks discard and discardRun.
    source.getUnfinishedOperation = async () => 'merge'
    await expect(source.discard('storefront', ['.env.example'])).rejects.toThrow('A merge is in progress here')
    await expect(source.discardRun('storefront', { path: '.env.example', hunk: noTextsDiff, run: { start: 1, end: 3 } })).rejects.toThrow(
      'A merge is in progress here',
    )
  })

  it('covers stash creation, inspection, apply/pop/drop refusals and blocked pull carry/conflict', async () => {
    const repos = structuredClone(sampleRepositories)
    const storefront = repos.find((r) => r.id === 'storefront')!
    storefront.localBranches.find((b) => b.name === 'develop')!.behind = 1
    storefront.localBranches.find((b) => b.name === 'develop')!.ahead = 0
    storefront.pullBlockedBy = { files: ['src/styles/theme.css'] }
    const source = new MockGitDataSource(repos, 0)

    // Clean repo refuses to stash.
    await expect(source.createStash('inventory', { message: '', includeUntracked: true })).rejects.toThrow('Nothing to stash')

    // Stale stash ref or missing file in stash refuses.
    const [existing] = await source.getStashes('storefront')
    await expect(source.getStashFiles('storefront', { index: 9, hash: existing!.hash })).rejects.toThrow('The stash list has changed')
    await expect(source.getStashFileDiff('storefront', { index: 0, hash: existing!.hash }, 'nope.ts')).rejects.toThrow(
      'nope.ts is not in stash@{0}',
    )

    // Apply stash onto overlapping local changes refuses with overwrite message.
    await source.createStash('storefront', { message: '', includeUntracked: false })
    const [trackedStash] = await source.getStashes('storefront')
    // Only untracked files remain -> includeUntracked: false refuses.
    await expect(source.createStash('storefront', { message: '', includeUntracked: false })).rejects.toThrow('Only untracked files')
    await source.applyStash('storefront', { index: 0, hash: trackedStash!.hash })
    await expect(source.applyStash('storefront', { index: 0, hash: trackedStash!.hash })).rejects.toThrow('would be overwritten')

    // Pull with stash: 'carry' succeeds cleanly when no conflict.
    expect(await source.pull('storefront', 'develop', { stash: 'carry' })).toEqual({
      message: 'Pulled 1 commit from origin/develop and brought your stashed changes back',
    })

    // Unfinished operation refuses createStash and applyStash.
    source.getUnfinishedOperation = async () => 'merge'
    await expect(source.createStash('storefront', { message: 'x', includeUntracked: true })).rejects.toThrow('A merge is in progress')
    await expect(source.applyStash('storefront', { index: 0, hash: trackedStash!.hash })).rejects.toThrow('A merge is in progress')
    source.getUnfinishedOperation = async () => null

    // Unborn repository (no commits) refuses createStash.
    storefront.commits = []
    await expect(source.createStash('storefront', { message: 'x', includeUntracked: true })).rejects.toThrow('no commit yet')
  })

  it('covers stash files with oldPath, conflictFiles on existing and missing files, pull keep/conflict, and empty-tree merge preview', async () => {
    const repos = structuredClone(sampleRepositories)
    const storefront = repos.find((r) => r.id === 'storefront')!
    storefront.stashes = [
      {
        hash: '1'.repeat(40),
        message: 'Renamed stash',
        branch: 'develop',
        date: '2026-04-01T00:00:00Z',
        files: [{ path: 'src/newName.ts', oldPath: 'src/oldName.ts', status: 'R', hunks: [] }],
      },
      {
        hash: '2'.repeat(40),
        message: 'Conflicting stash',
        branch: 'develop',
        date: '2026-04-01T00:00:00Z',
        files: [{ path: 'src/only-in-stash.ts', status: 'M', hunks: [] }],
        conflictFiles: ['src/styles/theme.css', 'src/only-in-stash.ts', 'src/unlisted-conflict.ts'],
      },
    ]
    const source = new MockGitDataSource(repos, 0)

    // Discarding all unstaged runs of a file with `texts` (CartDrawer.tsx) restores workingTree to index via discardUnstagedWhole.
    for (;;) {
      const diff = await source.getWorkingTreeDiff('storefront', 'src/cart/CartDrawer.tsx', 'unstaged')
      if (diff.kind !== 'hunks' || diff.hunks.length === 0) break
      const hunk = diff.hunks[0]!
      const runs = hunk.lines
        .map((line, i) => ({ line, i }))
        .filter(({ line }) => line.startsWith('+') || line.startsWith('-'))
      if (runs.length === 0) break
      const start = runs[0]!.i
      let end = start + 1
      while (end < hunk.lines.length && (hunk.lines[end]!.startsWith('+') || hunk.lines[end]!.startsWith('-'))) end++
      await source.discardRun('storefront', { path: 'src/cart/CartDrawer.tsx', hunk, run: { start, end } })
      const entry = (await source.getWorkingTreeFiles('storefront')).find((c) => c.path === 'src/cart/CartDrawer.tsx')
      if (entry?.unstagedHalf === null) break
    }
    expect((await source.getWorkingTreeFiles('storefront')).find((c) => c.path === 'src/cart/CartDrawer.tsx')?.staged).toBe('all')

    // Stash files preserve oldPath and applying without workingTree reconstructs it via workingTreeChangeFromStashFile.
    expect(await source.getStashFiles('storefront', { index: 0, hash: '1'.repeat(40) })).toEqual([
      { path: 'src/newName.ts', oldPath: 'src/oldName.ts', status: 'R' },
    ])
    await source.applyStash('storefront', { index: 0, hash: '1'.repeat(40) })
    expect((await source.getWorkingTreeFiles('storefront')).find((c) => c.path === 'src/newName.ts')).toMatchObject({
      oldPath: 'src/oldName.ts',
      status: 'R',
    })

    // Conflict stash marks existing file conflicted and adds missing files (listed and unlisted) conflicted.
    const conflict = await source.applyStash('storefront', { index: 1, hash: '2'.repeat(40) })
    expect(conflict.conflicts).toEqual(['src/styles/theme.css', 'src/only-in-stash.ts', 'src/unlisted-conflict.ts'])
    const files = await source.getWorkingTreeFiles('storefront')
    expect(files.find((c) => c.path === 'src/styles/theme.css')?.conflicted).toBe(true)
    expect(files.find((c) => c.path === 'src/only-in-stash.ts')?.conflicted).toBe(true)
    expect(files.find((c) => c.path === 'src/unlisted-conflict.ts')?.conflicted).toBe(true)

    // Blocked pull with keep and carry-conflict.
    storefront.localBranches.find((b) => b.name === 'develop')!.behind = 2
    storefront.localBranches.find((b) => b.name === 'develop')!.ahead = 0
    storefront.pullBlockedBy = { files: ['src/styles/theme.css'], untracked: true, conflictsOnReturn: ['src/styles/theme.css'] }
    expect(await source.pull('storefront', 'develop')).toMatchObject({
      blocked: { files: ['src/styles/theme.css'], untracked: true },
    })
    expect(await source.pull('storefront', 'develop', { stash: 'carry' })).toMatchObject({
      stashConflicts: ['src/styles/theme.css'],
    })

    // Empty working tree clears mergeBlockedBy in previewMerge, and clean checkout/pull with stash option skip stashing.
    await source.createStash('storefront', { message: 'clean for merge', includeUntracked: true })
    await source.checkout('storefront', { local: 'release/1.8' }, { stash: 'carry' })
    const preview = await source.previewMerge('storefront', 'develop')
    expect(preview.blockedBy).toEqual([])
    await source.checkout('storefront', { local: 'develop' })
    storefront.localBranches.find((b) => b.name === 'develop')!.behind = 1
    expect(await source.pull('storefront', 'develop', { stash: 'carry' })).toEqual({
      message: 'Pulled 1 commit from origin/develop',
    })

    // Dropping on a repo with no stashes array at all fails with stale-stash error; previewMerge with undefined mergeBlockedBy returns empty blockedBy.
    await expect(source.dropStash('inventory', { index: 0, hash: '0'.repeat(40) })).rejects.toThrow('The stash list has changed')
    const inventory = repos.find((r) => r.id === 'inventory')!
    inventory.workingTree = [
      {
        path: 'dirty.txt',
        status: 'M',
        kind: 'file',
        untracked: false,
        staged: 'none',
        stagedHalf: null,
        unstagedHalf: { status: 'M' },
        conflicted: false,
        diff: { kind: 'hunks', hunks: [] },
      },
    ]
    expect((await source.previewMerge('inventory', 'main')).blockedBy).toEqual([])
    expect(await source.createStash('inventory', { message: 'first stash', includeUntracked: true })).toEqual({
      message: 'Stashed changes on feature/stock-reservations: first stash',
    })
  })
})
