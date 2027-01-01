import { afterAll, beforeAll, expect, onTestFinished, vi } from 'vitest'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ContractGroup, ContractSubjects, InTheWay } from '../../../../src/services/__tests__/gitDataSourceContract'
import type { AddedRepository, ChooseFile, ChooseFolder, RepositoryCatalog, StoredRepository } from '../../library/RepositoryLibrary'
import { RepositoryLibrary } from '../../library/RepositoryLibrary'
import { gitParts } from '../gitParts'
import type { ChooseHost, GitFolder } from '../host/GitHost'
import { madeUpHost } from './madeUpHost'
import { type TrashItem, thisComputer } from '../host/thisComputer'
import { GitCliDataSource } from '../GitCliDataSource'
import {
  type Fixtures,
  commitInFixture,
  createFixtures,
  createMergeRepository,
  moveFoldersInFixture,
  createRepositoryWithRemote,
  createScratchRepository,
  addMovedSubmoduleInFixture,
  createStagingRepository,
  gitInFixture,
  originOf,
  recycleBin,
  removeFixtures,
  renameInFixture,
} from './fixtures'

// What the GitCliDataSource specs share: the fixture repositories, sources over them, and the subjects of
// the GitDataSource contract. The specs are split by area (GitCliDataSource.<area>.spec.ts) so that they run
// side by side; each file calls useRealGit() once, and gets fixtures of its own.

export let fixtures: Fixtures
/** A repository whose last two commits are a pure rename and a rename with an edit. */
export let renamed: string

const NOTES = Array.from({ length: 10 }, (_, i) => `note ${i + 1}`)

/** Builds this file's fixtures before its tests, and removes them after. */
export function useRealGit(): void {
  // Every call starts a git process; on Windows that adds up across the contract's loops.
  vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 })

  beforeAll(async () => {
    fixtures = await createFixtures()
    // The app runs git with the user's own config; tests use an empty one so the developer's
    // settings (hooks, aliases, checkout defaults) can't change what they see.
    vi.stubEnv('GIT_CONFIG_GLOBAL', join(fixtures.root, 'empty.gitconfig'))
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1')
    // Likewise the shell's ssh settings: GIT_SSH_COMMAND would win over a test's stand-in core.sshCommand,
    // and a Linux desktop's own SSH_ASKPASS(_REQUIRE) would reach the stand-in ssh as if the app had set it.
    vi.stubEnv('GIT_SSH_COMMAND', undefined)
    vi.stubEnv('SSH_ASKPASS', undefined)
    vi.stubEnv('SSH_ASKPASS_REQUIRE', undefined)
    renamed = await createScratchRepository(fixtures, 'renamed')
    await commitInFixture(fixtures, renamed, 'GUIDE.md', '# Guide\n\nHow to use it.\n', 'Write the guide')
    await commitInFixture(fixtures, renamed, 'notes.txt', NOTES.join('\n') + '\n', 'Take notes')
    await renameInFixture(fixtures, renamed, 'GUIDE.md', 'docs/guide.md', 'Move the guide into docs')
    const edited = NOTES.map((line, i) => (i === 4 ? 'note five, edited' : line))
    await renameInFixture(fixtures, renamed, 'notes.txt', 'docs/notes.md', 'Rename and edit the notes', edited.join('\n') + '\n')
  })

  afterAll(async () => {
    vi.unstubAllEnvs()
    if (fixtures) await removeFixtures(fixtures)
  })
}

let checkoutRepositories = 0

/** A fresh repository with a remote (see createRepositoryWithRemote), for a test that changes it. */
export async function checkoutRepository(): Promise<{ source: GitCliDataSource; folder: string; name: string }> {
  const name = `checkout-${++checkoutRepositories}`
  const folder = await createRepositoryWithRemote(fixtures, name)
  return { source: sourceFor({ id: 'repo', path: folder }), folder, name }
}

/**
 * Gives a repository a post-checkout hook that runs `lines` and then fails. Git's switch then exits with
 * the hook's status, although the switch was made.
 */
