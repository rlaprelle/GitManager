import { describe, expect, it } from 'vitest'
import type { BranchLists } from '@/types/git'
import { branchNameProblem, createdBranchMessage, startLabel } from '../newBranch'

const HASH = '0123456789abcdef0123456789abcdef01234567'

const branches: BranchLists = {
  local: [
    { name: 'main', ahead: 0, behind: 0, tipHash: HASH, upstream: null },
    { name: 'feature/login', ahead: 0, behind: 0, tipHash: HASH, upstream: null },
  ],
  remote: [
    { name: 'origin/main', tipHash: HASH },
    { name: 'origin/release/2.4', tipHash: HASH },
    // A remote branch git lists with no branch part, which no name can match.
    { name: 'origin', tipHash: HASH },
  ],
}

describe('branchNameProblem', () => {
  it('accepts a new name, slashes and all', () => {
    for (const name of ['topic', 'feature/new-search', 'release/2.5', 'fix_42', 'a.b', 'feature/login2']) {
      expect(branchNameProblem(name, branches), name).toBeNull()
    }
  })

  it('asks for a name when there is none', () => {
    expect(branchNameProblem('', branches)).toBe('Enter a name for the branch')
  })

  it.each([
    ['my branch', 'no spaces or control characters'],
    ['tab\there', 'no spaces or control characters'],
    ['del\u007f', 'no spaces or control characters'],
    ['what?', 'none of ~ ^ : ? * [ \\'],
    ['a~1', 'none of ~ ^ : ? * [ \\'],
    ['a^', 'none of ~ ^ : ? * [ \\'],
    ['a:b', 'none of ~ ^ : ? * [ \\'],
    ['star*', 'none of ~ ^ : ? * [ \\'],
    ['[x', 'none of ~ ^ : ? * [ \\'],
    ['back\\slash', 'none of ~ ^ : ? * [ \\'],
    ['-f', 'it can’t start with -'],
    ['--orphan', 'it can’t start with -'],
    ['HEAD', 'git keeps that name for itself'],
    ['@', 'git keeps that name for itself'],
    ['a..b', 'no .. anywhere'],
    ['a@{1}', 'no @{ anywhere'],
    ['/lead', 'no / at either end, or two in a row'],
    ['trail/', 'no / at either end, or two in a row'],
    ['two//slashes', 'no / at either end, or two in a row'],
    ['.hidden', 'no part of it may start with .'],
    ['feature/.hidden', 'no part of it may start with .'],
    ['x.lock', 'no part of it may end with .lock'],
    ['x.lock/y', 'no part of it may end with .lock'],
    ['ends.', 'it can’t end with .'],
  ])('refuses %j, as git would: %s', (name, reason) => {
    expect(branchNameProblem(name, branches)).toBe(`"${name}" can’t be a branch name: ${reason}`)
  })

  it('refuses a local branch’s name, whatever its case (Windows keeps branches as files)', () => {
    expect(branchNameProblem('main', branches)).toBe('A local branch main already exists')
    expect(branchNameProblem('Feature/Login', branches)).toBe('A local branch feature/login already exists')
  })

  it('refuses a remote branch’s whole name, which a local branch would be taken for', () => {
    expect(branchNameProblem('origin/main', branches)).toBe(
      'origin/main is a remote branch: a local branch of that name would be taken for it',
    )
    expect(branchNameProblem('Origin/Release/2.4', branches)).toBe(
      'origin/release/2.4 is a remote branch: a local branch of that name would be taken for it',
    )
  })

  it('refuses a remote branch’s name without its remote, pointing to the remote branch', () => {
    expect(branchNameProblem('release/2.4', branches)).toBe('origin/release/2.4 already exists: check it out to work on it')
    expect(branchNameProblem('RELEASE/2.4', branches)).toBe('origin/release/2.4 already exists: check it out to work on it')
  })

  describe('where a remote’s name has a slash in it', () => {
    const onTeamSub: BranchLists = { local: [], remote: [{ name: 'team/sub/main', tipHash: HASH }] }

    it('guesses the remote from the first segment when it isn’t told the remotes, as the dialog isn’t', () => {
      expect(branchNameProblem('sub/main', onTeamSub)).toBe('team/sub/main already exists: check it out to work on it')
      expect(branchNameProblem('main', onTeamSub)).toBeNull()
    })

    it('goes by the remotes’ real names when it is told them, as a data source is', () => {
      expect(branchNameProblem('main', onTeamSub, ['origin', 'team/sub'])).toBe('team/sub/main already exists: check it out to work on it')
      expect(branchNameProblem('sub/main', onTeamSub, ['origin', 'team/sub'])).toBeNull()
    })

    it('finds no twin in a remote branch left behind by a remote the repository no longer has', () => {
      expect(branchNameProblem('main', onTeamSub, ['origin'])).toBeNull()
    })
  })

  it('refuses a name that would make a branch a folder of another, or the other way round', () => {
    expect(branchNameProblem('main/next', branches)).toBe(
      'main/next can’t exist alongside main: git keeps branches as files, and one would be a folder',
    )
    expect(branchNameProblem('Feature', branches)).toBe(
      'Feature can’t exist alongside feature/login: git keeps branches as files, and one would be a folder',
    )
  })
})

describe('startLabel', () => {
  it('names a branch, and shortens a commit’s hash', () => {
    expect(startLabel({ kind: 'local', name: 'main' })).toBe('main')
    expect(startLabel({ kind: 'remote', name: 'origin/main' })).toBe('origin/main')
    expect(startLabel({ kind: 'commit', hash: HASH })).toBe('0123456')
  })
})

describe('createdBranchMessage', () => {
  it('says where a branch that wasn’t checked out starts', () => {
    expect(createdBranchMessage('topic', { kind: 'local', name: 'main' }, false)).toBe('Created topic from main')
    expect(createdBranchMessage('topic', { kind: 'commit', hash: HASH }, false)).toBe('Created topic from 0123456')
  })

  it('says the user is on the new branch, and how many uncommitted changes came along', () => {
    expect(createdBranchMessage('topic', { kind: 'remote', name: 'origin/main' }, true)).toBe(
      'Switched to a new branch topic, from origin/main',
    )
    expect(createdBranchMessage('topic', { kind: 'local', name: 'main' }, true, 1)).toBe(
      'Switched to a new branch topic, from main; 1 uncommitted change came along',
    )
    expect(createdBranchMessage('topic', { kind: 'local', name: 'main' }, true, 3)).toBe(
      'Switched to a new branch topic, from main; 3 uncommitted changes came along',
    )
  })
})
