# CLAUDE.md

Vue 3 + TypeScript + Vite + Tailwind v4 single-screen git client UI, hosted two ways: in a browser on in-memory sample data (`MockGitDataSource`), and as a Windows-only Electron app (electron-vite + electron-builder) that reads real repositories with the user's installed git CLI in the main process (`GitCliDataSource`, no JGit/Java backend). The desktop app can clone repositories, create, check out and delete branches, fetch, pull (fast-forward only), push, and merge branches, resolving conflicts in the app. Deep dive: `docs/ARCHITECTURE.md`.

## Commands (PowerShell)

```powershell
npm install
npm run dev            # Vite dev server (http://localhost:5173 by default)
npm test               # Vitest, jsdom — unit + component + App wiring
npm run test:watch     # Vitest in watch mode
npm run test:coverage  # the same tests, measured (V8): fails under 99% statements, branches, functions or lines; report in coverage/
npm run test:e2e       # Playwright; starts its own Vite on 4317 (--strictPort)
npm run typecheck      # vue-tsc -b (app, vitest, node, electron project references)
npm run build          # vue-tsc -b && vite build → dist/
npm run dev:app        # electron-vite dev: Electron window, renderer from Vite on 5173
npm run build:app      # vue-tsc -b && electron-vite build → out/
npm run test:e2e:app   # electron-vite build, then Playwright against out/ (playwright.electron.config.ts)
npm run dist           # build:app, then electron-builder NSIS installer → release/ (never publishes)
gh workflow run release.yml --ref main -f bump=patch   # release (patch|minor|major; same as Actions → Release → Run workflow); never edit the version
npm run icon           # node scripts/build-icon.ts: build/icon*.svg → build/icon.ico (committed)
```

- First e2e run on a machine: `npx playwright install chromium`.
- One desktop e2e test without the full suite: `npx electron-vite build`, then `npx playwright test -c playwright.electron.config.ts -g "<title>"` (add `--repeat-each 20` to chase a flake). `test:e2e:app` always rebuilds first.
- `.claude/launch.json` config `git-manager-ui` = dev server on 5173 (`--strictPort`) for the preview pane.
- "Done" = typecheck + `npm test` + `npm run test:e2e` + `npm run test:e2e:app` all green, plus a visual spot-check for UI changes. `npm run test:coverage` must still pass its thresholds.
- Stop dev-mode Electron by command-line match: `Get-CimInstance Win32_Process | Where-Object CommandLine -match 'GitManager[^\\]*\\node_modules' | Stop-Process`.

## Structure