export async function failingPostCheckoutHook(folder: string, ...lines: string[]): Promise<void> {
  const hooks = join(folder, '.git', 'hooks')
  await mkdir(hooks, { recursive: true })
  await writeFile(join(hooks, 'post-checkout'), ['#!/bin/sh', ...lines, 'exit 1', ''].join('\n'), { mode: 0o755 })
}

/** The repository list in memory, behaving like RepositoryStore (which has its own tests). */
export function memoryCatalog(initial: StoredRepository[]): RepositoryCatalog {
  let repositories = [...initial]
  let ids = initial.length
  const addNow = (path: string): AddedRepository => {
    const existing = repositories.find((repo) => repo.path.toLowerCase() === path.toLowerCase())
    if (existing) return { repository: existing, added: false }
    const repository = { id: `added-${ids++}`, path }
    repositories = [...repositories, repository]
    return { repository, added: true }
  }
  return {
    list: async () => repositories,
    add: async (path) => addNow(path),
    addAll: async (paths) => paths.map(addNow),
    remove: async (removed) => {
      repositories = repositories.filter((repo) => !removed.includes(repo.id))
    },
  }
}

/** A source over these repositories; `chosenFolder` is what the folder picker answers (null = cancelled). */
export function sourceFor(...repositories: StoredRepository[]): GitCliDataSource {
  return choosing(null, ...repositories)
}

export function choosing(chosenFolder: string | null, ...repositories: StoredRepository[]): GitCliDataSource {
  return gitCliSource(repositories, { chooseFolder: async () => chosenFolder })
}

/** What a real-git source is built with, beyond its repositories; a test gives only what it looks at. */
export interface SourceOptions {
  chooseFolder?: ChooseFolder
  chooseFile?: ChooseFile
  /** The most a diff may be (`gitParts`' maxDiffBytes). */
  maxDiffBytes?: number
}

/** A real-git source over these repositories, as the app builds one, with the fixtures' Recycle Bin. */
export function gitCliSource(repositories: StoredRepository[], options: SourceOptions = {}): GitCliDataSource {
  const { chooseFolder = async () => null, chooseFile, maxDiffBytes } = options
  const { place, chooseHost } = placement()
  const answeringPlaced = <Asked extends unknown[]>(ask: (...asked: Asked) => Promise<string | null>) =>
    async (...asked: Asked) => {
      const answer = await ask(...asked)
      return answer === null ? null : place(answer)
    }
  const placed = repositories.map((repo) => ({ ...repo, path: place(repo.path) }))
  const pickers = { chooseFolder: answeringPlaced(chooseFolder), chooseFile: chooseFile && answeringPlaced(chooseFile) }
  return new GitCliDataSource(new RepositoryLibrary(memoryCatalog(placed), pickers, chooseHost), gitParts({ maxDiffBytes }))
}

/** Where the sources a file builds find its folders: the path the app is given for each real one, and its host. */
interface Placement {
  place(realPath: string): string
  chooseHost: ChooseHost
}

let placing: (() => Placement) | null = null

/** The path the sources of this file are given for a real folder: another host's, when useMadeUpHost put it there. */
export function placed(realPath: string): string {
  return placement().place(realPath)
}

/** A real folder as git code is handed it: on the host it is on, by the path the app knows it by. */
export function folderAt(realPath: string): GitFolder {
  const path = placed(realPath)
  return { host: placement().chooseHost(path), path }
}

function placement(): Placement {
  if (placing) return placing()
  const host = thisComputer({ trashItem })
  return { place: (path) => path, chooseHost: () => host }
}

/**
 * Makes the sources this file builds serve the folders `elsewhere` picks from a made-up second host (`madeUpHost.ts`),
 * and the rest from this computer, as one app would serve WSL's repositories beside Windows' own. Call once, after
 * useRealGit().
 */
export function useMadeUpHost(elsewhere: (realPath: string) => boolean): void {
  beforeAll(() => {
    const local = thisComputer({ trashItem })
    const other = madeUpHost(fixtures.root, trashItem)
    const appRootOf = other.appPathOf(fixtures.root)
    placing = () => ({
      place: (path) => (elsewhere(path) ? other.appPathOf(path) : path),
      chooseHost: (path) => (path === appRootOf || path.startsWith(`${appRootOf}${sep}`) ? other : local),
    })
  })
  afterAll(() => {
    placing = null
  })
}

