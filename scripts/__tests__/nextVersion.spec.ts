// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { nextVersion, releaseVersion } from '../nextVersion'

describe('nextVersion', () => {
  it('raises the chosen number and resets every number to its right', () => {
    expect(nextVersion(['v1.2.16'], 'major')).toBe('2.0.0')
    expect(nextVersion(['v1.2.16'], 'minor')).toBe('1.3.0')
    expect(nextVersion(['v1.2.16'], 'patch')).toBe('1.2.17')
  })

  it('starts from the highest release by its numbers, not the order the tags come in or their text', () => {
    expect(nextVersion(['v1.9.0', 'v1.10.0', 'v1.2.30'], 'patch')).toBe('1.10.1')
    expect(nextVersion(['v0.3.0', 'v0.2.2'], 'minor')).toBe('0.4.0')
  })

  it('ignores tags that aren’t a release’s vX.Y.Z', () => {
    expect(nextVersion(['v9.0.0-beta', 'release-5', '7.0.0', 'v1.2', 'v0.3.0'], 'patch')).toBe('0.3.1')
  })

  it('starts from 0.0.0 when nothing has been released', () => {
    expect(nextVersion([], 'patch')).toBe('0.0.1')
    expect(nextVersion([], 'minor')).toBe('0.1.0')
    expect(nextVersion([], 'major')).toBe('1.0.0')
  })
})

describe('releaseVersion (what the release workflow asks)', () => {
  it('reads one tag per line, as `git tag --list` prints them, with Windows line endings too', () => {
    expect(releaseVersion('minor', 'v0.2.2\r\nv0.3.0\r\n')).toBe('0.4.0')
    expect(releaseVersion('patch', '')).toBe('0.0.1')
  })

  it('refuses any choice but patch, minor or major', () => {
    expect(() => releaseVersion('build', 'v0.3.0')).toThrow('Choose patch, minor or major, not "build"')
    expect(() => releaseVersion(undefined, 'v0.3.0')).toThrow('Choose patch, minor or major, not nothing')
  })
})
