// Which tests a change can affect, for `npm run test:affected` (affected-tests.ts): the check while working
// on a branch. A pull request still runs every suite in full.
//
// Unit tests are chosen by Vitest itself (`--changed`), from what imports the changed files. The acceptance
// specs drive the app through its screen and import almost none of it, so they are chosen from an explicit
// map of areas instead: each source path below belongs to one or more areas, and each area is a set of spec
// files in each suite (e2e/<area>.spec.ts and e2e/<area>.<part>.spec.ts, the same in e2e-electron/). A
// changed file the map has no place for runs the whole of every suite it could reach: a gap in the map costs
// time, never coverage.

export type Area = 'app' | 'branches' | 'diff' | 'history' | 'layout' | 'merge' | 'remote' | 'repositories' | 'uncommitted'

export const AREAS: readonly Area[] = ['app', 'branches', 'diff', 'history', 'layout', 'merge', 'remote', 'repositories', 'uncommitted']

/**
 * The areas of each source file or folder (a path ending in '/' is everything under it). A file under src/ is
 * on screen in both suites; one under electron/ only in the desktop suite.
 */
export const AREA_MAP: Readonly<Record<string, readonly Area[]>> = {
  'src/components/GitRequired.vue': ['app'],
  'src/composables/useUpdateNotice.ts': ['app'],
  'electron/main/updates.ts': ['app'],
  'electron/main/git/gitVersion.ts': ['app'],

  'src/components/RepositoryList.vue': ['repositories'],
  'src/components/RepositoryFilters.vue': ['repositories'],
  'src/components/RepositoryListMenu.vue': ['repositories'],
  'src/components/RepositoryRow.vue': ['repositories'],
  'src/components/NoRepositories.vue': ['repositories'],
  'src/components/CloneDialog.vue': ['repositories'],
  'src/components/AddFolderDialog.vue': ['repositories'],
  'src/composables/folderSearchFlow.ts': ['repositories'],
  'src/lib/addFolder.ts': ['repositories'],
  'src/lib/clone.ts': ['repositories'],
  'src/lib/worktrees.ts': ['branches', 'diff', 'repositories'],
  'src/lib/repositoryList.ts': ['repositories', 'diff'],
  'src/lib/find.ts': ['repositories', 'branches'],
  'src/components/FindBox.vue': ['repositories', 'branches'],
  'src/composables/useFindBox.ts': ['repositories', 'branches'],
  'src/lib/repositoryFilter.ts': ['repositories'],
  'src/lib/repositoryRows.ts': ['repositories'],
  'src/composables/repositoryFinder.ts': ['repositories'],
  'src/composables/repositoryListMemory.ts': ['repositories'],
  'electron/main/git/cloneInto.ts': ['repositories'],
  'electron/main/git/parts/GitRepositories.ts': ['repositories'],
  'electron/main/git/worktrees.ts': ['branches', 'repositories'],
  'electron/main/library/findRepositories.ts': ['repositories'],
  'electron/main/library/folderSearch.ts': ['repositories'],
  'electron/main/library/listedFolders.ts': ['repositories'],
  'electron/main/git/host/processTree.ts': ['repositories'],
  'electron/main/repositoryStore.ts': ['repositories'],
  'electron/main/pickers.ts': ['repositories', 'diff'],

  'src/components/BranchList.vue': ['branches', 'remote'],
  'src/components/NewBranchDialog.vue': ['branches'],
  'src/components/DeleteBranchDialog.vue': ['branches'],
  'src/components/BlockedChangesDialog.vue': ['branches', 'remote'],
  'src/components/ConfirmDialog.vue': ['branches', 'merge', 'history', 'uncommitted'],
  'src/components/RefBadge.vue': ['branches', 'history'],
  'src/composables/deleteFlow.ts': ['branches'],
  'src/lib/checkout.ts': ['branches', 'remote', 'merge'],
  'src/lib/newBranch.ts': ['branches'],
  'src/lib/deleteBranch.ts': ['branches'],
  'src/lib/refs.ts': ['branches', 'history'],
  'electron/main/git/deleteBranch.ts': ['branches'],
  'electron/main/git/parts/GitBranches.ts': ['branches', 'remote'],
  'electron/main/git/fetchRefspecs.ts': ['branches'],

  'src/components/RepositoryMarks.vue': ['repositories', 'remote'],
  'src/composables/fetchAllFlow.ts': ['remote', 'repositories'],
  'src/lib/atMost.ts': ['remote', 'repositories'],
  'src/lib/fetchAll.ts': ['remote', 'repositories'],
  'src/lib/fetchAllWords.ts': ['remote', 'repositories'],
  'src/lib/fetchProblems.ts': ['remote', 'repositories'],
  'src/lib/networkTurns.ts': ['remote', 'repositories'],
  'src/lib/signIn.ts': ['remote', 'repositories'],
  'src/lib/tracking.ts': ['remote', 'branches'],
  'src/lib/remoteButtons.ts': ['remote'],
  'src/lib/remoteOperations.ts': ['remote'],
  'electron/main/git/host/network.ts': ['remote'],
  'electron/main/git/fetchHead.ts': ['remote'],
  'electron/main/git/parts/GitRemotes.ts': ['remote'],

  'src/components/CommitHistory.vue': ['history', 'uncommitted'],
  'src/components/CommitGraphCell.vue': ['history'],
  'src/components/diff/CommitDetailsHeader.vue': ['history'],
  'src/components/diff/ChangedFileList.vue': ['history', 'diff', 'uncommitted', 'app'],
  'src/components/diff/ChangedFileLabel.vue': ['history', 'diff', 'uncommitted', 'app'],
  'src/composables/parentFlow.ts': ['history'],
  'src/composables/useRowWindow.ts': ['history', 'diff'],
  'src/lib/rowWindow.ts': ['history', 'diff'],
  'src/lib/graph.ts': ['history'],
  'src/lib/laneLayout.ts': ['history'],
  'src/lib/laneTable.ts': ['history'],
  'src/lib/commitDetails.ts': ['history'],
  'electron/main/git/parts/GitHistory.ts': ['history'],
  'src/composables/useListKeys.ts': ['history', 'repositories', 'branches', 'diff', 'uncommitted', 'app'],
  'src/lib/listKeys.ts': ['history', 'repositories', 'branches', 'diff', 'uncommitted', 'app'],

  'src/components/diff/DiffPanel.vue': ['diff', 'uncommitted', 'history'],
  'src/components/diff/UnifiedDiff.vue': ['diff', 'uncommitted'],
  'src/components/diff/SideBySideDiff.vue': ['diff', 'uncommitted'],
  'src/components/diff/DiffLineText.vue': ['diff'],
  'src/components/diff/DiffModeToggle.vue': ['diff'],
  'src/components/diff/ComparePathInputs.vue': ['diff'],
  'src/components/diff/CompareSidePicker.vue': ['diff'],
  'src/components/diff/BranchFileDialog.vue': ['diff'],
  'src/lib/diff.ts': ['diff', 'uncommitted'],
  'src/lib/parseDiff.ts': ['diff', 'uncommitted'],
  'src/lib/largeDiff.ts': ['diff'],
  'src/composables/diffModeMemory.ts': ['diff'],
  'electron/main/git/compareSides.ts': ['diff'],
  'electron/main/git/parts/GitCompare.ts': ['diff'],
  'electron/main/library/pickedFiles.ts': ['diff'],

  'src/components/diff/UntrackedFolder.vue': ['uncommitted'],
  'src/components/diff/SubmoduleChange.vue': ['uncommitted'],
  'src/lib/workingTree.ts': ['uncommitted'],
  'electron/main/git/workingTree.ts': ['uncommitted'],
  'electron/main/git/staging.ts': ['uncommitted'],
  'electron/main/git/commit.ts': ['uncommitted'],
  'src/components/diff/StagingFileList.vue': ['uncommitted'],
  'src/components/diff/CommitComposer.vue': ['uncommitted'],
  'src/components/IdentityDialog.vue': ['uncommitted'],
  'src/composables/stagingFlow.ts': ['uncommitted'],
  'src/composables/commitDrafts.ts': ['uncommitted'],
  'src/lib/staging.ts': ['uncommitted'],
  'src/lib/commit.ts': ['uncommitted'],
  'src/lib/discard.ts': ['uncommitted'],
  'electron/main/git/discard.ts': ['uncommitted'],
  'electron/main/git/filesInTheWay.ts': ['uncommitted'],
  'src/lib/overwrite.ts': ['uncommitted', 'branches', 'remote', 'merge'],
  'src/lib/unfinished.ts': ['uncommitted', 'branches', 'remote', 'merge'],
  'src/lib/stash.ts': ['uncommitted', 'branches', 'remote', 'merge'],
  'electron/main/git/stash.ts': ['uncommitted', 'branches', 'remote', 'merge'],
  'electron/main/git/settledStash.ts': ['uncommitted', 'branches', 'remote', 'merge'],
  'src/composables/stashFlow.ts': ['uncommitted'],
  'src/composables/stashReturnFlow.ts': ['uncommitted', 'branches', 'remote', 'merge'],
  'src/components/StashReturnDialog.vue': ['uncommitted', 'branches', 'remote'],
  'src/services/mockStash.ts': ['uncommitted', 'branches', 'remote'],
  'src/components/StashList.vue': ['uncommitted'],
  'src/components/StashDialog.vue': ['uncommitted'],
  'src/components/diff/StashDetailsHeader.vue': ['uncommitted'],
  'src/services/mockWorkingTree.ts': ['uncommitted'],
  'src/components/diff/RunToggle.vue': ['uncommitted'],
  'src/lib/partialStaging.ts': ['uncommitted'],
  'src/services/mockFileTexts.ts': ['uncommitted'],
  'electron/main/git/partialStaging.ts': ['uncommitted'],
  'electron/main/git/parts/GitWorkingTree.ts': ['uncommitted'],
  'electron/main/git/parts/GitStashes.ts': ['uncommitted'],

  'src/components/PaneDivider.vue': ['layout'],
  'src/composables/usePaneSizes.ts': ['layout'],
  'src/lib/paneLayout.ts': ['layout'],
  'src/components/AppHeader.vue': ['layout', 'remote', 'merge', 'branches', 'repositories', 'app'],

  'src/components/MergeDialog.vue': ['merge'],
  'src/components/merge/': ['merge', 'uncommitted', 'branches'],
  'src/components/SavedResolutionNote.vue': ['merge', 'uncommitted'],
  'src/composables/conflictResolver.ts': ['merge', 'uncommitted', 'branches'],
  'src/lib/resolving.ts': ['merge', 'uncommitted', 'branches'],
  'src/composables/mergeFlow.ts': ['merge'],
  'src/composables/mergeDrafts.ts': ['merge', 'uncommitted'],
  'src/lib/merge.ts': ['merge', 'uncommitted', 'branches'],
  'src/lib/mergeChunks.ts': ['merge', 'uncommitted'],
  'src/lib/mergeRibbon.ts': ['merge'],
  'electron/main/git/merge.ts': ['merge'],
  'electron/main/git/parts/GitMerging.ts': ['merge'],
  'electron/main/git/conflicts.ts': ['merge', 'uncommitted', 'branches', 'remote'],
}

