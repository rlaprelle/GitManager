// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { divergedPushRefusal } from '@/lib/remoteButtons'
import {
  branchNamedBy,
  checkoutRefusal,
  deletedTipIn,
  mergeOverwriteRefusal,
  overwrittenFiles,
  parseBranches,
  parseCommitDetails,
  parseCommitLog,
  parseNameStatus,
  parsePushPorcelain,
  parseUpstream,
  pullRefusal,
  pushRefusal,
} from '../parse'

const NUL = '\0'
const UNIT = '\x1f'

describe('parseBranches', () => {
  // Format: %(refname)%00%(objectname)%00%(upstream:track,nobracket)%00%(symref)%00%(upstream)%00%(HEAD)%00%(worktreepath),
  // one ref per line.
  const asPrinted = (path: string) => path
  const output = [
    ['refs/heads/main', 'a'.repeat(40), 'ahead 2, behind 1', '', 'refs/remotes/origin/main'],
    ['refs/heads/feature/x', 'b'.repeat(40), '', '', ''],
    ['refs/heads/old', 'c'.repeat(40), 'gone', '', 'refs/remotes/origin/old'],
    ['refs/heads/stacked', 'c'.repeat(40), 'ahead 1', '', 'refs/heads/feature/x'],
    ['refs/remotes/origin/HEAD', 'a'.repeat(40), '', 'refs/remotes/origin/main', ''],
    ['refs/remotes/origin/main', 'd'.repeat(40), '', '', ''],
  ]
    .map((fields) => fields.join(NUL))
    .join('\n')

  it('splits local and remote branches, with what each local branch tracks and how far it is from that', () => {
    expect(parseBranches(output + '\n', asPrinted)).toEqual({
      local: [
        { name: 'main', ahead: 2, behind: 1, tipHash: 'a'.repeat(40), upstream: { name: 'origin/main', kind: 'remote', gone: false } },
        { name: 'feature/x', ahead: 0, behind: 0, tipHash: 'b'.repeat(40), upstream: null },
        { name: 'old', ahead: 0, behind: 0, tipHash: 'c'.repeat(40), upstream: { name: 'origin/old', kind: 'remote', gone: true } },
        { name: 'stacked', ahead: 1, behind: 0, tipHash: 'c'.repeat(40), upstream: { name: 'feature/x', kind: 'local', gone: false } },
      ],
      remote: [{ name: 'origin/main', tipHash: 'd'.repeat(40), isDefault: true }],
    })
  })

  it('still says a branch tracks a remote’s branch that is kept outside refs/remotes, naming it by its ref', () => {
    // remote.origin.fetch = +refs/heads/*:refs/mirror/origin/*
    const line = ['refs/heads/odd', 'a'.repeat(40), 'behind 1', '', 'refs/mirror/origin/odd'].join(NUL)
    expect(parseBranches(line, asPrinted).local).toEqual([
      { name: 'odd', ahead: 0, behind: 1, tipHash: 'a'.repeat(40), upstream: { name: 'mirror/origin/odd', kind: 'remote', gone: false } },
    ])
  })

  it('marks only the branch a remote’s HEAD names as its default, and none when that branch isn’t listed', () => {
    const lines = [
      ['refs/heads/topic/HEAD', 'a'.repeat(40), '', ''],
      ['refs/remotes/fork/HEAD', 'b'.repeat(40), '', 'refs/remotes/fork/gone'],
      ['refs/remotes/fork/main', 'b'.repeat(40), '', ''],
      ['refs/remotes/origin/HEAD', 'c'.repeat(40), '', 'refs/remotes/origin/dev'],
      ['refs/remotes/origin/dev', 'c'.repeat(40), '', ''],
      ['refs/remotes/origin/main', 'd'.repeat(40), '', ''],
    ].map((fields) => fields.join(NUL))
    const { local, remote } = parseBranches(lines.join('\n'), asPrinted)
    expect(local.map((branch) => branch.name)).toEqual(['topic/HEAD'])
    expect(remote.filter((branch) => branch.isDefault).map((branch) => branch.name)).toEqual(['origin/dev'])
  })

  it('says which folder has a branch checked out, as an app path, unless it is the one git ran in', () => {
    const lines = [
      ['refs/heads/here', 'a'.repeat(40), '', '', '', '*', '/repo'],
      ['refs/heads/there', 'b'.repeat(40), '', '', '', ' ', '/repo-hotfix'],
      ['refs/heads/nowhere', 'c'.repeat(40), '', '', '', ' ', ''],
    ].map((fields) => fields.join(NUL))
    const { local } = parseBranches(lines.join('\n'), (printed) => `app:${printed}`)
    expect(local.map((branch) => branch.checkedOutIn)).toEqual([undefined, 'app:/repo-hotfix', undefined])
    // Absent, not undefined: the branches are compared and sent as plain objects.
    expect(local.map((branch) => 'checkedOutIn' in branch)).toEqual([false, true, false])
  })

  it('reads an empty listing as no branches', () => {
    expect(parseBranches('', asPrinted)).toEqual({ local: [], remote: [] })
  })
})

