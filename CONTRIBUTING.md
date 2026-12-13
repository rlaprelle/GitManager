# Contributing to Git Manager

Changes go from a branch of their own into `dev` by pull request, and from `dev` into `main` when a release is due.

| Branch | Holds | Who merges into it |
|--------|-------|--------------------|
| your branch, in your fork | one feature or fix | you |
| `dev` | finished work waiting for the next release | the maintainer, [@rlaprelle](https://github.com/rlaprelle) |
| `main` | what has been released, or is about to be | the maintainer |

Both `dev` and `main` take changes only through pull requests, from everyone, the maintainer included.

## Before you start

- **Open an issue first** for a new feature or a change in behaviour, and wait for a reply, so you don't build something that won't be merged. A small fix (a typo, an obvious bug) can go straight to a pull request.
- **Found a bug?** Open an issue with the **Bug report** form, which asks for what it needs.
- **On Linux or macOS?** You can work on the interface and run most of the tests; [README, "Quick start"](README.md#quick-start) says what has been checked where.
- **Licence.** By contributing, you agree that your work is released under the project's [MIT License](LICENSE).

## Make a change

### 1. Fork and clone

Fork the repository on GitHub with **Copy the `main` branch only** unticked. Then, in PowerShell, with your own GitHub name in the address:

```powershell
git clone https://github.com/YOUR-NAME/GitManager.git
cd GitManager
git remote add upstream https://github.com/rlaprelle/GitManager.git
npm install
npx playwright install chromium
```

The README's [Quick start](README.md#quick-start) lists what you need installed and how to run the app.

### 2. Branch from `dev`

Start from the latest `dev`, not from `main`, which is what GitHub shows first:

```powershell
git fetch upstream
git switch --no-track -c feature/short-name upstream/dev
```

Use one branch per feature or fix, named for what it does (`feature/delete-branch`, `fix/clone-cancel`).

### 3. Write it, with its tests

- **The code's rules** are in full in [CLAUDE.md](CLAUDE.md), which is written for coding agents (its "Git workflow" is theirs; yours is this file). The ones you'll meet first:
  - Components only display: state and actions live in `useGitManager`, and components never call git.
  - Git is reached only through `GitDataSource`; the sample data and real git pass the same contract tests.
  - No action may ever write conflict markers (`<<<<<<<`) into the user's files, whatever git would do by itself.
  - Colours come from the `gm-*` tokens in `src/style.css`, never raw hex.
  - Messages to the user go through the Reporter (`src/composables/reporter.ts`), at the level that matches what they mean.

  **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** explains how the pieces fit.
- **Tests come with the change**, not after it. A new capability needs unit tests and a Playwright test that uses it through the screen. Watch each test fail before you trust it.
- **Coverage stays at 99% or above**, with nothing excluded.
- **Update the documentation** your change makes untrue.
- **Leave the version alone.** The release works it out.

### 4. Run all four checks

While you work, `npm run test:affected` and `npm run typecheck` are the check: the first runs only the tests your change since `origin/dev` can affect, in all three suites, and says why it chose them ([README](README.md#development)). Before you open a pull request, run all four in full:

```powershell
npm run typecheck
npm run test:coverage
npm run test:e2e
npm run test:e2e:app
```

A pull request runs the same four, on Windows, and can't merge until they pass. Run them yourself first: it is quicker than waiting for a check to fail. If you changed how something looks, look at it in the app too.

**Each pull request leaves every test passing**, whether or not it caused the failure. Nothing is retried, so a test that fails only now and then fails its check too: every effort goes into finding and fixing its cause. Filing it as an issue labelled `bug` is the last resort, and skipping, quarantining or retrying it is never one.

**If a test your change didn't touch fails**, say so in the pull request with a link to the failed run: the maintainer will help you fix it there, or fix it separately first. If its cause can't be found, the **Flaky test** issue form files it.

### 5. Open a pull request into `dev`

```powershell
git push -u origin feature/short-name
```

When you open the pull request, **change the base branch from `main` to `dev`**; GitHub suggests `main`. Say what changed and why, how you tested it, and which issue it is for. Add a screenshot if it changes the screen. Open it as a draft if you want comments before it's finished.

If it finishes an issue, put `Closes #12` in a **commit message**. The issue stays open when your pull request merges into `dev`, and closes when the commit reaches `main`. Mention the issue in the pull request's description too, so that the issue shows the pull request, but a `Closes #12` that is only there won't close it: GitHub acts on it there only when the pull request is into the default branch, `main`.

## Review and merge

1. **Checks.** All four must pass: *Unit tests under coverage*, *Typecheck*, *Browser acceptance tests* and *Desktop acceptance tests*. If you're new here, they wait until the maintainer lets them run. A failed acceptance check keeps its report, traces and screenshots: open the failed run from the pull request, and download the artifact at the bottom of the run's summary. `npx playwright show-report` on the unpacked `playwright-report` folder opens it, traces included.
2. **Review.** Only the maintainer can merge. Comments and reviews from anyone else are welcome, but don't count as approval.
3. **Changes.** Push new commits rather than rewriting ones already reviewed, and resolve each conversation once it's dealt with. If your branch conflicts with `dev`, merge `upstream/dev` into it.
4. **Merge.** The maintainer merges with a merge commit, so your commits go into the history as they are: give each one a message that says what it does. Afterwards you can delete your branch.

## Releases

This part is for the maintainer. README's [Cutting a release](README.md#cutting-a-release) has the steps.

- **Major and minor releases** come from `dev`. When it's ready, open a pull request from `dev` into `main`, with `Closes #…` in its description for each issue it finishes (merging it closes them, including any whose commits don't say so). Merge it, and run the Release workflow with `major` or `minor`.
- **Patch releases** are hotfixes, below.

### Hotfixes

A hotfix is for a bug in the released app that can't wait for the next release. It starts from `main`, so it ships without the unreleased work on `dev`. The maintainer decides what is one: if you think you've found such a bug, say so in an issue, and keep pull requests aimed at `dev` unless you're asked for a hotfix.

In these steps `origin` is this repository. If you were asked for a hotfix from a fork, read `upstream` for `origin` in step 1, and aim the pull request at `main`; the maintainer does the rest.

First check what is on `main` since the newest release. A patch ships all of it, so if there is anything, release it first or include it deliberately:

```powershell
git fetch --tags origin
git log --oneline v1.2.16..origin/main   # with the newest release's tag; nothing listed means nothing unreleased
```

1. Branch from `main`, and fix only the bug, with a test that fails without the fix:

   ```powershell
   git fetch origin
   git switch --no-track -c hotfix/short-name origin/main
   ```

2. Run all four checks, open a pull request into `main`, and merge it.
3. Run the Release workflow with `patch`, and publish the draft it makes.
4. **Bring the fix back to `dev` straight away.** Until then `dev` still has the bug, and work done there can grow apart from the fix and conflict with it at the next release. Merge `main` into a branch off `dev`, which leaves somewhere to resolve conflicts, since neither protected branch can be pushed to:

   ```powershell
   git fetch origin
   git switch --no-track -c hotfix/short-name-to-dev origin/dev
   git merge origin/main
   ```

   Resolve any conflicts and run all four checks, since the fix now meets code it wasn't tested with. Then push the branch, open a pull request into `dev`, and merge it:

   ```powershell
   git push -u origin hotfix/short-name-to-dev
   ```

## Dependency updates

This part is for the maintainer. README's [Dependency updates](README.md#dependency-updates) has the settings behind it.

### New versions

Dependabot opens pull requests into `dev`, on Mondays:

- **Minor and patch versions** arrive together: one pull request for the npm packages, and one for the GitHub Actions.
- **A major version** gets a pull request of its own. For an npm package it comes three weeks after the release, so that the first patch releases are in.
- **Packages held back on purpose** get none. `.github/dependabot.yml` lists them, each with the condition for letting it go.

Each one runs the same four checks as any other pull request: merge it when they pass. One that fails is a change like any other. Close it, and make the update by hand on a branch off `dev`, with whatever the new version needs.

### A known vulnerability

It arrives as a Dependabot alert, the day it is published, with no pull request: the fix is made by hand. Where it starts depends on whether the installer ships the package:

- **Shipped:** Electron itself, and what the build bundles into `out/`: `vue`, `electron-updater`, the two fonts, and the packages those bring with them. The fix is a [hotfix](#hotfixes), off `main`.
- **Tooling:** every other package (the build, the tests, the installer's builder). The fix goes on a branch off `dev`, like any change.

`npm ls <package>` shows which packages bring an indirect one in, and so which of the two it is.

For a package that `package.json` names, raise its version there. For an indirect one, `npm update <package>` moves it as far as the packages that use it allow, and changes only `package-lock.json`. If none of the versions they allow has the fix, an `overrides` entry in `package.json` forces one that does. `npm audit` then says whether the fix is in.

An override is a debt: it puts a package under code that never asked for that version, and nothing says when it has stopped being needed. So check by hand what uses the package (for the installer's builder, `npm run dist`). And whenever a pull request raises one of the packages that use it, try without the entry: delete it, run `npm install`, and keep the deletion if `npm audit` lists nothing new.

These have one today:

| Entry | Forced on | Try without it when |
|-------|-----------|---------------------|
| `tar`, `@electron/asar`, `@electron/universal`, and `minimatch` under `app-builder-lib` | `electron-builder`'s packages | `electron-builder` is raised; 27 asks for the fixed versions itself |
| `rimraf` under `temp` | the Squirrel.Windows part of `electron-builder`, which this project doesn't use and which the entry breaks | the same |
| `glob` and `editorconfig` under `js-beautify` | `@vue/test-utils` | `@vue/test-utils` is raised |

### A major version of Electron

It is taken every time, soon after its pull request arrives. The desktop acceptance tests are the gate. They drive the built app, not an installed one, so two things are checked by hand:

1. **The installed build.** On the pull request's branch, run `npm run dist` and install what it leaves in `release\`. It replaces the copy you have installed, and uses the same list of repositories. Check that the app starts, opens a repository and shows its history, and that Ctrl+R and Ctrl+Shift+I do nothing. Being version `0.0.0-dev`, it soon offers to update to the newest release, which has the old Electron: leave **Restart now** alone until you have finished. Pressing it then puts the released app back.
2. **The update.** The next release is the first with the new Electron. With the release before it installed, publish the new one and start the installed app: the status bar offers **Restart now**, and the app comes back as the new version.