/** A folder of this computer's, as git code is handed one; `trash` is its Recycle Bin (the fixtures' unless given). */
export function onThisComputer(path: string, trash: TrashItem = trashItem): GitFolder {
  return { host: thisComputer({ trashItem: trash }), path }
}

/** The Recycle Bin of a source whose test doesn't look in it. */
export const trashItem = (path: string) => recycleBin(fixtures.root).trashItem(path)

/** A working-tree file of a listed repository, as one side of a comparison. */
export const working = (repoId: string, path: string) => ({ kind: 'repository' as const, repoId, branch: null, path })

export const allFixtures = (): StoredRepository[] => [
  { id: 'sample', path: fixtures.sample },
  { id: 'empty', path: fixtures.empty },
  { id: 'detached', path: fixtures.detached },
  { id: 'renamed', path: renamed },
]

let mergeRepositories = 0
let stagingRepositories = 0

/** Gives a repository a new, bare origin beside it and pushes its main there, tracking it: origin/main has main's last commit. */
async function pushToNewOrigin(folder: string): Promise<string> {
  const origin = `${folder}-origin.git`
  await gitInFixture(fixtures, fixtures.root, 'init', '--quiet', '--bare', origin)
  await gitInFixture(fixtures, folder, 'remote', 'add', 'origin', origin)
  await gitInFixture(fixtures, folder, 'push', '--quiet', '--set-upstream', 'origin', 'main')
  return 'origin/main'
}

/**
 * Points git's global config at a fresh, empty file of this test's own until it finishes: what the test saves
 * there (a name and email for committing) reaches no other test.
 */
export async function useOwnGlobalConfig(): Promise<string> {
  const own = join(fixtures.root, `global-${++ownGlobalConfigs}.gitconfig`)
  await writeFile(own, '')
  const previous = process.env['GIT_CONFIG_GLOBAL']
  process.env['GIT_CONFIG_GLOBAL'] = own
  onTestFinished(() => {
    process.env['GIT_CONFIG_GLOBAL'] = previous
  })
  return own
}

let ownGlobalConfigs = 0