/** What runs a whole suite, whatever else changed: the files every one of its tests stands on. */
const WHOLE_BROWSER_SUITE = ['e2e/', 'playwright.config.ts', 'src/data/', 'src/main.ts', 'src/services/MockGitDataSource.ts', 'index.html']
const WHOLE_DESKTOP_SUITE = [
  'e2e/support/',
  'e2e-electron/',
  'src/desktop.ts',
  'src/services/IpcGitDataSource.ts',
  'electron/main/git/__tests__/fixtures.ts',
  'playwright.electron.config.ts',
  'electron.vite.config.ts',
  'electron-builder.yml',
  'desktop.html',
  'build/',
]
/** Changes that reach every suite: the shared configs and the packages. */
const EVERYTHING = ['package.json', 'package-lock.json', 'vite.config.ts', 'vitest.config.ts', 'vitest.setup.ts', 'config/', 'tsconfig']
/**
 * Files a unit test reads rather than imports (startApp.spec reads electron-builder.yml, ico.spec the
 * committed icon): `vitest --changed` follows imports, so a change to one runs every unit test.
 */
const READ_BY_UNIT_TESTS = ['electron-builder.yml', 'build/']
/** Changes no acceptance test can see. */
const NO_ACCEPTANCE_TESTS = ['docs/', '.github/', 'scripts/', '.claude/', '.gitignore', '.gitattributes']

