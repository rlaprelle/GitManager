// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createScratchRepository, fixtureGit, gitInFixture } from './fixtures'
import { fixtures, useRealGit } from './realGit'
import { clash, commitAll, diverged, git, put, putExecutable, repositoryName } from './realGitMerge'

// Merging on real git: what a merge writes to disk (line endings, encodings, the executable bit, ignored
// files, submodules). The other kinds of file are in merge.files.spec.ts.
useRealGit()

describe('GitCliDataSource merging files that aren’t simple edits', () => {
  it('with core.autocrlf, stores LF and leaves CRLF on disk, so the file isn’t left looking changed', async () => {
    const { folder, source } = await clash('text.txt', 'base\n', 'ours\n', 'theirs\n')
    await gitInFixture(fixtures, folder, 'config', 'core.autocrlf', 'true')
    const preview = await source.previewMerge('repo', 'theirs')
    await source.merge('repo', preview, [{ path: 'text.txt', text: 'settled\nsecond\n' }])
    expect(await git(folder, 'cat-file', '-p', 'HEAD:text.txt')).toBe('settled\nsecond')
    expect(await readFile(join(folder, 'text.txt'), 'utf8')).toBe('settled\r\nsecond\r\n')
    expect(await git(folder, 'status', '--porcelain=v1')).toBe('')
  })

  it('commits exactly the text it was given, CRLF included, even with core.autocrlf on', async () => {
    const { folder, source } = await clash('text.txt', 'a\r\nb\r\n', 'a\r\nours\r\n', 'a\r\ntheirs\r\n')
    await gitInFixture(fixtures, folder, 'config', 'core.autocrlf', 'true')
    const preview = await source.previewMerge('repo', 'theirs')
    await source.merge('repo', preview, [{ path: 'text.txt', text: 'a\r\nsettled\r\n' }])
    expect(await fixtureGit(folder, 'cat-file', 'blob', 'HEAD:text.txt')).toBe('a\r\nsettled\r\n')
  })

  it('commits exactly the text it was given for a file with a working-tree encoding', async () => {
    const { folder, source } = await clash('text.txt', 'base\n', 'ours\n', 'theirs\n')
    await writeFile(join(folder, '.git', 'info', 'attributes'), '*.txt working-tree-encoding=UTF-16LE\n')
    const preview = await source.previewMerge('repo', 'theirs')
    await source.merge('repo', preview, [{ path: 'text.txt', text: 'settled\n' }])
    expect(await fixtureGit(folder, 'cat-file', 'blob', 'HEAD:text.txt')).toBe('settled\n')
  })

  it('keeps an executable bit that only the other branch added', async () => {
    const { folder, source } = await diverged(
      (repo) => put(repo, 'run.sh', 'base\n'),
      (repo) => put(repo, 'run.sh', 'ours\n'),
      (repo) => putExecutable(repo, 'run.sh', 'theirs\n'),
    )
    const preview = await source.previewMerge('repo', 'theirs')
    await source.merge('repo', preview, [{ path: 'run.sh', text: 'settled\n' }])
    expect(await git(folder, 'ls-tree', 'HEAD', 'run.sh')).toMatch(/^100755 /)
  })

  it.each([
    ['the same text', 'echo hello\n', 'echo hello\n'],
    ['different text', 'echo ours\n', 'echo theirs\n'],
  ])('leaves a file both branches added, executable on one side only, to a terminal: %s', async (_text, ours, theirs) => {
    const { source } = await diverged(
      (repo) => put(repo, 'start.txt', 'start\n'),
      (repo) => put(repo, 'run.sh', ours),
      (repo) => putExecutable(repo, 'run.sh', theirs),
    )
    expect(await source.previewMerge('repo', 'theirs')).toMatchObject({ conflicts: [], unresolvable: ['run.sh'] })
  })

  it('won’t overwrite an ignored file the merge would add, in a merge commit or a fast-forward', async () => {
    const { folder, source } = await diverged(
      (repo) => put(repo, '.gitignore', '.env\n'),
      (repo) => put(repo, 'ours.txt', 'ours\n'),
      async (repo) => {
        await put(repo, '.env', 'from the branch\n')
        await gitInFixture(fixtures, repo, 'add', '--force', '.env')
      },
    )
    await gitInFixture(fixtures, folder, 'branch', 'ahead', 'theirs')
    await put(folder, '.env', 'my local secrets\n')
    const preview = await source.previewMerge('repo', 'theirs')
    expect(preview.blockedBy).toEqual(['.env'])
    await expect(source.merge('repo', preview, [])).rejects.toThrow(/\.env/)
    expect(await readFile(join(folder, '.env'), 'utf8')).toBe('my local secrets\n')

    await gitInFixture(fixtures, folder, 'reset', '--quiet', '--hard', 'HEAD~1')
    const forward = await source.previewMerge('repo', 'ahead')
    expect(forward).toMatchObject({ outcome: 'fast-forward', blockedBy: ['.env'] })
    await expect(source.merge('repo', forward, [])).rejects.toThrow(/\.env/)
    expect(await readFile(join(folder, '.env'), 'utf8')).toBe('my local secrets\n')
  })

  it('lets a merge move a submodule whose own checkout is out of step, and leaves that checkout alone', async () => {
    const library = await createScratchRepository(fixtures, repositoryName('merge-library'))
    const libraryCommit = async (text: string) => {
      await put(library, 'lib.txt', text)
      await commitAll(library, `Library ${text.trim()}`)
      return git(library, 'rev-parse', 'HEAD')
    }
    const [one, two, three] = [await libraryCommit('one\n'), await libraryCommit('two\n'), await libraryCommit('three\n')]
    const checkOutLibrary = (repo: string, commit: string) => gitInFixture(fixtures, join(repo, 'sub'), 'checkout', '--quiet', commit).then(() => {})

    // main records the library at "one"; theirs moves it to "two".
    const { folder, source } = await diverged(
      async (repo) => {
        await gitInFixture(fixtures, repo, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'sub')
        await checkOutLibrary(repo, one)
      },
      async (repo) => {
        await checkOutLibrary(repo, one)
        await put(repo, 'mine.txt', 'mine\n')
      },
      (repo) => checkOutLibrary(repo, two),
    )
    // The library's own checkout is somewhere else again, as when nobody has run `git submodule update`.
    await checkOutLibrary(folder, three)
    expect(await git(folder, 'status', '--porcelain=v1')).toBe('M sub')

    const preview = await source.previewMerge('repo', 'theirs')
    expect(preview).toMatchObject({ outcome: 'merge-commit', conflicts: [], unresolvable: [], blockedBy: [] })
    await source.merge('repo', preview, [])
    expect(await git(folder, 'log', '-1', '--format=%P')).toBe(`${preview.ours} ${preview.theirs}`)
    expect(await git(folder, 'ls-tree', 'HEAD', 'sub')).toContain(two)
    expect(await git(join(folder, 'sub'), 'rev-parse', 'HEAD')).toBe(three)
  })

  it('keeps a file’s executable bit', async () => {
    const { folder, source } = await diverged(
      (repo) => putExecutable(repo, 'run.sh', 'base\n'),
      (repo) => put(repo, 'run.sh', 'ours\n'),
      (repo) => put(repo, 'run.sh', 'theirs\n'),
    )
    const preview = await source.previewMerge('repo', 'theirs')
    await source.merge('repo', preview, [{ path: 'run.sh', text: 'settled\n' }])
    expect(await git(folder, 'ls-tree', 'HEAD', 'run.sh')).toMatch(/^100755 /)
  })
})
