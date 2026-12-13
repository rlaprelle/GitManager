import { describe, expect, it } from 'vitest'
import type { MergePreview } from '@/types/git'
import {
  blockedMessage,
  divergedElsewhereMessage,
  divergedMessage,
  mergeCommitMessage,
  mergeRefusal,
  mergeSummary,
  mergedMessage,
  movedForwardMessage,
  placeNotes,
  resolutionsProblem,
  sharedNameNote,
  unfinishedMessage,
} from '../merge'

const preview = (changes: Partial<MergePreview> = {}): MergePreview => ({
  branch: 'feature/login',
  into: 'main',
  ours: 'a'.repeat(40),
  theirs: 'b'.repeat(40),
  commits: 2,
  outcome: 'merge-commit',
  conflicts: [],
  unresolvable: [],
  unsurePlaces: [],
  blockedBy: [],
  ...changes,
})

describe('mergeCommitMessage', () => {
  it('reads as git’s own, leaving out the destination for main and master', () => {
    expect(mergeCommitMessage('feature/login', 'main', false)).toBe("Merge branch 'feature/login'")
    expect(mergeCommitMessage('feature/login', 'master', false)).toBe("Merge branch 'feature/login'")
    expect(mergeCommitMessage('feature/login', 'develop', false)).toBe("Merge branch 'feature/login' into develop")
    expect(mergeCommitMessage('origin/main', 'main', true)).toBe("Merge remote-tracking branch 'origin/main'")
  })
})

describe('status messages', () => {
  it('count commits in words', () => {
    expect(mergedMessage('a', 'main', 1)).toBe('Merged a into main (1 commit)')
    expect(movedForwardMessage('main', 'a', 3)).toBe('Moved main forward to a (3 commits)')
    expect(divergedMessage('main', 'origin/main')).toBe('main and origin/main both have new commits, so Pull can’t just move main forward')
  })

  it('say where to go when a pull’s outcome is told after its repository was left', () => {
    expect(divergedElsewhereMessage('pricing-api', divergedMessage('main', 'origin/main'))).toBe(
      'main and origin/main both have new commits, so Pull can’t just move main forward. Open pricing-api and press Pull again to merge them.',
    )
  })

  it('name the files in the way, in the right number', () => {
    expect(blockedMessage(['a.txt'])).toBe('1 file has uncommitted changes this merge would overwrite (a.txt). Commit or stash it first')
    expect(blockedMessage(['a.txt', 'b.txt'])).toBe('2 files have uncommitted changes this merge would overwrite (a.txt, b.txt). Commit or stash them first')
  })
})

describe('sharedNameNote', () => {
  it('says which of the two branches is merged, and how to merge the other', () => {
    expect(sharedNameNote('origin/main')).toBe(
      'origin/main is the name of a local branch and of a remote one. This merges the local branch. To merge the remote one, rename or delete the local branch first.',
    )
  })
})

describe('unfinishedMessage', () => {
  it('names the operation and says where to finish it', () => {
    expect(unfinishedMessage('rebase')).toBe('A rebase is in progress here, started outside Git Manager. Finish or abort it in a terminal.')
    expect(unfinishedMessage('cherry-pick')).toContain('A cherry-pick is in progress')
    expect(unfinishedMessage('conflicts')).toBe('Some files have unresolved conflicts from outside Git Manager. Edit each one and stage it, or discard it.')
  })
})

describe('mergeSummary', () => {
  it('describes a merge commit with no conflicts', () => {
    expect(mergeSummary(preview())).toEqual({
      effect: 'feature/login has 2 commits that main doesn’t. Makes a merge commit on main.',
      conflicts: 'No conflicts.',
    })
  })

  it('describes a fast-forward', () => {
    expect(mergeSummary(preview({ outcome: 'fast-forward', commits: 1 })).effect).toBe(
      'feature/login has 1 commit that main doesn’t. main moves forward to feature/login; no merge commit.',
    )
  })

  it('names the conflicting files and promises nothing changes yet', () => {
    expect(mergeSummary(preview({ conflicts: ['a.ts', 'b.ts'] })).conflicts).toBe(
      'Conflicts in 2 files: a.ts, b.ts. You’ll choose what to keep before anything changes on disk.',
    )
  })
})