export type SuiteChoice = { kind: 'none' } | { kind: 'all' } | { kind: 'files'; files: string[] }

/**
 * The unit test that checks the map against the repository: every path it names is there, every spec file has
 * an area. It reads the folders rather than importing them, so `vitest --changed` can't find it for the
 * changes that can break it.
 */
export const MAP_TEST = 'scripts/__tests__/affectedTests.spec.ts'

export interface AffectedTests {
  /** 'files' is never used here: Vitest chooses from the import graph. */
  unit: { kind: 'none' } | { kind: 'all' } | { kind: 'changed' }
  browser: SuiteChoice
  desktop: SuiteChoice
  /** Whether to run MAP_TEST as well: a spec file changed, or a file the map names was deleted (or renamed). */
  mapTest: boolean
  /** Why, a line for each changed file. */
  reasons: string[]
}

const startsWithAny = (path: string, prefixes: readonly string[]) => prefixes.some((prefix) => path.startsWith(prefix) || path === prefix)

function areasOf(path: string): readonly Area[] | null {
  const exact = AREA_MAP[path]
  if (exact) return exact
  const folder = Object.keys(AREA_MAP).find((key) => key.endsWith('/') && path.startsWith(key))
  return folder ? AREA_MAP[folder]! : null
}

/** The area a spec file belongs to: its name up to the first dot (branches.delete.spec.ts is in branches). */
export function areaOfSpec(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).split('.')[0]!
}