describe('branchNamedBy', () => {
  it('is the branch a symbolic HEAD names, slashes and all', () => {
    expect(branchNamedBy('refs/heads/main\n')).toBe('main')
    expect(branchNamedBy('refs/heads/feature/x\n')).toBe('feature/x')
  })

  it('is null for a detached HEAD, which names nothing, and for a HEAD that names something else', () => {
    expect(branchNamedBy('')).toBeNull()
    expect(branchNamedBy('refs/remotes/origin/main\n')).toBeNull()
  })
})

describe('deletedTipIn', () => {
  it('is the hash git says the branch was at', () => {
    expect(deletedTipIn('Deleted branch topic (was bcd3e34).\n')).toBe('bcd3e34')
  })

  it('is the last hash in brackets, whatever the branch is called and however the sentence is worded', () => {
    expect(deletedTipIn('Deleted branch fix(cafe123) (was bcd3e34).\n')).toBe('bcd3e34')
    expect(deletedTipIn('ブランチ topic を削除しました (bcd3e34 でした)。\n')).toBe('bcd3e34')
  })

  it('is null when git names no hash', () => {
    expect(deletedTipIn('')).toBeNull()
    expect(deletedTipIn('Deleted branch topic (was gone).\n')).toBeNull()
  })
})

describe('parseCommitLog', () => {
  // Format: %H %P %an %aI %s %D separated by 0x1f, one commit per NUL-terminated record (-z).
  const record = (...fields: string[]) => fields.join(UNIT) + NUL

  it('reads hash, parents, author, ISO date, subject and branch labels', () => {
    const output =
      record('m'.repeat(40), `${'p'.repeat(40)} ${'q'.repeat(40)}`, 'Ada Lovelace', '2026-11-10T11:42:00+01:00', "Merge branch 'fix'", 'HEAD -> main, origin/main, tag: v1.0, origin/HEAD') +
      record('r'.repeat(40), '', 'Ada Lovelace', '2026-11-09T09:00:00+01:00', 'Initial commit', '')
    expect(parseCommitLog(output)).toEqual([
      {
        hash: 'm'.repeat(40),
        parents: ['p'.repeat(40), 'q'.repeat(40)],
        author: 'Ada Lovelace',
        date: '2026-11-10T11:42:00+01:00',
        message: "Merge branch 'fix'",
        refs: ['main', 'origin/main'],
      },
      { hash: 'r'.repeat(40), parents: [], author: 'Ada Lovelace', date: '2026-11-09T09:00:00+01:00', message: 'Initial commit', refs: [] },
    ])
  })

  it('drops a detached HEAD label, keeping the branches beside it', () => {
    const output = record('h'.repeat(40), '', 'A', '2026-11-10T11:42:00Z', 's', 'HEAD, feature/x')
    expect(parseCommitLog(output)[0]!.refs).toEqual(['feature/x'])
  })

  it('keeps a subject that contains commas and arrows untouched', () => {
    const output = record('h'.repeat(40), '', 'A', '2026-11-10T11:42:00Z', 'Fix a, b -> c', '')
    expect(parseCommitLog(output)[0]!.message).toBe('Fix a, b -> c')
  })
})

