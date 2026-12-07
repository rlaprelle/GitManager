// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HOOK_OUTPUT_LINES, IDENTITY_MISSING, NO_COMMIT_YET, hookRefusal, unfinishedCommitReason } from '../../../../src/lib/commit'
import { NO_BRANCH_CHECKED_OUT } from '../../../../src/lib/remoteButtons'
import { refusingHook } from '../commit'
import {
  createMergeRepository,
  createRepositoryWithRemote,
  createStagingRepository,
  createUncommittedRepository,
  fixtureGit,
  gitInFixture,
} from './fixtures'
import { fixtures, sourceFor, useOwnGlobalConfig, useRealGit } from './realGit'

// Committing on real git: the hooks (which refused, and what it said), signing's failures, the refusals the
// contract's staging subject can't set up, and the first commit. The contract's own rules run in
// GitCliDataSource.contractChanges.spec.ts.
useRealGit()

const SID = '20261207T002509.660205Z-H084d0a4c-P00007868'
const event = (fields: Record<string, unknown>) => JSON.stringify({ sid: SID, thread: 'main', ...fields })
const start = (id: number, fields: Record<string, unknown>) => event({ event: 'child_start', child_id: id, ...fields })
const exit = (id: number, code: number, sid = SID) => event({ event: 'child_exit', child_id: id, code, sid })
const hook = (id: number, name: string) => start(id, { child_class: 'hook', hook_name: name, argv: [`.git/hooks/${name}`] })
const trace = (...lines: string[]) => [event({ event: 'version', exe: '2.46.1' }), ...lines, ''].join('\n')

describe('refusingHook', () => {
  it('names the hook whose run git saw end with a code other than 0', () => {
    expect(refusingHook(trace(hook(0, 'pre-commit'), exit(0, 3)))).toBe('pre-commit')
    expect(refusingHook(trace(hook(0, 'pre-commit'), exit(0, 0), hook(1, 'commit-msg'), exit(1, 1)))).toBe('commit-msg')
  })

  it('names none when every hook passed, or git failed running something else (a signing program)', () => {
    expect(refusingHook(trace(hook(0, 'pre-commit'), exit(0, 0)))).toBeNull()
    expect(refusingHook(trace(start(0, { child_class: '?', argv: ['gpg'] }), exit(0, 2)))).toBeNull()
    expect(refusingHook(trace(start(0, { child_class: 'hook', argv: ['hook'] }), exit(0, 2)))).toBeNull()
    expect(refusingHook('')).toBeNull()
  })

  it('counts only git’s own events: a hook that runs git adds a process of its own, with children of its own', () => {
    const nested = `${SID}/20261207T002509.700000Z-H084d0a4c-P00001234`
    const nestedFailure = [event({ event: 'version', sid: nested }), event({ event: 'child_start', sid: nested, child_id: 0 }), exit(0, 1, nested)]
    expect(refusingHook(trace(hook(0, 'pre-commit'), ...nestedFailure, exit(0, 0), hook(1, 'commit-msg'), exit(1, 1)))).toBe('commit-msg')
    expect(refusingHook(trace(hook(0, 'pre-commit'), ...nestedFailure, exit(0, 0)))).toBeNull()
  })

  it('passes over a line that isn’t an event', () => {
    expect(refusingHook(trace('{"event":"child_st', '42', 'null', hook(0, 'pre-commit'), exit(0, 1)))).toBe('pre-commit')
  })
})

let repositories = 0

/** A staging repository (see createStagingRepository), and a source over it. */
async function stagingRepository(identity = true) {
  const folder = await createStagingRepository(fixtures, `commit-${++repositories}`, { identity })
  return { folder, source: sourceFor({ id: 'repo', path: folder }) }
}

/** Gives a repository a hook that runs `lines`. */
async function writeHook(folder: string, name: string, ...lines: string[]): Promise<void> {
  const hooks = join(folder, '.git', 'hooks')
  await mkdir(hooks, { recursive: true })
  await writeFile(join(hooks, name), ['#!/bin/sh', ...lines, ''].join('\n'), { mode: 0o755 })
}

const head = (folder: string) => fixtureGit(folder, 'rev-parse', 'HEAD').then((hash) => hash.trim())
const COMMIT = { message: 'Show the empty cart', branch: 'main' }

