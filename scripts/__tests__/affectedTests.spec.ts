// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  AREAS,
  AREA_MAP,
  type AffectedTestsHost,
  MAP_TEST,
  affectedTests,
  areaOfSpec,
  changedSince,
  commandsFor,
  describeAffectedTests,
  runAffectedTests,
} from '../affectedTests'

const BROWSER = ['e2e/branches.delete.spec.ts', 'e2e/branches.spec.ts', 'e2e/history.spec.ts', 'e2e/merge.spec.ts']
const DESKTOP = ['e2e-electron/branches.spec.ts', 'e2e-electron/merge.spec.ts', 'e2e-electron/remote.spec.ts']

const choose = (...changed: string[]) => affectedTests(changed, BROWSER, DESKTOP)

describe('choosing the tests a change can affect', () => {
  it('runs nothing when nothing changed', () => {
    expect(choose()).toEqual({ unit: { kind: 'none' }, browser: { kind: 'none' }, desktop: { kind: 'none' }, mapTest: false, reasons: [] })
  })

  it('runs an area’s files in both suites, with what imports the file, for a change on screen', () => {
    const tests = choose('src/composables/mergeFlow.ts')
    expect(tests.unit).toEqual({ kind: 'changed' })
    expect(tests.browser).toEqual({ kind: 'files', files: ['e2e/merge.spec.ts'] })
    expect(tests.desktop).toEqual({ kind: 'files', files: ['e2e-electron/merge.spec.ts'] })
    expect(tests.reasons).toEqual(['src/composables/mergeFlow.ts: in merge'])
  })

  it('takes every file of an area, a part file included, and everything under a folder the map names', () => {
    expect(choose('src/components/DeleteBranchDialog.vue').browser).toEqual({
      kind: 'files',
      files: ['e2e/branches.delete.spec.ts', 'e2e/branches.spec.ts'],
    })
    expect(choose('src/components/merge/MergeResolver.vue').desktop).toEqual({
      kind: 'files',
      files: ['e2e-electron/branches.spec.ts', 'e2e-electron/merge.spec.ts'],
    })
  })

  it('runs a main-process file’s areas in the desktop suite only', () => {
    const tests = choose('electron/main/git/merge.ts')
    expect(tests.browser).toEqual({ kind: 'none' })
    expect(tests.desktop).toEqual({ kind: 'files', files: ['e2e-electron/merge.spec.ts'] })
    expect(tests.reasons[0]).toContain('desktop only')
  })

  it('joins what several files ask for', () => {
    const tests = choose('src/lib/mergeRibbon.ts', 'src/lib/remoteButtons.ts')
    expect(tests.desktop).toEqual({ kind: 'files', files: ['e2e-electron/merge.spec.ts', 'e2e-electron/remote.spec.ts'] })
  })

  it('runs an area that has no file in a suite as nothing there', () => {
    expect(choose('src/lib/remoteButtons.ts').browser).toEqual({ kind: 'none' })
  })

  it('runs the whole of both acceptance suites for app code no area owns: App.vue, the composable, the styles', () => {
    for (const path of ['src/App.vue', 'src/composables/useGitManager.ts', 'src/style.css', 'src/types/git.ts']) {
      const tests = choose(path)
      expect(tests.browser, path).toEqual({ kind: 'all' })
      expect(tests.desktop, path).toEqual({ kind: 'all' })
      expect(tests.reasons[0], path).toContain('no area owns it')
    }
    expect(choose('src/App.vue', 'src/lib/mergeRibbon.ts').browser).toEqual({ kind: 'all' })
  })

  it('runs the whole desktop suite, and no browser test, for main-process code no area owns', () => {
    const tests = choose('electron/main/ipc.ts')
    expect(tests.browser).toEqual({ kind: 'none' })
    expect(tests.desktop).toEqual({ kind: 'all' })
    expect(tests.unit).toEqual({ kind: 'changed' })
  })

  it('runs every test of every suite for a config or the packages', () => {
    for (const path of ['package.json', 'package-lock.json', 'vite.config.ts', 'vitest.config.ts', 'config/contentSecurityPolicy.ts', 'tsconfig.app.json']) {
      expect(choose(path), path).toMatchObject({ unit: { kind: 'all' }, browser: { kind: 'all' }, desktop: { kind: 'all' } })
    }
  })

  it('runs a changed spec file on its own', () => {
    expect(choose('e2e/history.spec.ts')).toMatchObject({ unit: { kind: 'none' }, browser: { kind: 'files', files: ['e2e/history.spec.ts'] } })
    expect(choose('e2e-electron/remote.spec.ts').desktop).toEqual({ kind: 'files', files: ['e2e-electron/remote.spec.ts'] })
  })

  it('never asks for a spec file that is gone', () => {
    expect(choose('e2e/deleted.spec.ts').browser).toEqual({ kind: 'none' })
  })

  // It reads the spec folders and checks the mapped paths exist: nothing it imports changed, so Vitest wouldn't find it.
  it('runs the map’s own test when a spec file changes, or a file the map names is gone', () => {
    expect(choose('e2e/history.spec.ts').mapTest).toBe(true)
    expect(choose('e2e-electron/stash.spec.ts').mapTest).toBe(true)
    expect(affectedTests(['src/lib/clone.ts'], BROWSER, DESKTOP, ['src/lib/clone.ts']).mapTest).toBe(true)
    expect(affectedTests(['src/components/merge/MergeResolver.vue'], BROWSER, DESKTOP, ['src/components/merge/MergeResolver.vue']).mapTest).toBe(true)
  })

  it('leaves the map’s own test to Vitest for a file the map names that is still there, a file it doesn’t name, or every unit test', () => {
    expect(choose('src/lib/clone.ts').mapTest).toBe(false)
    expect(affectedTests(['src/App.vue'], BROWSER, DESKTOP, ['src/App.vue']).mapTest).toBe(false)
    expect(choose('e2e/history.spec.ts', 'package.json').mapTest).toBe(false)
    expect(choose('e2e/support/pageChecks.ts').mapTest).toBe(false)
  })

  it('runs the whole of each suite whose shared helpers changed', () => {
    expect(choose('e2e/support/pageChecks.ts')).toMatchObject({ unit: { kind: 'none' }, browser: { kind: 'all' }, desktop: { kind: 'all' } })
    expect(choose('e2e-electron/support/desktopApp.ts')).toMatchObject({ browser: { kind: 'none' }, desktop: { kind: 'all' } })
    expect(choose('e2e/warm-up.setup.ts')).toMatchObject({ browser: { kind: 'all' }, desktop: { kind: 'none' } })
    expect(choose('electron/main/git/__tests__/fixtures.ts')).toMatchObject({ unit: { kind: 'changed' }, browser: { kind: 'none' }, desktop: { kind: 'all' } })
  })

  it('runs the unit tests of a desktop-suite helper that has some, beside the whole desktop suite', () => {
    expect(choose('e2e-electron/support/machineLock.ts')).toMatchObject({ unit: { kind: 'changed' }, browser: { kind: 'none' }, desktop: { kind: 'all' } })
  })

  it('runs only unit tests for a desktop-suite helper’s own unit test, which no acceptance test imports', () => {
    expect(choose('e2e-electron/support/__tests__/machineLock.spec.ts')).toMatchObject({
      unit: { kind: 'changed' },
      browser: { kind: 'none' },
      desktop: { kind: 'none' },
    })
  })

  // startApp.spec reads electron-builder.yml and ico.spec the committed icon: read, not imported, so
  // `vitest --changed` can't find them from the import graph.
  it('runs every unit test for a file some unit test reads rather than imports', () => {
    for (const path of ['electron-builder.yml', 'build/icon.ico']) {
      expect(choose(path), path).toMatchObject({ unit: { kind: 'all' }, browser: { kind: 'none' }, desktop: { kind: 'all' } })
    }
  })

  it('runs only the suite an entry or a data source belongs to', () => {
    expect(choose('src/main.ts')).toMatchObject({ browser: { kind: 'all' }, desktop: { kind: 'none' } })
    expect(choose('src/data/sampleRepositories.ts')).toMatchObject({ browser: { kind: 'all' }, desktop: { kind: 'none' } })
    expect(choose('src/desktop.ts')).toMatchObject({ browser: { kind: 'none' }, desktop: { kind: 'all' } })
  })

  it('runs only unit tests for a unit test, a script or test helpers', () => {
    for (const path of ['src/lib/__tests__/merge.spec.ts', 'electron/main/git/__tests__/realGit.ts', 'scripts/nextVersion.ts']) {
      expect(choose(path), path).toMatchObject({ unit: { kind: 'changed' }, browser: { kind: 'none' }, desktop: { kind: 'none' } })
    }
  })

  it('runs nothing for what no test can see: documents and workflows', () => {
    for (const path of ['README.md', 'docs/ARCHITECTURE.md', '.github/workflows/unit-tests.yml']) {
      expect(choose(path), path).toMatchObject({ unit: { kind: 'none' }, browser: { kind: 'none' }, desktop: { kind: 'none' } })
      expect(choose(path).reasons[0], path).toContain('no test can see it')
    }
  })

  it('runs the whole of both acceptance suites for a file nothing above knows', () => {
    expect(choose('LICENSE')).toMatchObject({ unit: { kind: 'none' }, browser: { kind: 'all' }, desktop: { kind: 'all' } })
  })

  it('knows a spec file’s area by its name up to the first dot', () => {
    expect(areaOfSpec('e2e/branches.delete.spec.ts')).toBe('branches')
    expect(areaOfSpec('merge.spec.ts')).toBe('merge')
  })
})