```
src/types/git.ts                 contract types, one per call (Repository, Branches, HistoryPage, FileChange, Hunk; GraphRow)
src/services/GitDataSource.ts    ONLY boundary to git (interface): one call per view area
src/services/MockGitDataSource.ts  browser: sample-data impl (own copy of samples); checkout and push really change it, fetch/pull find nothing new
src/services/IpcGitDataSource.ts desktop: forwards to window.gitManager.git (plain copies)
src/services/__tests__/gitDataSourceContract.ts  rules every data source must pass (run on mock AND real git)
src/main.ts / src/desktop.ts     entries: browser (index.html, mock, all operations) / desktop (desktop.html, git check + IPC, all operations)
src/mountApp.ts                  mounts App or GitRequired (returns the Vue app, so a test can unmount it); fonts + styles
src/data/sample*.ts              sample repos stored whole (sampleTypes.ts), diffs, SAMPLE_COMPARE_PATHS
src/composables/latestLoad.ts    one async area: value + loading, only the latest load applies
src/composables/useGitManager.ts ALL state, derived state, actions
src/composables/mergeFlow.ts     the merge dialog + resolver state and actions (created by useGitManager, returned as part of it)
src/composables/deleteFlow.ts    deleting a branch: preview, when to ask, the local copy, saved merges (created by useGitManager, like mergeFlow)
src/composables/mergeDrafts.ts   a merge being resolved, saved per repository in localStorage
src/composables/reporter.ts      Reporter (info/notice/warn/failure/retract): how code tells the user things; useReporter decides where each appears
src/composables/toasts.ts        toasts, one of the reporter's ways of showing a message (never raised directly)
src/composables/usePaneSizes.ts  dragged pane sizes (layout, not git state): localStorage + --gm-*-size CSS vars
src/composables/browserStorage.ts  the browser's localStorage, or null where there is none or it is refused (merge drafts and pane sizes use it)
src/lib/{diff,graph,format}.ts   pure functions (diff rows, graph geometry, labels)
src/lib/checkout.ts              checkout wording + names (switchedMessage, withHookFailure, localNameOf, remotesToCheckOut, destinationOf)
src/lib/refs.ts                  remote branch names: splitRemoteBranch, remoteNamesOf, refKind (badge: head/remote/local by the branch list)
src/lib/deleteBranch.ts          delete wording + refusals (both sources, branch list)
src/lib/newBranch.ts             branchNameProblem (git's ref rules + names taken, case-insensitive) and createdBranchMessage, for the dialog and both sources
src/lib/remoteOperations.ts      fetch/pull/push wording (both sources) + remoteChanges (before/after a fetch)
src/lib/laneLayout.ts            parents → GraphRow (lane 0 = primary branch line; ≤ 8 lanes)
src/lib/laneTable.ts             LaneTable: which commits each lane is heading to, while layoutLanes runs
src/lib/parseDiff.ts             git diff output → Hunk[]
src/lib/merge.ts                 merge wording shared by both sources, mergeRefusal, mergeSummary
src/lib/mergeChunks.ts           three-way merge into chunks (Myers diff), the user's choices, result text, carryChoices
src/lib/mergeRibbon.ts           ribbonPath: a ribbon's SVG outline from measured extents (MergeResolver measures)
src/lib/paneLayout.ts            PANE_LIMITS (min + neighbour's reserve), clamping, arrow-key steps, saved sizes
src/components/**                presentational: props in, emits out
src/components/merge/**          the resolver: MergeResolver (layout, ribbons, keys), MergeConflictBlock, MergeGutter, MergePaneLines
src/App.vue                      wires composable ↔ components; layout
src/style.css                    @theme tokens (--color-gm-*), base styles
src/types/bridge.ts              GitManagerBridge: window.gitManager (preload ↔ renderer contract)
electron/main/index.ts           Electron main's entry: hands the real Electron, updater and built-file paths to startApp, nothing else
electron/main/startApp.ts        start-up, on an injected ElectronLike: data folder, app id, menu, then (when ready) store, IPC, updates, window
electron/main/runMode.ts         runModeOf(isPackaged, env): developer tools, dev-server page, data folder, whether it updates itself
electron/main/mainWindow.ts      the window: size, security settings, no navigation or pop-ups, which page it loads
electron/main/pickers.ts         native folder and file pickers over the app window
electron/main/ipc.ts             handler per channel: type checks, IpcResult envelopes (testable without Electron)
electron/main/repositoryStore.ts repositories.json in userData
electron/main/updates.ts         auto-update (packaged only): check at start + every 4 h, download, offer restart
.github/branch-protection/*.json each branch's protection (dev, main): PUT body for gh api, applied by hand (README); requires the checks "Unit tests under coverage" and "Typecheck"
.github/workflows/unit-tests.yml every PR into dev/main: npm run test:coverage on Windows; its job name is a required check (rename → update both protection files)
.github/workflows/typecheck.yml  every PR into dev/main: npm run typecheck on Windows; its job name is a required check, likewise
.github/workflows/release.yml    Run workflow (main only, bump: patch|minor|major) → next version from the tags (scripts/nextVersion.ts) → free? → package.json on the runner → all suites (unit under coverage: below 99% fails) → build → draft release, no tag until published
electron/main/git/               GitCliDataSource, runGit, parsers, git version check; __tests__/fixtures.ts
electron/main/git/processTree.ts stopProcessTree: taskkill /T on Windows, kill elsewhere (platform is a parameter, so both are tested anywhere)
electron/main/git/network.ts     how fetch/pull/push run: askpass (askpassFinder: looked up once) + GCM allowed, stall limits, user's ssh respected
electron/main/git/fetchHead.ts   last fetch time (FETCH_HEAD's), and putting FETCH_HEAD back after a failed fetch
electron/main/git/cloneInto.ts   clone: planClone (checks before git) + cloneInto (progress, cancel, clean-up)
src/lib/clone.ts                 clone rules shared by both sources: URL/name checks, name from URL, progress parsing, CLONE_CANCELLED
electron/main/git/merge.ts       merge without touching the working tree: merge-tree → blobs + private index + commit-tree → merge --ff-only
electron/main/git/deleteBranch.ts delete: preview (commits only it reaches, local copy), branch -D, push with a lease on the previewed tip
electron/main/git/compareSides.ts compare: each CompareSide onto disk (branch version as bytes into a temp folder), then diff --no-index
electron/preload/index.ts        contextBridge → window.gitManager (the entry: exposes createBridge(ipcRenderer))
electron/preload/bridge.ts       createBridge(ipc): every GitManagerBridge method as one IPC call or event subscription
electron/shared/channels.ts      IPC channel names (main + preload)
electron.vite.config.ts         desktop build; renderer spreads vite.config.ts
electron-builder.yml             NSIS installer config
config/contentSecurityPolicy.ts  Vite plugin: CSP <meta> (strict build policy; dev adds inline styles)
build/icon.svg, icon-small.svg   app icon artwork (≥48 px / ≤32 px); icon.ico is generated from them
scripts/{build-icon,iconImages,ico}.ts  `npm run icon` entry (real Chromium, real files) + how the icon is drawn (browser injected) + .ico packer; run under Node directly
scripts/{next-version,nextVersion}.ts  release.yml's version: entry (argument + tags on stdin) + the working-out (highest vX.Y.Z tag, raised by patch/minor/major)
e2e/git-manager.spec.ts          Playwright acceptance tests (browser)
e2e/support/pageChecks.ts        page checks shared by both e2e suites (origins, fonts, CSP)
e2e-electron/app.spec.ts         Playwright acceptance tests (built Electron app)
```

