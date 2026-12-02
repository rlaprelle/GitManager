# Architecture

How Git Manager is built: the layers, the data model, the contract with git, and the rules the state layer enforces. For what the product is, see [`README.md`](../README.md). For working conventions, see [`CLAUDE.md`](../CLAUDE.md).

## Layers

```
 main.ts / desktop.ts ──► App.vue ──► components/   presentational: props in, events out
                │
                ▼
     composables/useGitManager.ts             all UI state, derived state and actions
                │
                ▼
     services/GitDataSource.ts  (interface)   the only boundary between the UI and git
                │
                ▼
     services/MockGitDataSource.ts            browser: serves data/sample*.ts in memory
     services/IpcGitDataSource.ts             desktop: forwards each call to the main process,
                                              where electron/main/git/GitCliDataSource runs git

     lib/*.ts                                 pure functions: diff rows, graph geometry, lane
                                              layout, diff parsing, labels
     types/git.ts                             shared data model
```

Each layer depends only on the layers below it.

- **Components** never call the data source, and they don't keep state that matters to another component.
- **The composable** never touches the DOM.
- **The data source** knows nothing about selection or view modes.

`App.vue` is the only place that connects the composable to the components. It destructures what `useGitManager` returns and passes each value to the component that needs it.

The same Vue app runs in two hosts, each with its own entry point. In a browser (`index.html` → `src/main.ts`: `npm run dev`, Vitest, the browser Playwright suite) it runs on `MockGitDataSource` and the sample repositories. In the Windows desktop app (`desktop.html` → `src/desktop.ts`, built by electron-vite) it runs on `IpcGitDataSource`, which reads the user's repositories with their installed git; see [Desktop shell](#desktop-shell-electron). The desktop entry never imports the sample data, and a test checks the built bundle, so an installed app can't fall back to it. `App`'s `operations` prop lists the operations that change a repository the host offers (`RepositoryOperation`); both hosts pass all four (`ALL_OPERATIONS`), and a host that leaves one out hides its button.

There is no router and no store library. The app is a single screen, and one composable is enough state management for it. If a second screen ever needs the same state, that would be the time to lift it into Pinia.

## Tech stack

| Piece | Version | Notes |
|---|---|---|
| Vue | 3.5 | `<script setup lang="ts">` single-file components only. |
| Vite | 8 | `@vitejs/plugin-vue` 6 and `@tailwindcss/vite` 4. The `@` alias points at `src/`. |
| TypeScript | ~6.0 | Pinned below 7. TypeScript 7 is the native (Go) compiler, and `vue-tsc` 3 still depends on the JavaScript compiler API. `vue-tsc -b` type-checks through project references. |
| Tailwind CSS | 4 | Configured in CSS (`@theme` in `src/style.css`). There is no `tailwind.config.js`. |
| Vitest | 5 | Runs in jsdom, with `@vue/test-utils` 2 for component tests. |
| Playwright | 1.65 | Browser suite: Chromium at 1440×900; some tests resize to phone width or the smallest desktop size. Desktop suite: Playwright's Electron support, against the built app. |
| Electron | 45 | Windows only. |
| electron-vite | 6 | Builds main, preload and renderer from one config. Declares Vite 8 support. |
| electron-builder | 26 | NSIS installer, current user only, unsigned. |

Fonts are the Fontsource variable packages for Inter and JetBrains Mono (5.3), bundled into the build.

The TypeScript config is split into project references: `tsconfig.app.json` covers app code, `tsconfig.vitest.json` covers `src/**/__tests__/*`, `tsconfig.node.json` covers the build and test configs, `config/`, `scripts/`, `e2e/` and `e2e-electron/`, and `tsconfig.electron.json` covers `electron/` (Node and Electron APIs, no DOM). The node and electron projects map the `@/` alias too, because main-process and e2e code import shared files from `src/`.

## Directory layout

```
electron/
  main/
    index.ts                 the main process's entry: hands Electron, the updater and the built files' paths to startApp
    startApp.ts              start-up: data folder, app id, menu; once ready, the store, IPC handlers, updates and the window
    runMode.ts               what an unpackaged run changes (developer tools, dev-server page, data folder, no updates)
    mainWindow.ts            the window: size, security settings, no navigation or pop-ups, which page it loads
    pickers.ts               the native folder and file pickers
    ipc.ts                   one handler per channel: argument checks, IpcResult answers
    repositoryStore.ts       the user's repository list (repositories.json)
    git/
      GitCliDataSource.ts    GitDataSource over the installed git (main process)
      runGit.ts              runs git: argument list, no shell, parseable output, no prompts; stderr as it comes, abort stops the process tree
      processTree.ts         ends a process and what it started (taskkill /T on Windows)
      cloneInto.ts           clone: request checks (URL, folder name, empty destination), progress, cancel and clean-up
      parse.ts               parsers for for-each-ref, log, diff-tree and status output
      gitVersion.ts          `git --version` → ready / too old / missing
      __tests__/fixtures.ts  throwaway repositories built with git, for tests
  preload/index.ts           exposes window.gitManager to the renderer (bundled as CommonJS)
  preload/bridge.ts          window.gitManager itself: each method is one IPC call or an event subscription
  shared/channels.ts         IPC channel names used by main and preload
electron.vite.config.ts      desktop build: main, preload, renderer (reuses vite.config.ts)
electron-builder.yml         Windows installer
config/
  contentSecurityPolicy.ts   Vite plugin that adds the CSP <meta> tag to index.html
build/
  icon.svg, icon-small.svg   app icon artwork; icon.ico is generated from them
scripts/
  build-icon.ts              `npm run icon`: hands Playwright's Chromium and the icon files to iconImages.ts
  iconImages.ts              renders the SVGs at 16–256 px and writes build/icon.ico (unit-tested with a stand-in browser)
  ico.ts                     packs PNGs into an .ico (unit-tested in scripts/__tests__/)
  next-version.ts            release.yml's `node scripts/next-version.ts <bump>`: hands the argument and the tags on stdin to nextVersion.ts
  nextVersion.ts             the next release's version: the highest vX.Y.Z tag, compared by number, raised by patch, minor or major
index.html, desktop.html     browser and desktop entry pages
src/
  main.ts                    browser entry: App on MockGitDataSource and the sample data
  desktop.ts                 desktop entry: git check, then App on IpcGitDataSource
  mountApp.ts                mounts App (or the git-required screen); fonts and styles
  App.vue                    page layout; wires useGitManager to the components
  style.css                  Tailwind import, @theme colour/font tokens, base styles
  types/git.ts               data model (see below)
  types/bridge.ts            GitManagerBridge: what the preload exposes
  services/
    GitDataSource.ts         the backend contract
    MockGitDataSource.ts     in-memory implementation over the sample data
    IpcGitDataSource.ts      the desktop app's source: forwards to window.gitManager.git
    __tests__/gitDataSourceContract.ts  rules every data source must follow
  data/
    sampleTypes.ts           the sample data's whole-repository shape
    sampleRepositories.ts    five sample repos and SAMPLE_COMPARE_PATHS
    sampleDiffs.ts           the hunks those repos' commits reference, plus sampleCompareDiff
  composables/
    useGitManager.ts         state, derived state and actions
    latestLoad.ts            one async area: value, loading and failed flags, latest response wins
    useNow.ts                a clock ticking every minute, for date labels
    usePaneSizes.ts          dragged pane sizes: localStorage, published as --gm-*-size CSS variables
  lib/
    diff.ts                  hunks → unified lines, side-by-side rows; invertHunks
    graph.ts                 GraphRow → SVG segments, curves and dot; lane colours and width
    laneLayout.ts            parents → GraphRow per commit (lane assignment)
    laneTable.ts             the lanes' state while laneLayout works down a page
    parseDiff.ts             `git diff` output → hunks
    format.ts                labels: dates, last fetch, short hash, sync, paths, plurals
    refs.ts                  remote branch names: their remotes, and how a commit's branch label shows
    deleteBranch.ts          wording for deleting a branch, shared by both sources and the branch list
    newBranch.ts             a new branch's name rules (branchNameProblem) and messages, shared by both sources
    paneLayout.ts            pane limits, clamping, arrow-key steps, saved sizes (parse/serialize)
  components/
    AppHeader.vue            repo name, branch chip, Fetch / Pull / Push
    RepositoryList.vue       repository list, "N changed" badge, problem, Add / Remove
    BranchList.vue           local and remote branches, tip hash, HEAD badge, Checkout (remote: creates the tracking branch), Delete (bin; aria-disabled on the checked-out branch, where pressing it says why), New branch (+)
    DeleteBranchDialog.vue   ConfirmDialog asking whether to delete: what goes, a branch listed as the default, the local copy's checkbox, commits and saved merge lost, that git may ask to sign in twice
    NewBranchDialog.vue      native <dialog>: name (checked as typed), start (branch or commit dropdown), check it out
    ConfirmDialog.vue        native <dialog>: title, text, Cancel (focused) and a warning-coloured confirm
    CommitHistory.vue        commit table with the lane graph column
    CommitGraphCell.vue      one row of the graph as inline SVG
    RefBadge.vue             branch labels on a commit (head / local / remote)
    StatusBar.vue            footer status line (role="status")
    PaneDivider.vue          draggable separator between two panes (pointer, arrow keys, double-click resets)
    GmIcon.vue               the inline SVG icon set
    NoRepositories.vue       first run: "Add a repository to get started"
    GitRequired.vue          "Git Manager needs Git for Windows" (git missing or too old)
    diff/
      DiffPanel.vue          the diff area: labels, mode toggle, file list, diff body
      DiffModeToggle.vue     Git diff / Simple diff
      ChangedFileList.vue    the commit's changed files
      UnifiedDiff.vue        git-style diff
      SideBySideDiff.vue     simple (two-column) diff
      ComparePathInputs.vue  the two compare sides and the swap button
      CompareSidePicker.vue  one side: repository, version (working tree / branch), path, Browse…
      BranchFileDialog.vue   a branch's files, filtered, to pick one (native <dialog>)
e2e/git-manager.spec.ts      Playwright acceptance tests (browser)
e2e/support/pageChecks.ts    checks shared by both suites: resource origins, fonts, CSP
e2e-electron/app.spec.ts     Playwright acceptance tests (built desktop app)
```

