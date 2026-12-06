// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  type CoverageReport,
  type FileCoverage,
  type PlaywrightReport,
  type VitestReport,
  RECORDED_FILES,
  compareRecordedRuns,
  compareRuns,
  describeComparison,
  lostCoverage,
  lostPlaywrightTests,
  lostUnitTests,
  playwrightTests,
  recordedRun,
  vitestTests,
} from '../compareRuns'

const vitest = (...tests: [string[], string, string?][]): VitestReport => ({
  testResults: [{ assertionResults: tests.map(([ancestorTitles, title, status]) => ({ ancestorTitles, title, status: status ?? 'passed' })) }],
})

const at = (line: number, column: number | null = 0) => ({ start: { line, column }, end: { line, column: column === null ? null : 10 } })

/** A file with a statement on each line given, the covered ones counted once. */
function coveredFile(lines: number[], covered: number[], extras: Partial<FileCoverage> = {}): FileCoverage {
  return {
    statementMap: Object.fromEntries(lines.map((line, id) => [String(id), at(line)])),
    s: Object.fromEntries(lines.map((line, id) => [String(id), covered.includes(line) ? 1 : 0])),
    fnMap: {},
    f: {},
    branchMap: {},
    b: {},
    ...extras,
  }
}

const sameName = (path: string) => path

describe('reading the test names', () => {
  it('names a unit test by its describe titles and its own, and says whether it passed', () => {
    const tests = vitestTests(vitest([['git', 'cloning'], 'clones'], [[], 'top level', 'failed']))
    expect([...tests]).toEqual([
      ['git > cloning > clones', { runs: 1, passed: 1 }],
      ['top level', { runs: 1, passed: 0 }],
    ])
  })

  it('counts the tests that share a name, and how many of them passed', () => {
    const tests = vitestTests({
      testResults: [vitest([['a'], 'x']).testResults[0]!, vitest([['a'], 'x', 'failed']).testResults[0]!],
    })
    expect(tests.get('a > x')).toEqual({ runs: 2, passed: 1 })
  })

  it('names a Playwright test by its describe titles, leaving out the file', () => {
    const report: PlaywrightReport = {
      suites: [
        {
          title: 'merge.spec.ts',
          specs: [{ title: 'at the top' }],
          suites: [{ title: 'merging', specs: [{ title: 'completes' }] }, { title: 'empty', suites: [{ title: 'inner', specs: [{ title: 'deep' }] }] }],
        },
      ],
    }
    expect([...playwrightTests(report).keys()]).toEqual(['at the top', 'merging > completes', 'empty > inner > deep'])
  })

  it('reads a Playwright report with no suites as no tests', () => {
    expect(playwrightTests({}).size).toBe(0)
  })
})

describe('finding lost tests', () => {
  it('keeps a test that moved to another file under the same titles', () => {
    const before: VitestReport = { testResults: [{ assertionResults: [{ ancestorTitles: ['a'], title: 'x', status: 'passed' }] }] }
    const after: VitestReport = {
      testResults: [{ assertionResults: [] }, { assertionResults: [{ ancestorTitles: ['a'], title: 'x', status: 'passed' }] }],
    }
    expect(lostUnitTests(before, after)).toEqual([])
  })

  it('names a unit test that is gone, or renamed, or passed before and doesn’t now', () => {
    const before = vitest([['a'], 'gone'], [['a'], 'now fails'], [['a'], 'skipped before', 'skipped'], [['a'], 'kept'])
    const after = vitest([['b'], 'gone'], [['a'], 'now fails', 'failed'], [['a'], 'skipped before', 'skipped'], [['a'], 'kept'])
    expect(lostUnitTests(before, after)).toEqual(['a > gone', 'a > now fails'])
  })

  it('names a Playwright test that is gone', () => {
    const before: PlaywrightReport = { suites: [{ title: 'f', specs: [{ title: 'one' }, { title: 'two' }] }] }
    const after: PlaywrightReport = { suites: [{ title: 'g', specs: [{ title: 'two' }] }] }
    expect(lostPlaywrightTests(before, after)).toEqual(['one'])
  })

  // Splitting a spec into files is when two files are most likely to share a test's name.
  describe('tests in different files that share a name', () => {
    const twoFiles = (...files: string[][]): PlaywrightReport => ({
      suites: files.map((titles, index) => ({ title: `f${index}.spec.ts`, specs: titles.map((title) => ({ title })) })),
    })
    const unitFiles = (...files: VitestReport[]): VitestReport => ({ testResults: files.flatMap((file) => file.testResults) })

    it('names a Playwright test once for each of them that is gone', () => {
      expect(lostPlaywrightTests(twoFiles(['opens'], ['opens']), twoFiles(['opens'], []))).toEqual(['opens'])
      expect(lostPlaywrightTests(twoFiles(['opens'], ['opens']), twoFiles([], []))).toEqual(['opens', 'opens'])
      expect(lostPlaywrightTests(twoFiles(['opens'], ['opens']), twoFiles(['opens', 'opens'], []))).toEqual([])
    })

    it('names a unit test that is gone, or that fails now, even when another of its name passes', () => {
      const both = unitFiles(vitest([['a'], 'x']), vitest([['a'], 'x']))
      expect(lostUnitTests(both, vitest([['a'], 'x']))).toEqual(['a > x'])
      expect(lostUnitTests(both, unitFiles(vitest([['a'], 'x']), vitest([['a'], 'x', 'failed'])))).toEqual(['a > x'])
      expect(lostUnitTests(both, unitFiles(vitest([['b'], 'moved']), vitest([['a'], 'x'], [['a'], 'x'])))).toEqual([])
    })
  })
})