describe('the map against the repository as it is', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const specs = (folder: string) => readdirSync(`${root}${folder}`).filter((name) => name.endsWith('.spec.ts'))

  // Each line: a spec that drives the file directly (its rows, its marks or its keys), so the file's areas must include it.
  it('gives a file every area whose specs drive it', () => {
    const drivenBy: Record<string, string[]> = {
      // The Uncommitted changes row, and the arrow keys from it to the commits.
      'src/components/CommitHistory.vue': ['uncommitted'],
      // The uncommitted files' marks; the keys through a commit's files (e2e-electron/app.spec).
      'src/components/diff/ChangedFileList.vue': ['uncommitted', 'app'],
      // ChangedFileList's keys: through thousands of rows (e2e/diff.spec), a commit's files (app.spec), the history (uncommitted.spec).
      'src/composables/useListKeys.ts': ['diff', 'app', 'uncommitted'],
      'src/lib/listKeys.ts': ['diff', 'app', 'uncommitted'],
      // App.vue's other questions: Replace your saved merge, Discard this merge (merge.spec), Load more than N commits (e2e-electron/history.spec).
      'src/components/ConfirmDialog.vue': ['merge', 'history'],
      // The header's repository name (header-repo), checked by repositories.spec in both suites and e2e-electron/app.spec.
      'src/components/AppHeader.vue': ['repositories', 'app'],
      // What a switch, a pull, a merge or a stash would overwrite, in each one's words.
      'src/lib/overwrite.ts': ['branches', 'remote', 'merge', 'uncommitted'],
      // An operation unfinished in a terminal stops a discard, a commit, a stash and a merge.
      'src/lib/unfinished.ts': ['uncommitted', 'merge'],
      'electron/main/git/filesInTheWay.ts': ['uncommitted'],
    }
    for (const [file, areas] of Object.entries(drivenBy)) expect(AREA_MAP[file], file).toEqual(expect.arrayContaining(areas))
  })

  it('names only source files and folders that are there', () => {
    for (const path of Object.keys(AREA_MAP)) expect(existsSync(`${root}${path}`), path).toBe(true)
  })

  it('has every spec file in an area, and every area in both suites', () => {
    for (const folder of ['e2e', 'e2e-electron']) {
      const areas = specs(folder).map(areaOfSpec)
      for (const area of areas) expect(AREAS, `${folder}/${area}`).toContain(area)
      expect([...new Set(areas)].sort(), folder).toEqual([...AREAS])
    }
  })
})