/** What the GitDataSource contract is run on: the fixture repositories, and fresh ones for the rules that change them. */
export const realGitSubjects: ContractSubjects = {
  repositories: async () => ({
    source: sourceFor(...allFixtures()),
    comparePaths: { left: 'config/left.yml', right: 'config/right.yml' },
    // main has one commit origin/main lacks, which edits the README.
    compareBranches: { left: 'main', right: 'origin/main', path: 'README.md' },
  }),
  checkout: async () => {
    const { source } = await checkoutRepository()
    return { source, repoId: 'repo', otherLocal: 'feature/local', remoteOnly: 'origin/feature/remote', remoteDefault: 'origin/main' }
  },
  clone: async () => {
    const { parent, url } = await cloneSetup()
    await mkdir(join(parent, 'taken'))
    await writeFile(join(parent, 'taken', 'notes.txt'), 'mine\n')
    return { source: choosing(parent), url, takenName: 'taken' }
  },
  folderSearch: async () => {
    const folder = join(fixtures.root, `folder-to-search-${++foldersToSearch}`)
    await mkdir(join(folder, 'further', 'down'), { recursive: true })
    const inFolder = (name: string) => createScratchRepository(fixtures, join(basename(folder), name))
    const api = await inFolder('api')
    const tools = await inFolder('tools')
    await inFolder(join('further', 'down', 'buried'))
    await gitInFixture(fixtures, tools, 'worktree', 'add', '--quiet', '-b', 'hotfix', join(folder, 'tools-hotfix'))
    return { source: choosing(folder, { id: 'api', path: api }) }
  },
  worktrees: async () => {
    const name = `with-worktrees-${++repositoriesWithWorktrees}`
    const folder = await createScratchRepository(fixtures, name)
    const at = (worktree: string) => join(fixtures.root, `${name}-folders`, worktree)
    const addOutside = async (worktree: string) => {
      await gitInFixture(fixtures, folder, 'worktree', 'add', '--quiet', '-b', `on-${worktree}`, at(worktree))
    }
    await addOutside('there')
    await addOutside('gone')
    await rm(at('gone'), { recursive: true, maxRetries: 5 })
    await writeFile(join(folder, 'README.md'), 'edited\n')
    return {
      source: sourceFor({ id: 'other', path: fixtures.sample }, { id: 'repo', path: folder }),
      repoId: 'repo',
      worktree: { name: 'there', branch: 'on-there' },
      missing: { name: 'gone', branch: 'on-gone' },
      addOutside,
      removeOutside: async (worktree) => {
        await gitInFixture(fixtures, folder, 'worktree', 'remove', at(worktree))
      },
    }
  },
  fetchAll: async () => {
    const { folder: working, name } = await checkoutRepository()
    const { folder: failing, name: failingName } = await checkoutRepository()
    const withoutRemote = await createScratchRepository(fixtures, `${name}-without-remote`)
    const worktree = `${name}-worktree`
    await gitInFixture(fixtures, working, 'worktree', 'add', '--quiet', '-b', 'beside', join(fixtures.root, worktree))
    await gitInFixture(fixtures, failing, 'remote', 'set-url', 'origin', join(fixtures.root, 'no-such-origin.git'))
    const repositories = { working, failing, withoutRemote }
    return {
      source: sourceFor(...Object.entries(repositories).map(([id, path]) => ({ id, path }))),
      working: 'working',
      worktree,
      remoteBranch: 'origin/feature/remote',
      failing: 'failing',
      mend: async () => {
        await gitInFixture(fixtures, failing, 'remote', 'set-url', 'origin', originOf(fixtures, failingName))
      },
      withoutRemote: 'withoutRemote',
      hold: () => holdFetching(working),
    }
  },
  merge: async () => {
    const folder = await createMergeRepository(fixtures, `merge-contract-${++mergeRepositories}`)
    return {
      source: sourceFor({ id: 'repo', path: folder }),
      repoId: 'repo',
      conflicting: 'feature/login',
      clean: 'feature/apart',
      upToDate: 'feature/old',
      fastForward: async () => 'feature/ahead',
      movedFolders: async () => {
        await moveFoldersInFixture(fixtures, folder)
        return {
          branch: 'feature/money',
          places: [
            { path: 'utils/money.ts', goesTo: 'lib/money.ts' },
            { path: 'tools/tax.ts', goesTo: null },
          ],
        }
      },
      deleteUpstreamOf: async (branch) => {
        await gitInFixture(fixtures, folder, 'branch', '--quiet', 'soon-deleted')
        await gitInFixture(fixtures, folder, 'branch', '--quiet', '--set-upstream-to=soon-deleted', branch)
        await gitInFixture(fixtures, folder, 'branch', '--quiet', '-D', 'soon-deleted')
      },
    }
  },
  staging: async ({ identity, submodule, movedAndReplaced }) => {
    // Without an identity, the contract saves one in the global config.
    if (!identity) await useOwnGlobalConfig()
    const folder = await createStagingRepository(fixtures, `staging-contract-${++stagingRepositories}`, { identity })
    await changeInRuns(folder)
    if (submodule) await addMovedSubmoduleInFixture(fixtures, folder)
    if (movedAndReplaced) await moveAndReplace(folder)
    return { source: sourceFor({ id: 'repo', path: folder }), repoId: 'repo', branch: 'main', pushed: () => pushToNewOrigin(folder) }
  },
  inTheWay: async (what) => {
    const folder = await repositoryWithChangesInTheWay(what)
    return { source: sourceFor({ id: 'repo', path: folder }), repoId: 'repo', branch: 'main', other: 'other', file: 'shared.txt', newFile: 'new.txt' }
  },
}

/**
 * Makes git's side of the remote wait while a file exists, and answers the function that removes it: a fetch of the
 * folder takes until then.
 */