describe('GitCliDataSource committing with hooks', () => {
  it('refuses, committing nothing, when the pre-commit hook fails, naming it with the end of what it said', async () => {
    const { folder, source } = await stagingRepository()
    const said = Array.from({ length: HOOK_OUTPUT_LINES + 5 }, (_, i) => `echo "lint line ${i + 1}"`)
    await writeHook(folder, 'pre-commit', ...said, 'echo "2 problems found" >&2', 'exit 3')
    const before = await head(folder)
    const failure = await source.commit('repo', COMMIT).catch((error: unknown) => error as Error)
    expect(failure.message).toMatch(/^The pre-commit hook refused the commit:\n/)
    expect(failure.message).toContain('2 problems found')
    expect(failure.message).toContain(`lint line ${HOOK_OUTPUT_LINES + 5}`)
    expect(failure.message).not.toContain('lint line 1\n')
    expect(failure.message.split('\n')).toHaveLength(HOOK_OUTPUT_LINES + 1)
    expect(await head(folder)).toBe(before)
    expect((await source.getWorkingTreeFiles('repo')).filter((change) => change.stagedHalf).map((change) => change.path)).toEqual([
      'partly.txt',
      'staged.txt',
    ])
  })

  it('names the commit-msg hook when it is the one that refuses, after a pre-commit hook that ran git and passed', async () => {
    const { folder, source } = await stagingRepository()
    // The pre-commit hook's own git runs a command that fails: a child of that git, not of the commit.
    await writeHook(folder, 'pre-commit', `git -c alias.fails='!exit 1' fails || true`, 'exit 0')
    await writeHook(folder, 'commit-msg', 'grep -q "^JIRA-" "$1" || { echo "Start the summary with a JIRA key"; exit 1; }')
    const before = await head(folder)
    await expect(source.commit('repo', COMMIT)).rejects.toThrow(hookRefusal('commit-msg', 'Start the summary with a JIRA key'))
    expect(await head(folder)).toBe(before)
  })

  it('says a hook that refused without a word refused', async () => {
    const { folder, source } = await stagingRepository()
    await writeHook(folder, 'pre-commit', 'exit 1')
    await expect(source.commit('repo', COMMIT)).rejects.toThrow(hookRefusal('pre-commit', ''))
  })

  it('commits when the hooks pass, having run them', async () => {
    const { folder, source } = await stagingRepository()
    await writeHook(folder, 'pre-commit', 'echo ran > .git/pre-commit-ran')
    await writeHook(folder, 'commit-msg', 'echo >> "$1"', 'echo "Signed-off-by: Lint Bot <bot@example.com>" >> "$1"')
    const { message } = await source.commit('repo', COMMIT)
    const hash = await head(folder)
    expect(message).toBe(`Committed ${hash.slice(0, 7)} to main: Show the empty cart`)
    expect(await readFile(join(folder, '.git', 'pre-commit-ran'), 'utf8')).toContain('ran')
    expect((await source.getCommitDetails('repo', hash)).body).toContain('Signed-off-by: Lint Bot')
  })

  it('passes on git’s own message when committing fails for another reason, such as signing', async () => {
    const { folder, source } = await stagingRepository()
    await gitInFixture(fixtures, folder, 'config', 'commit.gpgsign', 'true')
    await gitInFixture(fixtures, folder, 'config', 'gpg.program', 'no-such-signing-program')
    const before = await head(folder)
    const failure = await source.commit('repo', COMMIT).catch((error: unknown) => error as Error)
    expect(failure.message).toContain('no-such-signing-program')
    expect(failure.message).not.toContain('hook')
    expect(await head(folder)).toBe(before)
  })
})

describe('GitCliDataSource committing', () => {
  it('records the message exactly as written: a line starting with # is part of it', async () => {
    const { source } = await stagingRepository()
    await source.commit('repo', { message: 'Show the empty cart\n\n# Not a comment\nWith a button back.', branch: 'main' })
    const [newest] = (await source.getHistory('repo', 1)).commits
    expect((await source.getCommitDetails('repo', newest!.hash)).body).toBe('# Not a comment\nWith a button back.')
  })

  it('makes the first commit of a branch that has none', async () => {
    const fresh = await createUncommittedRepository(fixtures, `commit-unborn-${++repositories}`)
    await gitInFixture(fixtures, fresh, 'config', 'user.name', 'Grace Hopper')
    await gitInFixture(fixtures, fresh, 'config', 'user.email', 'grace@example.com')
    const source = sourceFor({ id: 'fresh', path: fresh })
    expect((await source.commit('fresh', { message: 'Start', branch: 'main' })).message).toMatch(/^Committed [0-9a-f]{7} to main: Start$/)
    expect((await source.getHistory('fresh', 5)).commits.map((commit) => commit.message)).toEqual(['Start'])
    expect((await source.getWorkingTreeFiles('fresh')).map((change) => change.path)).toEqual(['loose.txt'])
  })

  it('refuses with no branch checked out', async () => {
    const { folder, source } = await stagingRepository()
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach')
    await expect(source.commit('repo', COMMIT)).rejects.toThrow(NO_BRANCH_CHECKED_OUT)
  })

  it('refuses while a merge started outside the app is unfinished, or its conflicts are left', async () => {
    const merging = await createMergeRepository(fixtures, `commit-merging-${++repositories}`)
    await gitInFixture(fixtures, merging, 'merge', 'feature/login').catch(() => {})
    const source = sourceFor({ id: 'merging', path: merging })
    await expect(source.commit('merging', COMMIT)).rejects.toThrow(unfinishedCommitReason('merge'))
    // What a `stash pop` that stopped on conflicts leaves: conflicts, and no merge.
    await rm(join(merging, '.git', 'MERGE_HEAD'))
    await expect(source.commit('merging', COMMIT)).rejects.toThrow(unfinishedCommitReason('conflicts'))
  })

  it('refuses without an identity, before git is asked to commit', async () => {
    const { folder, source } = await stagingRepository(false)
    const before = await head(folder)
    await expect(source.commit('repo', COMMIT)).rejects.toThrow(IDENTITY_MISSING)
    expect(await head(folder)).toBe(before)
  })
})

