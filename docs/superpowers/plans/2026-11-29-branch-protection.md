# Branch protection for `dev` and `main` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** GitHub refuses direct pushes to `dev` and `main` for everyone, and the setup lives in the repo, documented.

**Architecture:** One classic branch-protection body per branch in `.github/branch-protection/<branch>.json`, applied with `gh api --method PUT … --input`. Merge button limited to merge commits by one repository `PATCH`. Docs in README and CLAUDE.md.

**Tech Stack:** GitHub REST API via `gh`, Markdown.

**Spec:** `docs/superpowers/specs/2026-11-29-branch-protection-design.md`

## Global Constraints

- Repository: `rlaprelle/GitManager`. Branches: `dev`, `main`.
- Both rules: `enforce_admins: true`, `required_pull_request_reviews.required_approving_review_count: 0`, `require_code_owner_reviews: false`, `dismiss_stale_reviews: false`, `required_status_checks: null`, `restrictions: null`, `allow_force_pushes: false`, `allow_deletions: false`.
- Merge button: `allow_merge_commit: true`, `allow_squash_merge: false`, `allow_rebase_merge: false`.
- Never push a test commit to `main`; never push or open a PR without the user asking.

## Review Focus

- A version bump (release step 1) can't be pushed to `dev` any more: README must route it through a pull request.
- The JSON files drifting from GitHub: README must say the file is the source and how to re-apply it.
- Emergency need to push directly: README says the admin can switch the rule off in Settings, and must switch it back.
- GitManager's own Push to a protected branch: not tested here; named in the PR as not covered.
- `require_code_owner_reviews` dropped from `main`: read-back must show `false`.

---

### Task 1: Rule files and docs

**Files:**
- Create: `.github/branch-protection/main.json`, `.github/branch-protection/dev.json`
- Modify: `README.md` (release steps ~84-100; new "Maintaining the repository" section after them), `CLAUDE.md` (Git workflow section)

- [x] **Step 1:** Write both JSON files with exactly the Global Constraints values (bodies identical).
- [x] **Step 2:** Validate: `Get-Content .github/branch-protection/*.json -Raw | ForEach-Object { $_ | ConvertFrom-Json } | Out-Null` — no error.
- [x] **Step 3:** README: release step 1 commits the bump on a branch off `dev` and merges it by pull request; add "Maintaining the repository": what each rule does, the files are the source, the apply commands (Task 2 Steps 1–2), merge commits only and why, emergency switch-off.
- [x] **Step 4:** CLAUDE.md git workflow: `dev` and `main` accept changes only by pull request (rules in `.github/branch-protection/`); work ends at a committed branch; push + PR into `dev` only when asked.
- [x] **Step 5:** Commit spec, plan, files and docs.

### Task 2: Apply on GitHub and prove it

- [x] **Step 1:** `gh api --method PUT repos/rlaprelle/GitManager/branches/dev/protection --input .github/branch-protection/dev.json`, then the same for `main`. Expected: 200.
- [x] **Step 2:** `gh api --method PATCH repos/rlaprelle/GitManager -F allow_merge_commit=true -F allow_squash_merge=false -F allow_rebase_merge=false`.
- [x] **Step 3:** Read back both protections and the repo's merge flags; every Global Constraints value matches.
- [x] **Step 4:** `git push origin HEAD:dev` → expected: rejected, `protected branch hook declined` / "Changes must be made through a pull request". `git ls-remote origin dev` still `0428c09`.
- [x] **Step 5:** Flip this plan's boxes; commit.

### Task 3: Unit tests on pull requests (issue #25)

**Files:**
- Create: `.github/workflows/unit-tests.yml` (job `coverage`, name `Unit tests under coverage`)
- Modify: both protection files (`required_status_checks: { "strict": false, "contexts": ["Unit tests under coverage"] }`), README maintainers' section, CLAUDE.md (coverage line, file map)

- [x] **Step 1:** Write the workflow: `pull_request` on `[dev, main]`, `windows-latest`, 20 min, `contents: read`, concurrency per PR number with cancel, checkout@v7, setup-node@v7 (Node 24, npm cache), `npm ci`, `npm run test:coverage`.
- [x] **Step 2:** Add the required check to both protection files (don't apply yet).
- [x] **Step 3:** Docs: README says a PR must pass the check and a stuck check means a renamed job; CLAUDE.md drops "nothing checks a pull request" and lists the workflow.
- [x] **Step 4:** `npm run test:coverage` locally → exit 0, all four measures ≥ 99%.
- [x] **Step 5:** Commit.

### Task 3b: Versions worked out by the release (issue #30)

**Files:**
- Create: `scripts/nextVersion.ts` (`nextVersion(tags: readonly string[], bump: Bump): string`, `releaseVersion(choice: string | undefined, tagList: string): string`), `scripts/next-version.ts` (entry), their specs
- Modify: `.github/workflows/release.yml`, `package.json` + `package-lock.json` (`0.0.0-dev`), README "Cutting a release", CLAUDE.md (commands, file map, auto-update quirk)

- [x] **Step 1:** Specs: 1.2.16 → 2.0.0 / 1.3.0 / 1.2.17; `v1.10.0` beats `v1.9.0`; non-release tags ignored; no tags → 0.0.0; CRLF tag lists; bad or missing choice refused. Watched both fail.
- [x] **Step 2:** Implement; specs pass; real `node scripts/next-version.ts` on this repo's tags gives 0.3.1 for patch.
- [x] **Step 3:** Workflow: `bump` input, `fetch-tags`, next version → taken checks → `npm version` after `npm ci`.
- [x] **Step 4:** `npm version 0.0.0-dev --no-git-tag-version`; docs.
- [x] **Step 5:** typecheck, `npm test`, coverage, both e2e suites green.

### Task 4: Pull request and the required check (only when the user asks)

- [x] **Step 1:** Push the branch, open a PR into `dev` naming what is and isn't verified.
- [x] **Step 2:** Watch "Unit tests under coverage" pass on the PR.
- [x] **Step 3:** Re-apply both protection files (README's commands); read back `required_status_checks.contexts`.
- [x] **Step 4:** Push a commit that breaks one test → the run fails, the PR's merge is blocked. Revert it with a new commit → the run passes.
- [ ] **Step 5:** The user merges; that shows pull requests still get through.
