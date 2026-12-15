import { describe, expect, it } from 'vitest'
import { commitDateLabel, countLabel, fullDateLabel, headLabel, lastFetchLabel, pluralWord, pluralize, renameLabel, shortHash, splitPath, syncLabel } from '../format'

describe('splitPath', () => {
  it('splits a forward-slash path into file name and directory', () => {
    expect(splitPath('src/main/App.java')).toEqual({ name: 'App.java', dir: 'src/main/' })
  })

  it('handles Windows paths and normalises the directory to forward slashes', () => {
    expect(splitPath('C:\\dev\\app\\application.yml')).toEqual({ name: 'application.yml', dir: 'C:/dev/app/' })
  })

  it('returns an empty directory for a bare file name', () => {
    expect(splitPath('pom.xml')).toEqual({ name: 'pom.xml', dir: '' })
  })

  it('splits at the last separator of either kind, keeping a leading slash in the directory', () => {
    expect(splitPath('src\\main/App.java')).toEqual({ name: 'App.java', dir: 'src/main/' })
    expect(splitPath('/pom.xml')).toEqual({ name: 'pom.xml', dir: '/' })
  })

  it('gives a path that ends in a separator no file name', () => {
    expect(splitPath('src/main/')).toEqual({ name: '', dir: 'src/main/' })
    expect(splitPath('')).toEqual({ name: '', dir: '' })
  })
})

describe('syncLabel', () => {
  it('is empty when level with upstream', () => {
    expect(syncLabel({ ahead: 0, behind: 0 })).toBe('')
  })

  it('shows ahead and behind counts', () => {
    expect(syncLabel({ ahead: 2, behind: 1 })).toBe('↑2 ↓1')
  })
})

describe('headLabel', () => {
  it('names the checked-out branch, or says HEAD is detached when a commit is checked out directly', () => {
    expect(headLabel('feature/stock-reservations')).toBe('feature/stock-reservations')
    expect(headLabel(null)).toBe('detached HEAD')
  })
})

describe('pluralize', () => {
  it('uses the singular for exactly one', () => {
    expect(pluralize(1, 'commit', 'commits')).toBe('1 commit')
    expect(pluralize(3, 'commit', 'commits')).toBe('3 commits')
  })

  it('uses the plural for zero', () => {
    expect(pluralize(0, 'commit', 'commits')).toBe('0 commits')
  })

  it('groups the thousands', () => {
    expect(pluralize(3000, 'file changed', 'files changed')).toBe('3,000 files changed')
  })
})

describe('countLabel', () => {
  it('groups the thousands', () => {
    expect(countLabel(999)).toBe('999')
    expect(countLabel(1234567)).toBe('1,234,567')
  })
})

describe('pluralWord', () => {
  it('picks the word alone, for sentences that say the count elsewhere or not at all', () => {
    expect(pluralWord(1, 'file', 'files')).toBe('file')
    expect(pluralWord(2, 'file', 'files')).toBe('files')
    expect(pluralWord(0, 'file', 'files')).toBe('files')
  })
})

/** A local time, so the tests don't depend on the machine's time zone. */
function local(year: number, month: number, day: number, hours = 0, minutes = 0): Date {
  return new Date(year, month - 1, day, hours, minutes)
}

const now = local(2026, 11, 10, 15, 30)

describe('fullDateLabel', () => {
  it('says the day, the year and the time, in local time, whenever it is read', () => {
    expect(fullDateLabel(new Date(2026, 11, 14, 6, 5).toISOString())).toBe('Dec 14, 2026, 06:05')
    expect(fullDateLabel(new Date(2025, 0, 2, 23, 59).toISOString())).toBe('Jan 2, 2025, 23:59')
  })
})

describe('commitDateLabel', () => {
  it('says Today or Yesterday with the time for the last two calendar days', () => {
    expect(commitDateLabel(local(2026, 11, 10, 9, 5).toISOString(), now)).toBe('Today 09:05')
    expect(commitDateLabel(local(2026, 11, 9, 23, 59).toISOString(), now)).toBe('Yesterday 23:59')
  })

  it('goes by calendar day, not by 24 hours', () => {
    const justAfterMidnight = local(2026, 11, 10, 0, 10)
    expect(commitDateLabel(local(2026, 11, 9, 23, 50).toISOString(), justAfterMidnight)).toBe('Yesterday 23:50')
  })

  it('shows month, day and time earlier this year, and the year before that', () => {
    expect(commitDateLabel(local(2026, 11, 5, 17, 48).toISOString(), now)).toBe('Nov 5 17:48')
    expect(commitDateLabel(local(2025, 10, 30, 11, 22).toISOString(), now)).toBe('Oct 30, 2025')
  })

  it('shows a date in the future (a skewed clock) as a plain date rather than Today', () => {
    expect(commitDateLabel(local(2026, 11, 12, 8, 0).toISOString(), now)).toBe('Nov 12 08:00')
  })
})

describe('lastFetchLabel', () => {
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString()

  it('says never for a repository that has never been fetched', () => {
    expect(lastFetchLabel(null, now)).toBe('never')
  })

  it('says just now under a minute, then minutes, hours and days', () => {
    expect(lastFetchLabel(ago(0.5), now)).toBe('just now')
    expect(lastFetchLabel(ago(12), now)).toBe('12 min ago')
    expect(lastFetchLabel(ago(60 * 3 + 20), now)).toBe('3 h ago')
    expect(lastFetchLabel(ago(60 * 24), now)).toBe('1 day ago')
    expect(lastFetchLabel(ago(60 * 24 * 5), now)).toBe('5 days ago')
  })

  it('switches to a date after a week', () => {
    expect(lastFetchLabel(local(2026, 10, 30, 11, 22).toISOString(), now)).toBe('Oct 30')
  })

  it('counts days until a full week has passed', () => {
    const week = 60 * 24 * 7
    expect(lastFetchLabel(ago(week - 1), now)).toBe('6 days ago')
    expect(lastFetchLabel(ago(week), now)).not.toMatch(/ago$/)
  })
})

describe('renameLabel', () => {
  it('names the old file when the name changed, wherever it lived', () => {
    expect(renameLabel('src/main/NotesService.java', 'src/main/notes/NoteStore.java')).toBe('renamed from NotesService.java')
    expect(renameLabel('GUIDE.md', 'docs/guide.md')).toBe('renamed from GUIDE.md')
  })

  it('names the old folder when only the folder changed', () => {
    expect(renameLabel('src/main/Notes.java', 'src/notes/Notes.java')).toBe('moved from src/main/')
    expect(renameLabel('Notes.java', 'src/Notes.java')).toBe('moved from the top folder')
  })
})

describe('shortHash', () => {
  it('shows the first seven characters, as git does', () => {
    expect(shortHash('9f3a1c2e4b5d6f708192a3b4c5d6e7f809102030')).toBe('9f3a1c2')
    expect(shortHash('9f3a1c2')).toBe('9f3a1c2')
  })
})