describe('the commands it runs', () => {
  it('runs Vitest on what changed since the base, then each suite on its files, building the desktop app first', () => {
    const tests = choose('src/lib/mergeRibbon.ts')
    expect(commandsFor(tests, 'abc123')).toEqual([
      'npx vitest run --changed abc123 --passWithNoTests',
      'npx playwright test e2e/merge.spec.ts',
      'npx electron-vite build',
      'npx playwright test -c playwright.electron.config.ts e2e-electron/merge.spec.ts',
    ])
  })

  it('runs whole suites without naming files, and every unit test for a config', () => {
    expect(commandsFor(choose('package.json'), 'abc123')).toEqual([
      'npx vitest run',
      'npx playwright test',
      'npx electron-vite build',
      'npx playwright test -c playwright.electron.config.ts',
    ])
  })

  it('runs nothing for nothing', () => {
    expect(commandsFor(choose('README.md'), 'abc123')).toEqual([])
  })

  it('runs the map’s own test by name, after what Vitest finds by itself', () => {
    const tests = affectedTests(['src/lib/clone.ts', 'e2e/branches.spec.ts'], BROWSER, DESKTOP, ['src/lib/clone.ts'])
    expect(commandsFor(tests, 'abc123').slice(0, 2)).toEqual(['npx vitest run --changed abc123 --passWithNoTests', `npx vitest run ${MAP_TEST}`])
    expect(commandsFor(choose('e2e/branches.spec.ts'), 'abc123')).toEqual([`npx vitest run ${MAP_TEST}`, 'npx playwright test e2e/branches.spec.ts'])
  })
})

