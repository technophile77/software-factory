# Feature: The factory proposes CI jobs

- **Id:** F-026
- **Status:** Approved (v2, owner sign-off 2026-11-28 01:12Z, decision card; CI token risk SR-5 accepted until Beta); v3 build changes approved (owner, decision card, 2026-11-28 07:07Z); v5 approved as drafted (owner, decision card, 2026-11-30 23:19Z)
- **Requested by / date:** Alex, 2026-11-27 ("how is the test engineer
  supposed to add test to CI today?"; "Spec it"; "f5 should use the new
  ability to propose CI jobs")
- **Spec version:** 12
- **Depends on:** F-011 (one inbox, hygiene items and their auto-merge),
  F-015 (build to PR: SR-2 token, SR-3 CI files denied, FR-28 configuration
  changes table, FR-29 CI-only tests, FR-31 required checks), F-020 (JSON
  agent data)

## 1. Objective and business purpose

Today no part of the factory can add a test to a code repo's CI. Both build
agents have `.github/workflows/**` and `.github/actions/**` in their
`write.deny` (F-015 SR-3), and the engine's fine-grained token has no
Workflows permission (F-015 SR-2), so GitHub refuses any push that changes a
workflow. Both rules are deliberate: a workflow an agent writes runs with the
repo's CI secrets and can post a check under the same name as a required
check, so it could leak secrets or fake a green build.

The cost is that every new kind of CI job has to be written by hand, outside
the factory. The first case is mesbot F-005, which needs contract,
integration, coverage, gitleaks, semgrep and fuzz jobs that mesbot's CI
doesn't have. Owner, 2026-11-27: F-005 should use this feature.

This feature lets the test engineer ask for a CI job as structured data.
Engine code turns the request into a workflow file from a fixed, reviewed
template, the owner approves the exact file in the one inbox, and the engine
lands it through the existing hygiene-item pull request. Agents still never
write a workflow file, and nothing lands without the owner's approval.

## 2. Expected behavior

1. While writing tests in stage 6, the test engineer decides which test
   types must run in CI (for example tests it lists as `ci_only`, or a
   coverage gate the spec asks for). For each it adds a CI job request to
   its report's new `ci_jobs` field: which template, its parameters, and
   which tests or criteria it covers. It does not write YAML.
2. Engine code checks each request against the template catalog and its
   rules, and renders the workflow file `.github/workflows/factory-<job>.yml`.
   A request that fails its schema fails the report, so the test engineer
   gets the error and fixes it. One the engine refuses against `main` (a
   name clash, a job that already exists) is shown to the owner as a Notice
   with the reason; if that leaves `ci_only` tests with no job, stage 9
   stops with a Security item whose first option sends the build back to the
   test engineer (no dead end, F-019 FR-21).
3. The engine files one Hygiene item per repo, holding every rendered file
   with the eight hygiene fields (file, reason, current content, proposed
   content, diff, benefit, risks, recommendation). Code fills the risks and
   recommendation from the template's fixed text; the reason is the test
   engineer's, shown as quoted data.
4. The owner approves, rejects, requests changes or defers the item in the
   console or on GitHub, as for any hygiene item. Approve needs the usual
   confirmation step.
5. On approval the engine commits the files to the feature's branch and
   pushes it (OQ-1 says with which token), so the new jobs run on the
   feature's own pull request, next to the files they need, and land on
   `main` when that pull request merges (owner, 2026-11-30 23:15Z).
6. A new job becomes a required check on `main` only when the owner makes it
   one in GitHub's settings, from the link the item gives (OQ-3 A); the engine gets no Administration permission. The engine reads required checks from rulesets and classic
   branch protection (F-015 FR-31), so once the owner does, FR-29's
   CI-only gating counts it.
7. The build goes on while the item waits. The feature's PR isn't marked
   ready while a CI job item it filed is open (FR-9).

## 3. Functional requirements

| Id | Requirement |
|---|---|
| FR-1 | Agent report v1.8 (H-0282) adds optional `ci_jobs` to the test engineer's body: a list of CI job requests, each `{ repo, job, action, template, params, covers, reason }`. `job` matches `^[a-z][a-z0-9-]{0,31}$` and is unique per repo; `action` is `add`, `update` or `remove`; `covers` lists test ids and AC ids; `reason` is at most 1,000 characters. Only the test engineer may set it (OQ-4, owner 2026-11-28). |
| FR-2 | The template catalog is factory code: one template per kind, each with a strict schema for its `params` (`engine/src/ci/request.ts`, published in the test engineer's report schema), built as a YAML document by `engine/src/ci/render.ts`, and the fixed risks text and job check name. The pins, tool versions and checksums, flagged commands and risk text sit in one JSON file, `engine/src/ci/catalog.json`, which is change-controlled (H-0284). v1 kinds: `test-command` (set up a runtime, install, run an argument list; covers unit, contract, integration and fuzz tests), `coverage` (as `test-command`, then fail under a minimum percent read from the report file of the approved coverage tool), `gitleaks`, `semgrep` (a pinned ruleset config path in the repo) and `osv-scanner`. Every action a template uses is pinned to a full commit SHA, every tool it downloads to a sha256 and the Semgrep image to a digest, in the catalog (OQ-2). |
| FR-3 | Engine code renders every file; no agent text reaches the workflow except `params` values that pass the template's schema. Argument lists are rendered as YAML lists or with shell quoting done by code; paths must be relative, inside the repo, and contain no `..`. |
| FR-4 | Every rendered workflow: triggers only on `pull_request` to `main`, `push` to `main`, `workflow_dispatch` and, when the template allows it, a weekly `schedule`; or, for a scheduled-only job (FR-17), only the weekly `schedule` and `workflow_dispatch`; never `pull_request_target`, `workflow_run` or `issue_comment`. Top-level `permissions: contents: read` and nothing else; no `secrets.*` reference; `actions/checkout` with `persist-credentials: false`; a `timeout-minutes`; a `concurrency` group that cancels older runs of the same ref. |
| FR-5 | The engine owns only `.github/workflows/factory-*.yml`. It never changes another workflow file. `update` and `remove` apply only to a `factory-*` file whose header records it was rendered by the engine (template kind and catalog version). |
| FR-6 | A job's check name is `factory-<job>`. Code refuses a job whose check name equals one already reported on `main` by another workflow or app, so a factory job can't stand in for an existing required check. |
| FR-7 | The engine files one Hygiene item per repo per test engineer report, with every rendered file, the request JSON, and the eight hygiene fields. Its diff hash (`diffHash`) is the approval's identity: what lands must be byte for byte what the owner saw. |
| FR-8 | **Land in the feature's PR (owner, 2026-11-30 23:15Z, decision card "In the feature's own PR").** On approval the engine commits the approved files to the feature's branch in that repo, as one commit whose message names the item, and pushes the branch with the CI change token (`ci-token/<project>/<owner>`, OQ-1 A; per project, F-023), since the factory token can't write workflows. The commit changes only the item's `.github/workflows/factory-*.yml` files, byte for byte the approved diff. The jobs then run on the feature's pull request against the files they need, and land on `main` when that pull request merges. A token refusal stops with a Security item naming the token's store name, never its value. Only the removal of a cancelled feature's jobs (SR-12) still lands through a `hygiene/<item>` pull request merged by `autoMergeHygiene`, since there is no feature pull request to carry it. An item approved before v5 whose `hygiene/<item>` pull request hasn't merged is landed on the feature branch instead, and that pull request is closed with a comment saying where the files went. |
| FR-9 | Stage 9 doesn't mark the feature's PR ready while any CI job item the feature filed is open, rejected without a resolution, approved but not yet committed to the feature branch, or committed but not yet a required check when the feature has `ci_only` tests that depend on it (FR-29). Each case is shown in the feature's status with the item id. |
| FR-10 | Reject or Request changes goes back to the test engineer with the owner's note as data; the test engineer may change or withdraw the request. Withdrawing leaves the tests that needed it as `not_run` with the reason, and the Testing item the run already files applies. |
| FR-11 | A configuration changes table row (F-015 FR-28) may name a CI job (`CI job <repo>/<job>`); such a row becomes `Applied` when the hygiene item for that job has merged. This lets a spec such as mesbot F-005 list its CI jobs and have the gate check them. |
| FR-12 | Every push, PR and merge made for a CI job item is logged as F-015 SR-2 requires (action, repo, ref, PR, head SHA, time, item id), without the token. |
| FR-13 | **Service containers (owner, 2026-11-30 14:59Z, decision card "Extend the CI templates first").** `test-command` and `coverage` take optional `services`: up to 2 names from the catalog's `services` list (v4: `mysql-8`). The catalog fixes each service's image (pinned by digest), port, health check and environment, and the connection variables the job's steps get (for `mysql-8`: `FACTORY_MYSQL_HOST=127.0.0.1`, `FACTORY_MYSQL_PORT=3306`, `FACTORY_MYSQL_USER`, `FACTORY_MYSQL_PASSWORD`, `FACTORY_MYSQL_DATABASE`); the request names a service and nothing else about it. The job waits for the health check before its first step. |
| FR-14 | **Test environment variables.** `test-command` and `coverage` take optional `env`: up to 20 names matching `^[A-Z][A-Z0-9_]{0,63}$`, each with a value checked like any other param (at most 500 characters, no `${{`, no control character). A name the catalog lists as reserved is refused: `PATH`, `HOME`, `SHELL`, `BASH_ENV`, `ENV`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `NODE_OPTIONS`, `PYTHONPATH`, `PYTHONSTARTUP`, `PIP_INDEX_URL`, `PIP_EXTRA_INDEX_URL`, `NPM_CONFIG_REGISTRY`, `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and every name starting `GITHUB_`, `ACTIONS_`, `RUNNER_` or `FACTORY_`. Values go into the job's `env`, rendered as YAML strings by code. |
| FR-15 | **Branch coverage.** `coverage` takes optional `measure`: `line` (default, as before) or `branch`; `branch` gates on the Cobertura report's `branch-rate`, and the item names which is measured. |
| FR-16 | **Approved, not landed, re-rendered.** Before landing an approved item, the engine renders its requests again with the current templates and catalog. When the result differs from the approved diff (a template or catalog fix since), it doesn't land the item: it revises the item with the new diff and asks the owner again, since the approval is for the diff shown. |
| FR-17 | **Scheduled-only jobs and failure artifacts (owner, 2026-12-01 03:28Z, decision card "Add both options to the CI templates").** `test-command` takes two optional params. (a) `triggers`: `all` (the default, FR-4's triggers as before) or `scheduled`, which renders only the weekly `schedule` and `workflow_dispatch`, never `pull_request` or `push`, for long runs such as a bounded fuzz run. A scheduled-only job never runs on a pull request, so for FR-9 and SR-10 it covers no `ci_only` test, the engine never asks the owner to make it required, and the hygiene item says so. (b) `artifacts`: up to 3 entries `{ name, path }`, with `name` matching `^[a-z][a-z0-9-]{0,63}$`, unique within the job, and `path` relative and inside the repo (FR-3). Each renders as a last step using `actions/upload-artifact`, pinned to a full SHA in the catalog, with `if: failure()`, `if-no-files-found: ignore`, `retention-days: 7` and `include-hidden-files: false`; no other upload option can be set. `coverage` takes neither. Found in mesbot F-005, whose AC-14 and AC-16 ask for a fuzz job that runs only on a schedule and uploads the crashing input. |
| FR-18 | **The local test run sees approved CI jobs (owner, 2026-12-01 06:23Z, decision card "Test with approved CI files").** Before the engine's stage 6 test run (F-015 FR-6), it writes the rendered files of every approved item for the feature's code repo whose files aren't on the feature branch yet into the run's test copy, oldest item first, and removes the files a removal names. Only `.github/workflows/factory-*.yml` paths are written. Nothing is committed or pushed, and the items still land on the feature branch when its pull request waits on CI (FR-8). The run's log names the items and files. Agents' `run_tests` calls don't get them. Found in mesbot F-005, whose tests of the rendered fuzz workflow failed three test-engineer cycles while H-0005 waited to land (T-0011). |
| FR-19 | **A scheduled job may set its weekly time (owner, 2026-12-01 06:37Z, decision card "Let jobs set their weekly time").** `test-command`, `coverage` and `osv-scanner` take optional `schedule_cron`: one weekly time in UTC, `minute hour * * weekday`, with single numbers only (minute 0-59, hour 0-23, weekday 0-6, 0 being Sunday); ranges, steps, lists, names and other fields are refused, so a job still runs at most once a week (SR-12). It is refused on a job that doesn't run weekly (`schedule: true` or `triggers: scheduled`). Without it, the engine picks a time spread by job name, as before. Found in mesbot F-005, whose approved A-001 puts the fuzz job on Monday at 06:00 (`0 6 * * 1`). |
| FR-20 | **Code Review and the judge see approved CI jobs (owner, 2026-12-01 17:19Z, decision card "Reviewers see approved files too").** The read-only checkouts for Code Review (F-015 FR-8) and the validation judge (F-015 FR-9) get the same approved, unlanded files as the stage 6 test run (FR-18), and the reviewer's first turn names the items and files and says they aren't in the diff yet because they land when the pull request waits on CI. The checkouts for red CI and auto-merge stay exactly the branch. Nothing is committed or pushed. Found in mesbot F-005, whose judge failed the fuzz workflow three times (D-0074) because it read the branch's older file while the test run passed against the approved one. |
| FR-21 | **The test run waits for the owner's answer on a CI item.** While a CI item for the feature's code repo is open (filed and not yet answered), the stage 6 test run doesn't start; the engine logs which items it waits for. Any answer starts it: an approval puts the approved files in the run (FR-18), and a rejection or deferral runs it without them. Found in mesbot F-005, where test run 59 started 8 seconds before the owner approved H-0014 and its failures came back as T-0014. |
| FR-22 | **Secret scan with a weekly run and a pull-request range (owner, 2026-12-01 19:20Z, decision card "Add both options to the template").** `gitleaks` takes three optional params. (a) `schedule` (default false) also runs the full-history scan weekly on main, at the engine's spread time or (b) `schedule_cron` (FR-19 rules; refused without `schedule`). (c) `pr_range` (default false): on a pull request the job scans only the pull request's own commits (`--log-opts="$BASE_SHA..$HEAD_SHA"`), with both SHAs passed to the step through `env:` from the pull request event and never written into the script; pushes to main, runs started by hand and the weekly run still scan the full history. The hygiene item states `pr_range`'s risk from the catalog. The catalog's version is unchanged, as no pin changed and existing renders stay byte for byte the same. Found in mesbot F-005, whose FR-21 asks for both. |
| FR-23 | **Semgrep reports warnings without failing on them (owner, 2026-12-01 22:25Z, decision card "Add a report-only run option").** `semgrep` takes optional `report_warnings` (default false). When set, the job runs the same rule sets twice: once with `--severity ERROR --error`, which alone decides the job, and once with `--severity WARNING` and no `--error`, always run, whose findings show in the job log only. Without it the file is as before. No pin or tool changes. Found in mesbot F-005, whose FR-22 asks for ERROR findings to fail and WARNING findings to be reported. |
| FR-24 | **The test engineer reviews approved CI files (owner, 2026-12-01 23:47Z: "let the test engineer review the file").** Each test engineer turn gets, as data, the content of every approved CI file for the feature's code repo that isn't on the feature branch yet (the FR-18 overlay set), with the item that approved it, and is told these land when the pull request waits on CI, so its checkout may show an older version or none. It asks in `ci_jobs` only for a job whose approved file must change. Nothing is written into its worktree, so it can't commit the files. A request that would change nothing is logged only, never shown to the owner (N-0009). A request the engine can't use (FR-2) goes back to the test engineer in the same session with the reasons, once (owner, 23:48Z: "this should get sent back to an agent that can fix it"); what is still refused after that is logged and left out, and no notice goes to the owner. If CI-only tests then lack a job, the stage 9 hold (FR-29) handles it as before. Found in mesbot F-005 (N-0004, N-0009). |

## 4. Acceptance criteria

| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given a test engineer report with a valid `test-command` request, when the engine reads it, then it renders `.github/workflows/factory-<job>.yml` and files one Hygiene item whose proposed content is that file. | FR-1, FR-3, FR-7 |
| AC-2 | Given a request with an unknown template or params that fail its schema, then no item is filed and the test engineer gets the schema error. | FR-2, FR-3 |
| AC-3 | Given a request whose path param contains `..` or is absolute, then it is refused. | FR-3 |
| AC-4 | Given any template rendered with the fixture params, then the file has only the allowed triggers, `permissions: contents: read`, no secrets, pinned actions and `persist-credentials: false`; and actionlint and zizmor pass on it in the factory's CI. | FR-4, FR-2 |
| AC-5 | Given a request to `update` a workflow file not named `factory-*` or without the engine's header, then it is refused. | FR-5 |
| AC-6 | Given `main` already reports a check named `factory-contract` from another workflow, when a `contract` job is requested, then it is refused with that reason. | FR-6 |
| AC-7 | Given an approved item, when the PR's files differ from the approved diff, then nothing is merged and the PR says so. | FR-7, FR-8 |
| AC-8 | Given an approved item and a CI change token without Workflows write, when the engine pushes, then the push fails and a Security item names the token's store name. | FR-8 |
| AC-9 | Given a feature with an open CI job item, when stage 9 runs, then the PR stays draft and the status names the item. | FR-9 |
| AC-10 | Given a rejected item with a note, then the test engineer's next session gets the note as data and can withdraw the request. | FR-10 |
| AC-11 | Given a spec with a `CI job mesbot/contract` row in its configuration changes table, when that job's item merges, then the row reads `Applied` and the readiness check passes for it. | FR-11 |
| AC-12 | Given an agent report from any role other than the test engineer with `ci_jobs`, then the report is refused (F-020 SR-7). | FR-1 |
| AC-13 | Given a `test-command` request with `services: ["mysql-8"]`, then the rendered job has a `services` entry with the catalog's image by digest, port, health check and environment, its steps get the five `FACTORY_MYSQL_*` variables, and actionlint and zizmor pass; given an unknown service name, then the request is refused. | FR-13 |
| AC-14 | Given `env` with `MESBOT_TEST_MYSQL_HOST: "127.0.0.1"`, then the job's `env` holds it as a string; given `PATH`, `GITHUB_TOKEN`, `FACTORY_X`, a value with `${{` or a new line, or 21 names, then the request is refused with the reason. | FR-14 |
| AC-15 | Given a `coverage` request with `measure: branch` and `min_percent: 65`, then the job fails when the report's `branch-rate` is below 0.65 and passes at or above it; without `measure`, it gates on `line-rate` as before. | FR-15 |
| AC-16 | Given an approved item for a feature with an open pull request, then one commit on the feature branch adds exactly the approved files, the branch is pushed with the CI token, no `hygiene/<item>` pull request is opened, and stage 9 holds the pull request until that commit is on the branch; given an item approved before v5 with an open `hygiene/<item>` pull request, then the files land on the feature branch and that pull request is closed with a comment. | FR-8, FR-9 |
| AC-17 | Given an approved, unlanded item whose re-render differs from its approved diff, then nothing is pushed, and the item is revised with the new diff and open for the owner again. | FR-16 |
| AC-18 | Given a `test-command` request with `triggers: scheduled` and an artifact, then the rendered workflow triggers only on `schedule` and `workflow_dispatch` and ends with the pinned upload step run only on failure; it passes actionlint and zizmor (SR-11); the hygiene item names it as scheduled only and states the upload's risk; it covers no `ci_only` test and isn't named as a check to make required. | FR-17, SR-15 |
| AC-19 | Given an artifact path that is absolute or contains `..`, a name outside the pattern, a repeated name, more than 3 artifacts, an unknown upload option, or `triggers`/`artifacts` on `coverage`, then the request is refused with the reason. | FR-17 |
| AC-20 | Given an approved CI item whose files aren't on the feature branch, then the stage 6 test run's copy has those files (a later item's version of a file wins, a removal deletes it), the run's log names the item, and the branch and its pull request are unchanged until FR-8 lands it; open, landed or other repos' items are not added. | FR-18 |
| AC-21 | Given a scheduled request with `schedule_cron: "0 6 * * 1"`, then the rendered workflow's only `schedule` entry is that cron; without it, the engine's spread time is rendered. | FR-19 |
| AC-22 | Given `schedule_cron` with a range, step, list, name, extra text or an out-of-range number, or on a job that doesn't run weekly, then the request is refused with the reason. | FR-19 |
| AC-23 | Given an approved CI item whose files aren't on the feature branch, then the Code Review and validation checkouts have those files and the reviewer's first turn names the item and files as approved and not yet in the diff; with none, nothing is said; the red-CI and auto-merge checkouts don't get them. | FR-20 |
| AC-24 | Given a CI item the feature filed that is still open, then the stage 6 test run doesn't start and the log names the item; once the owner answers it, the run starts, with the approved files if approved. Items for other repos, and approved, rejected or deferred items, don't hold the run. | FR-21 |
| AC-25 | Given a `gitleaks` request with `schedule`, `schedule_cron` and `pr_range`, then the workflow has the weekly cron, a pull-request step that scans `BASE..HEAD` with the SHAs from `env:` and no expression in its script, and a full-history step for every other event; it passes the rule check, and the item states the range's risk. Without them the file is as before, and `schedule_cron` without `schedule` is refused. | FR-22 |
| AC-26 | Given a `semgrep` request with `report_warnings: true`, then the workflow has an ERROR run with `--error` and a WARNING run with `if: always()` and no `--error`, and it passes the rule check; without it the workflow is as before. | FR-23 |
| AC-27 | Given an approved CI item whose files aren't on the feature branch, then the test engineer's turn holds each file's path, content and approving item, and its worktree doesn't have them; given none, the turn says nothing about approved CI files. Given a request equal to an approved file, then no notice is filed. Given a request the engine refuses, then the test engineer's session gets the reasons and one chance to correct its report, and no notice is filed either way. | FR-24 |

## 5. Constraints

- No agent gains write access to `.github/**`; F-015 SR-3 stays as it is.
- The main per-owner token keeps no Workflows permission (F-015 SR-2), unless
  the owner picks OQ-1 option B.
- Templates run on GitHub-hosted `ubuntu-24.04` only in v1 (owner,
  2026-11-27: mesbot Linux testing relies on GitHub CI), named in the
  catalog so a runner image change is a catalog change.
- Templates take the runtime and version to set up from params (Python 3.x
  or Node major); the test engineer takes them from the repo's ADRs or
  manifest, and the owner sees them in the item's diff.
- Nothing new is installed on the owner's PC: rendering and the rule checks
  are engine code; actionlint and zizmor run on the templates in the
  factory's own CI (prefer existing tools, owner 2026-11-13).

## 6. Edge cases

- The test engineer asks for a job that already exists in a non-factory
  workflow: FR-6 refuses a clashing check name; otherwise the owner sees
  the other workflows in the repo and decides.
- The test engineer asks again for the same repo: the newer item replaces
  the open one, which is withdrawn, so the owner answers only the latest.
- Two features ask for the same job: each files its own item. Once one has
  merged, the other's files no longer hash to what GitHub shows on its
  pull request, so nothing lands and the owner is told; the test engineer
  then asks for `update`.
- `main` moves while the item waits: the engine builds the branch on the
  new `main`; the same files give the same diff hash, so the approval
  stands. If `main` changed the same file, the hashes differ and nothing
  lands.
- The CI change token expires: a Security item to renew it from 7 days
  ahead, and another when a landing finds it missing or wrong; the feature
  waits at stage 9, no dead end.
- Abuse: a test engineer prompted by repo content to add a job that sends
  data out. The job has no secrets, a read-only token and only the
  template's steps; the run command is the repo's own test code, which CI
  already runs on every PR. Its reason text is quoted, never rendered into
  YAML.

## 7. Dependencies

F-011, F-015, F-020 (merged). mesbot F-005 depends on this feature (owner,
2026-11-27).

### Configuration changes needed before implementation

| Id | Change | Check | Status |
|---|---|---|---|
| C-1 | The owner creates the CI change token for each GitHub owner of a project (OQ-1 A) and stores it with `factory-engine secret set ci-token/<project>/<owner>` | — | Pending |

## 8. Assumptions

| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | Merging, through the API, a PR that changes a workflow file needs the Workflows permission too. Checked with a test repo at build before FR-8 relies on it; under OQ-1 A or B the token has it either way. | — | Approved (owner, decision card, 2026-11-28 01:12Z) |
| A-2 | The five v1 templates cover mesbot F-005's six jobs (contract, integration and fuzz as `test-command`, coverage, gitleaks, semgrep). Templates only (OQ-2 A), so a job they can't express becomes a Testing item and a catalog change. | OQ-2 | Approved (owner, decision card, 2026-11-28 01:12Z) |

## 9. Security considerations

| Id | Requirement | Source (analyst / Security and Testability Review) | Status |
|---|---|---|---|
| SR-1 | Workflows follow GitHub's Actions hardening guide: least-privilege `GITHUB_TOKEN`, actions pinned to full-length commit SHAs, no `pull_request_target` with untrusted code ([GitHub: Security hardening for GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions)); and pass OpenSSF Scorecard's Token-Permissions, Pinned-Dependencies and Dangerous-Workflow checks ([Scorecard checks](https://github.com/ossf/scorecard/blob/main/docs/checks.md)). FR-4 and AC-4 enforce it; S8.3. | Analyst | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-2 | The token that can write workflows is used by one engine module only, for a commit on the feature branch (or, for SR-12's removals, a `hygiene/<item>` branch) whose diff matches the approved hash and that touches only `.github/workflows/factory-*.yml`; a code test fails if it is read anywhere else (as for the merge call). S8.1, S8.2, S8.5: this widens a permission, so it is the owner's Security decision (OQ-1). | Analyst | Approved (owner, OQ-1 A, 2026-11-28) |
| SR-3 | The engine checks the CI change token as it checks the main token (fine-grained, no private repo outside the project) and that it has no Administration permission and expires within 30 days (SR-5), read from GitHub's `github-authentication-token-expiration` header. | Analyst | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-4 | A factory job can't take an existing check's name (FR-6), so it can't stand in for a required check. | Analyst | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-5 | Accepted risk until Beta (review #1): the CI token can push a workflow to any branch of a project repo, and such a workflow runs at once with every secret not behind a protected environment; code an agent runs can read the token (ADR 0026 risk 1). The token has at most 30 days' expiry, renewal is a Security item 7 days ahead, and onboarding advises, once per repo, keeping CI secrets in an environment with a required reviewer. Recorded in ADR 0037. | Security and Testability Review #1 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-6 | The hygiene item shows each command as a fenced argument list; code flags any argument naming a URL, `curl`, `wget`, `nc` or a non-default package index (JSON list in the catalog), and then recommends Reject. | Security and Testability Review #2 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-7 | v1 templates use no Actions cache; zizmor's `cache-poisoning` audit runs on every template. | Security and Testability Review #3 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-8 | FR-6 also compares with `main`'s required checks (F-015 FR-31); stage 9 refuses any `factory-*` check that doesn't come from a `factory-*.yml` file. | Security and Testability Review #4 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-9 | The CI token check is a probe: reading the repo's Actions settings (`GET /repos/{repo}/actions/permissions`, which needs Administration read) must be refused, since a branch protection read can't tell "no access" from "no protection", and a workflow write on a `hygiene/probe-*` branch must succeed and is deleted at once. | Security and Testability Review #5 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-10 | A job covers a `ci_only` test when the test id is in the request's `covers`; code joins the lists for FR-9. | Security and Testability Review #6 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-11 | A factory CI job renders every template with fixture params and runs pinned actionlint and zizmor on the output (H-0291). | Security and Testability Review #7 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-12 | The hygiene item names scheduled jobs and their timeouts; `remove` is offered when the requesting feature is cancelled. | Security and Testability Review #8 | Approved (owner, decision card, 2026-11-28 01:12Z) |
| SR-13 | A service image is pinned by digest in the catalog and changes only through a hygiene item (H-0307), like the actions and tools (SR-1, S4.3). Its fixed credentials are throwaway values that live only in the job's own container on the runner, are named in the catalog as test-only, and are never a repository or organization secret. | Analyst | Approved |
| SR-14 | An `env` name can't change how the shell, the runtime or the package manager loads code or where it fetches from (FR-14's reserved list), and a value is flagged like a command argument (SR-6), so a URL or index flag in a value makes the item recommend Reject. | Analyst | Approved |
| SR-15 | An artifact upload runs only when the job fails, from a job with a read-only token, no secrets and a checkout that keeps no credentials (FR-4), and is kept 7 days. Anyone who can read the repo can download it (anyone at all for a public repo), so the hygiene item names each uploaded path and states this. The upload action is pinned by SHA in the catalog and changes only through a hygiene item (H-0319). zizmor runs on a fixture with an upload (SR-11). | Security and Testability Review, v6 | Approved (owner, decision card, 2026-12-01 03:33Z) |

## 10. Interface requirements

- Agent report v1.8: `ci_jobs` on the test engineer's body (H-0282).
- The CI job request schema, with each template's params, inside
  `docs/schemas/agent-report-1.test-engineer.schema.json` (H-0282).
- CI change record `ci-change/1.0` on `factory/state`,
  `docs/schemas/ci-change-1.schema.json` (H-0283).
- CI token: credential store name `ci-token/<project>/<owner>` and its
  check (H-0289).

### Hygiene items this feature needs (owner approval each)

| Id | File(s) | Change |
|---|---|---|
| H-0282 | `docs/interface-contracts.md`, `docs/schemas/agent-report-1*.json` | Agent report v1.8, `ci_jobs` |
| H-0283 | `docs/interface-contracts.md`, `docs/schemas/ci-change-1.schema.json` (new) | CI change record v1.0 |
| H-0284 | `engine/src/ci/catalog.json` (new), `CLAUDE.md` rule 3 | Make the catalog (pins, tools, flags, risk text) change-controlled |
| H-0285 | `agents/test-engineer/AGENT.md` | May request CI jobs through `ci_jobs`; never writes workflow files |
| H-0286 | `docs/testing-strategy.md` | How CI jobs are requested and when a test needs one |
| H-0287 | `docs/decision-management.md` | CI job items are Hygiene items; what the owner sees |
| H-0288 | `docs/adr/0037-…` (new), `docs/adr/README.md` | Record OQ-1's answer |
| H-0289 | `docs/interface-contracts.md`, `plugins/software-factory/skills/onboard-repo/` | CI change token: store name, check, onboarding step |
| H-0290 | `docs/features/F-015-engine-build-to-pr.md` | FR-28 rows may name a CI job (FR-11); stage 9 waits on open CI job items (FR-9) |
| H-0291 | `.github/workflows/` (factory repo) | CI job that renders every template and runs actionlint and zizmor on it (SR-11) |
| H-0307 | `engine/src/ci/catalog.json` | Catalog version 2: a `services` list with `mysql-8` (`mysql:8.4.11@sha256:0f51e63e537a1f176423fa03ef559aabe6fa4372a53160a44bc7e75da7d15364`, port 3306, `mysqladmin ping` health check, throwaway `MYSQL_*` values, the five `FACTORY_MYSQL_*` variables), the reserved `env` names (FR-14), and risk text for services and env (FR-13 to FR-15) |
| H-0308 | `docs/interface-contracts.md`, `docs/schemas/agent-report-1.test-engineer.schema.json` | CI job request params: `services`, `env` (FR-13, FR-14) and `measure` (FR-15) |
| H-0319 | `engine/src/ci/catalog.json` | Catalog version 3: `actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9` (v7.0.2, released 2026-10-07), and risk text `scheduled_only` and `artifacts` (FR-17, SR-15) |
| H-0320 | `docs/interface-contracts.md` | Agent report v1.12: `test-command` params `triggers` and `artifacts` (FR-17) |
| H-0321 | `docs/interface-contracts.md` | Agent report v1.13: `schedule_cron` on `test-command`, `coverage` and `osv-scanner` params (FR-19) |

## 11. Readiness gate
- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit (A-1, A-2 approved 2026-11-28)
- [x] Blocking decisions resolved (OQ-1 to OQ-4 answered 2026-11-28; SR-5 to SR-12 approved at sign-off)

## 12. Change log
| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-11-27 | First draft | — |
| 2 | 2026-11-28 | OQ-1 to OQ-4 answered (separate CI token, templates only, owner marks jobs required, test engineer only); Security and Testability Review folded in as SR-5 to SR-12; H-0291 added | Owner (approved as drafted on a decision card, 2026-11-28 01:12Z) |
| 3 | 2026-11-28 | Build changes: token name `ci-token/<project>/<owner>`; one catalog file `engine/src/ci/catalog.json` holds pins, tools, flags and risks, with params schemas in code; the request schema lives in the test engineer's report schema and H-0283 is the CI change record instead; runner `ubuntu-24.04`; refused requests reach the owner as a Notice; SR-3 checks a 30-day expiry; SR-9 probes the Actions settings; edge cases say what the build does | Owner (approved as drafted on a decision card, 2026-11-28 07:07Z) |
| 4 | 2026-11-30 | FR-13 to FR-15, AC-13 to AC-15, SR-13, SR-14, H-0307, H-0308: service containers (`mysql-8`), test env vars and branch coverage, so a project's database-backed tests and branch-coverage gate can run as factory CI jobs. Found in mesbot F-005 | Owner (approved as drafted on a decision card, 2026-11-30 15:00Z) |

## 13. Open questions for the owner

| Id | Question | Options | Recommendation |
|---|---|---|---|
| OQ-1 (Security), **answered: A** (owner, decision card, 2026-11-28 01:01Z) | Which credential pushes an approved CI change? | A: a second fine-grained token per owner, Contents, Pull requests and Workflows write only, used by one module for approved CI items. B: add Workflows write to the existing token. C: the console pushes with the owner's own Git login on PC and the owner merges on GitHub. | A. B is simplest but removes GitHub's own refusal that backs SR-3 on every agent build push: if the end-of-session check ever misses a workflow edit, an agent's workflow would run with the repo's secrets and could fake a required check. C needs no new token but uses the owner's broad login and makes the owner merge each change. Until Beta (ADR 0026 accepted risk 1) code an agent runs can read any of these credentials from the owner's credential store, so A guards against engine mistakes now and against agents again from Beta. |
| OQ-2 (Architecture), **answered: A** (owner, decision card, 2026-11-28 01:02Z) | May the test engineer write its own workflow YAML when no template fits? | A: templates only; a missing kind becomes a Testing item and a catalog change. B: templates plus free-form YAML checked by actionlint, zizmor and the security reviewer. | A. Agents report facts and code builds the file (owner, 2026-11-14); free-form YAML is where the Actions attacks live. |
| OQ-3 (Security), **answered: A** (owner, decision card, 2026-11-28 01:03Z) | How does a new job become a required check on `main`? | A: the owner sets it in GitHub; the item links the exact settings page and the engine re-reads required checks. B: give the CI token Administration write so the engine adds it. C: factory jobs stay advisory. | A. Administration write could also delete branch protection or rulesets. |
| OQ-4 (Product), **answered: test engineer only** (owner, decision card, 2026-11-28 01:09Z) | Who may request CI jobs? | Test engineer only (v1), or also the security reviewer for scan jobs. | Test engineer only; it already owns test types and tools. |
| 5 | 2026-11-30 | FR-8, FR-9, SR-2, section 2 step 5: approved CI jobs land in the feature's own pull request instead of a `hygiene/<item>` PR on `main`; FR-16, AC-16, AC-17: an approved, unlanded item is re-rendered and asked again when it changed. Found in mesbot PR #40, whose jobs ran on `main` without the feature's files | Owner (approved as drafted on a decision card, 2026-11-30 23:19Z) |
| 6 | 2026-12-01 | FR-17, AC-18, AC-19, SR-15, H-0319, H-0320; FR-4 allows a scheduled-only job: `test-command` may run only on its schedule and upload artifacts on failure. Found in mesbot F-005 (T-0008) | Owner (approved as drafted on a decision card, 2026-12-01 03:33Z) |
| 7 | 2026-12-01 | FR-18, AC-20: the stage 6 test run includes approved CI files that haven't landed yet. Found in mesbot F-005 (T-0011) | Owner (decision card 2026-12-01 06:23Z; approved as drafted 06:25Z) |
| 8 | 2026-12-01 | FR-19, AC-21, AC-22, H-0321: a scheduled CI job may set its weekly time. Found in mesbot F-005 (A-001) | Owner (decision card 2026-12-01 06:37Z; approved as drafted 06:56Z) |
| 9 | 2026-12-01 | FR-20, AC-23: Code Review and the validation judge see approved CI files that haven't landed yet. Found in mesbot F-005 (D-0074) | Owner (decision card 2026-12-01 17:19Z; approved as drafted 17:21Z) |
| 10 | 2026-12-01 | FR-21, AC-24: the stage 6 test run waits for the owner's answer on an open CI item (decision card 19:20Z, "Wait for my CI answer"). FR-22, AC-25: `gitleaks` takes a weekly run and a pull-request range. Found in mesbot F-005 (H-0014, T-0014, FR-21) | Owner (decision cards 2026-12-01 19:20Z; approved as drafted 21:33Z) |
| 11 | 2026-12-01 | FR-23, AC-26: `semgrep` may report WARNING findings in a second run that doesn't fail the job. Found in mesbot F-005 (FR-22) | Owner (decision card 2026-12-01 22:25Z; approved as drafted 23:16Z) |
| 12 | 2026-12-01 | FR-24, AC-27: the test engineer gets the approved CI files that haven't landed, so it stops asking again for jobs already approved; a request the engine can't use goes back to the test engineer instead of a notice to the owner. Found in mesbot F-005 (N-0009) | Owner ("let the test engineer review the file" 23:47Z, "sent back to an agent that can fix it" 23:48Z; approved as drafted 23:57Z) |