const isAcceptanceSpec = (path: string) => /^(e2e|e2e-electron)\/[^/]+\.spec\.ts$/.test(path)
const isUnitTest = (path: string) => /\/__tests__\//.test(path)
/** A unit test's own spec file, which only Vitest runs (a helper beside it, such as fixtures.ts, may be imported by more). */
const isUnitSpec = (path: string) => /\/__tests__\/[^/]+\.spec\.ts$/.test(path)
/** Code unit tests import. Of the desktop suite's helpers only `support/` has any (machineLock's). */
const isTestedCode = (path: string) => /^(src|electron|scripts|config|e2e-electron\/support)\//.test(path)

/** What one changed file asks of the suites. */
interface Reach {
  everything?: boolean
  /** true: the unit tests that import it; 'all': every one. */
  unit?: boolean | 'all'
  browser?: 'all' | readonly Area[] | string
  desktop?: 'all' | readonly Area[] | string
  why: string
}

function reachOf(path: string): Reach {
  if (startsWithAny(path, EVERYTHING)) return { everything: true, why: 'a config or the packages: every test' }
  if (isAcceptanceSpec(path)) {
    return path.startsWith('e2e/') ? { browser: path, why: 'a browser spec: that file' } : { desktop: path, why: 'a desktop spec: that file' }
  }
  if (isUnitSpec(path)) return { unit: true, why: 'a unit test: Vitest runs it' }
  const wholeBrowser = startsWithAny(path, WHOLE_BROWSER_SUITE)
  const wholeDesktop = startsWithAny(path, WHOLE_DESKTOP_SUITE)
  if (wholeBrowser || wholeDesktop) {
    return {
      unit: startsWithAny(path, READ_BY_UNIT_TESTS) ? 'all' : isTestedCode(path),
      browser: wholeBrowser ? 'all' : undefined,
      desktop: wholeDesktop ? 'all' : undefined,
      why: `what every ${[wholeBrowser && 'browser', wholeDesktop && 'desktop'].filter(Boolean).join(' and ')} test stands on: the whole suite`,
    }
  }
  if (isUnitTest(path)) return { unit: true, why: 'a unit test: Vitest runs it' }
  if (startsWithAny(path, NO_ACCEPTANCE_TESTS) || path.endsWith('.md')) {
    return { unit: isTestedCode(path), why: isTestedCode(path) ? 'not in the app: unit tests only' : 'no test can see it' }
  }
  return reachOfAppCode(path)
}