describe('what it prints first', () => {
  it('says each changed file and why, then what each suite runs', () => {
    const text = describeAffectedTests(choose('src/lib/mergeRibbon.ts', 'src/App.vue', 'README.md'), 'origin/dev')
    expect(text.split('\n')).toEqual([
      'Changed since origin/dev:',
      '  src/lib/mergeRibbon.ts: in merge',
      '  src/App.vue: no area owns it: both acceptance suites in full',
      '  README.md: no test can see it',
      'Running:',
      '  unit tests: what imports the changed files',
      '  browser acceptance tests: everything',
      '  desktop acceptance tests: everything',
    ])
  })

  it('names the files of a suite it runs in part, and says when a suite runs nothing', () => {
    const text = describeAffectedTests(choose('electron/main/git/merge.ts', 'package.json'), 'dev')
    expect(text).toContain('  unit tests: everything')
    expect(describeAffectedTests(choose('electron/main/git/merge.ts'), 'dev')).toContain(
      '  browser acceptance tests: nothing\n  desktop acceptance tests: e2e-electron/merge.spec.ts',
    )
  })

  it('says when it runs the map’s own test, and only then', () => {
    expect(describeAffectedTests(choose('e2e/branches.spec.ts'), 'dev').split('\n')).toContain(
      `  the map's own test (a spec file changed, or a file the map names went): ${MAP_TEST}`,
    )
    expect(describeAffectedTests(choose('src/lib/mergeRibbon.ts'), 'dev')).not.toContain(MAP_TEST)
  })

  it('says when nothing has changed', () => {
    expect(describeAffectedTests(choose(), 'origin/dev')).toBe('Nothing has changed since origin/dev: no tests to run.')
  })
})