Build output goes to `dist/` (browser), `out/` (desktop app) and `release/` (installer). All three are ignored by git.

Unit and component tests follow the layout generated by `create-vue`, Vue's official scaffolder: each source folder has a `__tests__/` folder, and `src/lib/diff.ts` is tested by `src/lib/__tests__/diff.spec.ts`. Vitest finds them with its default pattern and excludes `e2e/`.

The files that touch something a unit test can't have (Electron, a real browser, the page's own `window`) are entries with no logic in them: `electron/main/index.ts`, `electron/preload/index.ts`, `src/main.ts`, `src/desktop.ts` and `scripts/build-icon.ts`. Each hands the real thing to a module that takes it as a parameter behind a narrow interface (`startApp(electron, options)`, `createBridge(ipcRenderer)`, `buildIcon(launch, files)`), and that module is what the tests run, with a stand-in.

## Data model

All types are in `src/types/git.ts`.

Each type is what one `GitDataSource` call returns, so a real repository is read only as far as the screen needs:

```
Repository    { id, name, path, currentBranch, changedFileCount, lastFetch,      listRepositories()
                problem }
Branches      { local: LocalBranch[], remote: RemoteBranch[] }                    getBranches(repo)
                LocalBranch  { name, ahead, behind, tipHash }
                RemoteBranch { name, tipHash }                  name like 'origin/main'
HistoryPage   { commits: Commit[] (newest first), hasMore }                       getHistory(repo, limit)
                Commit { hash, message, author, date,
                         refs[]  branch names at this commit; remote ones start with 'origin/'
                         graph   GraphRow { lane, top[], bottom[], curvesIn[], curvesOut[] } }
FileChange[]  { path, status: 'A'|'M'|'D'|'R', oldPath? }                         getCommitFiles(repo, hash)
Hunk[]        { oldStart, newStart, context, lines[] }                            getFileDiff(repo, hash, path)
```

The sample data is stored whole (`src/data/sampleTypes.ts`: a repository holding its branches, commits with their parents, files and hunks), and `MockGitDataSource` serves it through these calls.

Decisions that shape this model:

- **Branches point at commits by hash, not by index.** To select a branch, the composable looks up the commit whose `hash` equals the branch's `tipHash`. If no commit matches, it falls back to the newest commit.
- **The graph layout comes with the data.** Each commit carries a `GraphRow`, and the UI never assigns lanes itself. Both data sources compute it with the same function, `layoutLanes` (see [Commit graph](#commit-graph-srclibgraphts-srcliblanelayoutts)), from each commit's parents. A row lists, by lane number, its straight lines in the top and bottom halves, the lanes that curve into its dot (branches joining their parent) and the lanes its dot curves out to (a merge's extra parents). Lanes go up to 8.
- **Hashes are full.** Data sources send 40-character hashes; the UI shows seven (`shortHash`).
- **Dates are timestamps.** `Commit.date` is the ISO 8601 author date and `Repository.lastFetch` an ISO timestamp, or `null` when the repository was never fetched. The UI formats them against a clock that ticks every minute (`useNow`), so 'Today 11:42' becomes 'Yesterday 11:42' at midnight in a window left open.
- **`currentBranch` is `null` for a detached HEAD**, shown as 'detached HEAD'. Pull and push refuse without a branch.
- **`problem` explains a repository that can't be read** ('Folder not found'), so one moved folder doesn't fail the whole list.
- **Hunk lines keep git's prefixes.** Each line starts with `'+'`, `'-'` or `' '`, exactly as in `git diff` output. `oldStart` and `newStart` are 1-based. Line counts are not stored; `hunkHeader` derives them from the lines.

## The `GitDataSource` contract

`src/services/GitDataSource.ts`:

| Method | Returns | Mock (browser) | Real git (desktop, `GitCliDataSource`) |
|---|---|---|---|
| `listRepositories()` | `Repository[]` | Summaries of the sample repos. | Per stored repository: `symbolic-ref HEAD` (branch, read as a full ref and shortened here: `--short` answers `heads/main` when a tag is called `main` too), `status --porcelain` (changed files), `FETCH_HEAD`'s time (last fetch). A missing folder or a git error becomes `problem`. |
| `getBranches(repoId)` | `Branches` | The sample repo's branches. | `for-each-ref` over `refs/heads` and `refs/remotes`, ahead/behind from the upstream; `origin/HEAD` left out. |
| `getHistory(repoId, limit)` | `HistoryPage` | The newest `limit` sample commits, without files. | `log HEAD --branches --remotes --date-order`, `limit + 1` commits to know `hasMore`; labels are branches only (no tags), local first; laid out with `layoutLanes`. |
| `getCommitFiles(repoId, hash)` | `FileChange[]` | The commit's paths and statuses. | `diff-tree --name-status -M` against the first parent (`--root` for a root commit): a moved file is one R entry with its `oldPath` (git's default 50% similarity). A type change counts as M. |
| `getFileDiff(repoId, hash, path)` | `Hunk[]` | That file's sample hunks. | `diff-tree -p -M` the same way, with both paths of a renamed file in the pathspec so git pairs them; parsed by `parseUnifiedDiff`. A binary file, or a rename without edits, has no hunks. |
| `compareFiles(left, right)` | `Hunk[]` | Two different sides differ by `sampleCompareDiff` (one order inverted, so a swap inverts it); a side compared with itself, `[]`. Branch paths must be in `listBranchFiles`. | Each `CompareSide` is put on disk, then `diff --no-index` (`compareSides.ts`): a working-tree path as it is (refused outside its repository), a picked file by the id main gave it, a branch's version via `cat-file blob branch:path` as **bytes** into a temporary folder (deleted after). Branches must be in the repository's list. |
| `chooseCompareFile()` | `PickedFile \| null` | `null`: the browser has no file picker, and the UI hides Browse… there. | Native file picker; main keeps id → path (`PickedFiles`), so the renderer never sends a disk path. |
| `listBranchFiles(repoId, branch)` | `string[]` | Every path the sample's commits touched. | `ls-tree -r -z --name-only branch`, for a branch the repository has. |
| `addRepository()` | `AddRepositoryResult` | Explains what the desktop app would ask for. | Native folder picker; the chosen folder's top folder (`rev-parse --show-toplevel`) is added, or the listed entry returned. |
| `chooseCloneFolder()` | `string \| null` | Answers `C:\dev`, the samples' folder. | Native folder picker; main keeps the folder, so the renderer never names one. |
| `cloneRepository({ url, name }, onProgress?)` | `AddRepositoryResult` | Checks as real git does, then adds a copy of the `pricing` sample under the new name, after a few timed progress steps (`cloneStepMs`). | `git -c protocol.ext.allow=never clone --progress -- url name` in the chosen folder, with network access (signs in like fetch). Refused first: a URL `cloneUrlProblem` rejects (only https/http/ssh/git/file and scp-like; never `-…`, `ext::`, `fd::`), a name `folderNameProblem` rejects, a non-empty destination. Progress parsed from stderr (`latestCloneProgress`) and sent as `IpcEvent.CloneProgress`. |
| `cancelClone()` | `void` | Stops the timer; the clone rejects with `Clone cancelled`. | Aborts: `taskkill /T` ends git and the helpers and ssh it started (otherwise they keep running), then removes the folder the clone made, or empties the empty one it found. |
| `removeRepository(repoId)` | `OperationResult` | Hides it for the session. | Removes it from `repositories.json`; the folder is never touched. |
| `checkout(repoId, target, options?)` | `CheckoutResult` | Really switches, in its own copy of the samples (or in repositories passed to it); a remote target adds the local branch. Never asks to confirm. | `git switch --no-guess <name>`, or `git switch --track <remote>/<name>` for `{ remote }`, after checking the name is one `for-each-ref` lists (so it can't be read as an option) and, for a remote, that no local branch has its name (`localNameOf`, longest remote name wins). From a detached HEAD whose commits no branch, remote branch or tag contains (`rev-list --count HEAD --not --branches --remotes --tags`) it answers `confirm` unless `options.leaveCommits`. Git's "would be overwritten" refusals become one line naming the files (`checkoutRefusal`). `git switch` exits with the repository's post-checkout hook's status, so a failure that leaves HEAD on the target is a switch that was made (`switchTo`): it answers `switched`, with what the hook said added to the message (`withHookFailure`). |
| `createBranch(repoId, { name, start, checkout })` | `OperationResult` | Adds the branch (labelled on its commit) and, when asked, checks it out. No detached HEAD in the samples, so it never refuses a switch. | `git branch --no-track -- name start`, or `git switch --no-track -c name start`. Refused first: a name `branchNameProblem` rejects, told the remotes' real names (`git remote`); a `{ kind: 'local' \| 'remote', name }` start `for-each-ref` doesn't list (passed to git as its full ref, since a local branch may be named `origin/x`); a `{ kind: 'commit', hash }` that isn't a hash or a commit (`rev-parse --verify`, passed as the full hash). Switching from a detached HEAD is refused when it would leave commits on no branch that the start doesn't reach either. Git's "would be overwritten" refusal is reworded as Checkout's, and git then creates nothing; a failed post-checkout hook is told as Checkout tells it, the branch having been created. |
| `previewDelete(repoId, branch)` | `DeletePreview` | Counts from the sample history's parents; the local copy is origin's branch's namesake. | `rev-list --count <refs> --not --exclude=… --branches --exclude=… --remotes --tags [HEAD]`; trackers from `for-each-ref` (`%(upstream)`). No network. Refused: an unlisted branch, and the checked-out one. |
| `deleteBranch(repoId, { branch, tipHash })` | `OperationResult` | Takes the branch, its label and the commits only it reached out of the sample; refuses the branch a sample marks as origin's default. | Local: `git branch -D` (never `update-ref`, which would delete a branch another worktree has checked out); the tip git reports deleting (`deletedTipIn`) is named in place of `tipHash` if the branch moved in between. Remote: `ls-remote --symref` for the server's default branch, then `git push --porcelain --force-with-lease=<ref>:<tipHash> -- remote :<ref>`, both with network access. Refused as by the preview, when the tip has moved here or on the remote (`[rejected]`), and for the server's default branch. |
| `fetch(repoId)` | `OperationResult` | Stamps `lastFetch`; the sample remote has nothing new. | `fetch --all --prune`; the message compares the remote branches before and after. |
| `pull(repoId, branch)` | `OperationResult` | Clears the branch's behind count. | Fetches the upstream's remote, then `merge --ff-only` the upstream. |
| `push(repoId, branch)` | `OperationResult` | Moves `origin/branch` (and its history label) to the branch; publishes one origin lacks. | `push --porcelain` to the upstream by explicit refspec, or `push --set-upstream origin`. |

Every method is async and reports failure by rejecting, including when it's given a repository, commit or file it doesn't know. Results are copies: callers may change them without touching the source. `OperationResult.message` is shown in the status bar exactly as returned.

**Checkout.** The target is `{ local: name }` or `{ remote: name }`, never a bare string: a local branch may itself be named `origin/x`. The result is `{ kind: 'switched', branch, message }` or `{ kind: 'confirm', commitsLeft }`; `confirm` means nothing happened yet. Both sources word the message with `switchedMessage` (`src/lib/checkout.ts`): "Switched to *branch*", "…to a new branch *x*, tracking *origin/x*", plus "; *n* uncommitted changes came along" when `git status` shows any afterwards. `IpcGitDataSource` sends plain copies of the target and options, because IPC clones its arguments and a waiting checkout lives in a Vue ref (a proxy).

**Deleting a branch.** Two calls, like a merge: `previewDelete(repoId, branch)` changes nothing and answers `{ branch, tipHash, commitsLost, localCopy }`; `deleteBranch(repoId, { branch, tipHash })` deletes that one branch, and is refused if its tip is no longer `tipHash`. `branch` is a `ListedBranch` (`{ kind: 'local' | 'remote', name }`). `commitsLost` counts commits no other local branch, remote branch, tag or HEAD reaches. That is stricter than `git branch -d`, which looks only at HEAD and the upstream. `localCopy` is the local branch tracking a remote one (the one of its name, else the only one; several others are more likely work that merely started there), with its own tip, whether it's checked out, and the commits lost if both go. A remote's default branch is refused by `deleteBranch` alone, which asks the server every time (`ls-remote --symref`). `RemoteBranch.isDefault` (from `refs/remotes/<remote>/HEAD`) is only what this repository last recorded: the ref may be missing, and no fetch updates it when the server's default changes, so it refuses nothing (it would keep refusing a branch that stopped being the default years ago) and serves only to warn in the question. Asking and then pushing are two connections, each of which may need a sign-in. A remote branch is only known as of the last fetch, so its push carries the tip as a lease: the server refuses when anyone has pushed since. A local branch has no lease (`git branch -D` deletes whatever it finds), so the tip git says it deleted is compared with `tipHash` afterwards, and the message names both when the branch moved in between ("Deleted *x* (was *b*); it had moved from *a* since you asked"). Wording is shared in `src/lib/deleteBranch.ts`.

**Creating a branch.** `CreateBranchRequest` is `{ name, start, checkout }`; `start` is a `BranchStart`: `{ kind: 'local' | 'remote', name }` or `{ kind: 'commit', hash }`. `branchNameProblem` (`src/lib/newBranch.ts`) is the one rule for names, used by the dialog as the user types and by both sources before git runs. It applies git's `check-ref-format --branch` rules, and refuses a name a local branch has, a remote branch's whole name (`origin/main`, which a local branch would be taken for: the list, labels and merging an upstream go by name), one a remote branch has after its remote (`origin/feature/x` for `feature/x`; a data source passes the remotes' real names, since a remote may be called `team/sub`, while the dialog, told only the branches, takes the first segment as `splitRemoteBranch` does), and one that would make a branch a folder of another (`main/next` beside `main`), all ignoring case, because Windows keeps branches as files. The new branch never tracks its start (`--no-track`, whatever `branch.autoSetupMerge` says): tracking a remote branch under its own name is what Checkout on that remote branch is for. Both sources word the message with `createdBranchMessage`: "Created *x* from *start*", or "Switched to a new branch *x*, from *start*" plus the uncommitted changes that came along. `IpcGitDataSource` sends a plain copy of the request.

**Fetch, pull and push.** The source words the message, with the helpers in `src/lib/remoteOperations.ts` that both sources use: "Fetched: 2 branches updated, 1 new, 1 removed" (or "everything was up to date"), "Pulled 3 commits from origin/main" (or "Already up to date with origin/main"), "Pushed 2 commits to origin/x" (or "Nothing to push; origin/x is up to date"), "Published x to origin; it now tracks origin/x". In `GitCliDataSource`:

- **Pull** only fast-forwards the checked-out branch (it rejects any other branch, and a branch with no upstream). It is `fetch` of the upstream's remote, then `merge --ff-only`, rather than `git pull`, so the user's `pull.rebase` can't turn it into a rebase. Counts come from `rev-list` before merging: nothing behind is "Already up to date"; commits on both sides changes nothing but the fetched remote branches and answers with `mergeable: 'origin/x'`, so the app can offer the merge. The composable opens the Merge dialog only if the repository the pull ran in is still the open one; otherwise a toast names the repository and says to pull again there. Git's "would be overwritten by merge" refusal is reworded like Checkout's (`pullRefusal`).
- **Push** sends `refs/heads/x:<upstream's branch>` to the upstream's remote, so `push.default` can't send it anywhere else, and never forces. Whether anything moved comes from git's porcelain report (`=` is up to date), so an out-of-date `origin/x` here can't make it claim commits it didn't send. A `[rejected]` report becomes "*origin/x* has commits that *x* doesn’t have. Pull them first, then push again."; a hook's `[remote rejected] (reason)` becomes "the remote refused the push: *reason*". A branch with no upstream is published to `origin` (or the only remote) with `--set-upstream`.
- **Fetch** leaves FETCH_HEAD as it was when it fails. Git empties FETCH_HEAD before connecting, and `lastFetch` is FETCH_HEAD's time, so a failed fetch would otherwise read as a fetch just now. When `--all` reached some remotes, git keeps what they sent and so does the source.
- **Network commands may sign in, other commands never do.** See "How git runs" under [Desktop shell](#desktop-shell-electron).

**Merging** (`electron/main/git/merge.ts`; wording in `src/lib/merge.ts`). Three calls: `previewMerge(repoId, branch)` says what would happen and changes nothing, `getMergeConflicts(repoId, request)` gives each conflicted file's base, ours and theirs as text, and `merge(repoId, request, resolutions)` does it. A `MergeRequest` carries the checked-out branch and the two commits the preview saw, and every later call is refused if any of them has changed. The working tree is untouched until the last step:

1. `git merge-tree --write-tree --no-messages -z` (new in git 2.38, which is why that is the app's minimum) works the merge out in memory: a tree, plus the stages of each conflicted file. A file is resolvable when stages 2 and 3 exist, every stage is a regular file, each is UTF-8 text that isn't binary or a Git LFS pointer, and the modes don't clash (both branches added the file, one of them executable: git counts that as a conflict even when the text is the same, and a resolver that shows text can't ask about it). Anything else goes in `unresolvable` and the merge is left to a terminal.
2. Files the merge would overwrite are `blockedBy`, so the user hears before resolving anything rather than at the end: those it changes that have uncommitted changes, and those it adds that already exist on disk (which is what catches ignored files, since `git status` doesn’t list them). A submodule is never among them: git moves its pointer and leaves its checkout as it is, though `git status` calls it modified whenever that checkout is out of step.
3. On completion each resolution becomes a blob (`hash-object -w --no-filters`: the text came from blobs, so filters would change it), a private index (`GIT_INDEX_FILE` in a temp folder) swaps them into the merged tree with the three-way result of the file mode, and `commit-tree` makes the commit with both parents and git's usual message, signed if `commit.gpgsign` is on. Commit hooks don't run.
4. `git merge --ff-only --no-overwrite-ignore <commit>` moves the branch, with `branch.<name>.mergeoptions` and `merge.autoStash` switched off for the command, and the result is checked. Those two go in as `GIT_CONFIG_COUNT` pairs (a key holding a branch name can't always go through `-c`), numbered after any the app's own environment already carries. It is the only step that writes files, and git refuses it, changing nothing, if it would overwrite something.

A fast-forward skips to step 4. Whether one happens follows `merge.ff`. `getUnfinishedOperation` reports a merge, rebase, cherry-pick, revert or leftover conflicts started outside the app (markers in the git folder, then `ls-files --unmerged`); the app shows a notice and refuses to start a merge on top.

**Contract tests.** `src/services/__tests__/gitDataSourceContract.ts` exports `describeGitDataSourceContract(name, createSubject, createCheckoutSubject, createCloneSubject, createMergeSubject)`, a suite of rules any data source must follow whatever repositories it serves: unique ids, branch names and hashes; the checked-out branch is a local branch (unless HEAD is detached, or the repository has no commits yet); a limited history page is the start of the whole history (graph rows aside, since layout depends on what the page holds), and `hasMore` agrees; dates are ISO timestamps; commits are labelled only with existing branches; every changed file has a diff, an added file's diff is all `+` and a deleted file's all `-`; `problem` is null for a readable repository; removing takes a repository off the list; unknown ids reject; and swapping the compare paths inverts the diff (ignoring git's function-name labels, which come from the left file). Checkout rules run on a fresh repository per test (`createCheckoutSubject`): a local checkout makes the branch current; a remote one adds a local branch level with it; unknown and option-like names (`-f`, `--orphan=x`) and unknown repositories reject and change nothing; and a remote branch whose local twin exists rejects with "A local branch *x* already exists". Creating a branch uses the same fresh repository: from a local branch it tracks nothing and leaves HEAD alone, from a remote branch it starts at its tip, from an older commit with `checkout` it is checked out and labels that commit; a taken name (in any case, a remote branch's whole name, or its name without the remote), an option-like or unusable name, a start the repository doesn't have (a local start named as a remote branch, and the other way round) and an unknown repository reject and create nothing. Deleting a branch uses it too: a preview changes nothing; a local delete leaves the remote branch alone and a remote one its local copy, each naming the old tip; the copy is offered, and said to be checked out when it is; the remote's default branch is previewed like any other and refused when deleted, whatever the repository has recorded; the checked-out branch, an unknown or option-like one, a kind that doesn't match, a moved tip and an unknown repository reject and delete nothing. Fetch, pull and push rules use the same fresh repository: a fetch stamps `lastFetch`; pulling the checked-out branch leaves it behind by nothing, pushing it leaves it ahead by nothing; pulling another branch and pushing an unknown or option-like one (`--force`) reject; unknown repositories reject. Merge rules use a fresh repository too (`createMergeSubject`): a preview changes nothing; conflicted files come with their versions; resolved, clean and fast-forward merges move the branch; a missing or extra resolution, and a branch that moved since the preview, are refused. It runs against the mock (`src/services/__tests__/MockGitDataSource.spec.ts`) and against real git on fixture repositories (`electron/main/git/__tests__/GitCliDataSource.spec.ts`), so the two can't drift apart.

`App.vue` wraps the source in `toRaw` before handing it to the composable. The data source is a service, not state. If a parent passes it through reactive props, unwrapping it keeps calls such as `structuredClone` working on the raw object.

## State: `useGitManager`

`useGitManager(source, { comparePaths })` returns refs, computeds and action functions. Hosting choices (whether the app may write) are `App` props, not composable state.

**State:** `repositories`, `loading`, `status`, `selectedBranch`, `selectedCommitIndex`, `selectedFileIndex`, `compareOpen`, `leftPath`, `rightPath`, the loading flags `historyLoading`, `filesLoading`, `diffLoading`, `runningOperation` (the `RepositoryOperation` running now, or null; `operationRunning` is true while there is one), and `pendingCheckout` (a checkout waiting for the user to agree to leave commits behind: target, branch, destination, `commitsLeft`) and `pendingDelete` (a branch to delete, waiting for an answer: its preview, the saved merge it would cost, and whether the branch list has it as its remote's default) and `deletingBranch` (the branch whose delete is running now, or null). The selected repository id and the user's chosen diff mode are kept internally.

**Loading in pieces.** Opening a repository loads its branches and history together, then the newest commit's files, then the first file's diff. Selecting a commit loads its files and then the first diff; selecting a file loads its diff. Each of these areas is a `latestLoad` (`src/composables/latestLoad.ts`): it holds the area's value and its loading and failed flags, and only its most recent load may change it. A slow response for something the user has already clicked away from is dropped, and its failure isn't reported. History asks for `HISTORY_LIMIT` (200) commits at first; `showMoreHistory()` asks for 200 more each time (re-reading the longer page quietly, keeping the selection) while `loadingMoreHistory` is true. The longer history lasts through refreshes; opening a repository starts again at 200. The selection actions return promises that settle when their loads finish.

**Merging** lives in `src/composables/mergeFlow.ts`, which `useGitManager` creates and returns as part of itself. `mergeDialog` and the preview (a `latestLoad`) drive the dialog. `mergeSession` is a merge being resolved: its request and one `MergeFile` per conflicted file, replaced whole on each change (`shallowRef`, so it reaches IPC as plain data). `src/lib/mergeChunks.ts` holds the pure logic: a three-way merge of the versions into `same`, `one-side` and `conflict` chunks (Myers diff; changes that touch are one conflict), the user's choices on them, and the resulting text. Each line keeps its own ending, so CRLF and a missing final newline survive exactly; `lineText` is the line as shown. Lines typed by hand take the ending of the conflict they replace, or the rest of the file's when the conflict has none (an unterminated last line). What the edit box showed is what Done gives back: text left untouched returns the lines it started from, blank lines at the end are kept, and only one final newline is ignored (so `editStartText` adds one when the last line is blank). Every change is saved to localStorage (`mergeDrafts.ts`, one merge per repository), so opening the repository brings it back. localStorage has a quota, and a session holds three versions of every conflicted file: when a save is refused, `save` removes the older copy (it would come back after a restart as if it were current) and answers false, and a toast warns, once per merge, that closing the app would lose it. If a branch moved, on reopening or when Complete finds out, the merge is worked out again and `carryChoices` keeps the choices for files whose chunks came out the same. Saved work is dropped only by the user, or when it can no longer apply (the branch is gone, there is nothing left to resolve, or its repository is taken off the list): with another branch checked out it waits, and comes back on the refresh after that branch is checked out again. One merge is saved per repository, so the dialog names a waiting one (`mergeDialog.waiting`), and starting a merge with conflicts then asks before replacing it (`mergeReplacePending`, a `ConfirmDialog` over the Merge dialog). While the dialog is open a waiting merge is not resumed underneath it; closing the dialog lets it come back. Two looks at one saved merge can overlap (opening the repository, then a refresh): the first to finish puts it on screen, and the other leaves it alone. While a session is open the header is locked and `MergeResolver` replaces the panes. Its ribbons are measured in the component (wrapped lines make rows taller than their line count says) and shaped by `ribbonPath` in `src/lib/mergeRibbon.ts`.

**Derived:**

| Value | What it is |
|---|---|
| `repository` | The selected repository, or the first one if nothing is selected. |
| `branches` | The open repository's local and remote branches. |
| `checkoutableRemotes` | Remote branches with no local branch of their name (`remotesToCheckOut`: the first segment is taken as the remote, which only decides which buttons show). |
| `commits`, `historyHasMore` | The loaded history page, and whether the repository has older commits. |
| `commit`, `files`, `file` | The selected commit, its changed files and the selected file. Indexes are clamped to the list length. |
| `currentBranch`, `headLabel` | The checked-out branch ('' when detached), and what the header calls HEAD ('detached HEAD' then). |
| `headerSyncLabel` | `'↑2 vs origin'` for the checked-out branch, or `null` when it's in sync. |
| `historyMessage` | What the history pane says instead of rows: 'Loading history…', 'Couldn’t load history' or 'No commits yet'; `null` when it has rows. |
| `diffMessage` | What the diff area says instead of lines: no text changes to show (a binary file, an empty one, a move without edits), 'The two files are the same', or that the diff or comparison couldn’t load; `null` while loading or when there are lines. Empty lines alone can't tell these apart. |
| `diffMode` | `'simple'` whenever compare is open, otherwise the mode the user chose. |
| `activeHunks` | The compare result while comparing, otherwise the selected file's diff. |

**Telling the user things** goes through a `Reporter` (`src/composables/reporter.ts`), so no code decides where a message appears. It has a method per kind of message, chosen by meaning: `info` for running commentary (what is happening, or just happened as asked), `notice` for news the user didn't ask for and shouldn't miss, `warn` for something that won't go as expected or couldn't be kept, `failure` for something they asked for that didn't happen, and `retract` to take one back once it no longer holds (about the same repository: the same words about another still stand). `{ repository }` says which repository a message is about; `{ alreadyShown: true }` says a dialog or the pane itself is already showing it.

`useReporter()` is the app's reporter and the one place that maps kinds to places. Every message becomes `status`, the status bar's line. A notice, a warning and a failure are also raised as a toast (`toasts.ts`, shown by `ToastStack` over the bottom right corner), because the status bar is easy to overlook: a toast stays until dismissed, names the repository, isn't repeated while it is on screen, and at most `MAX_TOASTS` show at once. One that is `alreadyShown` is only logged. `useGitManager` creates the reporter, returns `status`, `toasts` and `dismissToast` for the components, and hands `report` to `mergeFlow`.

Behavioural rules the composable enforces. Tests cover each of them, so change them deliberately:

1. **Selecting a repository, branch or commit resets the commit view.** File selection returns to 0 and compare closes. Selecting a branch jumps to its tip commit; a branch picked while the history is still loading jumps there once it arrives.
2. **Compare mode forces the simple diff.** Two arbitrary files share no history, so there is no git diff to show. `setDiffMode` is ignored while compare is open. Closing compare restores the mode the user chose.
3. **Responses can't arrive out of order.** History, branches, files, diff and compare each apply only the response to their latest request (`latestLoad`).
4. **A failed load empties only its own area.** It is reported as a failure, `Couldn’t load history: <reason>` (or branches, changed files, diff), the area shows nothing, and the rest of the screen keeps working.
5. **Operations report their outcome.** Success is the source's message, as running commentary (`report.info`). Failure is `Failed: <reason>` (`report.failure`), about the repository the operation ran in, and no local state changes. A failure a dialog shows (a clone's, a merge that couldn't start) is not announced a second time.
6. **Local state changes only after the source answers.** A checkout sets `currentBranch` and `selectedBranch` to the branch it ended on, editing the repository summary in place (the composable's own copy from `listRepositories`). Fetch, pull and push change nothing locally: they re-read everything afterwards, so `lastFetch` and the ↑/↓ counts come from the source.
7. **Adding opens the repository; removing opens the next.** `addRepository` shows the source's message, appends a new repository (or finds the listed one) and opens it; a cancelled picker changes nothing. `removeRepository` takes it off the list and, if it was open, opens the first one left, or closes everything when none is left.
8. **Refresh never disturbs the view.** `refresh()` re-reads the repository list, then reloads the open repository's branches and history with `latestLoad.refresh`, which keeps the current value on screen (no "Loading history…") until the new one arrives. The selected commit stays selected by hash, its files and diff untouched (a commit never changes) unless loading them had failed, in which case they're loaded again; if it's gone (amended, rebased) the newest commit opens. An open compare stays open, even then, and its files are re-read: they're the working tree's, which is what changes while the window is away. The selection is read when the new history arrives, so a commit or branch the user picked while git was reading is the one kept. One refresh runs at a time, and none while a repository is opening: it would replace the opening load, and a branch picked meanwhile would be lost. `App` calls it silently when the window regains focus and with `{ announce: true }` on F5 ("Refreshed *name*").
9. **Compare waits for both paths.** The desktop app starts with both inputs empty; nothing is asked of the source until both are filled in.
10. **One operation at a time.** `checkoutBranch`, `checkoutRemoteBranch`, `createBranch` (and `openNewBranchDialog`), `deleteBranch`, `confirmDelete` and the remote operations do nothing while `operationRunning`; refresh (focus, F5) is skipped then too. A checkout first waits for a refresh already running (so what it read before the switch can't land after it), says "Switching to *branch*…", and once git has switched re-reads everything as a refresh does, keeping the selected commit. When the source answers `confirm`, `pendingCheckout` holds the request: `confirmCheckout()` sends it again with `leaveCommits`, `cancelCheckout()` drops it ("Checkout cancelled; nothing changed"), and opening a repository drops it too. `App` shows it in `ConfirmDialog`. `fetchRemote`, `pull` and `push` also wait for a running refresh, say "Fetching…", "Pulling…" or "Pushing…" (the header button says it too), and then re-read everything as a refresh does, keeping the selection. They re-read after a failure as well: a pull refused after fetching, or a fetch that failed for one remote of several, still moved remote branches. Pull and push send the checked-out branch, and fail with "no branch is checked out" on a detached HEAD.

    **Deleting a branch** (`src/composables/deleteFlow.ts`, created by `useGitManager` as the merge flow is: `pendingDelete`, `deletingBranch`, `deleteBranch`, `deleteRefused`, `confirmDelete`, `cancelDelete`) runs as the `deleteBranch` operation, after a refresh already running. It previews, then either deletes at once or asks (`pendingDelete`, shown by `DeleteBranchDialog`): it asks for any remote branch, when commits would be lost, and when a saved merge is about the branch. The operation covers the preview too, which deletes nothing, so `deletingBranch` names a branch only while its own delete runs: the list says "Deleting…" of that branch, not of whichever row is selected. `deleteRefused(reason)` is what the bin of a branch that can't be deleted reports when pressed: the reason, in the status bar. Opening another repository drops the question; if one opens while the preview runs, nothing is deleted and a notice says so. `confirmDelete(true)` deletes the local copy too, after the remote branch, which the server may refuse; if the copy then can't go, the failure says what already has. A saved merge is forgotten only once the branch it needs is gone. Everything is re-read afterwards, after a failure too, and a selected branch that has gone gives way to the checked-out one.
11. **Creating a branch** (`newBranchDialogOpen`, `newBranchError`, `openNewBranchDialog`, `closeNewBranchDialog`, `createBranch`) runs as the `createBranch` operation ("Creating *x*…"), after a refresh already running. On success it closes the dialog, sets `currentBranch` when it checked the branch out, re-reads everything as a refresh does, and selects the new branch, moving to its tip commit when the history has it and isn't already there. Opening another repository or closing the last one closes the dialog and forgets its failure. In the dialog, Branch and Commit are offered only when there is something to choose, and a start counts only while the repository still lists it, so a refresh that takes the chosen one away disables Create instead of leaving git to refuse it. A failure stays in the dialog (`newBranchError`, reported with `alreadyShown`), and the dialog can't be closed while the branch is being created. `alreadyShown` holds only while the dialog is open: if a refresh that was already running found the repository gone (taken off the list in another window of the app) and opened another, closing the dialog, the failure is raised as a toast naming the repository it was about. `App` offers the button only when the host lists the `createBranch` operation and there is somewhere to start: a branch the repository lists, or a commit of the history on screen. Either is enough, so the button doesn't wait for the history and is there when it couldn't be read; the dialog then starts from a branch.

## Rendering

### Diffs (`src/lib/diff.ts`)

- `toUnifiedLines(hunks)` emits a `hunk` header row for each hunk, followed by `context`, `add` or `del` rows. Each row carries its old and new line numbers. Additions have no old number and deletions have no new number. git's `\ No newline at end of file` becomes a `note` row with no numbers; it isn't a line of the file, so it neither counts in `hunkHeader` nor shifts the numbering. The side-by-side view leaves notes out.
- `toSideBySideRows(hunks)` pairs each run of deletions with the run of additions that follows it, row by row. When one side runs out, its cells are filled with `empty`. Context lines appear on both sides. Separator rows (`⋯ from line N · context`, using the hunk's new start line) come before every hunk when there is more than one hunk, or when any hunk starts after line 1 on either side.
- `invertHunks(hunks)` swaps `+` and `-` and the start lines, then lists each change's removals before its additions, as git does (keeping a `\ No newline` note after its line). It returns new objects and never changes its input.
- `parseUnifiedDiff(text)` (`src/lib/parseDiff.ts`) reads `git diff` output into hunks, skipping file headers; a binary file has none.

`UnifiedDiff.vue` and `SideBySideDiff.vue` only render these rows. All the line logic lives in `lib/diff.ts` and is tested there.

### Commit graph (`src/lib/graph.ts`, `src/lib/laneLayout.ts`)

`layoutLanes(commits, primaryTip)` sweeps a newest-first page top to bottom, tracking which commits each lane's line is heading down to:

- **Lane 0 is the primary branch's line**: the first-parent chain from the newest commit whose first-parent ancestry includes the primary tip (`main`, else `master`, `origin/main`, `origin/master`). So `develop` built directly on `main` shares lane 0, while a branch that forked earlier gets its own lane. With no primary branch in the page, the newest commit takes lane 0.
- Every other branch takes the **leftmost free lane**, keeps it down to its parent's row and **curves in** there. A merge **curves out** to a new lane for each extra parent, or to a lane already heading to that parent.
- **Up to 8 lanes** (`MAX_LANES`). Further branches share the last lane, which tracks every line it carries so none loses its parent.

A test reproduces the design's hand-drawn inventory-service graph row for row from the sample commits' parents.

Each history row is 32px tall. Lane *n* is at x = 14 + 18·n, and the graph column is 64px (the design's width, enough for three lanes) or wider for more, the same for every row so lanes line up. Lane colours are fixed by position, independent of the UI accent: the design's `#5b9dff`, `#f0a35e`, `#c792ea`, then five more for lanes 4–8.

`graphGeometry(row)` turns a `GraphRow` into vertical segments, cubic-Bézier curves and the dot (r=5). The dot has a ring the colour of the row background, so lines appear to stop at the dot. The ring switches to the selected-row colour when the row is selected.

## Desktop shell (Electron)

```
 Electron main process (Node)          electron/main/index.ts → startApp.ts, ipc.ts
   │  window, folder picker, repositories.json, runs git (GitCliDataSource)
   │
   │  ipcMain.handle ◄──── ipcRenderer.invoke         answers: IpcResult { ok, value | message }
   ▼
 Preload (sandboxed)                   electron/preload/index.ts → bridge.ts
   │  contextBridge.exposeInMainWorld('gitManager', GitManagerBridge)
   ▼
 Renderer: the Vue app                 desktop.html + src/desktop.ts → IpcGitDataSource
```

- **The renderer is an ordinary web page.** `contextIsolation`, `sandbox` and no `nodeIntegration`: it has no `require` or `process`, and it can reach the main process only through the methods on `window.gitManager`. The window also refuses navigation and pop-ups.
- **The bridge type is shared.** `src/types/bridge.ts` defines `GitManagerBridge`: `getAppVersion`, `getGitStatus` and `git` (the `GitDataSource` calls the desktop app supports). The preload implements it and `IpcGitDataSource` calls it. Every method crosses IPC, so every method is async. Channel names are in `electron/shared/channels.ts` so main and preload can't disagree.
- **Errors arrive plain.** Each handler answers an `IpcResult` (`{ ok: true, value }` or `{ ok: false, message }`) and the preload turns a failure into an ordinary rejection. Otherwise Electron would prefix the message with "Error invoking remote method '…': Error: ".
- **Nothing from the renderer reaches git unchecked.** Handlers check each argument's type; repositories are named by id (the renderer never supplies a folder); hashes must look like hashes, so one can never be read as a git option; paths always follow `--`; compare paths must stay inside the repository's folder.
- **How git runs.** `runGit` uses `execFile` (no shell) with settings that keep output parseable whatever the user's config says (no colour, no external diff, no renames, no signatures) while their own config otherwise applies. It never asks anything in a terminal (`GIT_TERMINAL_PROMPT=0`) and takes no optional locks, so reading can't block the user's own git commands. On Windows a missing working folder fails exactly like missing git, so the data source checks the folder first.
- **Updates (installed app only).** `electron/main/updates.ts` drives electron-updater's `autoUpdater`: check at start and every 4 hours, download in the background, install on quit. A failed check is only logged. `update-downloaded` sends `IpcEvent.UpdateReady` to the window; the renderer also asks `GetReadyUpdate` once in case it missed it, and `InstallUpdate` calls `quitAndInstall`. `useUpdateNotice` turns that into the status bar's "Version X is ready · Restart now". Unpackaged runs (dev, tests) never check: there is no `app-update.yml`, and a test must never restart the app. The feed is `publish` in `electron-builder.yml` (GitHub), baked into `app-update.yml` at build; electron-builder never publishes itself. The release workflow, run by hand on `main` with a choice of patch, minor or major, works the version out from the newest published release's tag (`scripts/nextVersion.ts`), writes it into `package.json` on the runner only (the repository's says `0.0.0-dev`), and makes a draft release aimed at the tested commit. The tag `v<version>` only comes into being when the draft is published, which is also when installed apps can see it. The installer is unsigned, so `win.verifyUpdateCodeSignature: false`: electron-updater would skip the check anyway, and refuses outright from electron-builder 28.
- **Clone progress is an event.** IPC calls can't carry a callback, so `CloneRepository`'s handler sends `IpcEvent.CloneProgress` to the window that asked (`event.sender`), and `IpcGitDataSource.cloneRepository` subscribes through `onCloneProgress` for the length of the call. `IpcEvent` names are kept apart from `IpcChannel`, whose every entry must have a handler.
- **Signing in (fetch, pull, push, clone and deleting a remote branch only).** Those run with `network` access (`electron/main/git/network.ts`); every other command keeps `GCM_INTERACTIVE=never`, so it can never show a sign-in window. With network access, Git Credential Manager may show its own window for HTTPS, and git and ssh ask for passwords, passphrases and unknown host keys through Git for Windows' `git-askpass.exe` (found beside git: `git --exec-path`/../../bin), via `GIT_ASKPASS`, `SSH_ASKPASS` and `SSH_ASKPASS_REQUIRE=force` (ssh has no terminal). Git for Windows' own shell uses the same program. A spike confirmed that git's ssh, started from Node, calls it for a host-key question.
- **Stalls fail; slow transfers don't.** HTTPS gets `http.lowSpeedLimit=1000` / `http.lowSpeedTime=60`. ssh gets `GIT_SSH_COMMAND` with `ConnectTimeout=20`, `ServerAliveInterval=15` and `ServerAliveCountMax=4`, but only when the user hasn't chosen their own ssh (`GIT_SSH`, `GIT_SSH_COMMAND` or `core.sshCommand`, which always win). There is no overall timeout: a big fetch takes as long as it takes, and git may be waiting for the user to sign in.
- **Git check.** At startup `desktop.ts` asks for `getGitStatus()`, from `git --version`. Missing git, or older than 2.38 (`MINIMUM_GIT_VERSION`: merging needs `merge-tree --write-tree`), shows `GitRequired` instead of the app.
- **The repository list** is `repositories.json` in the data folder (`RepositoryStore`): stable random ids, the order added, atomic writes, and a refusal to overwrite a file it can't read.
- **The preload is CommonJS** (`out/preload/index.cjs`) even though the project is ESM. Electron can't load an ES module as a sandboxed preload. The main process is ESM.
- **Layout is non-default for electron-vite.** It expects `src/main`, `src/preload` and `src/renderer`. We keep the browser app at the root and set every entry in `electron.vite.config.ts`: the renderer builds `desktop.html` and spreads `vite.config.ts` (plugins and build options) so both hosts compile the same app; main and preload resolve the `@/` alias for shared code.
- **Dev vs packaged.** `npm run dev:app` serves the renderer from Vite on port 5173 (`ELECTRON_RENDERER_URL` + `/desktop.html`) with hot reload. A packaged build always loads `out/renderer/desktop.html` from disk and ignores that variable.
- **Window size.** Sizes are content sizes (`useContentSize`). The minimum is 1024×640, the smallest size at which the layout fits without page scroll; both e2e suites check it.
- **Packaging.** `electron-builder.yml` packages only `out/**` and `package.json`. Vue is bundled into the renderer, so every npm package is a dev dependency and the installer ships no `node_modules`. The appId `com.echel.gitmanager` must match `APP_USER_MODEL_ID` in the main process.
- **Offline and locked down.** Fonts are bundled, and the page carries a Content-Security-Policy as a `<meta>` tag (a `file://` page has no response headers). The built app's policy is `default-src 'none'` with scripts, styles, fonts, images and connections allowed only from the app's own files: no inline code, no `eval`, no other hosts. The dev server's policy also allows inline styles, because Vite injects imported CSS as `<style>` tags. Vite never inlines assets as `data:` URLs (`assetsInlineLimit: 0`), since the policy would block them. A renderer feature that needs the network would have to widen the policy deliberately; auto-update doesn't, since it runs in the main process.
- **Icon.** `build/icon.svg` is the artwork for 48 px and up. `build/icon-small.svg` is a full-bleed version with a larger glyph and heavier strokes for 32 px and below, where the large artwork loses legibility. `npm run icon` renders both with Playwright's Chromium at nine sizes from 16 to 256 px and packs them into `build/icon.ico` (PNG entries), which is committed. electron-builder embeds it in the exe and the installer. The main process also sets it as the window icon, which matters in dev mode, where the running exe is `electron.exe`. The browser tab uses `icon-small.svg` as its favicon.
- **User data.** The installed app keeps its data, including `repositories.json`, in `%APPDATA%\git-manager` (named after `package.json`); uninstalling leaves it behind. Unpackaged runs (`dev:app`, tests) use `%APPDATA%\git-manager-dev`, or the folder in `GIT_MANAGER_USER_DATA`, so they never touch the installed app's list.

## Theming and layout

- All colours are Tailwind theme tokens in `src/style.css` (`--color-gm-*`, used as `bg-gm-*`, `text-gm-*`, `border-gm-*`). Components use only these tokens, never raw hex values. The one exception is the lane colours in `lib/graph.ts`, which are drawn as SVG strokes.
- `App` accepts an optional `accent` prop, which overrides `--color-gm-accent` on the root element.
- Fonts: Inter for the interface and JetBrains Mono for code, hashes and paths. Both are bundled variable fonts imported in `src/main.ts` (families `'Inter Variable'` and `'JetBrains Mono Variable'` in the `@theme` tokens), so one file per script subset covers every weight and nothing loads from another host.
- Above 860px the window is fixed-height with a minimum of 640px, matching the desktop app's minimum window size. The sidebar (260px basis) and main column sit in a flex row that does **not** wrap there: a wrapping row takes its height from its content, which would let a long history push the diff panel off the window. The history takes the space the diff panel leaves (at least 220px) and scrolls inside; the diff panel is 400px and shrinks to 240px if it has to.
- **Resizable panes (above 860px).** Four `PaneDivider`s sit on the pane boundaries: sidebar | main, repositories / branches, history / diff panel, file list | diff. A divider takes no layout space (negative margins straddle the shared border) and measures the layout itself: the pane it controls (`controls: 'previous' | 'next'`) and their parent, so a drag or arrow key keeps the pane within `PANE_LIMITS` (`lib/paneLayout.ts`): its own minimum, and a reserve for the neighbour (the main area keeps 720px so the file list and diff stay side by side; the diff column 480px; History 220px; the branches 140px). It emits a size; `usePaneSizes` keeps it per pane (null = untouched: the pane's own flex sizing, exactly as before), saves the set to `localStorage` (`gm.paneSizes`; in Electron that lives in the data folder), and publishes it as `--gm-*-size` on App's root. A sized pane gets an `!important` flex class, gated on `min-[860px]:`, whose `min(size, 100% − reserve)` keeps a size remembered from a larger window from crowding the neighbour out. Those reserves are written into the classes in `App.vue`/`DiffPanel.vue` as well as in `PANE_LIMITS`; change both together. Dividers are `role="separator"` with `aria-valuenow/min/max` kept current by a `ResizeObserver`.
- Below 860px the row wraps, the columns stack, and the page stops being a fixed full-height window (`max-[860px]:h-auto`) and scrolls normally. The commit table keeps a minimum width of 760px and scrolls sideways inside its own pane, so the page itself never scrolls horizontally.
- In a history row, branch badges and the message share the description column: the message gives up space first (down to 8 characters), then the badges shrink with an ellipsis and show their full name as a tooltip.

## Testing

| Layer | Where | What it proves |
|---|---|---|
| Pure logic | `src/lib/__tests__/` | Diff rows, inversion, diff parsing, lane layout (including the design's graph), graph geometry, formatting |
| State | `src/composables/__tests__/` | The behavioural rules above, including refresh after outside changes, out-of-order responses (`heldSource.ts` holds chosen calls back and releases them in any order) and a failure in each area |
| Contract | `src/services/__tests__/`, `electron/main/git/__tests__/` | The rules every `GitDataSource` must follow, run against the mock and against real git on fixture repositories (merge, deletion, binary, no trailing newline, accented path, remote one behind, empty repository, detached HEAD), plus exact checks of what git returns for each |
| Main process | `electron/main/**/__tests__/` | Start-up on a stand-in Electron (`fakeElectron.ts`): what happens before and after Electron is ready, in an installed and an unpackaged run; the window's size and security settings; the native pickers. Output parsers, the git version check, the repository store, the network setup (what git itself sees, via an alias that prints its environment; the user's `core.sshCommand` respected), and the IPC handlers' argument checks and answers (with a stand-in for `ipcMain`). Fetch, pull and push run on a fixture with a bare `origin` and a colleague's clone that pushes to it; a stand-in `core.sshCommand` records that each of them lets ssh ask for sign-in |
| Preload | `electron/preload/__tests__/` | The bridge joined to the real IPC handlers: every call reaches the data source with its arguments and brings the answer back, failures arrive as git's own message, and clone progress and update news are heard only while subscribed |
| Renderer source | `src/services/__tests__/IpcGitDataSource.spec.ts` | Every call reaches the bridge with its arguments, as plain copies |
| Entries | `src/__tests__/{main,desktop,mountApp}.spec.ts` | The browser entry mounts the app on the sample data; the desktop entry mounts it on the installed git, or the git-required screen, and never imports the sample data |
| Components | `src/components/**/__tests__/` | Each component renders its props and emits the right events |
| Wiring | `src/__tests__/App.spec.ts` | `App` connects composable and components (clicks reach the source; results reach the screen) |
| Acceptance | `e2e/git-manager.spec.ts` | Each capability driven through the real UI in Chromium, including the phone-width and smallest-desktop layouts |
| Desktop acceptance | `e2e-electron/app.spec.ts` | The built app on a fixture repository: browsing a merge, a binary file, a diff and a branch through the UI; a commit and a branch switch made outside the app appearing on F5 and on focus; adding (with Electron's folder dialog stubbed in main), removing, first run and a missing folder, with the saved list checked; checking out a local branch, a remote one (tracking checked in git) and a refusal over uncommitted changes, and the leave-commits dialog (Cancel focused, Esc, Switch anyway); Fetch bringing in a colleague's commit, Pull fast-forwarding and refusing diverged branches, Push sending, refused when behind, and publishing a new branch, each checked in git; creating a branch from a remote branch (tracking nothing, checked in git), at an older commit without switching, a switch git refuses (nothing created), and one whose post-checkout hook fails (created all the same); deleting a local branch, one whose commits are nowhere else (asked; Esc, Delete), a remote one with its local copy, one a colleague pushed to meanwhile (refused), origin's default branch (asked about, refused by origin) and one the repository only still lists as the default (deleted), each checked in git and on origin; the checked-out branch known though a tag has its name, its bin saying why from the keyboard; "Deleting…" on the branch being deleted, not on a row selected meanwhile; no menu and no DevTools with `GIT_MANAGER_NO_DEV_TOOLS=1`, both present otherwise; the git-required screen with no git on the PATH; no sample data in the bundle; plus the bridge, no Node globals, the minimum window, offline fonts and the strict CSP |
| Icon | `scripts/__tests__/{ico,iconImages,build-icon}.spec.ts` | The .ico layout Windows reads, and that the committed `build/icon.ico` has every size as a PNG; that each size is drawn from the artwork meant for it, and the browser is closed whatever happens |
| Release version | `scripts/__tests__/{nextVersion,next-version}.spec.ts` | The next version is the highest `vX.Y.Z` tag by number (not text or order) raised by the chosen step, ignoring other tags and starting from 0.0.0; the workflow's tag list is read with either line ending and a choice other than patch, minor or major is refused; the script hands its argument and stdin over and prints only the version |
| Build config | `config/__tests__/` | The content security policy: what the build allows, the one thing dev adds, and where the plugin puts the tag |

`npm run test:coverage` runs the unit, component and wiring layers under V8 coverage and fails below 99% of statements, branches, functions or lines, counted over every file in `src/`, `electron/`, `config/` and `scripts/`. Nothing is excluded and no line is marked to be ignored. The release workflow runs it in place of `npm test`, so a release can't be cut below those thresholds, and so does every pull request into `dev` or `main` (`unit-tests.yml`, a required check), so nothing merges below them either. Vitest strips types without checking them, so a second required check, `typecheck.yml`, runs `npm run typecheck` on every pull request too. What stays uncovered is code that can't run by design: fallbacks the type checker asks for on values that are always there, and refusals for things git doesn't do (reporting a push or a merge as done without doing it).

The browser suite also checks that the page loads nothing from other hosts, renders in the bundled fonts, has the favicon, and that its dev policy blocks injected scripts with no violations. Playwright can't check that `eval` is blocked: its own evaluations go through DevTools, which the policy exempts, so the tests assert the `script-src` directive instead.

The browser suite runs against Vite; the desktop suite runs against `out/`, so `npm run test:e2e:app` builds first. Each desktop test gets its own data folder (`GIT_MANAGER_USER_DATA`) listing the fixtures; the fixtures are built, and the app under test runs git, with an empty global git config so the developer's own settings (hooks, aliases) can't change them. Playwright's key presses reach the page through DevTools, not the window, so Electron's menu shortcuts (Ctrl+R, Ctrl+Shift+I) can't be pressed in a test; the suite checks the menu and DevTools directly, and the installer check tries the keys. Playwright starts its own Vite server on port 4317 with `--strictPort` and `reuseExistingServer: false`. That way it fails loudly instead of testing some other app that happens to be on the port.

Stable selectors for the tests are roles and labels first, then `data-testid`. A repository's button name starts with its name and its Remove button's with "Remove", so match repository buttons with an anchored pattern (`/^name/`). The `data-testid`s are `header-repo`, `header-branch`, `unified-diff`, `side-by-side-diff`, `left-label`, `right-label`, `commit-description`, `toasts`. Diff rows, branch badges and toasts also expose `data-kind`, and side-by-side cells expose `data-side` and `data-cell`.

## Known limitations

- Pull only fast-forwards (diverged branches are offered as a merge); rebasing is left to a terminal. A merge names its branch as the branch list does, so a name that is both a local branch and a remote one (a local branch called `origin/main`) means the local branch, as it does to git: the dialog offers it once and, when it is picked, says which branch that is and how to merge the other (rename or delete the local one), and Pull refuses to offer an upstream shadowed that way, saying the same. Merge commits run no commit hooks, the result can’t be built or tested before it’s committed, and conflicts in deleted, renamed-both-ways, binary, LFS, non-UTF-8 or non-regular files are left to a terminal. Custom merge drivers and rerere aren’t tested. Push goes to the branch's upstream only (not `remote.pushDefault` or `branch.*.pushRemote`) and never forces.
- Git's sign-in windows (Git Credential Manager, `git-askpass.exe`) are never seen by a test: the tests prove ssh is told to use them, and a person checks that they appear. Fetch, pull and push have been run against local remotes only in tests.
- With the user's own ssh command, ssh gets no stall timeouts (theirs wins). Git's refusals are reworded only in English.
- Checkout has no timeout: a slow `post-checkout` hook or an LFS download shows "Switching…" until git finishes, since killing a checkout halfway is worse. Git's prompts are off, so an LFS download that needs to sign in fails. Submodules aren't updated on a switch or by a merge (git's default): a merge moves the pointer and leaves the submodule's own checkout as it was. Git's refusal is reworded only in English; in another language its first line is shown as is.
- The history loads 200 commits at a time ("Show more commits"), and the list isn't virtualized, so thousands of rows get slow. Each page re-reads the whole history from the top, since the lane layout depends on everything above. `git status` on a very large working tree can still be slow.
- A merge shows only what it brought into its first parent. Copies aren't detected (only renames).
- Branches beyond 8 lanes share the last lane.
- Not covered by tests: submodules, Git LFS, a worktree opened directly, a damaged `.git`.
- The installer is unsigned. There is no auto-update yet.