function reachOfAppCode(path: string): Reach {
  const areas = areasOf(path)
  const onBothScreens = path.startsWith('src/')
  if (areas) {
    return {
      unit: true,
      browser: onBothScreens ? areas : undefined,
      desktop: areas,
      why: `in ${areas.join(', ')}${onBothScreens ? '' : ' (main process: desktop only)'}`,
    }
  }
  if (path.startsWith('electron/')) return { unit: true, desktop: 'all', why: 'main-process code no area owns: the whole desktop suite' }
  return { unit: isTestedCode(path), browser: 'all', desktop: 'all', why: 'no area owns it: both acceptance suites in full' }
}

/** The unit tests' choice from what each changed file asked of them. */
function unitChoice(asks: (boolean | 'all' | undefined)[]): AffectedTests['unit'] {
  if (asks.includes('all')) return { kind: 'all' }
  return asks.some(Boolean) ? { kind: 'changed' } : { kind: 'none' }
}

/** A suite's choice from what each changed file asked of it. */
function suiteChoice(asks: ('all' | readonly Area[] | string)[], specs: readonly string[]): SuiteChoice {
  if (asks.length === 0) return { kind: 'none' }
  if (asks.includes('all')) return { kind: 'all' }
  const areas = new Set(asks.filter((ask): ask is readonly Area[] => Array.isArray(ask)).flat())
  const named = new Set(asks.filter((ask): ask is string => typeof ask === 'string'))
  const files = specs.filter((spec) => named.has(spec) || areas.has(areaOfSpec(spec) as Area))
  return files.length > 0 ? { kind: 'files', files } : { kind: 'none' }
}

/**
 * The tests these changed files can affect. `browserSpecs` and `desktopSpecs` are the spec files there are
 * now (paths from the repository's root, with '/'), so a deleted spec is never asked for. `deleted` are the
 * changed files that are gone (a renamed file's old name among them).
 */
export function affectedTests(
  changed: readonly string[],
  browserSpecs: readonly string[],
  desktopSpecs: readonly string[],
  deleted: readonly string[] = [],
): AffectedTests {
  const reaches = changed.map((path) => ({ path, reach: reachOf(path) }))
  const asks = (suite: 'browser' | 'desktop') =>
    reaches.flatMap(({ reach }) => (reach.everything ? ['all' as const] : reach[suite] === undefined ? [] : [reach[suite]!]))
  const unit = unitChoice(reaches.map(({ reach }) => (reach.everything ? 'all' : reach.unit)))
  const canBreakTheMap = changed.some(isAcceptanceSpec) || deleted.some((path) => areasOf(path) !== null)
  return {
    unit,
    browser: suiteChoice(asks('browser'), browserSpecs),
    desktop: suiteChoice(asks('desktop'), desktopSpecs),
    // Every unit test already includes it.
    mapTest: canBreakTheMap && unit.kind !== 'all',
    reasons: reaches.map(({ path, reach }) => `${path}: ${reach.why}`),
  }
}

