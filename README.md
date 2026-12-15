# Git Manager

A calm, dark-themed git client that puts the questions you ask most often on one screen. Which repository am I in? Which branch? What changed in this commit? How does this file differ from that one?

Git Manager is for developers who juggle several repositories and want a quick visual answer without reaching for the command line. That might be a service, its API client, a front end and a dotfiles repo all at once.

> **Status:** the Windows desktop app works on your real repositories with your installed Git for Windows: add or clone repositories, browse their branches, history and diffs, stage, discard or stash changes (whole files or a block at a time), commit them and amend the last commit, create, check out and delete branches, fetch, pull and push, and merge branches, resolving conflicts on screen. The browser version runs on built-in sample repositories, where the buttons work against sample data (Add repository looks through a made-up folder). See [Install](#install) and [Your repositories](#your-repositories).

## What you can do

- **Clone a repository.** The clone button beside **+** (or **Clone repository…** on the first-run screen) asks for the repository's URL (`https://`, `ssh://`, `git://`, `file://` or `user@host:path`), the folder to clone into, and a folder name, filled in from the URL. git's progress shows as it goes, and **Cancel clone** stops it and removes the half-made folder. Cloning signs in the same way Fetch does. The clone is added to the list and opened. It clones the default branch, with full history and no submodules.
- **Add and switch between repositories.** Add a repository by choosing its folder (or any folder inside it), or choose a folder that holds many: the app looks through it, however deep, and lists every repository it finds for you to tick and add at once. Remove one from the list with its × button, which never touches the folder. The sidebar lists every repository you've added, one to a line: its name, its branch, and how many files have uncommitted changes. It says so if a folder has been moved or deleted. Hover over a line for its folder and its stashes, or choose **Detailed** in the list's options menu to see them all the time. The same menu sorts the list by name or by **Latest commit**, the newest commit on any of a repository's own branches first (fetching other people's work doesn't count), and the pin on a repository's row keeps it at the top. Opening a repository never changes the order; a commit moves its repository up, at once when it is made in the app and when you come back to the window when it is made elsewhere. Hover over a line to see when its latest commit was made.
- **Find a repository by typing.** Press **Ctrl+K** (or click the box over the list) and type part of its name or its folder. **Enter** opens the first one that matches; the down arrow goes through the rest; **Esc** brings back the whole list.
- **See your branches.** Local branches show how far they are ahead of or behind the branch they track (`↑2 ↓1`), and the checked-out branch is marked `HEAD`. A branch that isn't simply following the branch of its own name on `origin` (or on the repository's only remote) says so: **local only** when it tracks nothing, **remote deleted** when the branch it tracks has gone (as of the last fetch), "tracks team/main" when it follows some other branch, and "not tracking origin/feature" when the remote has a branch of its name that it doesn't follow. The header says the same of the checked-out branch, and names the branch its counts are against: `↑2 vs origin/main`. A repository with no remote marks nothing. Every branch, local and remote, shows the short hash of the commit it points to, the same hash as in the history's Commit column. (On a narrow selected row it makes way for the buttons, so the branch's name stays readable.) Click a branch to jump to its newest commit. Click **Checkout** to switch to it. Uncommitted changes come along, as with `git switch`, and the status bar says how many did. If uncommitted changes would be overwritten, Git Manager names the files and asks whether to cancel (leaving everything untouched), **Stash and leave stashed**, or **Stash, switch, and bring back**. If your changes would conflict with the branch, the dialog names the files and offers **Stash, switch, and resolve** instead: your changes stay in the stash until you've chosen what to keep. They can only be left there when a conflict can't be resolved in the app, or when untracked files are in the way, since the branch has files of the same names. Checkout on a remote branch (`origin/feature`) creates the local branch that tracks it, unless you already have one. Leaving a detached HEAD whose commits aren't on any branch asks first.
- **Create a branch.** The **+** beside *Branches* opens **New branch**: type a name, then choose where it starts. That can be a branch (local or remote, the checked-out one to begin with) or a commit from the history (the one you have selected to begin with). **Check out the new branch** is ticked unless you untick it. The name is checked as you type: git's own rules, and no name a branch already has here or on the remote: not `origin/main` itself, and not `feature/x` while `origin/feature/x` exists (check that one out instead). Case doesn't count, since Windows wouldn't tell `Main` from `main`. The new branch tracks nothing, even when it starts from a remote branch: it is local only until its first push, which creates a branch of its own name on the remote. Switching to it carries uncommitted changes along as Checkout does, and if git refuses, nothing is created and the dialog says why. (If the repository has a post-checkout hook and it fails, the switch has still been made: the app says so, with what the hook said, where git alone would report a failure. Checkout does the same.) From a detached HEAD whose commits are on no branch, it won't switch to a branch that leaves them behind: start it at HEAD's commit to keep them.
- **Delete a branch.** The bin on the selected branch's row deletes it. A local branch whose commits are all on another branch or tag just goes; its remote branch is left alone. When commits would be left on no branch, the app asks first, says how many, and names the old tip, the only way to find them afterwards. (The status bar names it too: "Deleted feature/x (was 9f3a1c2)".) A remote branch always asks, because it goes for everyone who uses it. The question offers to delete your local copy as well: the branch that tracks it and has its name, or the only one that tracks it. If someone has pushed to the branch since your last fetch, nothing is deleted and the app says to fetch first, so commits you haven't seen can't be lost. The checked-out branch can't be deleted: its bin is dimmed and says why, on hover or when you press it. A remote's default branch can't be deleted either, but that is for the remote to say, since what your repository has recorded as the default may be years old and no fetch updates it: the question warns when your repository has the branch down as the default, the remote is asked before anything is deleted, and nothing is if it still is. Asking and then deleting are two connections, so git may ask you to sign in twice. If a merge you were resolving needs the branch, the question says its choices will be dropped.
- **Read the history as a graph.** Commits are listed newest first beside a coloured lane graph that shows where branches split off and merge back. `main` keeps the left-most lane, and the graph widens for busy histories (up to eight lanes). Branch labels sit on the commits they point to.
- **See a commit's full details.** The top of the diff area shows the selected commit's subject, who wrote it (name and email) and when, when it was committed and by whom if that was later or someone else, its full hash with a button that copies it, and its parents. A long message shows its first lines; **Show the whole message** opens the rest in place, and it scrolls within its own box rather than pushing the changed files and the diff out of sight. Click a parent to select it in the history: one further back than the commits loaded loads more until it is shown, and one more than 5,000 commits back asks first, since every row down to it has to load.
- **See what a commit changed.** Pick a commit, then a file, and read the change in one of two views:
  - **Git diff:** the familiar unified view with `+` and `-` lines and hunk headers.
  - **Simple diff:** old and new side by side, with removed lines on the left lined up against the added lines that replaced them.

  Very large changes don't hold the window up. A diff of more than 2,000 changed lines, or over 1 MB, is summarised (lines added and removed, and its size) until you press **Show the diff anyway**. A line longer than 2,000 characters, such as minified code, is cut short with a button that shows all of it. A diff too large for git's output to be read (over 64 MB) says so in the diff area. A commit that changed thousands of files lists them all, but draws only the rows on screen, so scrolling and the arrow keys stay quick. Comparing two files follows the same rules.
- **See your uncommitted changes.** When a repository has changes you haven't committed, the history shows an **Uncommitted changes** row above the newest commit, and the repository opens on it. Selected, it lists them in two groups, each with its count: **Staged** (what the next commit takes, compared with the last commit) and **Not staged** (the rest, compared with what is staged): modified, added, deleted, renamed and untracked files, each with its diff in either view. A file you've staged part of is in both, each with its own part. Marks under a name say what else there is to know: **partly staged**, **conflict** (during a merge, rebase or the like left unfinished), **untracked**, **submodule**. An untracked folder is one entry, and selecting it lists the files inside (up to 1,000, then how many more). A submodule shows the commit the last commit has it at, the one checked out now, and whether it has changes of its own. The row and the sidebar's count keep up with what you do in an editor or a terminal: coming back to the window or pressing F5 reads them again, keeping the file you were looking at, and once everything is committed or discarded the row goes.
- **Stage and commit.** A file's button (on the selected row, or the one under the pointer), or Enter or Space on it, moves it to the other group; **Stage all** and **Unstage all** move a whole group. After a move the selection stays in its group, on the next file, so you can go down a list pressing Enter. An untracked folder is staged whole; a conflicted file is staged on its own, never by Stage all. Write the commit's summary at the top of the diff area (and a description, if you want one), then press the button, which names what it commits and where ("Commit 2 files to develop"), or Ctrl+Enter. It can't be pressed while nothing is staged, the summary is empty, no branch is checked out, or a merge, rebase or the like started in a terminal is unfinished, and says which. Your repository's hooks run and signing follows your git config, as in a terminal; a hook that refuses is named, with the end of what it said, under the message, which stays. A half-written message is kept per repository, across restarts. If git doesn't know your name and email yet, the app asks for them first, and saves them in your global git config (for every repository on the computer), saying so. Each block of a file's changes (lines changed together, with no unchanged line between) has its own **Stage** or **Unstage** button in the diff, in both views, so part of a file can be committed and the rest left for later; a file partly staged is a row in each group, each showing its own part. Staging single lines and committing without staging are not offered yet.
- **Amend the last commit.** Tick **Amend last commit** beside the button, or press **Amend…** in the header of the checked-out branch's last commit (which opens the Uncommitted changes row even when nothing has changed). The box then holds that commit's message, and the button names it ("Amend 9f3a1c2"); what is staged goes into the commit, and with nothing staged only the message changes, which the box says. A message you had started is set aside and comes back when you untick the box. Amending can't be ticked while no branch is checked out, the branch has no commit yet, or a merge, rebase or the like is unfinished, and says which. Hooks, signing and the name-and-email question are the same as for a commit. If a remote branch already has the commit, a note under the message names it and says that pushing afterwards needs a force push, which the app can't do yet (`git push --force-with-lease` in a terminal); once the branch and its remote branch have diverged, Push says the same, and pressing it anyway is refused in those words rather than sending you to Pull, which would merge the old commit back in. The old commit stays in the history while a remote branch has it.
- **Discard uncommitted changes.** Discard a whole file from its row or the diff header (restoring tracked files to the last commit, including staged changes, and moving untracked files or folders to the Recycle Bin on desktop), discard a single block of unstaged changes directly from the diff in either view (leaving staged changes alone), or press **Discard all** to clear all discardable files at once. Every discard asks first, names the files, and says what happens to them: a tracked file's changes are gone for good, while a new file can be got back from the Recycle Bin. If putting a file back would overwrite one git has no copy of, nothing is discarded and the message names it. Discarding is refused while a merge, rebase, cherry-pick or revert is unfinished, saying why, and submodules are left to be discarded inside the submodule itself.
- **Stash changes and bring them back.** Press **Stash…** above the uncommitted file list (or, once the repository has a stash, **+** beside *Stashes* in the sidebar) to set uncommitted changes aside with an optional message and an **Include untracked files** toggle. Whenever a repository has stashes, a **Stashes** section appears beneath *Branches* in the sidebar showing each stash's message, branch and age. Clicking a stash shows its changed files and diffs in either view, with **Apply** (brings the changes back and keeps the stash), **Pop** (brings them back and removes the stash), and **Delete** (asks first). If the changes would conflict with your files as they are now, the app names the files and offers **Resolve conflicts…**, which opens them on the merge screen: your files on one side, the stash on the other. Nothing in your folder changes until you press **Pop stash** or **Apply stash** there; the changes then come back uncommitted, the files you resolved not staged. **Leave stashed** walks away with your files and the stash as they were, and half-made choices are kept if you close the app, as a merge's are. Files that can't be resolved in the app are named before anything starts, and so are files in the way. When the stash adds files to a folder that has since been moved, the app says first where they will go. Stashes made or dropped in a terminal appear on F5 or window focus.
- **Move through the lists with the keyboard.** The repositories, the branches (Local and Remote together), the stashes, the history and the list of changed files are each one Tab stop. Inside one, the arrow keys move a row at a time, Page Up and Page Down a screenful, and Home and End go to the first and last row (the first row brings the list's heading back into view with it). The row you move to is selected and shown, as if you had clicked it. Nothing is read until the keys stop, so holding a key down runs through a list without waiting for each row to load: the highlight keeps up with the key, and the row you stop on is the one that is read. A repository takes a moment longer than the rest, so that tapping past several opens only the one you stop on; one whose folder has gone is passed over, and Enter or a click still tries to open it. A row's own buttons (Pin and Remove on a repository, Checkout and Delete on a branch) are a Right arrow away, and Tab goes through them before it leaves the list. Enter on a row does what a click does, so Checkout stays a deliberate step on its own button. After the history, Tab goes on to **Show more commits** when there are more.
- **Compare any two files.** See two files side by side, even when they don't share any history (for example, `application.yml` against `application-prod.yml`). Each side picks a repository from your list, a version (the working tree, or any local or remote branch), and a file: type its path, or click **Browse…**. On a branch, Browse… lists that branch's files with a filter. On the working tree, the desktop app opens the Windows file picker, where any file on disk will do. So you can compare one file on two branches, two different files, files from two repositories, or a repository's file with one from anywhere. The column headings say where each side comes from (`release/2.4 · pom.xml`, `pricing-api · main · pom.xml`). **Swap** exchanges everything about the two sides.
- **Arrange the screen.** Drag the lines between the sidebar and the main area, the lists of repositories, branches and stashes, the history and the diff, or the file list and the diff to resize them. Double-click a line to put it back. Each line can also take keyboard focus (Tab) and move with the arrow keys (Shift for bigger steps). No list in the sidebar gets too small to show a whole row. Sizes are remembered for next time; on narrow screens, where the panes stack, there's nothing to drag.
- **Pick up where you left off.** The app opens on the repository you had open, in the diff view you last chose, with its window where and how big it was (a window closed while minimised comes back at its normal size). If that repository's folder has gone, the first one in the list that can be read opens instead. The branch, commit and file you had selected aren't kept: a repository always opens on its newest work.
- **See changes made elsewhere.** Commit, switch branches, stash or edit files in your terminal or editor, and Git Manager catches up when you come back to its window, without losing the commit you were looking at. Press **F5** to refresh on demand.
- **Fetch, pull and push** from the header. The button you clicked says what's happening ("Fetching…") until git finishes, and the status bar says what happened:
  - **Fetch** updates every remote and drops branches deleted there: "Fetched: 2 branches updated, 1 new, 1 removed". The ↑/↓ counts and "Last fetch" update with it.
  - **Pull** brings the checked-out branch up to its remote branch, but only when that is a plain fast-forward: "Pulled 3 commits from origin/main". If you and the remote both have new commits, your branch stays where it is and the Merge dialog offers to merge the remote branch. (If you've opened another repository by the time the pull finishes, a notification says so instead; pull again there to get the offer.) When uncommitted changes would be overwritten, Git Manager offers the same stash options as Checkout (cancel, stash and leave stashed, or stash, pull, and bring back, resolving any conflicts first).
  - **Push** sends the checked-out branch to the remote branch it tracks: "Pushed 2 commits to origin/feature". It never forces: if the remote has commits you don't, it says to pull first (or, for a branch with nothing to pull from yet, to fetch and merge the remote branch). A branch that is local only goes to `origin` (or to the repository's only remote) as a new branch, and tracks it from then on: "Pushed feature to origin as a new branch; it now tracks origin/feature". When a push will do more than send commits, the button says so before you press it: "Push will create origin/feature and track it", or "Push will create origin/feature again" when the remote branch was deleted.
  - **A button that can't work says why**, when you hover over it and to a screen reader, instead of failing once pressed. With no remote, none of the three can work ("This repository has no remote"). With no branch checked out, Pull and Push can't. A branch that is local only has nothing to pull, and neither has one whose remote branch was deleted ("origin/feature was deleted"); Push still works for both. With several remotes and none called `origin`, a local-only branch has nowhere to be pushed. The button stays in reach of the keyboard, and pressing it puts the reason in the status bar.
  - **Signing in** uses git's own windows: Git Credential Manager for HTTPS, and Git for Windows' password window for an SSH passphrase or a server's unknown host key.
  - **A stalled connection fails with git's reason**: an SSH connection that can't be made within 20 seconds, or a transfer that all but stops for a minute (under 1000 bytes a second over HTTPS; no answer from the server over SSH). A slow transfer that keeps moving faster than that is never cut off.
- **Merge a branch, with nothing on disk changing until you're done.** **Merge…** in the header merges a branch you pick into the checked-out one (to merge somewhere else, check that branch out first). The dialog says beforehand what will happen: how many commits come in, whether the branch just moves forward or gets a merge commit (following git's default and your `merge.ff` setting), and which files conflict. It also says where files will go when one branch added them to a folder the other has moved. A merge with no conflicts completes straight away. With conflicts, the merge screen opens:
  - **Three panes, lined up:** *Ours* (your branch), the *Result*, and *Theirs* (the branch coming in). Changes only one side made are already in; their arrow takes them back out.
  - **Arrows bring in a side.** Each conflict has an arrow from each side. Use one or both: they stack in the order you click, and clicking again takes a side back. The conflict also shows what the lines were before either side changed them, and what each side did. **Edit by hand** opens a box for just that conflict, for when the answer is a mix of both; until you press Done or Cancel, Complete merge and the file list wait, so nothing you typed is left behind. **Use neither side** drops the lines.
  - **Finishing:** **Mark resolved** is an optional checkpoint for your own tracking; it stages nothing. **Complete merge** makes the merge commit and only then updates your files. **Discard merge** walks away, and there's nothing to undo because nothing changed. Merge commits are signed if your git signs commits, but commit hooks don’t run. Close the app halfway and your choices are still there next time. (If a merge is ever too large to be kept that way, a notification says so while you work, so you can finish before closing.) One unfinished merge, or stash being brought back, is kept per repository: if one is waiting for its branch to be checked out again and you start another that has conflicts, the dialog says so and asks before replacing it. If a branch moves meanwhile, the merge is worked out again and your choices are kept for the files that came out the same.
  - **Left to a terminal:** files deleted on one side, binary files, Git LFS files, files that aren't UTF-8 text, links, and files both branches added with only one of them executable can't be resolved here, and the dialog says so before anything starts. Files the merge would overwrite (uncommitted changes, or untracked and ignored files in the way) must be committed, stashed or moved first — the Merge dialog offers a **Stash changes** button right beside Merge so you can stash and continue in place; other uncommitted work is left alone. A merge, rebase, cherry-pick or revert already under way outside the app gets a notice and is left for you to finish there.

## Core concepts

- **Current branch vs. selected branch.** The *current* branch is the one checked out (`HEAD`). The *selected* branch is the one you're looking at in the history. Browsing a branch never checks it out. Only Checkout does, or New branch with **Check out the new branch** ticked.
- **Git diff vs. simple diff.** A git diff is about one commit: what that commit did to a file. A simple diff only compares two pieces of text. Comparing two unrelated files only makes sense as a simple diff, so in compare mode the git diff view is turned off.
- **The status bar is the activity log.** Every action reports its outcome along the bottom of the window, including failures. It keeps to one line: a message too long for it is cut short, and hovering over it shows the whole. What you mustn't miss also comes as a notification, in full.

## Design principles

- **One screen, no modes to get lost in.** Repositories, branches, history and the diff are always visible together. Compare and the merge screen are the only other views, and each shows the way out: **Back to *commit***, or **Discard merge** and **Complete merge**.
- **Nothing changes until you ask.** Clicking around never changes your repository. Checkout, New branch, Delete, Fetch, Pull, Merge and Push are always separate, clearly labelled buttons, and one runs at a time. A merge touches no file until you complete it.
- **No conflict markers in your files.** Finding `<<<<<<<` lines in your own work is jarring, and it leaves the file broken until you clear them out. So no action ever writes them. The app works out beforehand whether changes fit together. If they don't, you resolve them on the merge screen, or the action says which files conflict and changes nothing.
- **What matters comes to you.** A line in the status bar is easy to miss. A failure, or anything else you need to know that you didn't just ask for, also appears as a notification over the corner of the window, naming the repository it is about, and stays there until you dismiss it.
- **Dense but quiet.** A dark palette, monospace type for anything git produces (hashes, paths, code), and colour reserved for meaning: green for additions, red for deletions, and the accent colour for what's selected.
- **Works narrow.** On a small window or a phone, the panes stack instead of shrinking past usefulness.

## Install

Download the installer from this repository's [Releases](https://github.com/rlaprelle/GitManager/releases) and run it. It installs for the current user only and needs no admin rights. You also need [Git for Windows](https://git-scm.com/download/win) 2.38 or newer (October 2022, the first that can work a merge out without touching your files); if git is missing or older, the app says so instead of starting.

- **The installer is unsigned.** Windows SmartScreen warns about a downloaded copy ("Windows protected your PC" → **More info** → **Run anyway**).
- **Updates itself.** The installed app checks this repository's [Releases](https://github.com/rlaprelle/GitManager/releases) when it starts and every 4 hours, downloads a newer version in the background, and offers **Restart now** in the status bar. An update you don't restart for installs when you quit. Development runs never check.
- **One window.** Starting the app while it is already running brings its window to the front, so the taskbar, a shortcut and the Start menu all lead to the same one.
- **Works offline.** Fonts (Inter and JetBrains Mono) ship with the app, and a Content-Security-Policy lets the page load only its own files. The installer includes the fonts' licences in `resources\licenses`.

## Your repositories

The app reads only what's on screen (a repository's branches, a page of history, one commit's files, one file's diff), so a large repository is never read in full: the history shows the newest 200 commits, and **Show more commits** adds 200 at a time.