describe('parseCommitDetails', () => {
  // Format: %H %P %an %ae %aI %cn %ce %cI %s %b separated by 0x1f; git ends the output with a newline.
  const output = (body: string, parents = 'p'.repeat(40)) =>
    ['h'.repeat(40), parents, 'Ada', 'ada@example.com', '2026-01-02T03:04:05Z', 'Linus', 'linus@example.com', '2026-01-03T00:00:00Z', 'Subject', body].join(UNIT) + '\n'

  it('reads every field, the body without the newlines git puts around it', () => {
    expect(parseCommitDetails(output('  indented\n\nlast\n\n'))).toEqual({
      hash: 'h'.repeat(40),
      subject: 'Subject',
      body: '  indented\n\nlast',
      author: { name: 'Ada', email: 'ada@example.com', date: '2026-01-02T03:04:05Z' },
      committer: { name: 'Linus', email: 'linus@example.com', date: '2026-01-03T00:00:00Z' },
      parents: ['p'.repeat(40)],
    })
  })

  it('gives an empty body for a one-line message, and no parents for a root commit', () => {
    expect(parseCommitDetails(output('', ''))).toMatchObject({ body: '', parents: [] })
  })

  it('keeps a body that holds the separator itself', () => {
    expect(parseCommitDetails(output(`a${UNIT}b\n`)).body).toBe(`a${UNIT}b`)
  })
})

describe('parseNameStatus', () => {
  it('pairs each status with its path, reading a type change as a modification', () => {
    const output = ['M', 'src/app.ts', 'A', 'docs/new file.md', 'D', 'old.txt', 'T', 'link', ''].join(NUL)
    expect(parseNameStatus(output)).toEqual([
      { path: 'src/app.ts', status: 'M' },
      { path: 'docs/new file.md', status: 'A' },
      { path: 'old.txt', status: 'D' },
      { path: 'link', status: 'M' },
    ])
  })

  it('reads a rename (R with its similarity) as two paths: from, then to', () => {
    const output = ['R100', 'GUIDE.md', 'docs/guide.md', 'M', 'app.ts', 'R087', 'a b.txt', 'c/a b.txt', ''].join(NUL)
    expect(parseNameStatus(output)).toEqual([
      { path: 'docs/guide.md', status: 'R', oldPath: 'GUIDE.md' },
      { path: 'app.ts', status: 'M' },
      { path: 'c/a b.txt', status: 'R', oldPath: 'a b.txt' },
    ])
  })
})

describe('parseNameStatus on output that was cut off', () => {
  it('keeps the changes that are whole, and skips one whose path never came', () => {
    expect(parseNameStatus(['M', 'README.md', 'A'].join(NUL))).toEqual([{ path: 'README.md', status: 'M' }])
    expect(parseNameStatus(['M', 'README.md', 'A', ''].join(NUL))).toEqual([{ path: 'README.md', status: 'M' }])
  })

  it('skips a rename that has lost either of its two paths', () => {
    const whole = [{ path: 'README.md', status: 'M' }]
    expect(parseNameStatus(['M', 'README.md', 'R100'].join(NUL))).toEqual(whole)
    expect(parseNameStatus(['M', 'README.md', 'R100', 'old.txt'].join(NUL))).toEqual(whole)
    expect(parseNameStatus(['M', 'README.md', 'R100', 'old.txt', ''].join(NUL))).toEqual(whole)
  })
})