export async function holdFetching(folder: string, remote = 'origin'): Promise<() => Promise<void>> {
  const held = `${folder}-held`.replaceAll('\\', '/')
  const uploadPack = `${folder}-upload-pack.sh`.replaceAll('\\', '/')
  await writeFile(held, '')
  await writeFile(uploadPack, `#!/bin/sh\nwhile [ -e '${held}' ]; do sleep 0.1; done\nexec git-upload-pack "$@"\n`)
  await gitInFixture(fixtures, folder, 'config', `remote.${remote}.uploadpack`, `sh '${uploadPack}'`)
  return () => rm(held, { force: true })
}

let blockedRepositories = 0

/**
 * A repository on main with an uncommitted shared.txt; origin/main, which main tracks, and the branch other are both
 * one commit further on, where shared.txt's first line is changed (or where the file is added, when it is untracked here),
 * and new.txt added when there is one here too.
 */
async function repositoryWithChangesInTheWay(what: InTheWay): Promise<string> {
  const folder = await createScratchRepository(fixtures, `in-the-way-${++blockedRepositories}`)
  const write = (...lines: string[]) => writeFile(join(folder, 'shared.txt'), lines.map((line) => `${line}\n`).join(''))
  const writeNew = async (text: string) => {
    if (what === 'editAndUntrackedFile') await writeFile(join(folder, 'new.txt'), text)
  }
  const commit = (message: string) =>
    gitInFixture(fixtures, folder, 'add', '.').then(() => gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', message))
  if (what !== 'untrackedFile') {
    await write('1', '2', '3', '4', '5')
    await commit('Share a file')
  }
  const behind = (await gitInFixture(fixtures, folder, 'rev-parse', 'HEAD')).trim()
  await write('theirs', '2', '3', '4', '5')
  await writeNew('theirs\n')
  await commit('Change the shared file')
  await gitInFixture(fixtures, folder, 'branch', 'other')
  await pushToNewOrigin(folder)
  await gitInFixture(fixtures, folder, 'reset', '--quiet', '--hard', behind)
  if (what === 'edit' || what === 'editAndUntrackedFile') await write('1', '2', '3', '4', 'mine')
  else await write('mine', '2', '3', '4', '5')
  await writeNew('mine\n')
  return folder
}

/** home.txt, committed, then moved to moved.txt (staged), with a new home.txt in its place. */
async function moveAndReplace(folder: string): Promise<void> {
  await writeFile(join(folder, 'home.txt'), 'first here\n')
  await gitInFixture(fixtures, folder, 'add', 'home.txt')
  await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Add home', '--', 'home.txt')
  await gitInFixture(fixtures, folder, 'mv', 'home.txt', 'moved.txt')
  await writeFile(join(folder, 'home.txt'), 'new here\n')
}

/**
 * What the staging subject has beyond createStagingRepository's changes (which the desktop suite counts): runs.txt,
 * committed, then changed in three runs not staged, the first two in one hunk (lines 3 and 5) and the third in
 * another (line 18).
 */
async function changeInRuns(folder: string): Promise<void> {
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`)
  const text = (of: string[]) => of.map((line) => `${line}\n`).join('')
  await writeFile(join(folder, 'runs.txt'), text(lines))
  // Only runs.txt: what else is staged stays so.
  await gitInFixture(fixtures, folder, 'add', 'runs.txt')
  await gitInFixture(fixtures, folder, 'commit', '--quiet', '-m', 'Number the lines', '--', 'runs.txt')
  const changed = lines.flatMap((line, i) => (i === 2 ? ['line three'] : i === 4 ? ['line five', 'and a half'] : i === 17 ? [] : [line]))
  await writeFile(join(folder, 'runs.txt'), text(changed))
}

/**
 * The contract's groups that GitCliDataSource.contract.spec.ts runs on real git. Every other group runs in
 * GitCliDataSource.contractChanges.spec.ts, so a group added to the contract runs on real git without
 * being named anywhere.
 */
export const READING_CONTRACT_GROUPS: readonly ContractGroup[] = [
  'readingLibrary',
  'readingHistory',
  'readingBranches',
  'readingWorkingTree',
  'readingCompare',
  'clone',
  'findingRepositories',
  'checkout',
  'creatingBranch',
]

/**
 * The groups any host must pass. Finding the repositories in a folder is the library's own, done with this computer's
 * file functions (a WSL folder is reachable through its share; a made-up host's folders are nowhere on this computer).
 */
export const ON_EVERY_HOST = (group: ContractGroup): boolean => group !== 'findingRepositories'

let cloneSetups = 0

let foldersToSearch = 0

let repositoriesWithWorktrees = 0

/** A bare origin to clone over file:// (the smart transport, so git reports progress) and an empty folder to clone into. */
export async function cloneSetup(): Promise<{ parent: string; url: string }> {
  const name = `clone-source-${++cloneSetups}`
  await createRepositoryWithRemote(fixtures, name)
  const parent = join(fixtures.root, `clone-into-${cloneSetups}`)
  await mkdir(parent)
  return { parent, url: pathToFileURL(originOf(fixtures, name)).href }
}

let hangingClones = 0

export interface HangingClone {
  clone: Promise<unknown>
  parent: string
  /** The stand-in ssh's latest heartbeat: it changes for as long as the ssh runs. */
  beat: () => Promise<string>
}

/**
 * A stand-in ssh that beats while its keep-running file exists. One that `endsWithItsInput` also ends
 * once git's end of its input has closed, as a real ssh does when git is gone: it reads that input in
 * a background reader (given the input as fd 3, since sh hands a background job /dev/null) and beats
 * only while the reader lives, so it ends whichever of its parts a stop missed.
 */
function hangingSshScript(keepRunning: string, heartbeat: string, endsWithItsInput: boolean): string {
  const beat = `i=$((i+1)); echo $i > '${heartbeat}'; sleep 0.1`
  if (!endsWithItsInput) return `#!/bin/sh\ni=0\nwhile [ -e '${keepRunning}' ]; do ${beat}; done\n`
  return [
    '#!/bin/sh',
    'exec 3<&0',
    'cat <&3 >/dev/null &',
    'reader=$!',
    'i=0',
    `while [ -e '${keepRunning}' ] && kill -0 $reader 2>/dev/null; do ${beat}; done`,
    '',
  ].join('\n')
}

/**
 * Starts a clone over a stand-in ssh that hangs as a slow server would, cancels it once ssh is running,
 * and hands the clone to `check`. The stand-in ends when git's end of its input closes, like a real ssh,
 * unless it `ignoresInput`; either way it stops by itself afterwards, wherever cancelling left it running:
 * it beats only while its keep-running file exists, which goes when this returns or when the fixtures are
 * removed, so it can't outlive the test run even if afterAll deletes the folder before its next beat.
 */
export async function cancellingAHangingClone(
  check: (hanging: HangingClone) => Promise<void>,
  { ignoresInput = false }: { ignoresInput?: boolean } = {},
): Promise<void> {
  const { parent } = await cloneSetup()
  const id = ++hangingClones
  const heartbeat = join(fixtures.root, `hanging-ssh-${id}-heartbeat`).replaceAll('\\', '/')
  const keepRunning = join(fixtures.root, `hanging-ssh-${id}-keep-running`).replaceAll('\\', '/')
  const hangingSsh = join(fixtures.root, `hanging-ssh-${id}.sh`).replaceAll('\\', '/')
  await writeFile(keepRunning, '')
  await writeFile(hangingSsh, hangingSshScript(keepRunning, heartbeat, !ignoresInput))
  const beat = () => readFile(heartbeat, 'utf8').catch(() => '')
  const previous = process.env['GIT_SSH_COMMAND']
  process.env['GIT_SSH_COMMAND'] = `sh '${hangingSsh}'`
  try {
    const source = choosing(parent)
    await source.chooseCloneFolder()
    const clone = source.cloneRepository({ url: 'ssh://git@example.invalid/team/repo.git', name: 'hanging' })
    clone.catch(() => {})
    await vi.waitFor(async () => expect(await beat()).not.toBe(''), { timeout: 30_000, interval: 100 })
    await source.cancelClone()
    await check({ clone, parent, beat })
  } finally {
    await rm(keepRunning, { force: true })
    if (previous === undefined) delete process.env['GIT_SSH_COMMAND']
    else process.env['GIT_SSH_COMMAND'] = previous
  }
}