describe('GitCliDataSource amending', () => {
  it('refuses to preview or amend with no branch checked out, no commit yet, or a merge unfinished', async () => {
    const { folder, source } = await stagingRepository()
    const hash = await head(folder)
    await gitInFixture(fixtures, folder, 'switch', '--quiet', '--detach')
    await expect(source.previewAmend('repo')).rejects.toThrow(NO_BRANCH_CHECKED_OUT)

    const fresh = await createUncommittedRepository(fixtures, `amend-unborn-${++repositories}`)
    await expect(sourceFor({ id: 'fresh', path: fresh }).previewAmend('fresh')).rejects.toThrow(NO_COMMIT_YET)

    const merging = await createMergeRepository(fixtures, `amend-merging-${++repositories}`)
    await gitInFixture(fixtures, merging, 'merge', 'feature/login').catch(() => {})
    const mergingSource = sourceFor({ id: 'merging', path: merging })
    await expect(mergingSource.previewAmend('merging')).rejects.toThrow(unfinishedCommitReason('merge'))
    const amend = { ...COMMIT, amend: await head(merging) }
    await expect(mergingSource.commit('merging', amend)).rejects.toThrow(unfinishedCommitReason('merge'))
    await expect(source.commit('repo', { ...COMMIT, amend: hash })).rejects.toThrow(NO_BRANCH_CHECKED_OUT)
  })

  it('previews the message as git keeps it, a hook’s trailer and a line starting with # included', async () => {
    const { folder, source } = await stagingRepository()
    await writeHook(folder, 'commit-msg', 'echo >> "$1"', 'echo "Signed-off-by: Lint Bot <bot@example.com>" >> "$1"')
    await source.commit('repo', { message: 'Show the empty cart\n\n# Not a comment', branch: 'main' })
    const { message } = await source.previewAmend('repo')
    expect(message).toBe('Show the empty cart\n\n# Not a comment\n\nSigned-off-by: Lint Bot <bot@example.com>')
  })

  it('runs the hooks: a refusing one amends nothing, and is named', async () => {
    const { folder, source } = await stagingRepository()
    const before = await head(folder)
    await writeHook(folder, 'pre-commit', 'echo "Not today" >&2', 'exit 1')
    await expect(source.commit('repo', { ...COMMIT, amend: before })).rejects.toThrow(hookRefusal('pre-commit', 'Not today'))
    expect(await head(folder)).toBe(before)
    await writeHook(folder, 'pre-commit', 'echo ran > .git/pre-commit-ran')
    const { message } = await source.commit('repo', { ...COMMIT, amend: before })
    expect(message).toBe(`Amended ${before.slice(0, 7)} on main, now ${(await head(folder)).slice(0, 7)}: Show the empty cart`)
    expect(await readFile(join(folder, '.git', 'pre-commit-ran'), 'utf8')).toContain('ran')
  })

  it('lists every remote branch that has the commit, by name, and not a remote’s HEAD', async () => {
    const folder = await createRepositoryWithRemote(fixtures, `amend-remote-${++repositories}`)
    const source = sourceFor({ id: 'repo', path: folder })
    await gitInFixture(fixtures, folder, 'push', '--quiet', 'origin', 'main:release')
    await gitInFixture(fixtures, folder, 'fetch', '--quiet', 'origin')
    await gitInFixture(fixtures, folder, 'remote', 'set-head', 'origin', 'main')
    // origin's feature branches started at main's last commit, so they have it too.
    expect((await source.previewAmend('repo')).onRemote.sort()).toEqual(['origin/feature/local', 'origin/feature/remote', 'origin/main', 'origin/release'])
  })
})

describe('GitCliDataSource commit identity', () => {
  it('reads the name and email the repository’s config has', async () => {
    const { source } = await stagingRepository()
    expect(await source.getCommitIdentity('repo')).toEqual({ ready: true, name: 'Grace Hopper', email: 'grace@example.com' })
  })

  it('saves them in the global config as given, trimmed: a name starting with a dash is a name, not an option', async () => {
    const global = await useOwnGlobalConfig()
    const { folder, source } = await stagingRepository(false)
    await source.setCommitIdentity('repo', { name: ' -n Ada ', email: ' ada@example.com ' })
    expect((await fixtureGit(folder, 'config', '--file', global, 'user.name')).trim()).toBe('-n Ada')
    expect((await fixtureGit(folder, 'config', '--file', global, 'user.email')).trim()).toBe('ada@example.com')
    expect(await source.getCommitIdentity('repo')).toEqual({ ready: true, name: '-n Ada', email: 'ada@example.com' })
  })

  it('refuses what git wouldn’t take, saving nothing', async () => {
    const global = await useOwnGlobalConfig()
    const { source } = await stagingRepository(false)
    await expect(source.setCommitIdentity('repo', { name: 'Ada', email: '' })).rejects.toThrow('Enter your email')
    expect(await readFile(global, 'utf8')).toBe('')
  })
})