describe('finding lost coverage', () => {
  it('finds nothing lost when the same lines are covered, whatever the counts', () => {
    const before = { 'a.ts': coveredFile([1, 2], [1]) }
    const after = { 'a.ts': { ...coveredFile([1, 2], [1]), s: { '0': 40, '1': 0 } } }
    expect(lostCoverage(before, after, sameName)).toEqual([])
  })

  it('names the lines of statements covered before and not after, once each, in order', () => {
    const before = { 'a.ts': coveredFile([5, 3, 3], [3, 5]) }
    const after = { 'a.ts': coveredFile([5, 3, 3], []) }
    expect(lostCoverage(before, after, sameName)).toEqual([{ file: 'a.ts', lines: [3, 5], branches: 0, functions: [] }])
  })

  it('doesn’t count a line covered after that wasn’t before', () => {
    expect(lostCoverage({ 'a.ts': coveredFile([1], []) }, { 'a.ts': coveredFile([1], [1]) }, sameName)).toEqual([])
  })

  it('counts every covered line of a file that is gone from the run after as lost', () => {
    expect(lostCoverage({ 'a.ts': coveredFile([7], [7]) }, {}, sameName)).toEqual([{ file: 'a.ts', lines: [7], branches: 0, functions: [] }])
  })

  it('matches files recorded in different folders by the name given to their paths', () => {
    const before = { 'C:/one/src/a.ts': coveredFile([1], [1]) }
    const after = { 'D:/two/src/a.ts': coveredFile([1], [1]) }
    expect(lostCoverage(before, after, (path) => path.slice(path.indexOf('src')))).toEqual([])
  })

  it('names functions that were called before and not after', () => {
    const withFunctions = (calls: number[]): FileCoverage =>
      coveredFile([], [], {
        fnMap: { '0': { name: 'kept', loc: at(1) }, '1': { name: 'lost', loc: at(2) }, '2': { name: 'never', loc: at(3) } },
        f: Object.fromEntries(calls.map((count, id) => [String(id), count])),
      })
    expect(lostCoverage({ 'a.ts': withFunctions([1, 1]) }, { 'a.ts': withFunctions([1]) }, sameName)).toEqual([
      { file: 'a.ts', lines: [], branches: 0, functions: ['lost'] },
    ])
  })

  it('counts each way through a branch that was taken before and not after', () => {
    const withBranch = (counts: number[]): FileCoverage =>
      coveredFile([], [], { branchMap: { '0': { loc: at(4, null), locations: [at(4, 1), at(4, 5)] } }, b: { '0': counts } })
    const lost = lostCoverage({ 'a.ts': withBranch([1, 1]) }, { 'a.ts': withBranch([1, 0]) }, sameName)
    expect(lost).toEqual([{ file: 'a.ts', lines: [], branches: 1, functions: [] }])
    expect(lostCoverage({ 'a.ts': withBranch([1, 1]) }, { 'a.ts': { ...withBranch([]), b: {} } }, sameName)[0]!.branches).toBe(2)
  })

  it('treats a statement with no count as not covered', () => {
    const before = coveredFile([1], [1])
    expect(lostCoverage({ 'a.ts': before }, { 'a.ts': { ...before, s: {} } }, sameName)[0]!.lines).toEqual([1])
  })
})

