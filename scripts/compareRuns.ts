// What a change to the test suites lost: a test that is no longer there, or a statement, branch or
// function that was covered and no longer is. Compared item by item, not by percentage, so a loss in
// one file can't hide behind a gain in another. `node scripts/compare-runs.ts <before> <after>` reads
// two recorded runs (README, "Checking that a change to the tests loses nothing") and prints this.
//
// A test is known by its describe titles and its own title, not by its file: moving a test to another
// file, under the same titles, loses nothing. Tests in different files can share a name, so each name is
// counted: dropping one of two tests with the same name loses one.

/** The part of Vitest's JSON report read here. */
export interface VitestReport {
  testResults: { assertionResults: { ancestorTitles: string[]; title: string; status: string }[] }[]
}

/** The part of Playwright's JSON report (`--list` or a run) read here. */
export interface PlaywrightReport {
  suites?: PlaywrightSuite[]
}

interface PlaywrightSuite {
  title: string
  suites?: PlaywrightSuite[]
  specs?: { title: string }[]
}

interface Position {
  line: number
  column: number | null
}

interface Range {
  start: Position
  end: Position
}

/** One file of Istanbul's coverage-final.json, as V8 coverage writes it. */
export interface FileCoverage {
  statementMap: Record<string, Range>
  s: Record<string, number>
  fnMap: Record<string, { name: string; loc: Range }>
  f: Record<string, number>
  branchMap: Record<string, { loc: Range; locations: Range[] }>
  b: Record<string, number[]>
}

export type CoverageReport = Record<string, FileCoverage>

/** What one recorded run holds; a suite that wasn't recorded is left out. */
export interface RecordedRun {
  unit?: VitestReport
  coverage?: CoverageReport
  browser?: PlaywrightReport
  desktop?: PlaywrightReport
}

export interface CoverageLoss {
  file: string
  /** Lines of statements that were covered and no longer are. */
  lines: number[]
  branches: number
  functions: string[]
}

export interface RunComparison {
  /** Unit tests that are gone, or that passed before and don't now: a name once for each test of it lost. */
  unit: string[]
  browser: string[]
  desktop: string[]
  coverage: CoverageLoss[]
}

const TITLE_SEPARATOR = ' > '

/** The unit tests that have one name: how many ran, and how many of those passed. */
export interface UnitTestsNamed {
  runs: number
  passed: number
}

const NONE_NAMED: UnitTestsNamed = { runs: 0, passed: 0 }

/** Every test's full name, with how many tests have it and how many of those passed. */
export function vitestTests(report: VitestReport): Map<string, UnitTestsNamed> {
  const tests = new Map<string, UnitTestsNamed>()
  for (const file of report.testResults) {
    for (const test of file.assertionResults) {
      const name = [...test.ancestorTitles, test.title].join(TITLE_SEPARATOR)
      const counted = tests.get(name) ?? NONE_NAMED
      tests.set(name, { runs: counted.runs + 1, passed: counted.passed + (test.status === 'passed' ? 1 : 0) })
    }
  }
  return tests
}

/** Every test's full name, with how many tests have it. A file's own suite is its path, which is left out of the name. */
export function playwrightTests(report: PlaywrightReport): Map<string, number> {
  const tests = new Map<string, number>()
  const walk = (suite: PlaywrightSuite, titles: string[]) => {
    for (const spec of suite.specs ?? []) {
      const name = [...titles, spec.title].join(TITLE_SEPARATOR)
      tests.set(name, (tests.get(name) ?? 0) + 1)
    }
    for (const child of suite.suites ?? []) walk(child, [...titles, child.title])
  }
  for (const file of report.suites ?? []) walk(file, [])
  return tests
}

/** The name once for each test of that name that was lost. */
const lostOfName = (name: string, lost: number) => Array.from({ length: Math.max(lost, 0) }, () => name)