describe('checkoutRefusal', () => {
  // Git 2.46's own words, captured from `git switch`.
  const changed = (...files: string[]) =>
    [
      'error: Your local changes to the following files would be overwritten by checkout:',
      ...files.map((file) => `\t${file}`),
      'Please commit your changes or stash them before you switch branches.',
      'Aborting',
      '',
    ].join('\n')
  const untracked = (...files: string[]) =>
    [
      'error: The following untracked working tree files would be overwritten by checkout:',
      ...files.map((file) => `\t${file}`),
      'Please move or remove them before you switch branches.',
      'Aborting',
      '',
    ].join('\n')

  it('names the changed files that would be overwritten', () => {
    expect(checkoutRefusal(changed('README.md'), 'feature')).toBe(
      'your changes to README.md would be overwritten by switching to feature. Commit or stash them first.',
    )
    expect(checkoutRefusal(changed('a.txt', 'docs/read me é.md'), 'feature')).toBe(
      'your changes to a.txt and docs/read me é.md would be overwritten by switching to feature. Commit or stash them first.',
    )
  })

  it('names three files at most', () => {
    expect(checkoutRefusal(changed('a', 'b', 'c'), 'x')).toMatch(/^your changes to a, b and c would/)
    expect(checkoutRefusal(changed('a', 'b', 'c', 'd', 'e'), 'x')).toMatch(/^your changes to a, b, c and 2 more would/)
  })

  it('names untracked files that would be overwritten', () => {
    expect(checkoutRefusal(untracked('new.txt'), 'other')).toBe(
      'untracked file new.txt would be overwritten by switching to other. Move or remove it first.',
    )
    expect(checkoutRefusal(untracked('a', 'b'), 'other')).toBe(
      'untracked files a and b would be overwritten by switching to other. Move or remove them first.',
    )
  })

  // Where the branch has a file, the folder of that name would go, with what git doesn't know in it.
  const folders = (...names: string[]) =>
    ['error: Updating the following directories would lose untracked files in them:', ...names.map((name) => `\t${name}`), '', 'Aborting', ''].join('\n')

  it('names a folder that would go with the untracked files in it', () => {
    expect(checkoutRefusal(folders('docs'), 'other')).toBe(
      'untracked files in docs/ would be overwritten by switching to other. Move or remove them first.',
    )
  })

  it('names everything in the way when git lists changed files, untracked ones and folders', () => {
    const refusal = changed('a.txt') + untracked('new.txt') + folders('docs')
    expect(overwrittenFiles(refusal, 'checkout')).toEqual({ changed: ['a.txt'], untracked: ['new.txt', 'docs/'] })
    expect(checkoutRefusal(refusal, 'other')).toBe(
      'your changes to a.txt, and untracked files new.txt and docs/, would be overwritten by switching to other. Commit or stash them first.',
    )
  })

  it('reads Windows line endings', () => {
    expect(checkoutRefusal(changed('a.txt').replaceAll('\n', '\r\n'), 'x')).toMatch(/^your changes to a.txt would/)
  })

  it('leaves any other error alone', () => {
    expect(checkoutRefusal("fatal: 'main' is already used by worktree at 'C:/work/other'\n", 'main')).toBeNull()
    expect(checkoutRefusal('', 'main')).toBeNull()
  })

  it('ignores a merge’s refusal, which pullRefusal words', () => {
    expect(checkoutRefusal(changed('a').replace('by checkout:', 'by merge:'), 'x')).toBeNull()
  })
})

describe('pullRefusal', () => {
  // Git 2.46's own words, captured from `git merge --ff-only`.
  const refusal = (heading: string, ...files: string[]) =>
    [`error: ${heading} would be overwritten by merge:`, ...files.map((file) => `\t${file}`), 'Aborting', ''].join('\n')

  it('names changed and untracked files, and the branch being pulled', () => {
    expect(pullRefusal(refusal('Your local changes to the following files', 'README.md'), 'origin/main')).toBe(
      'your changes to README.md would be overwritten by pulling origin/main. Commit or stash them first.',
    )
    expect(pullRefusal(refusal('The following untracked working tree files', 'new.txt'), 'origin/main')).toBe(
      'untracked file new.txt would be overwritten by pulling origin/main. Move or remove it first.',
    )
  })

  it('leaves any other error alone', () => {
    expect(pullRefusal('fatal: Not possible to fast-forward, aborting.\n', 'origin/main')).toBeNull()
  })
})

describe('mergeOverwriteRefusal', () => {
  // Git's words when `merge --ff-only` to a merge the app made would overwrite something.
  const changed = ['error: Your local changes to the following files would be overwritten by merge:', '\tsession.ts', 'Aborting', ''].join('\n')
  const untracked = [
    'error: The following untracked working tree files would be overwritten by merge:',
    '\tlogin.ts',
    'Please move or remove them before you merge.',
    '',
  ].join('\n')

  it('names changed and untracked files, and the branch being merged', () => {
    expect(mergeOverwriteRefusal(changed, 'feature/login')).toBe(
      'your changes to session.ts would be overwritten by merging feature/login. Commit or stash them first.',
    )
    expect(mergeOverwriteRefusal(untracked, 'feature/login')).toBe(
      'untracked file login.ts would be overwritten by merging feature/login. Move or remove it first.',
    )
  })

  it('names the files when git’s list of them is the last thing it wrote', () => {
    const endsWithTheList = 'error: Your local changes to the following files would be overwritten by merge:\n\tsession.ts\n\tlogin.ts'
    expect(mergeOverwriteRefusal(endsWithTheList, 'feature/login')).toBe(
      'your changes to session.ts and login.ts would be overwritten by merging feature/login. Commit or stash them first.',
    )
  })

  it('leaves any other error alone, a checkout’s refusal included', () => {
    expect(mergeOverwriteRefusal("fatal: Unable to create 'C:/work/.git/index.lock': File exists.\n", 'feature/login')).toBeNull()
    expect(mergeOverwriteRefusal(changed.replace('by merge:', 'by checkout:'), 'feature/login')).toBeNull()
  })
})