Unit/component tests follow the create-vue layout: `src/<dir>/X.ts` ↔ `src/<dir>/__tests__/X.spec.ts` (import the subject as `../X`); `electron/`, `scripts/` and `config/` do the same. Playwright specs live in `e2e/` (browser) and `e2e-electron/` (desktop). `tsconfig.app.json` excludes `src/**/__tests__/*`; `tsconfig.vitest.json` includes only them.

## Architecture rules

- Components never call `GitDataSource` and hold no shared state. New behaviour → action/computed in `useGitManager`, wired in `App.vue`.
- Line/geometry logic lives in `src/lib/` (pure, unit-tested); components only render rows.
- Real git = new `GitDataSource` impl passed to `App` in `src/main.ts`. Don't leak backend concerns above the service layer.
- Renderer reaches Electron only through `window.gitManager` (`GitManagerBridge`). New main-process capability → channel in `channels.ts`, handler in `ipc.ts` (check every argument's type; answer `IpcResult`), method on the bridge type + `electron/preload/bridge.ts` (`call()` unwraps), test in `electron/main/__tests__/ipc.spec.ts` (it asserts every channel has a handler) and a row in `GIT_CALLS` in `electron/preload/__tests__/bridge.spec.ts` (it joins the bridge to the real handlers, and fails for a bridge method with no row). Every bridge method is async.
- **Entry files hold no logic.** `electron/main/index.ts`, `electron/preload/index.ts`, `src/main.ts`, `src/desktop.ts` and `scripts/build-icon.ts` only hand the real thing (Electron, `ipcRenderer`, the bridge, Chromium) to a module that takes it as a parameter. Anything with a decision in it goes in that module, behind a narrow interface named for what it stands in for (`ElectronLike`, `AppLike`, `WindowLike`, `IpcRendererLike`, `UpdaterLike`, `IconBrowser`), so it is tested with a fake and never with `vi.mock`. `vi.mock` is only for the entry files' own specs.
- Nothing from the renderer reaches git unchecked: repositories by id only (never a folder), hashes match `COMMIT_HASH`, paths after `--`, compare paths inside the repo (or a branch git listed, or a file picked in main, by id: `PickedFiles`). Run git only through `runGit` (execFile, no shell).
- Browser mode keeps `MockGitDataSource`; the desktop entry (`src/desktop.ts`) must never import sample data — e2e-electron greps the built bundle.
- `App`'s `operations` prop (`RepositoryOperation[]`; `ALL_OPERATIONS` from both entries) decides which write buttons show. Don't offer an operation before it exists in `GitCliDataSource`.
- Checkout targets are `{ local }` / `{ remote }`, checked against `for-each-ref`'s list before reaching git. `confirm` results (leaving a detached HEAD's commits) go through `pendingCheckout` + `ConfirmDialog`; one operation at a time (`operationRunning`, refresh skipped meanwhile). Anything crossing IPC must be a plain object: Vue refs hold proxies, which IPC can't clone.
- Graph layout (`GraphRow`) is supplied by the data source via `layoutLanes`; the UI never assigns lanes. Up to `MAX_LANES` (8); `LANE_COLORS` has one colour per lane. Layout depends on the page, so compare commits without `graph` across pages.
- Branch → commit lookup is by `tipHash`, never index.
- Composable invariants (tested; change deliberately):
  - selection change resets file index + closes compare; a refresh doesn't close it (it re-reads the compared files), even when the selected commit has gone;
  - compare forces `diffMode = 'simple'` and ignores `setDiffMode`;
  - every async area (branches, history, files, diff, compare, merge preview, unfinished operation) goes through `latestLoad`, so stale responses are dropped;
  - a failed load → `report.failure("Couldn’t load <area>: …")` and only that area empties;
  - local state (`currentBranch`, `lastFetch`) changes only after the source resolves;
  - operation failures → `report.failure("Failed: …")` (so git refusals are worded to follow "Failed: ");
  - one operation at a time (`runningOperation` says which; its button says "Fetching…" etc.), and every operation waits for a running refresh;
  - fetch/pull/push re-read everything afterwards, after a failure too (a refused pull has still fetched);
  - a refresh reads the selection when its history arrives, so a click made meanwhile is kept;
  - a refresh is skipped while a repository opens (its reload would replace the opening one), and loads the selected commit's files or diff again only if they failed.
