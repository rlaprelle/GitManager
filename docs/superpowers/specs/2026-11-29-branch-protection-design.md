# Branch protection for `dev` and `main` (issue #26)

## Intent

Changes reach `dev` and `main` only through pull requests: direct pushes are refused, for everyone,
the repository's admin included. Maintainers can read how it is set up and change it.

## Goals / non-goals

- Goal: GitHub refuses direct pushes to `dev` and `main`; force-push and deletion stay blocked.
- Goal: the setup is kept in the repository and documented for maintainers.
- Non-goal: running tests on pull requests (#25), version bumps on merge (#30).
- Anti-goal: a rule that exempts the only account with write access (what `main` has today).

## Approaches

- **Chosen: classic branch protection, one rule per branch.** Each branch's whole rule is one JSON
  body in `.github/branch-protection/<branch>.json`, applied with one `gh api` call. Picked because
  the two branches are expected to get different rules later; each file changes on its own.
- One ruleset covering both branches: one definition, but the branches would share it.
- Local pre-push hook: guards one machine only, so pushes aren't actually rejected. Dropped.

## Decided

- Both rules: pull request required, 0 approvals (you merge your own), `enforce_admins: true`,
  no force-push, no deletion, no required status checks (yet).
- `require_code_owner_reviews` off (my call): no CODEOWNERS exists; if one named the owner, the
  owner couldn't approve their own pull request and would be blocked.
- GitHub's merge button: merge commits only (squash and rebase off), so `main` stays an ancestor
  of `dev`.
- Docs: README "Maintaining the repository" section; release steps bump the version through a
  pull request into `dev`; CLAUDE.md's git workflow ends at a committed branch, with push + pull
  request into `dev` only when asked.

## Verification, and what it doesn't show

- A direct push of this branch's commit to `dev` must be refused (if it weren't, the commit that
  lands was bound for `dev` anyway).
- `main` is checked by reading its rule back, not by a test push (an unrefused push would leave a
  stray commit on `main`).
- Merging this work's pull request into `dev` shows pull requests still get through.
- Not covered: GitManager's own Push reporting the refusal.

## Addendum: unit tests on pull requests (issue #25)

Built on the same branch, so one pull request resolves #24, #25 and #26.

- `.github/workflows/unit-tests.yml`: on `pull_request` into `dev` or `main`, `windows-latest`
  (the unit suite is only all green on Windows), `npm ci` then `npm run test:coverage`. Coverage
  rather than the issue's `npm test`, so a pull request meets the bar a release must (99%).
  A newer push cancels the older run. No typecheck (not asked; the release still runs it).
- Required: the job name "Unit tests under coverage" goes into `required_status_checks.contexts`
  in both protection files, `strict: false` (branch needn't be up to date). It binds admins too.
- Order: the check is required on GitHub only after it has passed on this work's own pull request.
  Then one deliberately failing commit shows the run fail and the merge blocked, and is reverted
  (not force-pushed away).
- Not covered: `main`'s required check is read back, not seen blocking a pull request.
