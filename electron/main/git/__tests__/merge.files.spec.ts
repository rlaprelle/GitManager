// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'
import { clash, diverged, git, put } from './realGitMerge'

// Merging on real git: files that aren’t simple edits (added on both sides, links, renames). Line endings,
// encodings, modes, ignored files and submodules are in merge.disk.spec.ts.
useRealGit()

describe('GitCliDataSource merging files that aren’t simple edits', () => {
  it('resolves a file both branches added, which has no base', async () => {
    const { folder, source } = await diverged(
      (repo) => put(repo, 'start.txt', 'start\n'),
      (repo) => put(repo, 'new.txt', 'ours\n'),
      (repo) => put(repo, 'new.txt', 'theirs\n'),
    )
    const preview = await source.previewMerge('repo', 'theirs')
    expect(await source.getMergeConflicts('repo', preview)).toEqual([{ path: 'new.txt', base: null, ours: 'ours\n', theirs: 'theirs\n' }])
    await source.merge('repo', preview, [{ path: 'new.txt', text: 'both\n' }])
    expect(await readFile(join(folder, 'new.txt'), 'utf8')).toBe('both\n')
  })

  it.each([
    ['binary files', Buffer.from([1, 0, 2]), Buffer.from([1, 0, 3]), Buffer.from([1, 0, 4])],
    ['Git LFS pointers', 'version https://git-lfs.github.com/spec/v1\noid sha256:a\n', 'version https://git-lfs.github.com/spec/v1\noid sha256:b\n', 'version https://git-lfs.github.com/spec/v1\noid sha256:c\n'],
    ['text that isn’t UTF-8', Buffer.from('caf\xe9 1\n', 'latin1'), Buffer.from('caf\xe9 2\n', 'latin1'), Buffer.from('caf\xe9 3\n', 'latin1')],
  ])('leaves %s to a terminal', async (_kind, base, ours, theirs) => {
    const { source } = await clash('file.dat', base, ours, theirs)
    expect(await source.previewMerge('repo', 'theirs')).toMatchObject({ conflicts: [], unresolvable: ['file.dat'] })
  })

  it('leaves a symbolic link that each branch points somewhere else to a terminal', async () => {
    // With core.symlinks off (Windows, without the right to make links) git keeps a link as a small
    // file holding its target, and still records it as a link: no real link is needed here.
    const startWithLink = async (repo: string) => {
      await gitInFixture(fixtures, repo, 'config', 'core.symlinks', 'false')
      await put(repo, 'current', 'releases/1')
      const target = (await gitInFixture(fixtures, repo, 'hash-object', '-w', '--', 'current')).trim()
      await gitInFixture(fixtures, repo, 'update-index', '--add', '--cacheinfo', `120000,${target},current`)
    }
    const { source } = await diverged(
      startWithLink,
      (repo) => put(repo, 'current', 'releases/2'),
      (repo) => put(repo, 'current', 'releases/3'),
    )
    expect(await source.previewMerge('repo', 'theirs')).toMatchObject({ conflicts: [], unresolvable: ['current'] })
  })

  it('names every file that still has conflicts, when one or several have no resolution', async () => {
    const both = (content: string) => async (repo: string) => {
      await put(repo, 'first.txt', content)
      await put(repo, 'second.txt', content)
    }
    const { source } = await diverged(both('start\n'), both('ours\n'), both('theirs\n'))
    const preview = await source.previewMerge('repo', 'theirs')
    expect(preview.conflicts).toEqual(['first.txt', 'second.txt'])
    await expect(source.merge('repo', preview, [])).rejects.toThrow('first.txt, second.txt still have conflicts to resolve')
    await expect(source.merge('repo', preview, [{ path: 'first.txt', text: 'both\n' }])).rejects.toThrow(
      'second.txt still has conflicts to resolve',
    )
  })

  it('follows a rename: an edit on the other branch lands in the moved file, with no conflict', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`)
    const { folder, source } = await diverged(
      (repo) => put(repo, 'old.txt', lines.join('\n') + '\n'),
      (repo) => gitInFixture(fixtures, repo, 'mv', 'old.txt', 'new.txt').then(() => {}),
      (repo) => put(repo, 'old.txt', ['edited', ...lines.slice(1)].join('\n') + '\n'),
    )
    const preview = await source.previewMerge('repo', 'theirs')
    expect(preview).toMatchObject({ outcome: 'merge-commit', conflicts: [], unresolvable: [] })
    await source.merge('repo', preview, [])
    expect((await readFile(join(folder, 'new.txt'), 'utf8')).startsWith('edited\n')).toBe(true)
  })

  it('resolves a conflict in a renamed file under its new name', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`)
    const edited = (first: string) => [first, ...lines.slice(1)].join('\n') + '\n'
    const { folder, source } = await diverged(
      (repo) => put(repo, 'old.txt', lines.join('\n') + '\n'),
      async (repo) => {
        await gitInFixture(fixtures, repo, 'mv', 'old.txt', 'new.txt')
        await put(repo, 'new.txt', edited('ours'))
      },
      (repo) => put(repo, 'old.txt', edited('theirs')),
    )
    const preview = await source.previewMerge('repo', 'theirs')
    expect(preview.conflicts).toEqual(['new.txt'])
    const [file] = await source.getMergeConflicts('repo', preview)
    expect(file).toMatchObject({ path: 'new.txt', base: lines.join('\n') + '\n', ours: edited('ours'), theirs: edited('theirs') })
    await source.merge('repo', preview, [{ path: 'new.txt', text: edited('settled') }])
    expect(await readFile(join(folder, 'new.txt'), 'utf8')).toBe(edited('settled'))
    expect(await git(folder, 'ls-files')).not.toContain('old.txt')
  })

  describe('a file the other branch put in a folder this one moved', () => {
    const LINES = Array.from({ length: 12 }, (_, i) => `line ${i}`)
    const text = (first: string, last: string) => [first, ...LINES.slice(1, -1), last].join('\n') + '\n'
    const mv = (repo: string, from: string, to: string) => gitInFixture(fixtures, repo, 'mv', from, to).then(() => {})
    const start = async (repo: string) => {
      await mkdir(join(repo, 'utils'))
      await put(repo, 'utils/round.ts', 'round\n')
      await put(repo, 'utils/sum.ts', 'sum\n')
      await put(repo, 'notes.txt', text('first', 'last'))
    }
    /** Theirs moves notes.txt into utils, which ours has moved to lib: both may have edited it too. */
    const movedInAndEdited = (ours: string, theirs: string) =>
      diverged(
        start,
        async (repo) => {
          await mv(repo, 'utils', 'lib')
          await put(repo, 'notes.txt', ours)
        },
        async (repo) => {
          await mv(repo, 'notes.txt', 'utils/notes.txt')
          await put(repo, 'utils/notes.txt', theirs)
        },
      )

    it('follows the folder, whichever branch moved it, and says so', async () => {
      const { folder, source } = await diverged(
        start,
        (repo) => put(repo, 'utils/money café.ts', 'money\n'),
        (repo) => mv(repo, 'utils', 'lib'),
      )
      const preview = await source.previewMerge('repo', 'theirs')
      expect(preview).toMatchObject({
        conflicts: [],
        unresolvable: [],
        unsurePlaces: [{ path: 'utils/money café.ts', goesTo: 'lib/money café.ts' }],
      })
      await source.merge('repo', preview, [])
      expect(await readFile(join(folder, 'lib/money café.ts'), 'utf8')).toBe('money\n')
      expect(await git(folder, 'status', '--porcelain=v1')).toBe('')
    })

    it('merges edits both branches made to it when they don’t clash', async () => {
      const { folder, source } = await movedInAndEdited(text('first', 'OURS'), text('THEIRS', 'last'))
      const preview = await source.previewMerge('repo', 'theirs')
      expect(preview).toMatchObject({ conflicts: [], unresolvable: [], unsurePlaces: [{ path: 'utils/notes.txt', goesTo: 'lib/notes.txt' }] })
      await source.merge('repo', preview, [])
      expect(await readFile(join(folder, 'lib/notes.txt'), 'utf8')).toBe(text('THEIRS', 'OURS'))
    })

    it('still asks about its text when the edits clash, and never commits conflict markers', async () => {
      const { folder, source } = await movedInAndEdited(text('OURS', 'last'), text('THEIRS', 'last'))
      const preview = await source.previewMerge('repo', 'theirs')
      expect(preview).toMatchObject({
        conflicts: ['lib/notes.txt'],
        unresolvable: [],
        unsurePlaces: [{ path: 'utils/notes.txt', goesTo: 'lib/notes.txt' }],
      })
      await expect(source.merge('repo', preview, [])).rejects.toThrow('lib/notes.txt still has conflicts to resolve')
      await source.merge('repo', preview, [{ path: 'lib/notes.txt', text: text('BOTH', 'last') }])
      expect(await readFile(join(folder, 'lib/notes.txt'), 'utf8')).toBe(text('BOTH', 'last'))
    })

    it('is left to a terminal when this branch deleted it', async () => {
      const { source } = await diverged(
        start,
        async (repo) => {
          await mv(repo, 'utils', 'lib')
          await rm(join(repo, 'notes.txt'))
        },
        (repo) => mv(repo, 'notes.txt', 'utils/notes.txt'),
      )
      expect(await source.previewMerge('repo', 'theirs')).toMatchObject({ conflicts: [], unresolvable: ['lib/notes.txt'] })
    })

    it('stays where it is when its own branch has another file where it would go', async () => {
      const { folder, source } = await diverged(
        start,
        (repo) => mv(repo, 'utils', 'lib'),
        async (repo) => {
          await mkdir(join(repo, 'lib'))
          await put(repo, 'lib/money.ts', 'in the way\n')
          await put(repo, 'utils/money.ts', 'money\n')
        },
      )
      const preview = await source.previewMerge('repo', 'theirs')
      expect(preview).toMatchObject({ conflicts: [], unresolvable: [], unsurePlaces: [{ path: 'utils/money.ts', goesTo: null }] })
      await source.merge('repo', preview, [])
      expect(await readFile(join(folder, 'utils/money.ts'), 'utf8')).toBe('money\n')
      expect(await readFile(join(folder, 'lib/money.ts'), 'utf8')).toBe('in the way\n')
    })

    it('stays where it is when two folders became one and each has a new file of that name', async () => {
      const { source } = await diverged(
        async (repo) => {
          await start(repo)
          await mkdir(join(repo, 'helpers'))
          await put(repo, 'helpers/trim.ts', 'trim\n')
          await put(repo, 'helpers/join.ts', 'join\n')
        },
        async (repo) => {
          await mv(repo, 'utils', 'lib')
          for (const name of ['trim.ts', 'join.ts']) await mv(repo, `helpers/${name}`, `lib/${name}`)
        },
        async (repo) => {
          await put(repo, 'utils/money.ts', 'one\n')
          await put(repo, 'helpers/money.ts', 'another\n')
        },
      )
      const preview = await source.previewMerge('repo', 'theirs')
      expect(preview).toMatchObject({ conflicts: [], unresolvable: [] })
      expect(preview.unsurePlaces).toEqual([
        { path: 'helpers/money.ts', goesTo: null },
        { path: 'utils/money.ts', goesTo: null },
      ])
    })
  })

  it('leaves a file each branch renamed differently to a terminal', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n') + '\n'
    const { source } = await diverged(
      (repo) => put(repo, 'old.txt', lines),
      (repo) => gitInFixture(fixtures, repo, 'mv', 'old.txt', 'ours.txt').then(() => {}),
      (repo) => gitInFixture(fixtures, repo, 'mv', 'old.txt', 'theirs.txt').then(() => {}),
    )
    const preview = await source.previewMerge('repo', 'theirs')
    expect(preview.conflicts).toEqual([])
    expect(preview.unresolvable.length).toBeGreaterThan(0)
  })
})