/** The commands that run them, in order: the desktop build comes before the desktop suite. */
export function commandsFor(tests: AffectedTests, base: string): string[] {
  const commands: string[] = []
  if (tests.unit.kind === 'all') commands.push('npx vitest run')
  if (tests.unit.kind === 'changed') commands.push(`npx vitest run --changed ${base} --passWithNoTests`)
  if (tests.mapTest) commands.push(`npx vitest run ${MAP_TEST}`)
  const files = (choice: SuiteChoice) => (choice.kind === 'files' ? ` ${choice.files.join(' ')}` : '')
  if (tests.browser.kind !== 'none') commands.push(`npx playwright test${files(tests.browser)}`)
  if (tests.desktop.kind !== 'none') {
    commands.push('npx electron-vite build', `npx playwright test -c playwright.electron.config.ts${files(tests.desktop)}`)
  }
  return commands
}

const describeChoice = (choice: SuiteChoice | AffectedTests['unit']) => {
  if (choice.kind === 'none') return 'nothing'
  if (choice.kind === 'all') return 'everything'
  if (choice.kind === 'changed') return 'what imports the changed files'
  return choice.files.join(', ')
}

/** What the command prints before it runs anything: the changed files, why each counts, and what was chosen. */
export function describeAffectedTests(tests: AffectedTests, base: string): string {
  if (tests.reasons.length === 0) return `Nothing has changed since ${base}: no tests to run.`
  return [
    `Changed since ${base}:`,
    ...tests.reasons.map((reason) => `  ${reason}`),
    'Running:',
    `  unit tests: ${describeChoice(tests.unit)}`,
    ...(tests.mapTest ? [`  the map's own test (a spec file changed, or a file the map names went): ${MAP_TEST}`] : []),
    `  browser acceptance tests: ${describeChoice(tests.browser)}`,
    `  desktop acceptance tests: ${describeChoice(tests.desktop)}`,
  ].join('\n')
}

/** What the command needs from outside: git, the spec folders, a way to print, and a way to run a command. */
export interface AffectedTestsHost {
  /** Runs git with these arguments and answers its output. */
  git(args: string[]): string
  /** The file names in a folder of the repository. */
  filesIn(folder: string): string[]
  print(text: string): void
  /** Runs a command in a shell, showing its output, and answers its exit code (null when it couldn't run, or was killed). */
  run(command: string): number | null
}

const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

/**
 * The files changed since the branch left `base`: committed, staged, unstaged and new, with '/' between
 * folders as git writes them; and which of them are gone. A rename counts as the old name gone and the
 * new one added, so the old name's tests run too.
 */
export function changedSince(host: AffectedTestsHost, base: string): { from: string; files: string[]; deleted: string[] } {
  const from = host.git(['merge-base', 'HEAD', base]).trim()
  const diff = ['diff', '--name-only', '--no-renames']
  const files = [...lines(host.git([...diff, from])), ...lines(host.git(['ls-files', '--others', '--exclude-standard']))]
  const deleted = lines(host.git([...diff, '--diff-filter=D', from]))
  return { from, files: [...new Set(files)].sort(), deleted: deleted.sort() }
}

const specsIn = (host: AffectedTestsHost, folder: string) =>
  host
    .filesIn(folder)
    .filter((name) => name.endsWith('.spec.ts'))
    .map((name) => `${folder}/${name}`)
    .sort()

/** `npm run test:affected [-- <base>]` (origin/dev unless named): works out the tests, says why, and runs them, stopping at the first that fails. */
export function runAffectedTests(host: AffectedTestsHost, base = 'origin/dev'): number {
  const { from, files, deleted } = changedSince(host, base)
  const tests = affectedTests(files, specsIn(host, 'e2e'), specsIn(host, 'e2e-electron'), deleted)
  host.print(describeAffectedTests(tests, base))
  for (const command of commandsFor(tests, from)) {
    host.print(`> ${command}`)
    const code = host.run(command) ?? 1
    if (code !== 0) return code
  }
  return 0
}