describe('comparing two recorded runs', () => {
  const unit = vitest([['a'], 'x'])
  const coverage: CoverageReport = { 'a.ts': coveredFile([1], [1]) }
  const browser: PlaywrightReport = { suites: [{ title: 'f', specs: [{ title: 'b' }] }] }
  const desktop: PlaywrightReport = { suites: [{ title: 'f', specs: [{ title: 'd' }] }] }

  it('compares only the suites both runs recorded', () => {
    const comparison = compareRuns({ unit, coverage, browser, desktop }, {}, sameName)
    expect(comparison).toEqual({ unit: [], browser: [], desktop: [], coverage: [] })
  })

  it('finds each suite’s losses', () => {
    const comparison = compareRuns({ unit, coverage, browser, desktop }, { unit: vitest(), coverage: {}, browser: {}, desktop: {} }, sameName)
    expect(comparison).toEqual({
      unit: ['a > x'],
      browser: ['b'],
      desktop: ['d'],
      coverage: [{ file: 'a.ts', lines: [1], branches: 0, functions: [] }],
    })
  })

  it('says what it compared and that nothing was lost', () => {
    expect(describeComparison({ unit: [], browser: [], desktop: [], coverage: [] }, ['unit', 'coverage'])).toBe(
      'Compared: unit, coverage\nNothing lost.',
    )
  })

  it('says when the runs recorded no suite in common', () => {
    const report = describeComparison({ unit: [], browser: [], desktop: [], coverage: [] }, [])
    expect(report).toContain('Compared: nothing')
    expect(report).not.toContain('Nothing lost')
  })

  it('lists every loss, by suite and by file', () => {
    const report = describeComparison(
      {
        unit: ['a > x'],
        browser: ['b'],
        desktop: ['d'],
        coverage: [
          { file: 'a.ts', lines: [1, 2], branches: 3, functions: ['f'] },
          { file: 'b.ts', lines: [], branches: 1, functions: [] },
          { file: 'c.ts', lines: [], branches: 0, functions: ['g'] },
        ],
      },
      ['unit', 'coverage', 'browser', 'desktop'],
    )
    expect(report.split('\n')).toEqual([
      'Compared: unit, coverage, browser, desktop',
      'Unit tests lost (1):',
      '  a > x',
      'Browser acceptance tests lost (1):',
      '  b',
      'Desktop acceptance tests lost (1):',
      '  d',
      'Coverage lost in 3 file(s):',
      '  a.ts: lines 1, 2; 3 branch(es); functions f',
      '  b.ts: 1 branch(es)',
      '  c.ts: functions g',
      'Something was lost.',
    ])
  })
})

describe('reading recorded runs from their folders', () => {
  const folders: Record<string, Record<string, string>> = {
    before: {
      [RECORDED_FILES.unit]: JSON.stringify(vitest([['a'], 'x'], [['a'], 'y'])),
      [RECORDED_FILES.coverage]: JSON.stringify({ '/before/a.ts': coveredFile([1], [1]) }),
    },
    after: {
      [RECORDED_FILES.unit]: JSON.stringify(vitest([['a'], 'x'], [['a'], 'y'])),
      [RECORDED_FILES.coverage]: JSON.stringify({ '/after/a.ts': coveredFile([1], [1]) }),
      [RECORDED_FILES.desktop]: JSON.stringify({ suites: [] }),
    },
    worse: { [RECORDED_FILES.unit]: JSON.stringify(vitest([['a'], 'x'])) },
  }
  const read = (folder: string, file: string): string => {
    const text = folders[folder]?.[file]
    if (text === undefined) throw new Error(`ENOENT: ${folder}/${file}`)
    return text
  }
  const fileName = (path: string) => path.split('/').pop()!

  it('reads only the files a folder has', () => {
    expect(Object.keys(recordedRun((file) => read('after', file)))).toEqual(['unit', 'coverage', 'desktop'])
  })

  it('succeeds when nothing was lost, comparing what both recorded', () => {
    expect(compareRecordedRuns(read, 'before', 'after', fileName)).toEqual({ report: 'Compared: unit, coverage\nNothing lost.', exitCode: 0 })
  })

  it('fails, saying what, when something was lost', () => {
    const { report, exitCode } = compareRecordedRuns(read, 'before', 'worse', fileName)
    expect(report).toContain('Unit tests lost (1):\n  a > y')
    expect(exitCode).toBe(1)
  })

  it('fails, without claiming nothing was lost, when a folder holds no recorded run (a misspelt path)', () => {
    const { report, exitCode } = compareRecordedRuns(read, 'before', 'no-such-folder', fileName)
    expect(report).toContain('Compared: nothing')
    expect(report).not.toContain('Nothing lost')
    expect(exitCode).toBe(2)
  })

  it('says how to use it when a folder is missing', () => {
    expect(compareRecordedRuns(read, 'before', undefined, fileName)).toEqual({ report: expect.stringMatching(/^Usage:/), exitCode: 2 })
    expect(compareRecordedRuns(read, undefined, undefined, fileName).exitCode).toBe(2)
  })
})