describe('parseUpstream', () => {
  // UPSTREAM_FORMAT: refname, upstream, upstream:short, remotename, remoteref, track,nobracket; NUL-separated.
  const line = (...fields: string[]) => fields.join(NUL)

  it('reads the upstream’s ref, name, remote and branch there', () => {
    const output = line('refs/heads/main', 'refs/remotes/origin/main', 'origin/main', 'origin', 'refs/heads/main', 'ahead 1') + '\n'
    expect(parseUpstream(output, 'main')).toEqual({
      ref: 'refs/remotes/origin/main',
      name: 'origin/main',
      remote: 'origin',
      remoteRef: 'refs/heads/main',
      gone: false,
    })
  })

  it('says when the upstream was deleted on the remote', () => {
    const output = line('refs/heads/old', 'refs/remotes/origin/old', 'origin/old', 'origin', 'refs/heads/old', 'gone')
    expect(parseUpstream(output, 'old')?.gone).toBe(true)
  })

  it('is null for a branch without one', () => {
    expect(parseUpstream(line('refs/heads/topic', '', '', '', '', ''), 'topic')).toBeNull()
  })

  it('only answers for the branch asked about, not one whose name starts the same', () => {
    const output = line('refs/heads/a/b', 'refs/remotes/origin/a/b', 'origin/a/b', 'origin', 'refs/heads/a/b', '')
    expect(parseUpstream(output, 'a')).toBeNull()
  })
})

describe('parsePushPorcelain', () => {
  // Git 2.46's own output, captured from `git push --porcelain`.
  it('reads each ref’s flag and summary, and skips the To and Done lines', () => {
    const stdout = [
      'To ../o.git',
      ' \trefs/heads/main:refs/heads/main\td2a7b75..5131141',
      '=\trefs/heads/a:refs/heads/a\t[up to date]',
      '!\trefs/heads/b:refs/heads/b\t[rejected] (fetch first)',
      '*\trefs/heads/topic:refs/heads/topic\t[new branch]',
      "branch 'topic' set up to track 'origin/topic'.",
      'Done',
      '',
    ].join('\n')
    expect(parsePushPorcelain(stdout)).toEqual([
      { flag: ' ', summary: 'd2a7b75..5131141' },
      { flag: '=', summary: '[up to date]' },
      { flag: '!', summary: '[rejected] (fetch first)' },
      { flag: '*', summary: '[new branch]' },
    ])
  })
})

describe('pushRefusal', () => {
  const TRACKED = { branch: 'main', upstream: 'origin/main', onto: 'tracked' } as const

  it('says to pull first when the remote has commits the branch lacks', () => {
    const expected = 'origin/main has commits that main doesn’t have. Pull them first, then push again.'
    expect(pushRefusal('[rejected] (fetch first)', TRACKED)).toBe(expected)
    expect(pushRefusal('[rejected] (non-fast-forward)', TRACKED)).toBe(expected)
  })

  it('doesn’t send a branch that had diverged straight to Pull: after an amend, a pull merges the replaced commit back in', () => {
    const diverged = { ...TRACKED, onto: 'diverged' } as const
    expect(pushRefusal('[rejected] (non-fast-forward)', diverged)).toBe(divergedPushRefusal('main', 'origin/main'))
    expect(pushRefusal('[rejected] (fetch first)', diverged)).toBe(divergedPushRefusal('main', 'origin/main'))
  })

  it('doesn’t send a branch with nothing to pull from to Pull: it says what will get the commits instead', () => {
    expect(pushRefusal('[rejected] (fetch first)', { ...TRACKED, onto: 'untracked' })).toBe(
      'origin/main has commits that main doesn’t have, and main doesn’t track it yet. Fetch, merge origin/main into main, then push again.',
    )
    expect(pushRefusal('[rejected] (fetch first)', { ...TRACKED, onto: 'thought-deleted' })).toBe(
      'origin/main is on the remote again, with commits that main doesn’t have. Fetch, pull them, then push again.',
    )
  })

  it('passes on the remote’s own reason', () => {
    expect(pushRefusal('[remote rejected] (pre-receive hook declined)', TRACKED)).toBe(
      'the remote refused the push: pre-receive hook declined',
    )
  })

  it('leaves anything else alone', () => {
    expect(pushRefusal('[remote failure] (remote failed to report status)', TRACKED)).toBeNull()
  })
})