/** Unit tests that are gone, or that passed before and don't now: a name once for each test of it lost. */
export function lostUnitTests(before: VitestReport, after: VitestReport): string[] {
  const now = vitestTests(after)
  return [...vitestTests(before)].flatMap(([name, was]) => {
    const is = now.get(name) ?? NONE_NAMED
    return lostOfName(name, Math.max(was.runs - is.runs, was.passed - is.passed))
  })
}

/** Playwright tests that are gone: a name once for each test of it lost. */
export function lostPlaywrightTests(before: PlaywrightReport, after: PlaywrightReport): string[] {
  const now = playwrightTests(after)
  return [...playwrightTests(before)].flatMap(([name, was]) => lostOfName(name, was - (now.get(name) ?? 0)))
}

const keyOf = ({ start, end }: Range) => `${start.line}:${start.column ?? ''}-${end.line}:${end.column ?? ''}`

/** The keys of the counted items that were reached, by where each one is. */
function reached<Item>(map: Record<string, Item>, counts: Record<string, number>, rangeOf: (item: Item) => Range): Set<string> {
  return new Set(
    Object.entries(map)
      .filter(([id]) => (counts[id] ?? 0) > 0)
      .map(([, item]) => keyOf(rangeOf(item))),
  )
}

function reachedBranches(file: FileCoverage): Set<string> {
  const keys = new Set<string>()
  for (const [id, branch] of Object.entries(file.branchMap)) {
    const counts = file.b[id] ?? []
    branch.locations.forEach((location, index) => {
      if ((counts[index] ?? 0) > 0) keys.add(`${keyOf(branch.loc)}#${index}:${keyOf(location)}`)
    })
  }
  return keys
}

function missing(before: Set<string>, after: Set<string>): string[] {
  return [...before].filter((key) => !after.has(key))
}

const EMPTY_FILE: FileCoverage = { statementMap: {}, s: {}, fnMap: {}, f: {}, branchMap: {}, b: {} }

function fileLoss(file: string, before: FileCoverage, after: FileCoverage): CoverageLoss | null {
  const statements = missing(reached(before.statementMap, before.s, (range) => range), reached(after.statementMap, after.s, (range) => range))
  const branches = missing(reachedBranches(before), reachedBranches(after))
  const functionsAfter = reached(after.fnMap, after.f, (fn) => fn.loc)
  const functions = Object.entries(before.fnMap)
    .filter(([id, fn]) => (before.f[id] ?? 0) > 0 && !functionsAfter.has(keyOf(fn.loc)))
    .map(([, fn]) => fn.name)
  if (statements.length + branches.length + functions.length === 0) return null
  const lines = [...new Set(statements.map((key) => Number(key.split(':')[0])))].sort((a, b) => a - b)
  return { file, lines, branches: branches.length, functions }
}

/**
 * What was covered before and isn't after, file by file. Files are matched by `nameOf` their path,
 * not the path itself (coverage records absolute paths).
 */
export function lostCoverage(before: CoverageReport, after: CoverageReport, nameOf: (path: string) => string): CoverageLoss[] {
  const afterByName = new Map(Object.entries(after).map(([path, file]) => [nameOf(path), file]))
  return Object.entries(before)
    .map(([path, file]) => fileLoss(nameOf(path), file, afterByName.get(nameOf(path)) ?? EMPTY_FILE))
    .filter((loss) => loss !== null)
}

/** Compares only what both runs recorded. */
export function compareRuns(before: RecordedRun, after: RecordedRun, nameOf: (path: string) => string): RunComparison {
  return {
    unit: before.unit && after.unit ? lostUnitTests(before.unit, after.unit) : [],
    browser: before.browser && after.browser ? lostPlaywrightTests(before.browser, after.browser) : [],
    desktop: before.desktop && after.desktop ? lostPlaywrightTests(before.desktop, after.desktop) : [],
    coverage: before.coverage && after.coverage ? lostCoverage(before.coverage, after.coverage, nameOf) : [],
  }
}