- **It works alongside your own git.** Reading never takes git's locks, so it can't get in the way of your own git commands. Checkout, Pull and the rest run your installed git as your own commands do, with your settings, credential helper, SSH keys and hooks.
- **Only Fetch, Pull, Push, cloning and deleting a remote branch may ask you to sign in.**
- **Your repository list** is kept in `%APPDATA%\git-manager\repositories.json`.
- **Renamed files** show as one change ("renamed from …", or "moved from …" when only the folder changed), diffed against their old version.
- **Not tried yet:** submodules (a merge that moves one goes ahead as git's would, leaving the submodule's own checkout as it is) and Git LFS (an LFS checkout that needs to sign in will fail).
- **A branch checked out in another worktree** can't be checked out here; git's message says where it is.
- **No menu.** In the installed app Ctrl+R and Ctrl+Shift+I do nothing, and F5 refreshes; `npm run dev:app` keeps both for development.

## Quick start

You need [Node.js](https://nodejs.org/) (developed and tested on Node 24), and for the desktop app [Git for Windows](https://git-scm.com/download/win) 2.38 or newer. In PowerShell:

```powershell
npm install
npm run dev
```

Then open the address Vite prints (usually http://localhost:5173).

To run it as the Windows desktop app instead (it uses the same port as `npm run dev`, so stop that first):

```powershell
npm run dev:app        # opens an Electron window; edits to the UI reload live
```

**Which platform.** The app is for Windows, and Windows is where it is developed and where the pull-request checks run, so their result is the one that counts. The browser version and the tests are written to run on Linux too (the desktop tests under `xvfb-run`, with `ELECTRON_DISABLE_SANDBOX=1` as root), and have passed there, though not since the newest tests arrived. macOS hasn't been tried.

## Development

To contribute a change, see [CONTRIBUTING.md](CONTRIBUTING.md).

```powershell
npm test               # unit and component tests (Vitest)
npm run test:watch     # the same tests, run again as files change
npm run test:coverage  # the same tests with coverage; fails below 99%, and writes a report to coverage/
npm run test:e2e       # acceptance tests that drive the UI in a real browser (Playwright)
npm run test:e2e:app   # builds the desktop app, then drives it with Playwright's Electron support
npm run test:affected  # only the tests a change since origin/dev can affect, in all three suites (pass another base after --)
npm run typecheck      # vue-tsc across app, Electron code, tests and config
npm run build          # type-check, then a browser build into dist/
npm run build:app      # type-check, then a desktop build into out/
npm run dist           # desktop build, then the Windows installer into release/
npm run icon           # regenerate build/icon.ico after editing build/icon.svg or icon-small.svg
```

- **Before your first e2e run:** run `npx playwright install chromium` once to download the test browser.
- **Each worktree runs its tests on its own.** Two worktrees can run any of the suites at the same time. Run `npm ci` in each first: one without its own `node_modules` quietly uses the main checkout's packages (Node looks in the folders above), which may be other versions, and shares its Electron. The browser tests start their own server on a port that is free when the run starts, so they never touch a dev server you have running; set `GIT_MANAGER_E2E_PORT` to choose the port.
- **While you work, run the affected tests.** `npm run test:affected` prints the files changed since your branch left `origin/dev`, why each counts, and what that leads to: the unit tests that import them (Vitest's `--changed`), and the acceptance spec files of the areas they belong to (a map in `scripts/affectedTests.ts`; each suite has a spec file per area, `e2e/<area>.spec.ts` and `e2e-electron/<area>.spec.ts`). A changed file the map has no area for, such as `App.vue`, the composable or the styles, runs the whole of each suite it could reach, and a config or `package.json` runs everything. A changed spec file, or a deleted or renamed file the map names, also runs the map's own unit test (`scripts/__tests__/affectedTests.spec.ts`), which checks the map against the files there are. It can't see effects outside the map, such as a style change that breaks a layout check filed under another area: that is what running all four checks before a pull request is for.
- **The desktop tests keep off your screen.** Their windows are never shown, so you can go on working while they run: nothing appears, takes the focus, or catches what you type. To watch a test, show its window and run it alone: `$env:GIT_MANAGER_HIDDEN_WINDOW='0'; npx playwright test -c playwright.electron.config.ts --workers 1 -g "<title>"`. The one thing a run shares with you is the Windows clipboard, which one test writes and reads back: two runs take turns at it, but if another program is holding it at that moment, that test fails.

### Checking that a change to the tests loses nothing

When you move, split or speed up tests, compare a recording of the suites before and after the change. A test may move to another file under the same titles; a test that is gone, or a statement, branch or function that was covered and isn't any more, is a loss. They are compared one by one, not by percentage, so a loss in one file can't hide behind a gain in another. Record each run into a folder of its own:

```powershell
npx vitest run --coverage --coverage.reportsDirectory=<folder>/coverage --reporter=default --reporter=json --outputFile.json=<folder>/unit.json
npx playwright test --list --reporter=json > <folder>/browser.json
npx playwright test -c playwright.electron.config.ts --list --reporter=json > <folder>/desktop.json
```

Then `node scripts/compare-runs.ts <folder before> <folder after>` lists what was lost, and fails if anything was. It compares only the suites both folders recorded, and fails too when they recorded none in common (a misspelt folder reads as an empty run). Record both runs in the same checkout: files are matched by their path inside it. A test is matched by its describe titles and its own title, not its file, so moving one loses nothing; two tests with the same name in different files count as two, so losing either is a loss. Statements are matched by where they are in the file, so a source file the change edits shows up as lost wherever its lines moved: check that one's own coverage in the run after instead.

### Cutting a release

Releases are built by GitHub Actions (`.github/workflows/release.yml`), started by hand, from `main`. You never edit the version: the workflow works it out from the highest-numbered published release.

1. Get what you want released into `main`: a pull request from `dev` for a major or minor release, or a [hotfix](CONTRIBUTING.md#hotfixes) for a patch.
2. On GitHub, open **Actions → Release → Run workflow**, on `main`, and pick which number to raise:

   | Pick | From 1.2.16 |
   |------|-------------|
   | `patch` | 1.2.17 |
   | `minor` | 1.3.0 |
   | `major` | 2.0.0 |

   The workflow refuses a version that already has a release, including an unpublished draft. Then it runs all four checks (typecheck, the unit tests under coverage, where below 99% fails the run, and both Playwright suites), builds the installer with that version, and makes a **draft** release, aimed at the commit it tested, with the installer and `latest.yml` (what installed apps check). If anything fails, it leaves no tag and no release behind; start a new run once the cause is fixed. (The installer a run built stays on the run's page for a day, whether or not the run went on to make its draft.) The installing, testing and building run with no right to change the repository: only the steps that look for a draft, and that make one, can write to it.
3. Open the draft on the Releases page, add notes, and **Publish release**. Publishing creates the tag (say `v1.2.17`), so a tag always means a published release, and the next run counts from it. Installed apps see the release only once it's published.

`package.json` in the repository says `0.0.0-dev`, which is what development runs and a local `npm run dist` installer show; only a released build has a real version. Don't create releases or push `v*` tags by hand: the next run would count from that tag, and that release would have no installer.

Because the installer is unsigned, an update is trusted by the SHA-512 checksum in `latest.yml`, downloaded over HTTPS from GitHub; there is no signature to check. Anyone who can publish a release here can therefore ship code to every installed copy. That is why the workflow keeps the token that can make a release away from everything it installs, tests and builds.

**For anyone changing the workflow** (`.github/workflows/release.yml`): it builds with `--publish never` and makes the draft itself (`gh release create --draft --target <sha>`), so no tag exists until someone publishes. Its jobs are split by what they may do. `version` and `build` run code, with a token that can only read, and `build`'s checkout keeps none (`persist-credentials: false`). `unreleased` and `release` can write (`contents: write`) and run only `gh` and, in `release`, GitHub's own download of the files `build` handed over. Never add a checkout, `npm` or `node` to a job that can write, and never hand a write token to a step instead: `npm ci` runs every package's install script, and a job's token is on the machine for the whole job. `release` asks again whether the version is taken, since **Re-run failed jobs** runs it without the jobs that asked first. The next version is the highest `vX.Y.Z` tag raised by the chosen step, compared by number (`scripts/nextVersion.ts`). Never move or reuse a `v*` tag name, even one a failed attempt spent (0.2.0 and 0.2.1 were): a published tag is what the next run counts from.

### Maintaining the repository

`dev` and `main` accept changes only through pull requests. GitHub refuses a direct push to either, from everyone, admins included, and refuses force-pushes and deleting them. A pull request needs no approvals, so you can merge your own, but every conversation on it must be resolved, and it can't merge until four checks pass, the same four a release runs:

- **Unit tests under coverage** (`.github/workflows/unit-tests.yml`): the unit tests, failing below 99% coverage.
- **Typecheck** (`.github/workflows/typecheck.yml`): `npm run typecheck`, since the unit tests strip types without checking them.
- **Browser acceptance tests** and **Desktop acceptance tests** (`.github/workflows/acceptance-tests.yml`, a job each): the two Playwright suites, `npm run test:e2e` and `npm run test:e2e:app`. A failed run keeps its report, traces and screenshots as an artifact on the run's page, and so does a release run whose build job fails. Nothing is retried; [CONTRIBUTING.md](CONTRIBUTING.md#4-run-all-four-checks) says what is expected when a test fails, even only now and then.

All four run on Windows. A pull request whose check never appears is usually waiting for a job that was renamed: the checks' names are in both rule files. No workflow has path filters: a required check that never starts holds the pull request for ever.

The rules also ask for review by a code owner. That asks for nothing while the repository has no `CODEOWNERS` file.

Each branch's rule is a file, `.github/branch-protection/dev.json` and `main.json`, kept separate so the branches can get different rules later. The file is the source: change it in a pull request, then apply it (in PowerShell). Apply a rule that names a new check only once the workflow that reports the check is on that branch: until then, a pull request from a branch without the workflow (a hotfix off `main`, say) would wait for a check that never reports.

```powershell
gh api --method PUT repos/rlaprelle/GitManager/branches/dev/protection --input .github/branch-protection/dev.json
```

```powershell
gh api --method PUT repos/rlaprelle/GitManager/branches/main/protection --input .github/branch-protection/main.json
```

Pull requests merge with a merge commit only; squash and rebase are switched off. Squashing or rebasing a `dev` → `main` pull request would put copies on `main` instead of `dev`'s own commits, and the next one would list everything again. The setting:

```powershell
gh api --method PATCH repos/rlaprelle/GitManager -F allow_merge_commit=true -F allow_squash_merge=false -F allow_rebase_merge=false
```

If you ever must push directly, an admin can untick **Do not allow bypassing the above settings** under Settings → Branches; re-apply the file afterwards.

For how the code is organised, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

### Dependency updates

Dependabot watches the npm packages `package.json` names and the GitHub Actions the workflows use, and opens a pull request into `dev` when one has a new version. [CONTRIBUTING.md](CONTRIBUTING.md#dependency-updates) says when they arrive and what to do with each. What it watches, and what it leaves alone, is in `.github/dependabot.yml`. GitHub reads that file from `main`, so a change to it does nothing until a `dev` → `main` pull request has carried it there.

Two of the repository's settings go with the file. Dependabot alerts are on, so that a known vulnerability in any package, the indirect ones included, reaches you the day it is published:

```powershell
gh api --method PUT repos/rlaprelle/GitManager/vulnerability-alerts
```

Dependabot's security updates are off, so an alert's fix is made by hand. Dependabot would open each one against `main`, whatever the file says, and most vulnerable packages are build and test tooling, whose fix belongs on `dev`:

```powershell
gh api --method DELETE repos/rlaprelle/GitManager/automated-security-fixes
```

## Built with

Vue 3, TypeScript, Vite and Tailwind CSS v4. The desktop app is Electron, built with electron-vite and packaged with electron-builder. Tested with Vitest and Playwright.

## License

[MIT](LICENSE)