describe('placeNotes', () => {
  it('has nothing to say when git was sure where everything goes', () => {
    expect(placeNotes([])).toEqual([])
  })

  it('says which folder a file follows, and where it ends up', () => {
    expect(placeNotes([{ path: 'utils/money.ts', goesTo: 'lib/money.ts' }])).toEqual([
      'utils/ was moved to lib/, so utils/money.ts will go in lib/ too.',
    ])
    expect(placeNotes([{ path: 'utils/money.ts', goesTo: 'money.ts' }])).toEqual([
      'utils/ was moved to the top folder, so utils/money.ts will go in the top folder too.',
    ])
  })

  it('names the files that follow one folder together, and those of another apart', () => {
    expect(
      placeNotes([
        { path: 'utils/money.ts', goesTo: 'lib/money.ts' },
        { path: 'docs/tax.md', goesTo: 'guide/tax.md' },
        { path: 'utils/tax.ts', goesTo: 'lib/tax.ts' },
      ]),
    ).toEqual([
      'utils/ was moved to lib/, so utils/money.ts and utils/tax.ts will go in lib/ too.',
      'docs/ was moved to guide/, so docs/tax.md will go in guide/ too.',
    ])
  })

  it('says which files stay where they are because Git couldn’t tell where they belong', () => {
    const stays = (path: string) => ({ path, goesTo: null })
    expect(placeNotes([stays('utils/money.ts')])).toEqual([
      'Git couldn’t tell where utils/money.ts belongs, now that the files around it have moved. It will stay where it is.',
    ])
    expect(placeNotes([stays('utils/money.ts'), stays('docs/tax.md')])).toEqual([
      'Git couldn’t tell where utils/money.ts and docs/tax.md belong, now that the files around them have moved. They will stay where they are.',
    ])
  })
})

describe('resolutionsProblem', () => {
  const text = (path: string) => ({ path, text: 'settled' })

  it('wants exactly one text for each conflicted file', () => {
    expect(resolutionsProblem([], [])).toBeNull()
    expect(resolutionsProblem(['a.ts', 'b.ts'], [text('b.ts'), text('a.ts')])).toBeNull()
    expect(resolutionsProblem(['a.ts'], [])).toBe('a.ts still has conflicts to resolve')
    expect(resolutionsProblem(['a.ts', 'b.ts'], [])).toBe('a.ts, b.ts still have conflicts to resolve')
    expect(resolutionsProblem(['a.ts'], [text('a.ts'), text('c.ts')])).toBe('Not a conflicted file: c.ts')
  })
})

describe('mergeRefusal', () => {
  it('lets an ordinary merge through, conflicts included', () => {
    expect(mergeRefusal(preview({ conflicts: ['a.ts'] }))).toBeNull()
    expect(mergeRefusal(preview({ outcome: 'fast-forward' }))).toBeNull()
    expect(mergeRefusal(preview({ unsurePlaces: [{ path: 'utils/money.ts', goesTo: null }] }))).toBeNull()
  })

  it.each<[string, Partial<MergePreview>, RegExp]>([
    ['nothing to merge', { outcome: 'up-to-date', commits: 0 }, /main already has every commit on feature\/login/],
    ['merge.ff=only', { outcome: 'fast-forward-only' }, /allow only fast-forward merges/],
    ['files only a terminal can resolve', { unresolvable: ['logo.png'] }, /logo\.png can’t be resolved here/],
    ['uncommitted changes in the way', { blockedBy: ['a.ts'] }, /uncommitted changes.*a\.ts/],
  ])('refuses %s', (_name, changes, reason) => {
    expect(mergeRefusal(preview(changes))).toMatch(reason)
  })
})