- **A merge touches nothing until Complete merge.** Don't add a step that writes the working tree, the index or a ref before `moveBranchTo` in `merge.ts`. The session lives in the composable (`mergeSession`, replaced whole, saved by `mergeDrafts`); while it's open the header is locked (`locked`). Merge calls carry the checked-out branch and commits the preview saw (`MergeRequest`), and are refused if any changed. Resolutions are stored with `--no-filters` (they are blob text, not working-tree text), and chunk lines keep their endings (`lineText` to show one). A saved merge is dropped only by the user or when nothing is left it could apply to: one is kept per repository, so starting another with conflicts while one waits asks first (`mergeDialog.waiting`, `mergeReplacePending`), and an open Merge dialog keeps a waiting one off screen.
- Never load a whole repository: add a narrow `GitDataSource` call per new view area, add its rules to the contract suite, and load it through `latestLoad`. History starts at `HISTORY_LIMIT` and grows by it per `showMoreHistory`; the data source always re-reads from the newest commit (layout depends on the whole page).
- Refresh (window focus, F5) uses `latestLoad.refresh`, which keeps the value on screen; never `run` for reloading what the user is looking at, or the pane flashes "Loading…". Keep selection by hash, not index.
- Composable tests that need slow or out-of-order responses use `heldSource()` (`src/composables/__tests__/heldSource.ts`).
- Data sources send full hashes and ISO timestamps; the UI formats (`shortHash`, `commitDateLabel`, `lastFetchLabel` against `useNow`). `currentBranch` is null for a detached HEAD; `problem` marks an unreadable repository instead of failing the list.
- No router, no Pinia — single screen. Revisit only if a second screen needs shared state.

## Conventions