/** A host whose git knows these changes, whose folders hold these specs, and whose commands exit with these codes in turn. */
function fakeHost(changes: { committed: string; untracked: string; deleted?: string }, ...codes: (number | null)[]) {
  const printed: string[] = []
  const ran: string[] = []
  const host: AffectedTestsHost = {
    git: vi.fn((args: string[]) => {
      if (args[0] === 'merge-base') return 'abc123\n'
      if (args.includes('--diff-filter=D')) return changes.deleted ?? ''
      if (args[0] === 'diff') return changes.committed
      return changes.untracked
    }),
    filesIn: (folder) => (folder === 'e2e' ? ['merge.spec.ts', 'support', 'warm-up.setup.ts'] : ['merge.spec.ts', 'remote.spec.ts']),
    print: (text) => printed.push(text),
    run: (command) => {
      ran.push(command)
      return codes.length > 0 ? codes.shift()! : 0
    },
  }
  return { host, printed, ran }
}

describe('running it', () => {
  it('finds what changed since the branch left the base: committed, staged, unstaged and new, once each, and what is gone', () => {
    const { host } = fakeHost({ committed: 'src/b.ts\nsrc/a.ts\nsrc/old.ts\n', untracked: 'src/new.ts\nsrc/a.ts\n\n', deleted: 'src/old.ts\n' })
    expect(changedSince(host, 'origin/dev')).toEqual({
      from: 'abc123',
      files: ['src/a.ts', 'src/b.ts', 'src/new.ts', 'src/old.ts'],
      deleted: ['src/old.ts'],
    })
    expect(host.git).toHaveBeenCalledWith(['merge-base', 'HEAD', 'origin/dev'])
    // Without renames, a renamed file is its old name gone and its new one added: the old name's tests run too.
    expect(host.git).toHaveBeenCalledWith(['diff', '--name-only', '--no-renames', 'abc123'])
    expect(host.git).toHaveBeenCalledWith(['diff', '--name-only', '--no-renames', '--diff-filter=D', 'abc123'])
    expect(host.git).toHaveBeenCalledWith(['ls-files', '--others', '--exclude-standard'])
  })

  it('runs the map’s own test for a file the map names that is gone', () => {
    const { host, ran } = fakeHost({ committed: 'src/lib/clone.ts\n', untracked: '', deleted: 'src/lib/clone.ts\n' })
    expect(runAffectedTests(host)).toBe(0)
    expect(ran).toContain(`npx vitest run ${MAP_TEST}`)
  })

  it('prints its choice, then runs each command, from the merge base of origin/dev unless told another', () => {
    const { host, printed, ran } = fakeHost({ committed: 'src/lib/mergeRibbon.ts\n', untracked: '' })
    expect(runAffectedTests(host)).toBe(0)
    expect(host.git).toHaveBeenCalledWith(['merge-base', 'HEAD', 'origin/dev'])
    expect(printed[0]).toContain('Changed since origin/dev:')
    expect(ran).toEqual([
      'npx vitest run --changed abc123 --passWithNoTests',
      'npx playwright test e2e/merge.spec.ts',
      'npx electron-vite build',
      'npx playwright test -c playwright.electron.config.ts e2e-electron/merge.spec.ts',
    ])
    expect(printed.slice(1)).toEqual(ran.map((command) => `> ${command}`))
  })

  it('stops at the first command that fails, and exits with its code', () => {
    const { host, ran } = fakeHost({ committed: 'src/lib/mergeRibbon.ts\n', untracked: '' }, 0, 3)
    expect(runAffectedTests(host, 'main')).toBe(3)
    expect(ran).toHaveLength(2)
  })

  it('counts a command that couldn’t run as failed', () => {
    const { host, ran } = fakeHost({ committed: 'src/lib/mergeRibbon.ts\n', untracked: '' }, null)
    expect(runAffectedTests(host)).toBe(1)
    expect(ran).toHaveLength(1)
  })
})
