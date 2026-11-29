// The version a release gets, worked out from the releases before it (release.yml asks, through
// next-version.ts). Only published releases have tags, so an unpublished draft never counts.

export type Bump = 'major' | 'minor' | 'patch'

const BUMPS: readonly string[] = ['major', 'minor', 'patch']
const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/

type Version = readonly [number, number, number]

function versionOf(tag: string): Version | null {
  const match = RELEASE_TAG.exec(tag)
  if (!match) return null
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** The first number they differ in decides; equal versions are the same either way. */
function newer(a: Version, b: Version): Version {
  const first = a.findIndex((number, i) => number !== b[i])
  return first !== -1 && b[first]! > a[first]! ? b : a
}

function latest(tags: readonly string[]): Version {
  return tags
    .map(versionOf)
    .filter((version) => version !== null)
    .reduce<Version>(newer, [0, 0, 0])
}

/** The highest `vX.Y.Z` tag raised by `bump`, with every number to its right reset to 0. */
export function nextVersion(tags: readonly string[], bump: Bump): string {
  const [major, minor, patch] = latest(tags)
  if (bump === 'major') return `${major + 1}.0.0`
  if (bump === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

function isBump(choice: string | undefined): choice is Bump {
  return choice !== undefined && BUMPS.includes(choice)
}

/** `nextVersion` for the workflow's own inputs: its choice, and `git tag --list`'s output. */
export function releaseVersion(choice: string | undefined, tagList: string): string {
  if (!isBump(choice)) {
    throw new Error(`Choose patch, minor or major, not ${choice === undefined ? 'nothing' : `"${choice}"`}`)
  }
  return nextVersion(tagList.split(/\r?\n/), choice)
}