- `<script setup lang="ts">` SFCs only; `@/` alias = `src/`.
- Colours: use `gm-*` Tailwind tokens (`bg-gm-main`, `text-gm-muted`, …). No raw hex in components. Exception: lane colours in `lib/graph.ts` (SVG strokes, fixed by lane, independent of accent).
- New colour → add `--color-gm-*` to `@theme` in `src/style.css`.
- **Tell the user things through the `Reporter`** (`src/composables/reporter.ts`; `report` in `useGitManager`, `host.report` in `mergeFlow`), choosing the level by what the message means: `info` (running commentary), `notice` (news they didn't ask for and shouldn't miss), `warn` (something won't go as expected, or couldn't be kept), `failure` (what they asked for didn't happen); `retract` takes back one that no longer holds (with the same `{ repository }` it was said about). Never write `status` or raise a toast directly: where each level appears is decided in one place, `useReporter`. Today every message is the status bar's line, and a notice, warning or failure is also a toast that stays until dismissed, because the status bar is easy to overlook. Pass `{ repository }` for anything about a repository (the user may have opened another by the time they read it), and `{ alreadyShown: true }` when a dialog or the pane itself is showing it.
- Monospace (`font-mono`, JetBrains Mono) for hashes, paths, code; Inter for UI. Both are bundled Fontsource variable fonts (families `'Inter Variable'`, `'JetBrains Mono Variable'`) imported in `src/main.ts`. Never load anything from another host.
- Responsive: `max-[860px]:` variant is the narrow breakpoint. Page must never scroll horizontally (e2e enforces at phone width); wide content scrolls inside its own pane.
- Smallest desktop size is 1024×640 content (Electron `minWidth`/`minHeight` with `useContentSize`; root `min-h-[640px]`). Both e2e suites assert no page scroll there — change all three together.
- Test selectors: role/label first; repository buttons by anchored name (`/^name/`), since each row's Remove button is named "Remove name from the list"; then `data-testid` (`header-repo`, `header-branch`, `unified-diff`, `side-by-side-diff`, `left-label`, `right-label`, `commit-description`, `branch-hash`, `toasts`; in the delete question `commits-lost`, `saved-merge-lost`, `listed-as-default`, `may-sign-in`); a branch button's name is the branch (plus HEAD/sync label), and its tip hash is the button's accessible *description*, so name matches never include it; diff rows, branch badges and toasts expose `data-kind`, side-by-side cells `data-side`/`data-cell`.
- Pane sizes: `PaneDivider` (between two panes, measures them itself) → `usePaneSizes` in App → `--gm-*-size` vars + an `!important`, `min-[860px]:`-gated flex class on the sized pane. The reserves in those classes' `min(…, 100% - Npx)` duplicate `PANE_LIMITS`; change both together. A null size means the pane's own default flex sizing, so the default layout is unchanged. jsdom has no `PointerEvent`: `PaneDivider.spec` dispatches MouseEvents with a `pointerId`.
- Every new capability gets: lib/composable unit test, component test, `src/__tests__/App.spec.ts` wiring test if it crosses components, and a Playwright test that drives the UI.
- **Coverage is 99% on all four measures, with nothing excluded** (`coverage` in `vitest.config.ts`: every file under `src/`, `electron/`, `config/` and `scripts/`, tested or not). The release workflow runs `npm run test:coverage` in place of `npm test`, so a release can't be cut below it; so does every pull request into `dev` or `main` (`unit-tests.yml`, a required check), so a pull request can't merge below it either. No `v8 ignore` comments and no tests that assert nothing. The last percent is code no test can reach on purpose: guards the type checker asks for (`?? ''` on something always there), and "can't happen" refusals (git reporting success without doing the thing). A new line that can only be reached by a contrived test is a sign to restructure it, not to add it to that percent.

## Constraints / quirks

- **TypeScript pinned `~6.0`.** TS 7 is the native compiler; `vue-tsc` 3 needs the JS compiler API. Don't bump without checking vue-tsc support.
- **Tailwind v4 is CSS-configured** (`@theme`, `@utility`, `@layer base` in `src/style.css`). There is no `tailwind.config.js`.
- **`toRaw(props.source)` in `App.vue` is required.** VTU/parents pass props as reactive proxies; `MockGitDataSource` uses `structuredClone`, which throws on proxies.
- **Playwright `reuseExistingServer: false` on port 4317** on purpose — another local Vite app may own a common port; tests must never hit a foreign server.
- `tsconfig.node.json` includes the `DOM` lib because e2e specs use `document` inside `page.evaluate`.
- **Preload is bundled as CommonJS** (`out/preload/index.cjs`, `output.format: 'cjs'`): Electron can't load an ESM preload in a sandboxed window. Main stays ESM. The preload path in main must match.
- **Window security is tested** (`e2e-electron`): `contextIsolation`, `sandbox`, no `nodeIntegration`, navigation and pop-ups denied. Don't relax these to make something work; add a bridge method instead.
- **Packaged builds have no menu and no DevTools** (`Menu.setApplicationMenu(null)` before ready, `devTools: false`); unpackaged runs keep both. `GIT_MANAGER_NO_DEV_TOOLS=1` gives an unpackaged run the packaged behaviour (e2e uses it). Playwright key presses don't reach Electron's menu accelerators, so Ctrl+R/Ctrl+Shift+I are checked by hand on the installer.
- **jsdom has no `HTMLDialogElement.showModal`/`close`**: component tests stub them; the real modal behaviour is covered in Playwright.
- **Chromium closes a modal dialog on the third Esc in a row, even when its `cancel` was prevented.** A dialog that refuses to close while something runs (`MergeDialog`, `CloneDialog`) therefore handles `close` too, and calls `showModal()` again while it should be open; otherwise the app's state says open, nothing is on screen, and the button that opens it does nothing. e2e-electron proves it with `answerSlowly`, which swaps one IPC handler for a slow answer so that a call is still running.
- Specs under `electron/`, `scripts/` and `config/` start with `// @vitest-environment node` (Vitest's default is jsdom, from the shared config).
- **Real-git tests of Windows-only behaviour are skipped elsewhere** (`it.skipIf(process.platform !== 'win32')`, each with a comment saying why): `git-askpass.exe` beside Git for Windows and ssh told to use it, `taskkill /T` ending the ssh a cancelled clone started, a drive-letter path refused by Compare. Where the behaviour has a Linux form, a counterpart runs only off Windows (`skipIf(process.platform === 'win32')`: no sign-in window set), so each platform skips two (Windows) or four (Linux), never a test that should run there. Anything else must pass everywhere: write paths with `join`/`fixtures.root` rather than `C:/…` or `\\`, and give hooks `mode: 0o755`, since git off Windows silently skips a hook without its executable bit. The suite and `test:coverage` pass on Linux (`node:24` in Docker, as a non-root user); the one line covered on Windows only is `processTree.ts`'s real `taskkill` launcher. What differs by platform in product code takes the platform as a parameter (`stopProcessTree`, `askpassFinder`) and is tested both ways everywhere. The Windows figure is still the one CI counts. Both Playwright suites pass on Linux too; e2e-electron needs `xvfb-run`, and `ELECTRON_DISABLE_SANDBOX=1` when run as root.
- **Status starts as "Ready" before anything loads**, so waiting for it in e2e doesn't mean the history is on screen. Wait for content (the diff viewer's commit heading) before clicking things that need it.
- **All npm packages are devDependencies**, Vue included: electron-vite bundles everything into `out/`, and electron-builder packages only `out/**` + `package.json`.
- **appId `com.echel.gitmanager`** in `electron-builder.yml` must match `APP_USER_MODEL_ID` in `electron/main/startApp.ts` (`startApp.spec.ts` reads the yml and checks).
- **Content-Security-Policy is a `<meta>` tag** (file:// has no headers), injected by `config/contentSecurityPolicy.ts`. Build: `default-src 'none'`, everything else `'self'`, no `unsafe-*`. Dev adds only `style-src 'unsafe-inline'` (Vite's injected CSS). Both e2e suites assert no violations; a new resource type or host means widening the policy deliberately.
- **`assetsInlineLimit: 0`**: Vite would otherwise inline small assets as `data:` URLs, which the CSP blocks (one font subset silently fell back). `electron.vite.config.ts` must spread `viteConfig.build`, not replace it.
- **Playwright can't test eval blocking**: its evaluations go through DevTools, which is exempt from the CSP's eval ban. Tests assert the `script-src` directive instead.
- **`build/icon.ico` is generated and committed**: edit the SVGs, run `npm run icon`. Entries are PNG; .NET's old `System.Drawing.Icon` can't read them below 256 px, but Windows (WIC, Explorer) and electron-builder can.
- `scripts/*.ts` run under Node's type stripping: explicit `.ts` import extensions (`allowImportingTsExtensions` in `tsconfig.node.json`) and erasable syntax only (no enums, no parameter properties).
- **Unpackaged runs use a separate data folder** (`%APPDATA%\git-manager-dev`, or `GIT_MANAGER_USER_DATA`), never the installed app's `repositories.json`. e2e-electron gives each test its own temp folder; stub the folder picker with `app.evaluate(({ dialog }) => { dialog.showOpenDialog = ... })`.
- **CI differs from this machine in two ways that bit**: GitHub's Windows runner has TEMP as an 8.3 short path (`C:\Users\RUNNER~1`) while git reports long paths, so `createFixtures` takes the `realpath` of its root; and it runs a much newer git (2.56 vs 2.46), whose `push <path>` moves the matching remote-tracking branch. Don't lean on git-version-specific side effects in tests: set up the state explicitly (`update-ref`). Its screen is also too small for the 1440-wide default window (it opens ~1024 wide): an e2e-electron test that needs room sets the window size itself (`setContentSize`) and waits for the layout to settle before dragging. Reproduce the short path locally by pointing TEMP/TMP at a folder's 8.3 name.
- **Git test fixtures** (`electron/main/git/__tests__/fixtures.ts`; `createScratchRepository`, `createRepositoryWithRemote` (fresh repo + bare origin, for checkout), `commitInFixture`, `gitInFixture`, `switchToNewBranchInFixture` for changes "outside the app") build throwaway repos with an empty global config (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_NOSYSTEM`) so the developer's git settings can't change them. The real-git spec and e2e-electron also run the app's own git with that config (checkout runs hooks). Each `git` call is a process: give real-git specs long timeouts.
- **Auto-update** (`electron/main/updates.ts`, electron-updater, bundled like everything else): only when `app.isPackaged`. Unsigned installer → `win.verifyUpdateCodeSignature: false` in `electron-builder.yml` (required from electron-builder 28). The release workflow (manual, main only) builds with `--publish never` and makes the draft itself with `gh release create --draft --target <sha>`: no tag exists until someone publishes, and a failed run leaves nothing. It refuses a version that is tagged or has any release (drafts included). The version is never edited: the run raises the highest `vX.Y.Z` tag by the chosen step (`scripts/nextVersion.ts`, compared by number) and writes it into `package.json` on the runner only; the repository's stays `0.0.0-dev`. Never move or reuse a `v*` tag name (0.2.0 and 0.2.1 were spent on failed attempts): a published tag is what the next run counts from. e2e-electron can't run the real updater: it sends `update:ready` from main and replaces the `update:install` handler via `app.evaluate`. Real updates are checked by hand on a published release.
- **Clone** (`electron/main/git/cloneInto.ts`): the parent folder comes only from `chooseCloneFolder` (main remembers it; the renderer never sends a folder); URL and name are checked by `src/lib/clone.ts` before git runs (scheme allowlist, no `-…`/`::`; Windows folder-name rules; destination missing or empty). Cancel aborts `runGit`'s `signal`, which kills the **process tree** (`taskkill /T`): killing git alone leaves ssh/remote helpers running, and a test's heartbeat stand-in ssh proves it. Killed that way git cleans nothing up, so `removeLeftovers` does (tested directly: a git that is only told to stop tidies up itself). An already-aborted signal stops git at once. Progress reaches the renderer as `IpcEvent.CloneProgress` (main→window), not through `IpcChannel`, whose entries must all have handlers. `MockGitDataSource(repos, cloneStepMs)`: pass `0` in unit tests. The composable remembers a Cancel pressed before the source started (it waits for a refresh first).
- **Only fetch, pull, push, clone and deleting a remote branch may sign in** (`runGit(…, { network })`, built by `networkAccessFor`): everything else keeps `GCM_INTERACTIVE=never`. Never put network access on a read. Tests can't see the sign-in windows; `network.spec.ts` checks what git receives (a `!env` alias) and GitCliDataSource.spec uses a stand-in `core.sshCommand` script that records its environment. Remote fixtures: `createRepositoryWithRemote` + `cloneOriginInFixture` (a colleague) + `originOf`; origin already has `feature/local` (cloned from the repo).
- **Create branch** (`createBranch(repoId, { name, start, checkout })`, `BranchStart` = `{ kind: 'local' | 'remote', name }` or `{ kind: 'commit', hash }`): `branchNameProblem` is the only name check, run by `NewBranchDialog` as the user types and by both sources before git; it also refuses a remote branch's whole name and its name without the remote, and ignores case (Windows). The sources pass it the remotes' real names (a remote may be called `team/sub`); the dialog, told only the branches, guesses the first segment, so there the source has the last word. The dialog closes (and forgets its failure) whenever another repository opens or the last one closes; a failure that arrives after that is a toast, since `alreadyShown` is only true while the dialog is open to show it. Git gets a branch as its full ref and a commit as its full hash; the new branch is always `--no-track`. A switch from a detached HEAD that would leave commits on no branch is refused (not confirmed): the dialog's answer is to start at HEAD's commit or untick checkout. The branch select's option values are objects, so component tests pick options by text (VTU's `setValue` can't).
- **Delete branch** (`previewDelete` → `deleteBranch(repoId, { branch: ListedBranch, tipHash })`, one branch per call): a delete is always of the tip its preview saw. A remote one is `push --force-with-lease=<ref>:<tipHash>`: never a plain `--delete`, which would take commits pushed since the last fetch that `commitsLost` couldn't count. A local one is `git branch -D`, never `update-ref -d` (no check for other worktrees); that has no lease, so the tip git reports deleting (`deletedTipIn`) is compared afterwards and named when the branch moved in between. Whether to ask is decided only in `deleteFlow.ts` (any remote branch, commits lost, a saved merge involved). **Only the server says what a remote's default branch is.** `RemoteBranch.isDefault` is set only when true, from `refs/remotes/<remote>/HEAD`; git before 2.48 doesn't create that on fetch and no git updates it, so it never refuses a delete (it would go on refusing a branch that stopped being the default long ago): it only makes the question warn (`listedAsDefault`), and `deleteBranch` always asks the server (`ls-remote --symref`). That makes two connections for one remote delete, which the question says may mean two sign-ins. Tests that need the ref set it (`remote set-head`). Delete's accessible name is "Delete *branch*" ("Deleting *branch*…" on the one branch being deleted, `deletingBranch`, never simply the selected row), so find branch rows by exact or anchored name. The checked-out branch's bin is `aria-disabled`, not `disabled`, so the keyboard can reach it; pressing it reports why (`deleteRefused`). Playwright's `toBeDisabled()` holds for both.
- **A failed fetch puts FETCH_HEAD back** (`preservingFetchHead` in `fetchHead.ts`): git empties it before connecting, and `lastFetch` is its time.
- **Read the checked-out branch as a full ref** (`symbolic-ref HEAD`, shortened by `branchNamedBy`). `symbolic-ref --short` and `rev-parse --abbrev-ref` answer `heads/main` when a tag is called `main` too, which matches no branch name.
- **`git switch` exits with the post-checkout hook's status.** A switch that "fails" with HEAD on the target was made, and only the hook failed: `switchTo` (Checkout and Create branch) answers the hook's complaint instead of rejecting, and the message carries it (`withHookFailure`). Never take a switch's exit status alone as whether it happened.
- **On Windows a missing working folder fails like missing git** (`spawn git ENOENT`): check the folder exists before running git in it.
- **The minimum git is 2.38** (`MINIMUM_GIT_VERSION`), for merging's `merge-tree --write-tree`. Older git gets the `GitRequired` screen, so no operation is ever hidden for the git version: both entries pass `ALL_OPERATIONS`. Conflicted text must round-trip exactly, so non-UTF-8, binary and LFS-pointer files are `unresolvable`. `commit-tree` needs an identity: merge fixtures set `user.name`/`user.email` in the repository (`createMergeRepository`), since tests run with an empty global config.
- **Compare sides** (`CompareSide`: `{ kind: 'repository', repoId, branch | null, path }` or `{ kind: 'file', fileId }`). The composable keeps a `CompareChoice` per side (`repoId: null` = the open repository) and labels them short (`labelOf`). A branch's file is read as bytes (`runGitBytes`): reading it as text would change a non-UTF-8 file (a Latin-1 fixture proves it). Picked files are desktop only (`canChooseFiles`, from `desktop.ts`).
- **Git's diff lists a change's removals before its additions**; `invertHunks` keeps that order, so a swapped compare matches real git.
- In `page.evaluate` callbacks in e2e-electron, the page variable is named `window`; use `globalThis` for the browser's window.
- **Desktop renderer entry is `desktop.html`** (`out/renderer/desktop.html`; dev URL + `/desktop.html`), not `index.html`.
- `npm run dev` and `npm run dev:app` both use port 5173; run one at a time.
- JetBrains Mono renders ligatures (`==`, `||`) in diffs — expected, matches the design.
- `npm audit` moderate warnings come from `@vue/test-utils` (dev-only).

## Git workflow

- `main` = stable; `dev` = integration. Remote: `git@github.com:rlaprelle/GitManager.git` (SSH).
- **`dev` and `main` take changes only by pull request**, admins included (`.github/branch-protection/<branch>.json`, applied as README's "Maintaining the repository" says). A local merge into either can never be pushed. Merge commits only: squash and rebase are off, so `main` gets `dev`'s own commits (not copies), and each `dev` → `main` PR lists only what's new.
- Work on `claude/<feature>` in a worktree off `dev`, and stop with the branch committed. When asked: push it and open a PR into `dev`. PRs go `dev` → `main`, except a hotfix (CONTRIBUTING.md): only when the user calls for one, branch off `origin/main`, PR into `main`, then PR `main` back into `dev` through a branch off `dev`. Never push or open a PR unless asked.

## Documentation Files

| File | Purpose | Audience | Out of scope |
|------|---------|----------|-------------|
| `README.md` | Product description: what, who, concepts, design principles, how to run and test | Humans discovering the project | Architecture internals, data model, agent conventions |
| `CONTRIBUTING.md` | The path of a change: branches, checks before a PR, review, releases and hotfixes | Human contributors, the maintainer | Code conventions (here), release mechanics (README) |
| `CLAUDE.md` | Commands, structure, rules, conventions, constraints, quirks | Coding agents | Narrative walkthrough, product marketing |
| `docs/ARCHITECTURE.md` | Layers, data model, `GitDataSource` contract, state rules, rendering, theming, test layers | Both humans and agents | Product framing, dev setup instructions |

New info routing: product behaviour/UX framing → README; how a change gets in → CONTRIBUTING; how it's built → ARCHITECTURE; agent-facing rules/quirks → here.

**`docs/superpowers/` is a snapshot, not a living record** (git-ignored, so it exists only on the machine that wrote it). Each design or plan there records a decision as it stood when it was made: later work may have changed or replaced it, and nobody updates it afterwards. Never treat it as describing the code today, and never cite it as a rule; what holds now is in the four files above. Write new designs and plans there as the brainstorming and planning skills say, and carry anything that should last into README, CONTRIBUTING, ARCHITECTURE or this file. When a command changes, update README and this file together.