export function nothingLost(comparison: RunComparison): boolean {
  return [comparison.unit, comparison.browser, comparison.desktop, comparison.coverage].every((lost) => lost.length === 0)
}

/** The comparison as the script prints it: what each recorded suite counted, then each loss. */
export function describeComparison(comparison: RunComparison, compared: (keyof RecordedRun)[]): string {
  const lines = [`Compared: ${compared.join(', ') || 'nothing (neither run recorded the same suite)'}`]
  const tests = (label: string, names: string[]) => {
    if (names.length > 0) lines.push(`${label} lost (${names.length}):`, ...names.map((name) => `  ${name}`))
  }
  tests('Unit tests', comparison.unit)
  tests('Browser acceptance tests', comparison.browser)
  tests('Desktop acceptance tests', comparison.desktop)
  if (comparison.coverage.length > 0) lines.push(`Coverage lost in ${comparison.coverage.length} file(s):`)
  for (const loss of comparison.coverage) {
    const parts = [
      loss.lines.length > 0 ? `lines ${loss.lines.join(', ')}` : null,
      loss.branches > 0 ? `${loss.branches} branch(es)` : null,
      loss.functions.length > 0 ? `functions ${loss.functions.join(', ')}` : null,
    ].filter((part) => part !== null)
    lines.push(`  ${loss.file}: ${parts.join('; ')}`)
  }
  if (compared.length === 0) lines.push('Nothing to compare: check that both folders hold a recorded run.')
  else lines.push(nothingLost(comparison) ? 'Nothing lost.' : 'Something was lost.')
  return lines.join('\n')
}

/** The files a recorded run's folder holds, each one there only if that suite was recorded. */
export const RECORDED_FILES: Record<keyof RecordedRun, string> = {
  unit: 'unit.json',
  coverage: 'coverage/coverage-final.json',
  browser: 'browser.json',
  desktop: 'desktop.json',
}

/** A run from its folder; `read` answers a file's text, and throws when the folder doesn't have it. */
export function recordedRun(read: (file: string) => string): RecordedRun {
  const run: Record<string, unknown> = {}
  for (const [suite, file] of Object.entries(RECORDED_FILES)) {
    const text = textOrNull(() => read(file))
    if (text !== null) run[suite] = JSON.parse(text)
  }
  return run as RecordedRun
}

function textOrNull(read: () => string): string | null {
  try {
    return read()
  } catch {
    return null
  }
}

/**
 * What the script prints and its exit code, for the runs in these two folders: 0 nothing lost, 1 something
 * lost, 2 nothing to compare (a folder missing, or no suite recorded in both). Files are matched by
 * `nameOf` their path; the script names them by their path inside the checkout it runs in, so both runs
 * must be recorded in the same checkout (README).
 */
export function compareRecordedRuns(
  read: (folder: string, file: string) => string,
  beforeFolder: string | undefined,
  afterFolder: string | undefined,
  nameOf: (path: string) => string,
): { report: string; exitCode: number } {
  if (beforeFolder === undefined || afterFolder === undefined) {
    return { report: 'Usage: node scripts/compare-runs.ts <folder of the run before> <folder of the run after>', exitCode: 2 }
  }
  const before = recordedRun((file) => read(beforeFolder, file))
  const after = recordedRun((file) => read(afterFolder, file))
  const comparison = compareRuns(before, after, nameOf)
  const compared = suitesInBoth(before, after)
  // Nothing compared is no evidence that nothing was lost: a misspelt folder reads as an empty run.
  const exitCode = compared.length === 0 ? 2 : nothingLost(comparison) ? 0 : 1
  return { report: describeComparison(comparison, compared), exitCode }
}

/** The suites both runs recorded. */
export function suitesInBoth(before: RecordedRun, after: RecordedRun): (keyof RecordedRun)[] {
  const suites: (keyof RecordedRun)[] = ['unit', 'coverage', 'browser', 'desktop']
  return suites.filter((suite) => before[suite] !== undefined && after[suite] !== undefined)
}
