// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseMergeTree, parseTreeChanges } from '../merge'
import { MERGE_TEXT, commitInFixture, gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'
import { git, mergeRepository, snapshot } from './realGitMerge'

// Merging on real git: working out what a merge would do, and noticing one left unfinished; and the parsers
// of git’s answers. The merge itself is in merge.complete.spec.ts, and the kinds of file in merge.files.spec.ts
// and merge.disk.spec.ts.
useRealGit()

describe('GitCliDataSource working out a merge', () => {
  it('finds a content conflict without writing anything: no file, index or branch changes', async () => {
    const { folder, source } = await mergeRepository()
    const before = await snapshot(folder)
    const preview = await source.previewMerge('repo', 'feature/login')
    expect(preview).toMatchObject({
      branch: 'feature/login',
      into: 'main',
      commits: 1,
      outcome: 'merge-commit',
      conflicts: ['session.ts'],
      unresolvable: [],
      unsurePlaces: [],
      blockedBy: [],
    })
    expect(preview.ours).toBe(before.head)
    expect(preview.theirs).toBe(await git(folder, 'rev-parse', 'feature/login'))
    expect(await snapshot(folder)).toEqual(before)
  })

  it('gives each conflicted file’s base, ours and theirs as text', async () => {
    const { source } = await mergeRepository()
    const preview = await source.previewMerge('repo', 'feature/login')
    expect(await source.getMergeConflicts('repo', preview)).toEqual([
      { path: 'session.ts', base: MERGE_TEXT.base, ours: MERGE_TEXT.main, theirs: MERGE_TEXT.feature },
    ])
  })

  it('sees a fast-forward when the checked-out branch has nothing of its own', async () => {
    const { source } = await mergeRepository()
    expect(await source.previewMerge('repo', 'feature/ahead')).toMatchObject({ outcome: 'fast-forward', commits: 1, conflicts: [] })
  })

  it('sees a clean merge commit when both sides moved on without clashing', async () => {
    const { source } = await mergeRepository()
    expect(await source.previewMerge('repo', 'feature/apart')).toMatchObject({ outcome: 'merge-commit', conflicts: [], unresolvable: [] })
  })

  it('follows merge.ff: false always makes a merge commit, only refuses one', async () => {
    const { folder, source } = await mergeRepository()
    await gitInFixture(fixtures, folder, 'config', 'merge.ff', 'false')
    expect((await source.previewMerge('repo', 'feature/ahead')).outcome).toBe('merge-commit')
    await gitInFixture(fixtures, folder, 'config', 'merge.ff', 'only')
    expect((await source.previewMerge('repo', 'feature/ahead')).outcome).toBe('fast-forward')
    expect((await source.previewMerge('repo', 'feature/apart')).outcome).toBe('fast-forward-only')
  })

  it('is up to date with a branch whose commits it already has', async () => {
    const { source } = await mergeRepository()
    expect(await source.previewMerge('repo', 'feature/old')).toMatchObject({ outcome: 'up-to-date', commits: 0 })
  })

  it('leaves a file deleted on one side and changed on the other to a terminal', async () => {
    const { source } = await mergeRepository()
    expect(await source.previewMerge('repo', 'feature/kept')).toMatchObject({ conflicts: [], unresolvable: ['gone.txt'] })
  })

  it('names uncommitted changes the merge would overwrite, and only those', async () => {
    const { folder, source } = await mergeRepository()
    await writeFile(join(folder, 'session.ts'), 'edited, not committed\n')
    await writeFile(join(folder, 'README.md'), 'edited too, but the merge doesn’t touch it\n')
    await writeFile(join(folder, 'login.ts'), 'untracked, and the merge adds this file\n')
    const preview = await source.previewMerge('repo', 'feature/login')
    expect(preview.blockedBy.sort()).toEqual(['login.ts', 'session.ts'])
  })

  it('refuses the checked-out branch, a branch it doesn’t have, and a detached HEAD', async () => {
    const { folder, source } = await mergeRepository()
    await expect(source.previewMerge('repo', 'main')).rejects.toThrow(/the branch you’re on/)
    await expect(source.previewMerge('repo', '--help')).rejects.toThrow('Unknown branch: --help')
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach', 'HEAD')
    await expect(source.previewMerge('repo', 'feature/login')).rejects.toThrow(/no branch is checked out/)
  })

  it('merges into the checked-out branch by its own name when a tag has that name too', async () => {
    const { folder, source } = await mergeRepository()
    // `git symbolic-ref --short HEAD` answers 'heads/main' here, to tell the branch from the tag.
    await gitInFixture(fixtures, folder, 'tag', 'main')
    expect(await source.previewMerge('repo', 'feature/ahead')).toMatchObject({ into: 'main', outcome: 'fast-forward' })
  })

  it('refuses while a merge started in a terminal is unfinished', async () => {
    const { folder, source } = await mergeRepository()
    await gitInFixture(fixtures, folder, 'merge', '--quiet', 'feature/login').catch(() => {})
    await expect(source.previewMerge('repo', 'feature/apart')).rejects.toThrow(/already in progress/)
  })

  it('refuses while conflicts a terminal left are unresolved, without calling them a merge', async () => {
    const { folder, source } = await mergeRepository()
    await writeFile(join(folder, 'session.ts'), 'stashed\n')
    await gitInFixture(fixtures, folder, 'stash', '--quiet')
    await commitInFixture(fixtures, folder, 'session.ts', 'committed\n', 'Change the session')
    await gitInFixture(fixtures, folder, 'stash', 'apply', '--quiet').catch(() => {})
    await expect(source.previewMerge('repo', 'feature/apart')).rejects.toThrow(
      'Unresolved conflicts are left from outside Git Manager: resolve or discard them first',
    )
  })
})

describe('GitCliDataSource noticing what was left unfinished', () => {
  const failing = (work: Promise<unknown>) => work.catch(() => {})

  it('finds nothing in an ordinary repository, uncommitted changes included', async () => {
    const { folder, source } = await mergeRepository()
    await writeFile(join(folder, 'session.ts'), 'edited\n')
    expect(await source.getUnfinishedOperation('repo')).toBeNull()
  })

  it('finds a merge stopped on conflicts, until it is aborted', async () => {
    const { folder, source } = await mergeRepository()
    await failing(gitInFixture(fixtures, folder, 'merge', '--quiet', 'feature/login'))
    expect(await source.getUnfinishedOperation('repo')).toBe('merge')
    await gitInFixture(fixtures, folder, 'merge', '--abort')
    expect(await source.getUnfinishedOperation('repo')).toBeNull()
  })

  it('finds a rebase', async () => {
    const { folder, source } = await mergeRepository()
    await failing(gitInFixture(fixtures, folder, 'rebase', '--quiet', 'feature/login'))
    expect(await source.getUnfinishedOperation('repo')).toBe('rebase')
  })

  it('finds a cherry-pick and a revert', async () => {
    const picking = await mergeRepository()
    await failing(gitInFixture(fixtures, picking.folder, 'cherry-pick', 'feature/login'))
    expect(await picking.source.getUnfinishedOperation('repo')).toBe('cherry-pick')

    const reverting = await mergeRepository()
    await commitInFixture(fixtures, reverting.folder, 'session.ts', 'changed again\n', 'Change it again')
    await failing(gitInFixture(fixtures, reverting.folder, 'revert', '--no-edit', 'HEAD~1'))
    expect(await reverting.source.getUnfinishedOperation('repo')).toBe('revert')
  })

  it('finds conflicts a stash left behind', async () => {
    const { folder, source } = await mergeRepository()
    await writeFile(join(folder, 'session.ts'), 'stashed work\n')
    await gitInFixture(fixtures, folder, 'stash', '--quiet')
    await commitInFixture(fixtures, folder, 'session.ts', 'committed meanwhile\n', 'Commit meanwhile')
    await failing(gitInFixture(fixtures, folder, 'stash', 'pop', '--quiet'))
    expect(await source.getUnfinishedOperation('repo')).toBe('conflicts')
  })
})

describe('parseTreeChanges', () => {
  const [before, after] = ['a'.repeat(40), 'b'.repeat(40)]
  const NONE = '0'.repeat(40)
  const NUL = '\u0000'

  it('reads each path with whether it is new, and whether it is a submodule', () => {
    const output = [
      `:100644 100644 ${before} ${after} M`, 'docs/read me.md',
      `:000000 100755 ${NONE} ${after} A`, 'run.sh',
      `:100644 000000 ${before} ${NONE} D`, 'gone.txt',
      `:160000 160000 ${before} ${after} M`, 'vendor/library',
      `:000000 160000 ${NONE} ${after} A`, 'vendor/new',
      '',
    ].join(NUL)
    expect(parseTreeChanges(output)).toEqual([
      { path: 'docs/read me.md', added: false, submodule: false },
      { path: 'run.sh', added: true, submodule: false },
      { path: 'gone.txt', added: false, submodule: false },
      { path: 'vendor/library', added: false, submodule: true },
      { path: 'vendor/new', added: true, submodule: true },
    ])
  })

  it('reads no changes from no output', () => {
    expect(parseTreeChanges('')).toEqual([])
  })

  it('refuses output it doesn’t recognise', () => {
    expect(() => parseTreeChanges(`M${NUL}a.txt${NUL}`)).toThrow(/something unexpected/)
    expect(() => parseTreeChanges(`:100644 100644 ${before} ${after} M${NUL}`)).toThrow(/something unexpected/)
  })
})

describe('parseMergeTree', () => {
  const tree = 'a'.repeat(40)
  it('reads the tree and each conflicted file’s stages', () => {
    const NUL = '\u0000'
    const output = [tree, `100644 ${'b'.repeat(40)} 2\tdocs/read me.md`, `100755 ${'c'.repeat(40)} 3\tdocs/read me.md`, '', ''].join(NUL)
    expect(parseMergeTree(output)).toEqual({
      tree,
      stages: [
        { mode: '100644', oid: 'b'.repeat(40), stage: 2, path: 'docs/read me.md' },
        { mode: '100755', oid: 'c'.repeat(40), stage: 3, path: 'docs/read me.md' },
      ],
      messages: [],
    })
  })

  it('reads what git said about which paths, with conflicted files and without', () => {
    const stage = `100644 ${'b'.repeat(40)} 3\tlib/money.ts`
    const said = ['2', 'lib/money.ts', 'utils/money.ts', 'CONFLICT (directory rename suggested)', 'CONFLICT (file location): …\n']
    const alsoSaid = ['1', 'tools', 'CONFLICT(directory rename unclear split)', 'CONFLICT (directory rename split): …\n']
    const messages = [
      { paths: ['lib/money.ts', 'utils/money.ts'], type: 'CONFLICT (directory rename suggested)' },
      { paths: ['tools'], type: 'CONFLICT(directory rename unclear split)' },
    ]
    expect(parseMergeTree([tree, stage, '', ...said, ...alsoSaid, ''].join('\0'))).toMatchObject({ stages: [{ path: 'lib/money.ts' }], messages })
    expect(parseMergeTree([tree, '', ...alsoSaid, ''].join('\0'))).toEqual({ tree, stages: [], messages: [messages[1]] })
  })

  it('refuses a message it can’t read, rather than miss what it says', () => {
    expect(() => parseMergeTree([tree, '', 'no count', 'tools', 'a type', 'a message', ''].join('\0'))).toThrow(
      'git merge-tree said something unexpected: no count',
    )
    expect(() => parseMergeTree([tree, '', '3', 'tools', 'a type', ''].join('\0'))).toThrow('git merge-tree said something unexpected: 3')
  })

  it('refuses output that doesn’t start with a tree', () => {
    expect(() => parseMergeTree('fatal\0')).toThrow(/no merged tree/)
  })

  it('refuses a conflicted file’s entry it can’t read, saying which', () => {
    expect(() => parseMergeTree([tree, 'not a stage of a file', ''].join('\0'))).toThrow(
      'git merge-tree said something unexpected: not a stage of a file',
    )
  })
})
