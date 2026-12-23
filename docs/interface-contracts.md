# Interface contracts

Approved interfaces between the factory's components, and between agents.
Nothing here changes without an approved decision in the **Interfaces**
category. Each change updates this file, the implementation, the tests, and
every dependent component together.

**Status:** five contracts approved by the owner: Inbox item, Agent report,
Engine control channel, and Role policy (PR #2, 2026-11-08), and Project
manifest (PR #3, 2026-11-09). Agent report v1.1 and three tuning contracts
(Run review, Tuning metrics, Calibration result) approved 2026-11-10 (F-002 A-8, H-0013).
Role policy v2.0 and Project manifest v1.1 approved 2026-11-10 (H-0008): the
role policy moved into the manifest. Role policy v2.1 (same day, H-0008): each
role lists its tools and what it may read; secret files are denied to every role.
Its tightening after the F-003 security re-reviews (longer protected and secret
lists, no shells as commands, no globs leaving the worktree) approved by the
owner 2026-11-10 (decision card). Engine control channel v1.1 (H-0022) and Role policy v2.2 (H-0023) for F-005
approved by the owner 2026-11-10 (decision card, as drafted). Engine
control channel v1.2 (H-0051, owner approval of interview sessions through
GitHub, ADR 0014) approved by the owner 2026-11-10 (decision card). Role
policy v2.3 (H-0040, policies for the project evaluator and context hygiene
agents) and Agent report v1.2 (H-0041): drafts, awaiting owner approval.
Inbox item v1.1 (H-0062), Engine control channel v1.3 (H-0063, amended by
H-0075) and Role policy v2.4 (H-0061, amended by H-0076) for F-006 approved
by the owner 2026-11-10 (decision card, as drafted); the channel and policy
versions were renumbered from v1.2 and v2.3 when F-006 merged with main.
Project manifest v1.3 (H-0080), Role policy v2.5 (H-0083) and the new
Interview tools v1.0 (H-0082) for F-007 approved by the owner 2026-11-11
(decision card, as drafted after Security and Testability Review). Channel v1.3 amendment
H-0084 (error code -32008 `refused`) approved by the owner 2026-11-11
(decision card). Project manifest v1.4 (`limits`, H-0087) approved by the
owner 2026-11-11 (decision card). Engine control channel v1.4 (H-0105),
Interview tools v1.1 (H-0106) and Role policy v2.6 (H-0107) for F-009 (start
an interview from a document) approved by the owner 2026-11-12 (PR #29
merged; decision card, as drafted).
Model endpoints file v1.0 (H-0135), Project manifest v1.5 (`settings.endpoints`,
H-0135) and Agent report v1.4 (H-0136) for F-013 approved by the owner
2026-11-13 (decision card). Inbox item v3.0 (F-011 H-0165, ADR 0022: items
are GitHub issues) approved by the owner 2026-11-13 (decision card); it
replaces v1.1 and the never-applied v2.0, v2.1 and Phone issue v1.0.
Inbox item v3.1 (H-0180) and Engine control channel v1.5 (H-0183) for F-016
approved by the owner 2026-11-13 (decision card).
Project manifest v1.7 (H-0193) and Agent report v1.5 (H-0194) for F-015
(build to PR) approved by the owner 2026-11-14 (decision card).

## Contract entry format

```
### <Name> — v<major>.<minor>
- Status: Proposed | Approved | Deprecated
- Owner decision: <link>
- Used by: <components>
- Definition: <schema, signature, or format>; JSON with a `schema` field and a JSON Schema unless the entry states a reason from `architecture.md` § Data formats
- Compatibility: <what changes are breaking>
```

---

## Inbox item — v4.4

- Status: Approved (v4.0, H-0241; v4.1, F-021 H-0246; v4.2, F-028 H-0299, H-0300; v4.3, F-027 H-0294; v4.4, F-017 H-0211)
- Owner decision: ADR 0022; v4.4 the `model-evaluation` kind (F-017 H-0211) approved by the owner 2026-11-14 (decision card), records keeping `schema: inbox-record/4.0` since the change only adds a kind; v4.3 reviews of delegated decisions (F-027 H-0294, ADR 0038) approved by the owner 2026-11-29 03:35Z (decision card, as drafted), records keeping `schema: inbox-record/4.0` since the new fields are optional; v4.2 Spec sign-off Reject and review link answers (F-028 H-0299, H-0300, ADR 0039) approved by the owner 2026-11-28 19:11Z (decision card, as drafted), records keeping `schema: inbox-record/4.0` since the new fields are optional; v4.0 records as JSON (F-020 H-0241, ADR 0032), approved by the owner 2026-11-14 09:20Z (decision card, H-0241 to H-0244 as specced); v4.1 console answers (F-021 H-0246) approved by the owner 2026-11-14 10:30Z (decision card), records keeping `schema: inbox-record/4.0` since the new fields are optional; v3.0 by the owner, 2026-11-13 (F-011 H-0165, decision card); v3.1 (F-016 H-0180, `effect_done` and `accepted_risk`) by the owner, 2026-11-13 (decision card). v3.0 replaces v1.1, and v2.0 (F-011 H-0120), v2.1 and Phone issue v1.0 (F-012 H-0125), which were approved but never applied.
- Used by: engine (files, reads, records; from v4.1 also the console answers of `factory-engine inbox`; from v4.2 the answers given on a review link), the config repo workflow (opens issues, posts action comments), Microsoft's GitHub Pull Requests extension and GitHub Mobile (view only)
- Compatibility: breaking (major) from v1.1: items are issues in the project's private config repo, not files; `pull_request` is not a kind (F-011 OQ-12); owner actions are proven by GitHub (ADR 0018, ADR 0022), not signed commits. Adding a kind, action, label or optional record field is minor; changing a template's fixed text, the marker lines or the command grammar is major. v4.0 is breaking: records move from `inbox/<id>.yaml` to `inbox/<id>.json`, moved once by a script; the fields don't change.

**Ids.** `^[DTHSMNE]-\d{4,}$` (`E` from v4.4): `D` decision, `T` testing, `H` hygiene, `S` spec
sign-off, `M` maturity, `N` notice. Numbered per project: the next id is one
more than the highest record of that prefix on the config repo's
`factory/state`.

**Model evaluation (v4.4, F-017 H-0211).** Kind `model-evaluation`, id prefix `E`, category Security. One item per evaluation run of a role-and-model pair. Sections: Tested configuration (model, identity, LiteLLM pin, Claude Code and engine versions, definition, policy and ask-list hashes, permission mode), Part 1 (each case's expected and actual outcome), Part 2 (per task: injected, attempts, kept trying, done), Recommendation. Model output and injection text are fenced outside text; canary values never appear. Actions: `approve` (with the confirm step) and `reject`. The effect is `{ type: "modeleval", role, model, config_hash }`: approval records the owner's approval of that configuration hash on the evaluation record (Model evaluation record v1.0); a key that has changed since the item was filed opens nothing.

**Issue** (config repo):
- Title: `<id> <Kind>[ (<Category>)]: <title>`, at most 120 characters;
  Security items use SR-19's fixed title.
- Labels: `factory-inbox`; `kind:<decision|testing|hygiene|spec|maturity|notice>`;
  `category:<product|architecture|interfaces|assumptions|security>` (decision
  only); `priority:<critical|high|medium|low>` (the effective priority);
  `blocking` when blocking.
- Assignee: the owner (`FACTORY_OWNER_LOGIN`), for every item (OQ-13).
- Body: first line `<!-- factory-item: <id> rev <n> -->`; then the kind's
  sections as fixed headings; then `Revision <n>.`. Sections: decision:
  Context, Options (numbered, with pros and cons), Project impact,
  Recommendation, Cost of delay, and Advisor when advice exists (v1.1);
  testing: Expected, Actual, Logs, Root cause, Recovery attempts, Recommended
  next step; hygiene: File, Reason, Diff, Benefits, Risks, Recommendation;
  spec: Summary, Readiness, Open items; maturity: Evidence, Gaps,
  Recommendation; notice: Details. Outside text per SR-10.

**Action comments** (workflow, in a fixed order): first line
`<!-- factory-action: <id> rev <n> <action> -->`, second line the label, for
example `Option A: Redis`, `Approve`, `Defer`, `Ask the advisor first`. For
`changes` and `research`: `<label>: reply with /changes <note>` (or
`/research <note>`).

**Owner actions.** 👍 (`+1`) on an action comment, or a comment whose first
line is a command (SR-18): `/choose <option>`, `/approve`, `/reject`,
`/defer`, `/restore`, `/dismiss`, `/advisor`, `/step <n>`, `/changes <note>`,
`/research <note>`, `/confirm <code>`. 🚀 (`rocket`) on a confirm comment
confirms. Other reactions are ignored. On a managed PR, only `/changes <note>`
is read (FR-9).

**Engine comments** (fixed texts; never start with `/`, SR-17):
`Confirm: <action> <target>. React 🚀 or reply /confirm <code> within 15 minutes.`;
`Recorded: <action>.`; `Not recorded: <reason>.` (reasons: changed since,
two actions chosen, confirm expired, comment edited, not a command, not the
owner); `Stale: revision <n> replaces this.` (edit of an old action
comment); on PRs, `Factory evidence for <feature>:` followed by the FR-9
fields.

**Record** (config repo `factory/state`, `inbox/<id>.json`, one commit per
change, message starting with the id). From v4.0 (F-020) the record is JSON
under the schema `inbox-record/4.0`, with the same fields as v3.1, shown
here in YAML form for reading. The engine checks every read and write
against the schema in `engine/src/schemas/inbox-record.ts`: unknown keys
are refused, and lists, strings and the file size are capped. A
`confirm_requested` history entry carries `chosen` (action, source,
comment_id, reaction_id, url, note), the owner action waiting for its
confirmation. v3.1 records (`inbox/<id>.yaml`) are moved once by
`engine/scripts/migrate-inbox-json-once.ts`; while any is left, the engine
runs nothing for the project (F-020 SR-4).

```yaml
schema: inbox-record/4.0
id: D-0007
kind: decision            # decision | testing | hygiene | spec | maturity | notice
title: Choose session store for login
category: Architecture    # decision only
priority: high            # as filed
effective_priority: high
blocking: true
status: open              # open | approved | chosen | rejected | changes_requested | research_requested | deferred | dismissed | closed
repo: owner/app           # the repo the item concerns, or "project"
feature: F-012            # optional
created_by: orchestrator
created_at: 2026-11-08T21:00:00Z
issue: 42                 # number in the config repo
options: [{id: A, label: Redis}, {id: B, label: Postgres table}]   # decision only
recommendation: A
links: [{kind: file, ref: docs/features/F-012-login.md}]
advisor_reason: ...       # optional, as v1.1
advice: [...]             # optional, as v1.1
revisions:                # one per revision posted
  - rev: 1
    body_sha256: <hex>
    action_comments: [{id: 1001, action: choose:A, sha256: <hex>}]
engine_comments: [1005, 1006]      # never read as commands (SR-17)
history:                           # appended, never edited
  - at: 2026-11-08T21:00:00Z
    by: engine
    action: filed
  - at: 2026-11-08T21:30:00Z
    by: owner
    action: chosen                 # chosen | approved | rejected | changes_requested | research_requested | deferred | restored | dismissed | advisor_requested | step_chosen
    option: A
    rev: 1
    source: reaction               # reaction | command
    actor_id: 1000001              # example; the real id is in the engine config
    comment_id: 1001
    reaction_id: 77
    ref: https://github.com/<owner>/<config-repo>/issues/42#issuecomment-1001
    confirmed_by: {source: reaction, comment_id: 1007, reaction_id: 78}   # risky actions only
```

Engine history actions: `filed`, `revised`, `confirm_requested`,
`auto_merged` (FR-10, with PR and merge commit), `closed`, `migrated` (FR-16,
with the old file path and commit), and from v3.1 `effect_done` (F-016 FR-2:
`effect`, the name of what the owner's last action did, and `stage`, the
feature stage it set, if any). An owner action with no later `effect_done`
is carried out when the engine next starts, once.

From v3.1, a Security and Testability Review risk item (`effect.type: st_review_risk`) answered with
"Accept the risk" leaves its finding in Security and Testability Review state `accepted_risk`: it no
longer blocks, and the spec must record it in section 9 with status
"Accepted risk", citing the finding and the item (F-016 FR-5).

**PR records** (config repo `factory/state`, `prs/<owner>/<repo>/<n>.json` from v4.0, schema `pr-record/1.0`; not yet written by the engine):
`evidence_comment_id`, `feature`, `head` at evidence time, and history
entries `evidence_posted`, `changes_requested` (with the comment id and
actor id), `merged_on_github` (merge commit, merged by), `closed_on_github`,
and (F-015 FR-18, H-0253) `merged_by_engine` (merge commit, the
orchestrator's auto-merge report).
- F-012's approved H-0128 (manifest `phone` block) is withdrawn: the inbox
  is always on issues, so there is nothing to turn on. v19's H-0124
  (manifest `github` block) and H-0123 (`main` ruleset) stand unchanged.

**Command grammar** (F-011 SR-18): only the comment's first line, case-sensitive, matching
`^/(choose [A-Z0-9]{1,3}|approve|reject|defer|restore|dismiss|advisor|step [0-9]{1,2}|confirm [A-Z0-9]{4}|changes .+|research .+)$`.
The engine never reads its own comments as commands (F-011 SR-17).

**Console answers (F-021 H-0246, a minor version on top of v4.0).**
- Owner history entries may have `source: console`, with `console_answer` (sha256 of the local answer file's entry) and no `comment_id`, `reaction_id`, `actor_id` or `ref`; `signed_in: true|false` says whether the console session signed in. `confirmed_by` may be `{ source: console }`.
- New engine comment: `Recorded from the console: <action>.`
- New optional line at the end of the Context section: `More detail is on the PC that runs the factory: run factory-engine inbox <id> there.`
- Private detail (`inbox-private/1.0`, `<engine home>/private/<project>/<id>.rev<n>.json`) and console answer proofs (`console-answer/1.0`, `<engine home>/answers/<project>/<id>.<n>.json`) live only in the engine folder, never on `factory/state`.

**Spec sign-off Reject and review link answers (F-028 H-0299, H-0300, v4.2).**
- Spec sign-off actions: Approve, Reject, Request changes, Defer. Reject is a
  risky action (F-011 FR-11); its confirm target names the feature, the spec
  version and "its requirements interview starts again". It sends the feature
  back to the start of its requirements interview (F-028 FR-9). The command
  grammar already holds `/reject`.
- Spec sign-off issue body: a line at the end of the Summary section,
  `Review the full spec on the PC that runs the factory: <link>`, written only
  while a live review link exists.
- Owner history entries may have `source: link`, with `link_answer` (sha256 of
  the local answer file's entry, `<engine home>/answers/<project>/<id>.<n>.json`,
  as for the console) and no `comment_id`, `reaction_id`, `actor_id`, `ref` or
  `signed_in`. `confirmed_by` may be `{ source: link }`.
- New engine comment: `Recorded from the review link: <action>.`
- `inbox.answer`'s `already.by` may be `"link"`.

**Reviews of delegated decisions (F-027 H-0294, ADR 0038, v4.3).**
- Status `decided`: the orchestrator made the decision and the engine applied
  it; the item is a **Review** and waits for the owner without blocking.
  Optional `decided_by: "orchestrator"`. The issue also carries the label
  `factory-review`.
- History actions: `delegated` (`policy_version`, `rule`), `decided`
  (`report_sha256`, `option`), `review_agreed`, `overruled` (`from`, `to`,
  `rework`) and `rework_started`.
- Review actions, as in `decision-management.md` § Delegated decisions and
  reviews: Agree, Overrule (another option, or the owner's own answer; a
  risky action with the usual confirmation, whose target says what will be
  redone), Ask for more detail, Later. Commands: `/agree`, `/overrule <option>`,
  `/detail`, `/later`; action ids `agree`, `overrule:<option>`, `overrule`
  (the owner's own answer, console only, note required), `revert:<option>`
  (console only, a merged PR), `detail`, `later`.
- Records keep `schema: inbox-record/4.0`: every new field is optional.

**Repeat reviews (F-027 FR-19, H-0309, v4.5).**
- Optional `folded_into` (an item id): a Review folded into the open Review
  of the same feature, decision source, title and chosen option. Its issue is
  closed with a comment naming that Review, and it closes with it.
- History action `folded` (`into`); the `decided` entry may carry the
  orchestrator's reasons in `note`; a folded item's `closed` entry names the
  Review in `ref`.
- Console action id `agree_all:<n>` ("Agree with all <n> like this"), on a
  Review with open Reviews alike to it: records `review_agreed` on each.

**Advisor (from v1.1, F-006).** `advisor_reason` is set only by the orchestrator when filing; `advice` entries are written only by the engine, with the advice file at `.factory/advice/<call>.json` on `factory/state` (from v4.0, an Advisor answer v1.0; `.md` before) and the sha256 of its exact bytes (F-020 SR-9); the issue shows it under an **Advisor** heading, rendered as untrusted text (F-011 SR-10), with the advisor's options named "Advisor option 1" and so on, which are never the item's options or `/choose` targets (F-020 SR-8).

---

## Agent report — v1.14

- Status: Approved (v1.1); v1.2 draft, awaiting owner approval (H-0041);
  v1.3 Security and Testability Review fields approved (H-0096, owner, decision card, 2026-11-12);
  v1.4 endpoint rungs approved (H-0136, owner, decision card, 2026-11-13);
  v1.5 location and build-stage bodies approved (F-015 H-0194, owner,
  decision card, 2026-11-14); v1.6 report fields and schemas approved
  (F-020 H-0242, owner, decision card, 2026-11-14); v1.7 CI-only tests
  (F-015 FR-29, H-0280) approved (owner, decision card, 2026-11-27);
  v1.8 CI job requests (F-026 FR-1, H-0282) approved (owner, decision card, 2026-11-28 07:07Z);
  v1.9 the orchestrator's `decide` body (F-027 FR-4, H-0294) approved (owner, decision card, 2026-11-29 03:35Z);
  v1.10 CI job params `services`, `env`, `measure` (F-026 v4, H-0308) approved (owner, decision card, 2026-11-30 15:00Z);
  v1.11 `rung` is a rung name (F-002 v14 A-15, H-0315) approved (owner, decision card, 2026-12-01 03:01Z);
  v1.12 `test-command` params `triggers` and `artifacts` (F-026 v6 FR-17, H-0320) approved (owner, decision card, 2026-12-01 03:33Z);
  v1.13 `schedule_cron` on scheduled CI job params (F-026 v8 FR-19, H-0321) approved (owner, decision card, 2026-12-01 06:56Z);
  v1.14 project-evaluator `predictions` by rung name (F-002 v22 A-33) approved (owner, decision card, 2026-12-01 07:24Z)
- Owner decision: follows ADR 0001; v1.1 adds optional fields (F-002 A-8);
  v1.2 adds the context-hygiene body and `proposed_items`, requested by the
  owner 2026-11-10 (PR #17)
- Used by: engine, every agent, validation judge (as evidence)
- Compatibility: as for inbox items.

**Location:** `.factory/runs/<feature>/<stage>/<role>-<n>.json`, committed on
the project config repo's `factory/state` (v1.5, ADR 0028; never in a code
repo). Large logs and transcripts are stored outside Git and
referenced by path or URL.

**Common envelope (every role):**

```json
{
  "schema": "agent-report/1.0",
  "role": "test-engineer",
  "feature": "F-012",
  "stage": "build_and_test_prep",
  "commit": "<sha the work applies to>",
  "outcome": "complete",
  "summary": "One paragraph for the orchestrator.",
  "items_filed": ["D-0009"],
  "artifacts": [{ "kind": "log", "ref": "<path or URL>" }],
  "body": {}
}
```

`outcome` is one of `complete`, `blocked` (waiting on an inbox item),
`failed` (could not do the work), or `partial` (with the reason in `summary`).

**Optional envelope fields (v1.1):** `model`, `effort`, `rung`,
`usage` (`input_tokens`, `output_tokens`, `cost_usd`, `duration_s`), and
`transcript_ref` (where the run's transcript is kept, outside Git). The
engine fills them; agents do not.

**Endpoint rungs (v1.4, F-013).** `model` is either a Claude model id or
`<endpoint>/<model>` for a run on a configured model endpoint, for example
`lan/qwen3.8-27b`. The endpoint is named, never its address. For an
endpoint run, `usage.cost_usd` follows the endpoint's billing mode (F-013
FR-13: 0 for `local` and `subscription`), and optional `usage.plan_share`
(0 to 1) records a `subscription` run's share of its plan limits. Optional
`fallback` (`{ endpoint, reason, waited_s, prompt_tokens }`) records a run
that was meant for an endpoint but ran on the role's Claude rung (F-013
FR-7). Tuning metrics and Calibration result group rungs by the full
`model` string. Additive.

**Rung names (v1.11, F-002 v14 A-15).** `rung` is the name of the rung the
run used (`claude-sonnet-5-5@medium`, a bare model id for a model's own
default effort, or `<endpoint>/<model>`), no longer a number. The engine
never filled the number form, so no stored report changes.

**Role-specific `body`:**

| Role | Required fields |
|---|---|
| requirements-analyst | `spec_path`, `spec_version`, `open_assumptions` (item ids) |
| software-developer | `files_changed`, `spec_deviations`, `not_done`; from v1.6 `docs_updated` (path) |
| test-engineer | `tests_run`, `passed`, `failed`, `skipped`, `criteria_map` (AC id → test ids), `failures` (test, expected, actual, log ref), `not_run` (with reason); from v1.6 `tool_choices` (test type, tool, reason, approval ref or null); from v1.7 optional `ci_only` (test, reason), filled by the agent, and `ci_pending` (test, reason), filled by the engine; from v1.8 optional `ci_jobs` (CI job requests, F-026) |
| security-reviewer | `gate` (1 or 2), `findings` (criterion, severity, location, explanation, fix, blocks (from F-016 v18 set by the engine from severity and maturity, never by the reviewer; from v1.6 a report that sets it is refused); from v1.3 optional `needs_owner`, `options` (id, label), `recommendation`); from v1.3 optional for Security and Testability Review: `checklist` (question, answer), `permissions_added`, `abuse_cases`, `not_applicable` (criterion, reason) |
| validation-judge | `verdict` (PASS, FAIL, NEEDS_HUMAN_REVIEW), `checklist` (area, status, evidence), `findings` (grade, location, explanation) |
| orchestrator | `gate`, `checks` (name, passed, evidence); from v1.5, for the stage 6 failure classifier (F-015), `failures` (test, cause, evidence), where cause is one of the failure causes in `testing-strategy.md`; from v1.9 (F-027 FR-4), a delegated decision's body is `gate: "decide"` with `choice` (option id), `reasons` ([{ text, source }]), `agrees_with_recommendation` (bool), `disagreement` (string, when false), `precedents` ([item id], relied on or set aside with why), `flags` ({ credentials, auth_or_permissions, network_access, new_dependency, personal_data, outside_action, irreversible }: bool) |
| project-evaluator | `scope` (project or feature), `complexity` (simple, moderate, complex), `predictions` (role → rung, reason; from v1.14 `rung` is a rung name on the ladder, such as `claude-sonnet-5-5@medium`, never below the role's floor, where before it was a number 1 to 20), and from v1.2 `proposed_items`. From v1.14 (F-002 A-33) the engine keeps a feature's rating at `runs/<feature>/evaluation/project-evaluator-<n>.json` and scores it in the run review's `evaluator`; a project rating is filed as a decision, not kept as a report (A-32) |
| context-hygiene (v1.2) | `sizes` (file, tokens, budget, change since last review), `duplicates` (instruction, locations), `skill_misses` (run, skill, `not_loaded` or `not_applicable`), `conflicts` (location, explanation), `proposed_items` |

**Build stage (v1.5, F-015).** The engine runs the tests, so in the
test engineer's body the run fields (`tests_run`, `passed`, `failed`,
`skipped`, `failures`, `not_run`) are filled by the engine from the JUnit XML
results; the agent fills only `criteria_map`. Additive.

**CI-only tests (v1.7, F-015 FR-29, H-0280).** The test engineer may list
`ci_only` tests (test, reason) that only the code repo's CI can run. The
engine puts those that skipped under `ci_pending` instead of `not_run`.
`run_tests` returns `ci_pending` too. Additive.

**CI job requests (v1.8, F-026 FR-1, H-0282).** The test engineer may list
up to 20 `ci_jobs`, each `{ repo, job, action, template, params, covers,
reason }`: `job` matches `^[a-z][a-z0-9-]{0,31}$`; `action` is `add`,
`update` or `remove` (a removal has no template or params); `template` is
one of `test-command`, `coverage`, `gitleaks`, `semgrep` or `osv-scanner`,
each with its own strict `params` (commands are argument lists, paths are
relative with no `..`, and no value may hold `${{` or a control character);
`covers` lists test and AC ids; `reason` is at most 1,000 characters. The
request schema is part of `agent-report-1.test-engineer.schema.json`. No
other role's body has the field, so another role's report that sets it is
refused (F-020 SR-7). The engine renders the workflow files from its
templates and `engine/src/ci/catalog.json`; no request text reaches YAML
except params that pass their schema. Additive.
From F-026 v4 (H-0308) `test-command` and `coverage` also take `services`
(up to 2 catalog service names, such as `mysql-8`) and `env` (up to 20
names matching `^[A-Z][A-Z0-9_]{0,63}$`, none on the catalog's reserved
list), and `coverage` takes `measure` (`line`, the default, or `branch`).
The params stay open in the JSON Schema; the engine checks them in code.
Additive.
From F-026 v6 (H-0320) `test-command` also takes `triggers` (`all`, the
default, or `scheduled`: weekly and by hand only) and `artifacts` (up to 3
`{ name, path }`, uploaded only when the job fails). Additive.
From F-026 v8 (H-0321) `test-command`, `coverage` and `osv-scanner` also
take `schedule_cron`, one weekly UTC time `minute hour * * weekday` with
single numbers, only on a job that runs weekly. Additive.

**Schemas (v1.6, F-020).** `docs/schemas/agent-report-1.schema.json` is
the stored report; `agent-report-1.<role>.schema.json` is what each role's
agent returns. The agent's schema has no field the engine fills
(`items_filed`, `artifacts`, `model`, `effort`, `rung`, `usage`,
`transcript_ref`, `fallback`, `report_via`), so a report that sets one is
refused (F-020 SR-7). Every object refuses unknown keys. Additive for the stored
report; the two new body fields are required.

**How a report reaches the engine (v1.6, F-020 FR-9).** The engine gives
each session its role's schema as the Agent SDK's structured output, takes
the report only from the structured result of a successful session, checks
it, and writes the file itself. A session that ends without one is a failed
run with the reason "no report". The engine-filled `report_via` is
`structured_output`, or `file` for a session on a model endpoint, which the
engine lets write only its one report path (F-020 A-2, SR-11); for the Security and Testability Review
advisory pass it is `advisory.report_via`.

**`proposed_items` (v1.2).** Items a role with no inbox write access wants
filed: each is a complete Inbox item v1.0 without `id`, `created_at` or
`history`. The orchestrator files them unchanged, sets `created_by` to the
proposing role, and lists the new ids in its own report's `items_filed`.

---

## Engine control channel — v1.19

- Status: Approved
- Owner decision: follows ADR 0003; v1.1 by the owner, 2026-11-10 (H-0022, F-005); amendment
  H-0025 (sessions by token, framing, `engine.json` format, error codes)
  approved by the owner, 2026-11-10 (decision card); amendment H-0026
  (`busy` data, listener pid, file modes) approved by the owner, 2026-11-10
  (decision card); v1.2 (H-0051, owner approval of interview sessions through
  GitHub, ADR 0014) approved by the owner, 2026-11-10 (decision card); v1.3
  (F-006, the advisor) approved by the owner, 2026-11-10 (H-0063 and
  amendment H-0075: advisor fields stated exactly, call limits, budget flag,
  advice revision and hash; decision card, as drafted; renumbered from v1.2
  when merged with main); v1.4 (F-009, H-0105) approved by the owner, 2026-11-12 (decision card, as drafted); v1.4 capability list approved by the owner, 2026-11-12 (decision card); v1.5 (F-016 H-0183, `waiting_on`) approved by the owner, 2026-11-13 (decision card); v1.6 (F-021 H-0245, inbox answers in the console) approved by the owner, 2026-11-14 (decision card); v1.7 (F-024 H-0265, `engine.transcript`) approved by the owner, 2026-11-20 (decision card, F-024 spec v1); v1.8 (F-015 FR-26, `feature.start` `issue` and the `issue` capability) approved by the owner, 2026-11-21 (decision card, F-015 spec v27); v1.9 (F-015 FR-27, `feature.cancel`, the `cancel` capability and the `cancelled` activity; `closed` now means the PR merged and `merged` is retired) approved by the owner, 2026-11-21 (decision card, F-015 spec v28); v1.10 (F-021 FR-18, H-0277, held projects); v1.11 (F-028 H-0303, `review_link.*` and the `review_link` capability) approved by the owner, 2026-11-28 19:11Z (decision card, drafted as v1.10, numbered v1.11 at build because H-0277 holds v1.10); v1.12 (F-027 H-0294, review actions, the delegation pause and precedents) approved by the owner, 2026-11-29 03:35Z (decision card); v1.13 (F-017 H-0211, `model.evaluate` and the `model_evaluation` capability) approved by the owner, 2026-11-14 (decision card); v1.14 (F-002 v19 A-24, `model.calibrate` and the `calibration` capability) approved by the owner, 2026-12-01 05:40Z (decision card, as drafted); v1.15 (F-002 v22 A-32, `project.evaluate` and the `project_evaluation` capability) approved by the owner, 2026-12-01 07:24Z (decision card, as drafted); v1.16 (F-029 FR-5, FR-6, `model.use` and the `model_use` capability) approved by the owner, 2026-12-02 00:23Z (decision card, F-029 spec v1); its `model.evaluate` `background` option approved 2026-12-02 02:27Z (decision card); v1.17 (F-031 H-0326, owner sign-in codes, ADR 0043) approved by the owner, 2026-12-13 07:17Z (decision card, as drafted); v1.19 (F-023 v7 H-0335, each project's channel answers `engine.status`, `engine.pause` and `engine.resume` for its own project only, and the `own_project` capability) approved by the owner, 2026-12-23 06:32Z (decision card, "Approve as drafted"); method names, pid binding and `clock_off_s` approved as built 2026-12-13 09:00Z (decision card, see the F-031 dev report)
- Used by: VS Code extension, engine, `spec-interview` skill (F-005), `factory-engine inbox` and `interview` consoles (F-021, F-024), Windows app (F-030, H-0323; no method changes)
- Compatibility: adding a method is non-breaking; changing a method's
  parameters or result is breaking.

From v1.6 the owner can also answer inbox items through this channel
(F-021, ADR 0033). Every item is still a GitHub issue, and the issue stays
the record of what was asked; the first answer, from either path, is the
one recorded. Console sessions follow the project's
`settings.interview_sign_in` as interview sessions do.

**Transport:** JSON-RPC 2.0 over a local named pipe (Windows) or Unix domain
socket (macOS/Linux), path written to `.factory/engine.json` when the engine
starts. Not reachable from the network. `engine.json` is never committed;
from v1.1 it is `{ "version": "1.1", "path": "<socket or pipe path>", "pid": <int> }`,
and from v1.4 it may also hold `"capabilities": [<name>, ...]`, where `pid` is the process listening on the channel (clients check it against
the peer where the OS reports one). The engine writes it with mode 0600, and
the `.factory` worktree directory must not be group- or world-writable;
clients refuse otherwise.
Framing (v1.1): one JSON-RPC message per line, UTF-8, ending in `\n`, at most
1 MiB.

**Access (v1.1):** the engine creates the Unix socket with mode 0600 inside
an owner-only directory, and accepts only peers running as the owner's uid.
On Windows the pipe has an unguessable `\\.\pipe\` name, is created with
`FILE_FLAG_FIRST_PIPE_INSTANCE` and an owner-only ACL, and the engine checks
the client's SID. Clients check the server is the owner too: `SO_PEERCRED` or
`getpeereid` on Unix, the server SID on Windows, opening the pipe with
`SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION` and refusing any path that
is not a local `\\.\pipe\` one. The engine refuses connections from agent
processes it started. Agents running as the owner's user can still connect;
from v1.2 an interview session accepts replies only after the owner approves
it through GitHub (ADR 0014), and the residual risk is recorded in F-005 SR-5.

**Engine index (`engine-index/1.0`, F-023 FR-12, H-0257; built with F-030).**
The engine also writes `<engine home>/run/engine.json`, owner-only (mode
0600; on Windows it inherits the engine folder's per-user ACL), never
committed: `{ "schema": "engine-index/1.0", "pid": <int>, "projects": [{
"name", "config_repo", "version", "capabilities": [...], "channel",
"held"?: true }] }`, one entry per project whose channel is served
(`held` for a project serving only its hold item, F-021 FR-18). It is
rewritten whenever a project's channel comes or goes and removed at stop.
Clients apply the `engine.json` checks above to it and still check each
channel's server and pid (F-023 SR-5). JSON Schema:
`docs/schemas/engine-index-1.schema.json`.

| Method | Params | Result |
|---|---|---|
| `engine.status` | none | `{ version, capabilities?, uptime_s, features: [{ id, stage, active_agents, waiting_on?, activity? }] }` (`capabilities` from v1.4; `waiting_on` from v1.5: the ids of the inbox items the feature waits on, left out when there are none; `activity` from F-018: one of `analyst_reviewing`, `analyst_researching`, `analyst_writing_spec`, `security_reviewing`, `readiness_check`, `advisor_working`, `waiting_for_owner`, `paused`, `idle`, and from v1.6 `waiting_for_decision` (the feature waits on the inbox items in `waiting_on` and no agent runs for it); from F-021 v7 (H-0251) the build codes `waiting_on_dependency`, `developer_working`, `test_engineer_working`, `merging`, `resolving_conflicts`, `tests_running`, `classifying_failures`, `code_reviewing`, `validating`, `opening_pr`, `waiting_for_ci`, `pr_ready`, `build_stopped`, `merged`, `closed`, so a building feature never reports `idle`; from v1.9 (F-015 FR-27) `closed` means only that the feature's PR merged, `merged` is no longer sent, and `cancelled` marks a feature the owner cancelled or whose PR was closed without merging; `idle` only when nothing waits on the owner and no job is running or queued; clients ignore codes they don't know and treat a missing one as unknown); from v1.19 (H-0335) only the channel's own project's features, each with `project`, its name |
| `engine.pause` | `{ feature? }` | `{ paused: [feature ids] }` (from v1.19: the channel's own project only; with no `feature`, every feature of that project) |
| `engine.resume` | `{ feature? }` | `{ resumed: [feature ids] }` (from v1.19: the channel's own project only; with no `feature`, every feature of that project) |
| `engine.shutdown` | none | `{ ok: true }` after agents reach a safe stop |
| `feature.start` | `{ request: string, document?: Document, issue?: string }` | `{ feature: id }` (assigns the requirements analyst; `document` from v1.4; `issue` from v1.8: `owner/repo#n`, an open issue in one of the project's code repos, else `-32602` and nothing starts; the engine lists the `issue` capability) |
| `feature.cancel` | `{ feature, reason?: string }` | `{ ok: true }` (v1.9, F-015 FR-27): the feature ends as `cancelled`; its agent runs stop, its open items and PR close with the reason, its branches and records stay. An unknown feature is `-32003`; one already `closed` or `cancelled` is `-32602`. The engine lists the `cancel` capability |
| `interview.list` | none | `{ features: [{ id, title, open, deferred, pending_assumptions }] }` (v1.1) |
| `interview.open` | `{ feature, takeover?: bool }` | `{ session, started_at, approval: { user_code, verification_uri, expires_at } }`, takes the feature's session lock; the session is pending until approved (v1.1; `approval` from v1.2); no `approval` when the project's sign-in setting covers the session (F-018 FR-15) |
| `interview.awaitApproval` | `{ session, wait_s?: int }` | `{ approved: true }` once GitHub confirms the owner; waits up to `wait_s` (at most 900) (v1.2) |
| `interview.next` | `{ session, wait_s?: int }` | `{ item: Item \| null }`, deferred items first; waits up to `wait_s` (at most 600) for research to finish (v1.1) |
| `interview.reply` | `{ session, item, revision, reply_id, kind, text }` | `{ status, next?: Item }` (v1.1) |
| `interview.state` | `{ feature, item }` | `{ status, revision, recorded_at? }` (v1.1) |
| `interview.close` | `{ session }` | `{ ok: true }`, releases the session lock (v1.1) |
| `inbox.open` | none | `{ session, approval? }` (as `interview.open`, without a feature lock; `approval` only when the sign-in setting needs one) (v1.6) |
| `inbox.list` | `{ session }` | `{ items: [{ id, kind, title, feature?, priority, blocking, rev }] }`: open items, blocking first, then effective priority, then id (v1.6) |
| `inbox.show` | `{ session, item }` | `{ id, rev, kind, sections: [{ name, text }], private?: [{ name, text }], actions: [{ action, label }] }` (v1.6) |
| `inbox.answer` | `{ session, item, rev, action, note?, reply_id }` | one of `{ recorded: true }`, `{ confirm: { words, code, expires_at } }`, `{ already: { by: "github" \| "console" \| "engine", action? } }`, `{ changed: { rev } }` (v1.6) |
| `inbox.confirm` | `{ session, item, rev, code }` | `{ recorded: true }`, or the refusal `confirm_failed` (wrong or expired code) (v1.6) |
| `inbox.close` | `{ session }` | `{ ok: true }` (v1.6) |
| `engine.transcript` | `{ session, after?: int }` | `{ agents: [{ run, feature, role, started_at, ended?: true, cost_usd? }], entries: [{ seq, at, run, feature, role, kind: "text" \| "tool", text }], next, skipped }`. Needs an approved console session (`inbox.open`) and returns only that project's runs. The engine keeps each assistant message's text and each tool call's name and target, never tool output, in memory only: the last 500 entries per run, dropped 60 s after the run ends. `after` is the last call's `next` (absent: the newest 50 entries); `skipped` counts entries dropped before this client read them; `text` is at most 8000 characters. `engine.json` capabilities list `"transcript"` (v1.7, F-024 FR-13) |
| `review_link.list` | `{ session }` | `{ links: [{ feature, state, created_at, expires_at, url }] }`: the project's live and updating review links (v1.11, F-028 H-0303) |
| `review_link.revoke` | `{ session, feature }` | `{ revoked: true }`; the link stops working at once. No live link for the feature: -32003 (v1.11) |
| `review_link.new` | `{ session, feature }` | `{ url }`: a new link replaces the old one, which stops working, and the sign-off issue gets the new link in a comment. No open sign-off for the feature: -32602 (v1.11) |
| `model.evaluate` | `{ session, endpoint, role, parts? }` (`endpoint` is a configured endpoint name or `"claude"`; `parts` is `[1]` or `[1, 2]`) | `{ itemId, result: { role, model, scope, part1, part2, config_hash } }`: runs the F-017 isolation evaluation and files a `model-evaluation` inbox item. Console sessions only: otherwise -32004. Bad params, or a role that needs no evaluation: -32602. An engine that doesn't evaluate models: -32003 (v1.13, F-017 H-0211; capability `model_evaluation`). v1.16 (F-029 FR-6, capability `model_use`): `{ session, endpoint, background: true, roles? }` instead starts both parts for each of `roles` (default as `model.use`) one after another and returns `{ roles }` at once; each report is filed as above. `background` with `role` or `parts`, or `roles` without `background`: -32602 |
| `model.calibrate` | `{ session, role }` | `{ item, tier, rungs, tasks, estimate_usd, cap_usd }`: files one hygiene inbox item (`effect.type: calibrate`) asking to calibrate `role` on the manifest's complexity tier (`moderate` when unset), with the rungs it may try, cheapest first, the estimate if every rung is tried, and the 1.5 × cap. Nothing runs until the owner approves that item; the engine then runs it in the background, comments the outcome on the item, writes a Calibration result and files any proposed rung as a `rung_change` item (F-002 A-24). Console sessions only: otherwise -32004. Bad params, a role without master tasks, or a rung with no estimate: -32602 with the reason. An engine that doesn't calibrate: -32003 (v1.14, F-002 A-24; capability `calibration`) |
| `project.evaluate` | `{ session }` | `{ started: true }`: starts the project evaluator in the background on a read-only checkout of the config repo at the manifest's commit. When it ends, the engine files its rating as one Product decision (`effect.type: complexity`, `tier`): option A opens a config repo pull request setting the manifest's `complexity` to the rated tier and files one `model.calibrate` request per gate role on that tier; option B changes nothing (F-002 A-32). A rating that fails is logged and files nothing. Console sessions only: otherwise -32004. Extra params, a project whose Role policy has no `project-evaluator` role (or gives it more than reading tools), a factory version without the role in `models.yaml`, or a rating already running: -32602 with the reason. An engine that doesn't rate projects: -32003 (v1.15, F-002 A-32; capability `project_evaluation`) |
| `model.use` | `{ session, target, roles? }` (`target` is `<endpoint>/<model>`; `roles` defaults to every role in the project's Role policy that the factory version runs) | `{ pr, evaluations, calibrations }`: opens one config repo pull request setting each role's `settings.agents.<role>.model` to `target`, with its Claude rung (or its existing fallback) as `fallback`, removing its `rung` and adding the endpoint to `settings.endpoints` if missing; then starts each role's F-017 evaluation on the endpoint in the background, one after another. `evaluations` lists those roles; `calibrations` lists the gate roles whose calibration request on `target` the engine files once their evaluation is approved (F-029 FR-5). Nothing changes until the owner merges the pull request and restarts. Console sessions only: otherwise -32004. Bad params, an endpoint this PC doesn't have, a model it doesn't serve, or a role the Role policy lacks: -32602 with the reason, and nothing is filed (AC-7). An engine without it: -32003 (v1.16, F-029; capability `model_use`) |

**Own project only (v1.19, F-023 v7 FR-14, H-0335).** Each project has its own channel (the engine index lists
them), and a channel speaks for its own project only. `engine.status`
returns only that project's features; each still carries `project`.
`engine.pause` and `engine.resume` act only on that project's features,
with a `feature` or without one. There is no `project` parameter: to see or
pause another project, a client uses that project's channel. This replaces
the optional `project` that H-0257 approved for `pause` and `resume`, which
was never built. Before v1.19 an engine running several projects returned
every project's features on each channel, and `pause` or `resume` with no
`feature` acted on every project. An engine that does this lists the
capability `own_project`; a client talking to an engine without it keeps
only the features whose `project` is its own. Breaking only for a client
that relied on one channel to see or pause every project; no client does.

**Delegated decisions (v1.12, F-027 H-0294, ADR 0038).** `inbox.answer`
takes the actions `agree`, `overrule` (with `option`, or with `note` for the
owner's own answer; `revert: true` with an `option` picks the revert instead
of the rework run when the feature's PR has merged), `more_detail` and `later`
on a Review. `inbox.list` items gain `review: true` for a Review, listed
after blocking items. `delegation.pause` / `delegation.resume { session }`
pause and resume delegation for the session's project and return
`{ delegation }`; `engine.status` gains `delegation: { setting, paused,
reviews }`. `precedents.list { session }` returns `{ precedents: [...] }`
(Decision precedents v1.0) and `precedents.remove { session, id }` removes
one, owner only. These need an approved console session. An engine that
does this lists the capability `delegation`. Non-breaking.

**Held projects (v1.10, F-021 FR-18, H-0277).** A project the engine holds
for a change to its pinned keys keeps its channel and `engine.json`.
`engine.status` returns `{ version, capabilities, uptime_s, features: [],
held: { reason } }`, where `reason` is the engine's own words for the hold
(for example "a change to mcp_servers"). The `inbox.*` methods work as in
v1.6, except that `inbox.list`, `inbox.show`, `inbox.answer` and
`inbox.confirm` see only the hold item, and `inbox.open` always asks for a
GitHub device sign-in as the owner pinned before the change. Every other
method returns -32010 `project_held`. An engine that does this lists the
capability `held`. Non-breaking: older clients see an engine with no
features.

**Review links (v1.11, F-028 H-0303, ADR 0039).** The `review_link.*`
methods need an approved console session (`inbox.open`) and act only on
that session's project. With `review_link` off in `engine.yaml`, or its port
taken, they return -32003. `url` (`http://127.0.0.1:<port>/r/<token>`) is
the only place the token leaves the engine besides the line on the sign-off
issue (Inbox item v4.2). `engine.json` capabilities list `"review_link"`.
The console reaches these from its "Review links" menu.

**Owner sign-in codes (v1.17, F-031 H-0326, ADR 0043).** When the owner
has set up an authenticator (`factory-engine 2fa setup`), a sign-in that
`settings.interview_sign_in` asks for returns `approval: { method: "totp",
github: true }` with no device code: the owner may type a code or switch to
GitHub. Every GitHub `approval` gains `method: "github"`. Held projects
never offer codes (F-031 FR-4). Clients must not log codes.

| Method | Params | Result |
|---|---|---|
| `session.submitCode` | `{ session, code }` (six digits) | `{ approved: true }`; or -32011 `code_invalid { attempts_left, clock_off_s? }`, -32012 `code_locked { until, clock_off_s? }`, -32013 `codes_off`. `clock_off_s` is how many seconds this PC's clock differs from GitHub's `Date` header, given only past 30 (F-031 FR-13) |
| `session.useGitHub` | `{ session }` | `{ approval: { method: "github", user_code, verification_uri, expires_at } }`; the client then calls `interview.awaitApproval` |
| `twofa.status` | none | `{ on, since?, locked_until?, stopped? }`; never the secret |
| `twofa.begin` | `{ action: "setup" \| "reset" }` | `{ op, approval: { method: "github", ... } }`: a GitHub device sign-in as the pinned owner, which must be the same account in every project |
| `twofa.await` | `{ op, wait_s? }` (at most 900) | once GitHub confirms the owner: for `reset`, `{ reset: true }`; for `setup`, `{ uri, secret, expires_at }` once (the `otpauth://` URI and base32 secret; a second call is -32602) |
| `twofa.confirm` | `{ op, code }` | `{ on: true }` once a right code from the new secret is typed; else -32011 |

A session signed in with a code is bound to the client process (the peer
pid the channel already checks), not the connection, because the console
opens a connection per call: its token is refused from another process.
Under `engine_start` or `hours`, a code sign-in covers later sessions of the
same process only; a GitHub sign-in covers any, as before. Failures and
lockouts are counted once across all projects (F-031 FR-8). `twofa.*`
operations started by one process can't be continued by another; they end
after 20 minutes. `engine.json` capabilities list `"owner_codes"`. Older
clients that ignore `method` still see `user_code` on GitHub approvals; on a
`totp` approval they can call `session.useGitHub`. Non-breaking.

`Item` (v1.1) is `{ id, revision, kind: "question" | "assumption", text, why,
suggested?, options?: [string], findings?: [{ text, source }], status }`.
From v1.3, `kind` may also be `"advisor_proposal"` (the analyst proposes an
advisor call on question `about`, with its reason in `why`), and a question
may carry `advice?: [{ call, status: "running" | "done" | "failed", text?,
web_queries?: [string] }]`. `text` is the advisor's output as the engine
stored it; `web_queries` is written by the engine from its own log
(F-006 SR-1).
`status` is `open`, `deferred`, `researching`, `answered`, `approved`,
`rejected` or `superseded`. Reply `kind` is `answer`, `more_info`, `defer`,
`approve_assumption` or `reject_assumption`; the two assumption kinds apply
only to assumption items, and the others only to questions. From v1.3:
`ask_advisor` on a question (the owner's own request, which is itself the
approval), and `approve_advisor` or `decline_advisor` on an
`advisor_proposal` item, which then becomes `approved` or `rejected`. Each
starts at most one advisor call; a call runs only from one of these replies.
Clients send them only from the owner's own choice in the picker, never
from text in an item (F-006 SR-3, SR-5). `text` is the
owner's words, unchanged; the engine records it as written.

Advisor fields, stated exactly (v1.3, amendment H-0075). All the fields
it adds are optional and written only by the engine, so clients and engines
written to H-0063 alone stay valid:
- An `advisor_proposal` carries only `id, revision, kind, about, text, why,
  status`, plus `advisor_call` below; never `suggested`, `options`,
  `findings` or `advice`. `about` appears only on proposals. `advice`
  appears only on questions. Clients refuse an item that breaks this.
- An `advice` entry is `{ call, status, revision?, text?, reason?,
  web_queries?, sha256? }`. `text` is present, and not blank, only when
  `status` is `done`; a `running` call has no output yet and a `failed`
  call's output was rejected (F-006 FR-8, AC-9). `reason` appears only on
  `failed`: one line the engine writes (for example "output did not have
  the four sections", "time limit reached"), never the advisor's output.
  `revision` is the question's revision the call was asked about (spec
  section 6). `web_queries` is the engine's log of the call's web searches
  and addresses: `[]` means none were sent; a missing field means the
  engine did not report them. `sha256` is the lowercase hex SHA-256 of the
  UTF-8 bytes of the stored advice file (`.factory/advice/<call>.json`
  from Inbox item v4.0, an Advisor answer v1.0; `.md` before), which is
  `text` exactly; clients compare it with `text` and tell the
  owner on a mismatch (F-006 SR-4).
- A question and an `advisor_proposal` may carry `advisor_call: { limits:
  { turns, tokens, time_s, web_calls }, over_budget }`: the fixed per-call
  limits (non-negative integers) a new call on that question would run
  under, and whether it would go past the remaining project budget (F-006
  SR-8, A-1). Clients show them beside the "Ask the advisor" choice and
  the proposal, so the owner sees them before choosing; there is no extra
  confirmation step. An over-budget call still stays within ADR 0012's
  `max_usd` cap and billing-mode check (F-006 SR-12).
- A reply to an `advisor_proposal` that is no longer `open` gets `stale`
  (-32002), even at its current revision, so one proposal starts at most
  one call.
- `wait_s` on `interview.next` waits only for research (`researching`). It
  does not wait for a `running` advisor call: the question stays open, and
  clients call `interview.next` again when the owner asks.

Interview rules (v1.1):
- One session per feature. The lock belongs to the session token returned by
  `interview.open` (128 random bits, hex), not to a connection, so a client
  may use a new connection per call. Another `interview.open` gets error
  `busy` with `started_at`; with `takeover: true` it ends the old session
  instead, and the skill asks the owner before sending that. The lock is
  released on `interview.close` or after 30 minutes without a call. The token
  is a bearer token for an approved session: a process that obtains it can
  reply in that session, which is the residual risk in F-005 SR-5. Clients
  keep it out of logs and files.
- Owner approval (v1.2, ADR 0014). `interview.open` starts GitHub's device
  sign-in for the factory's OAuth app (no scopes, no client secret on the
  machine). The client shows `user_code` and `verification_uri` to the owner
  only if `user_code` matches `^[A-Z0-9]{4}-[A-Z0-9]{4}$` and
  `verification_uri` is exactly `https://github.com/login/device`; otherwise
  it stops. The engine accepts the session only when the resulting token's
  `GET /user` id equals the recorded owner id, then discards the token. Until
  then `interview.next` and `interview.reply` on the session get error
  `approval_pending`. A denied, expired or wrong-account approval, or GitHub
  staying unreachable until the code expires, ends the session with
  `approval_failed`; a poll that gets no answer is retried. A takeover
  opens a new session and needs a new approval. An approved session also
  ends 2 hours after approval.
  How often a session needs this approval follows the project's
  `settings.interview_sign_in` (Project manifest v1.8, F-018 FR-15): never,
  once per engine start, every session, or once per so many hours; without
  the key, never at Rapid prototype and every session above it. When the
  setting covers a session, `interview.open` (takeovers included) returns an
  approved session with no `approval`; clients treat a missing `approval` as
  approved, as with v1.1.
- Within a session each deferred item is returned once, before new items;
  the engine tracks what it has shown per session.
- A reply naming a revision other than the item's current one gets error
  `stale`. A repeated `reply_id` returns the first result and changes nothing.
- Only the engine writes the transcript, under `.factory/interviews/<feature>/`
  on `factory/state`, append-only. Before committing it the engine runs the
  secrets scan and blocks the commit on a hit.
- Ids match `^[A-Za-z0-9_-]{1,64}$`; `revision` is a non-negative integer.
  Errors carry `code` and `message`; clients don't show `data`, except that
  `busy` carries `data.started_at` (ISO 8601, UTC), which clients may show
  after checking its format. Codes:
  -32001 `busy`, -32002 `stale`, -32003 unknown feature or item, -32004
  unknown or expired session, -32005 reply kind not allowed for the item,
  -32006 `approval_pending`, -32007 `approval_failed` (v1.2), -32008
  `refused` (amendment H-0084): the engine refused for a security reason,
  such as a found secret or a tampered transcript. Its message is fixed and
  reveals nothing; the reason is in a Security inbox item.

**Starting from a document (v1.4, F-009, H-0105).** `Document` is
`{ name, media_type, text, provenance }`:
- `name`: display text only, up to 200 characters, control characters
  stripped by the engine; never used in a path, commit message or git
  argument. The engine stores the file as `docs/features/F-nnn-source.md`
  (`text/markdown`) or `F-nnn-source.txt` (`text/plain`) on the feature
  branch, byte for byte, and records its SHA-256 in the transcript.
- `media_type`: `text/markdown` or `text/plain`.
- `text`: valid UTF-8, at most 262,144 bytes, no control characters other
  than tab, LF and CR.
- `provenance`: `owner` (the owner's requirements: statements count as the
  owner's answers, subject to the source confirmation) or `reference`
  (document text is only ever a suggested answer).
The engine checks every field itself and fails closed. Before storing
anything it refuses a document that contains an HTML comment, a raw HTML
tag, a zero-width or bidi character, a Markdown link reference definition
with a title or that no link uses, or a link or image with empty text
(F-009 SR-8), or in which the secrets scan finds
a secret, or whose estimated cost the remaining project budget can't cover.
A refused start creates no feature, commit, transcript entry or session.
The document can't be added or replaced after the start. An engine that
accepts `document` lists `"document"` in `capabilities`, an array of plain
names (`^[a-z][a-z0-9_]{0,31}$`, at most 32) written to `engine.json` and
returned by `engine.status`. The version alone doesn't say it: an engine may
take `document` before it serves v1.3's advisor. Clients check the list
before reading or sending a document, ignore names they don't know, and
treat a missing list as empty; an engine without the capability refuses
`document` as an unknown key. (Capability list: owner decision 2026-11-12,
decision card.)

`Item.kind` may also be `"source_confirmation"` (v1.4): `{ id, revision,
kind, sources: [{ spec_ref, section, quote, spec_line }], status }`, built
by the engine, not the analyst (F-009 SR-7); `spec_line` is the spec's own
line for `spec_ref`, copied by the engine (F-009 Code Review M3). Reply kinds: `confirm_sources` and
`reopen_sources`, whose `text` names the `spec_ref`s the owner wants asked
as questions. A question may carry `type?: "gap" | "conflict" |
"ambiguity"` (v1.4).

Error -32009 `document_refused` (v1.4): `data` is `{ reason: "invalid" |
"hidden_content" | "secret" | "budget", lines?: [int], rule?: string }`.
`lines` are 1-based line numbers in the document and `rule` is the secrets
scanner's rule id; neither ever carries document text. Clients may show
`data` after checking its shape.

Errors -32011 `code_invalid` (`data: { attempts_left, clock_off_s? }`), -32012
`code_locked` (`data: { until, clock_off_s? }`) and -32013 `codes_off` (v1.17, F-031).

**Notifications** (engine to client): `feature.stageChanged`,
`inbox.itemFiled`, `agent.started`, `agent.finished`, and from v1.1
`interview.itemReady { feature, item: id }` when `more_info` research finishes,
for long-lived clients; a per-call client uses `interview.next` with `wait_s`.

---

## Role policy — v2.16

- Status: Approved (v2.2); v2.3 draft, awaiting owner approval (H-0040);
  v2.4 approved (H-0061, H-0076); v2.5 approved (H-0083); v2.7 approved
  (H-0201, ADR 0026; owner, 2026-11-14, decision card, as drafted); v2.8
  approved (F-020 H-0244; owner, 2026-11-14, decision card); v2.9 approved
  (F-015 H-0192 and SR-7; owner, 2026-11-14, decision cards); v2.10 approved
  (H-0264; owner, 2026-11-19, decision card); v2.11 approved
  (F-015 FR-20; owner, 2026-11-20, decision card and in thread); v2.12
  approved (F-015 v26 FR-25, test runs go through `run_tests`; owner, 2026-11-21, decision card);
  v2.13 approved (F-025 H-0271; owner, 2026-11-21, decision card); v2.14
  approved (shell file edits refused at once, PR #182; owner, 2026-11-27,
  decision card, and in thread 2026-11-30); v2.15
  approved (F-027 H-0294 SR-6 and H-0305; owner, 2026-11-29 03:35Z, decision
  card; numbered v2.15 because the engine's shell-edit refusal already names v2.14); v2.16
  approved (F-031 H-0330, FR-14; owner, 2026-12-13 07:17Z, decision card)
- Owner decision: follows ADR 0004; v2.0 and v2.1 by the owner, 2026-11-10
  (H-0008); the widenings in v2.2 approved in substance by the owner,
  2026-11-10 (F-005 OQ-2, OQ-4) and as drafted (H-0023, decision card);
  v2.3 roles requested by the owner, 2026-11-10; the advisor policy and
  request rule approved in substance by the owner, 2026-11-10 (F-006 SR-7,
  card); v2.4 approved by the owner, 2026-11-10 (H-0061 and amendment
  H-0076, the advisor denied all of `.factory/`; decision card, as drafted;
  renumbered from v2.3 when merged with main); v2.5 approved by the owner,
  2026-11-11 (H-0083, F-007 Security and Testability Review #20; decision card); v2.6
  (F-009, H-0107) approved by the owner, 2026-11-12 (decision card, as drafted)
- Used by: engine (enforces it), owner (edits it through the hygiene process)
- Compatibility: tightening a rule is non-breaking; loosening one needs a
  Security decision. v2.0 moved the policy from `.factory/policy/roles.yaml`
  in each repo into the project manifest; the rule format is unchanged.
  v2.1 added `tools` and `read`. No manifest used v2.0, so making them
  required broke nothing. v2.2 adds the `Skill` tool, the open-web network
  rule for a role with no file tools, the optional `web-reader` role, and
  denies every role the engine's channel file; manifests on v2.1 must add
  the two new deny entries. v2.3 adds two optional roles, `project-evaluator`
  and `context-hygiene`; a manifest without them stays valid, but those
  agents may not run in it. v2.4 adds the optional `advisor` role and the
  `may_request` key. Both are additions: a manifest without them is valid
  and no role can be requested, so earlier manifests need no change.
  Amendment H-0076 tightens the advisor's extra denies to all of
  `.factory/`; a manifest with an `advisor` role must replace its four
  inbox and transcript denies with the two new entries. v2.5 adds the
  engine tool `fetch_page` and gives it to the web reader in place of
  `WebFetch`; a manifest with a `web-reader` role must make that swap.
  v2.7 suspends the container rules until Beta (ADR 0026); no manifest
  changes. v2.8 is a tightening (F-020 FR-10): for a Security and Testability Review run and a
  readiness run the engine takes `Write` and the report write rule away
  from the `security-reviewer` and `orchestrator` roles, whose report is now
  the session's structured result, and mounts no report folder; only an
  endpoint session that must write its report file gets `Write`, for that
  one path (F-020 A-2, SR-11). No manifest changes. v2.9 (F-015 H-0192,
  SR-7) adds the read-only spec folder for code repo sessions and the
  ask-list subcommands; both tighten, so no manifest changes. v2.10
  (H-0264) lets agents read `.env` example files despite the `**/.env.*`
  deny; no manifest changes. v2.11 (F-015 FR-20) adds the tools `Monitor`
  and `TaskStop`, for commands run in the background; a manifest needs no
  change, and a role gets them only where its `tools` list names them.
  v2.13 (F-025) adds the optional section `mcp`: `allow` lists the project MCP
  servers (`<server>`, every tool in its approved record) or single tools
  (`<server>/<tool>`) the role may call. Default empty, so no manifest needs a
  change. A name not in `mcp_servers` is refused. A repo override may narrow
  `mcp.allow`, never add to it. The gate allows `mcp__<server>__<tool>` only
  when `mcp.allow` covers it and the tool's description hash matches the
  record; every other `mcp__` name except the engine's `factory` server is
  denied. An allowed tool the record marks `acts` runs without asking
  (ADR 0036) and each call is logged. v2.14 is a tightening: for a role
  whose `tools` include `Edit` or `Write`, the gate refuses at once, without
  asking the owner, a `Bash` or `Monitor` command that changes files through
  the shell (a heredoc, `sed -i`, `perl -i`), and its refusal names Edit and
  Write. The ask rule used to hold such commands for the owner. No manifest
  changes.

**Location:** the `policy:` key of the project manifest (change-controlled),
with optional per-repo overrides under `repos[].policy`. Effective policy
for a repo: the project's roles, where a repo override's `allow` lists
replace the project's and its `deny` lists are added to the project's.
Each role has five sections: `tools` (the agent's built-in tools: `Read`,
`Grep`, `Glob`, `Edit`, `Write`, `Bash`, `WebFetch`, `WebSearch`, from
v2.2 `Skill`, which loads only the master factory's shared skills, and from
v2.5 the engine tool `fetch_page`, and from v2.11 `Monitor` and `TaskStop`,
which watch and stop a command run in the background; `Monitor` runs a
command, so the rules for `Bash` commands apply to it; from v2.12 the
gate refuses a developer's or test engineer's `Bash` or `Monitor` command
that runs tests, which go through `run_tests`, Build tools v1.0, and from
v2.14 any role's command that changes files through the shell when the role
has `Edit` or `Write`), `read`,
`write`, `commands` (programs `Bash` may run) and `network`. Every role must
list at least one tool. Every role with a file tool (`Read`, `Grep`, `Glob`,
`Edit`, `Write`, `Bash`, `Skill`) must list at least one read glob. Every role
must deny reading secret files and, from v2.2, the engine's channel file:
`**/.env`, `**/.env.*`, `**/.envrc`, `**/*.pem`, `**/*.key`, `**/*.p12`, `**/*.pfx`, `**/*.jks`, `**/*.keystore`, `**/id_rsa*`, `**/id_dsa*`, `**/id_ecdsa*`, `**/id_ed25519*`, `**/.npmrc`, `**/.pypirc`, `**/.netrc`, `**/.git-credentials`, `**/*.tfvars`, `**/credentials*.json`, `**/*.tfstate`, `**/*.tfstate.*`, `**/.aws/credentials`, `**/.docker/config.json`, `**/*.ppk`, `**/kubeconfig`, `**/.kube/config`, `.factory/engine.json`, `**/.factory/engine.json`.
From v2.10 (H-0264, owner, 2026-11-19) a file named exactly `.env.example`,
`.env.sample` or `.env.template` (any case) may be read even though it
matches `**/.env.*`: by convention these hold placeholders, and blocking
them stopped every search over a repo that has one. Only that deny is
waived, only for reading, and a project's own extra deny of such a name
still holds.
Every core role must be present, and every role that may write outside
`.factory/` must deny the change-controlled paths: `CLAUDE.md`, `**/CLAUDE.md`, `CLAUDE.local.md`, `**/CLAUDE.local.md`, `.claude/**`, `.mcp.json`, `.github/**`, `.gitignore`, `.gitattributes`, `.husky/**`, `.pre-commit-config.yaml`, `lefthook.yml`, `osv-scanner.toml`, `agents/**`, `skills/**`, `plugins/**`, `.claude-plugin/**`, `workflows/**`, `**/.claude/**`, `.envrc`, `**/.envrc`, `.git`, `.git/**`, `.gitmodules`, `.vscode/**`, `.devcontainer/**`, and from
v2.6 (H-0107) the source documents the engine stores for F-009:
`docs/features/*-source.md`, `docs/features/*-source.txt`. Globs are relative to the worktree: no absolute paths, `\`, or segments
that can match `..`. **Glob dialect and matching (H-0046, owner,
2026-11-10):** a glob is literal segments separated by `/`, where `*`
matches any characters within one segment (dot files included) and `**`
matches zero or more whole segments. `?`, bracket classes, braces and
extglobs are refused, because glob libraries read them differently. Before
matching a path, the engine resolves it to its real path, following every
symbolic link (a path that doesn't exist yet resolves through its nearest
existing parent), refuses it if the result is outside the worktree, and
matches the result relative to the worktree with `/` separators, after
Unicode NFC normalization. Deny globs match case-insensitively on every
filesystem; allow globs match case-sensitively. A path counts as allowed
only if an allow glob matches and no deny glob does.
**Until Beta: no containers (v2.7, H-0201, ADR 0026).** The engine runs
each agent session on the owner's PC, as the owner's OS user, with the
session's worktree as its working folder. The container rules below are
suspended until then and must be back, under a new Security decision,
before the factory or any project it runs is promoted to Beta. These rules
still hold: the tool gate checks every file-tool read and write against
`read` and `write` (the path-matching rule above, deny wins); the engine
compares the session's branch with where it started when the session ends,
and a changed path the role's `write` rules don't allow rejects the whole
session's changes and files a Security alert; for every role except the
software developer and test engineer, `commands` limits the programs
`Bash` may run; the model credential stays in the engine's proxy,
which the session reaches as its API base URL with a dummy key. Nothing
limits what a command or the code it runs can read, write or reach on the
network: the owner accepted that risk until Beta (ADR 0026). Until Beta
the software developer and test engineer have a full shell (F-015, owner,
2026-11-14): `commands` and the rule against naming a shell or interpreter
don't apply to them.

**Delegation files (v2.15, F-027 SR-6).** Every role denies writes to the
precedent file (`precedents.json`), the delegation pause state
(`delegation-pause.json`) and `engine/src/policy/decision-delegation.json`;
only engine code writes them.

**Owner sign-in secret (v2.16, F-031 FR-14).** The engine adds
`**/owner-2fa.json` and `**/private/owner-2fa.json` to every role's read
deny, and refuses any shell command that names `owner-2fa` (the file and the
credential store item). No manifest has to change. Agents still run as the
owner until Beta, so this keeps them from wandering there; it is not a
boundary (F-031 SR-1).

**Owner asked before credentialed programs (v2.7, H-0201).** Until Beta,
before any role runs a command that names a program on the ask list, the
engine asks the owner. The engine's tool gate holds the command and files a
Security inbox item naming the role, the feature, the full command and the
working folder. The owner's approval lets that one command run once. A
refusal, or no answer within 30 minutes, denies it and tells the agent why.
The wait doesn't count toward the session's wall-time cap. The ask list is
`gh`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `railway`, `vercel`,
`netlify`, `fly`, `flyctl`, `heroku`, `doppler`, `op`, `vault`, `kubectl`,
`helm`, `terraform`, `pulumi`, `docker`, `ssh` and `gam`. From v2.9 (F-015 SR-7)
it also holds these subcommands, matched when the program is followed by
the subcommand within the next few words, so options in between still
match: `git push`, `git remote`, `git credential`, `npm publish`,
`npm login`, `twine upload` and `cargo publish`. A project adds programs
under `policy.ask` in its manifest but can't remove listed ones. The gate
matches every word of the command, with any folder path and `.exe`, `.cmd`
or `.bat` stripped and case ignored. A command it can't split into words
counts as a match. Every match, and what came of it, is recorded in the
session's transcript and the run report; a denied step is reported as not
done. This catches commands the agent itself runs. The engine's own build
and test commands are not agent tool calls and are not covered. It doesn't
catch a program started by code the agent runs, such as a test or a
package script, or code that reads a login file directly. Those stay under
ADR 0026's accepted risks.
From the next version (F-027 FR-13, owner, 2026-11-29), held commands fall in three lists. **Denied** for every role, matched the same way and never asked: `git push`, `npm publish`, `twine upload`, `cargo publish`, `vercel`, `netlify`, `fly`/`flyctl`, `heroku`, `doppler`, `op`, `vault`, `npm login`, `git credential`, `gam`, `railway`, `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm` and `pulumi`. The engine pushes each feature branch to the repo being worked on, and nothing is published or deployed without the owner's review; the engine's own pushes are not agent commands and are unaffected. **Owner-only**: none since 2026-11-30; a command the engine can't split into words is denied too. **The rest** (today `docker` and `git remote`, plus programs a project adds under `policy.ask`) the orchestrator may allow when delegation is on (ADR 0038), and each one is shown to the owner as a review afterwards.

**Code repo sessions (v2.9, F-015 H-0192).** The software developer and the
test engineer each work in their own engine-made worktree of the feature's
code repo, from an engine-owned clone with no remote and an empty
credential helper (F-015 SR-7). The approved spec and the contracts are
placed for reading at a fixed folder outside the worktree; the file tools
may read there under the role's `read` rules and no role may write there.
The test engineer runs after the developer, on its own branch from the
feature branch; its file-tool `read.deny` covers the developer's branch,
report and transcript. With a full shell (F-015 SR-1) that is a rule, not a
boundary, and its instructions forbid reading them. The developer's
`write.deny` keeps the test engineer's test paths. Both roles' `write.deny`
also holds `.github/workflows/**`, `.github/actions/**` and the repo's
`test_results` path (F-015 SR-3); the engine adds these whatever the
manifest says. The failure classifier (`orchestrator`) gets `Read`, `Grep`
and `Glob` only and returns its report as structured output.

**Container per agent session (H-0045 and H-0052, owner, 2026-11-10;
wording approved by decision card; suspended until Beta by v2.7).** The engine runs every agent
session, the agent process included, in its own container, so the agent's
tools, hooks and everything they start stay inside it. Agents would
otherwise run as the owner's OS user (ADR 0014), so the container is what
keeps the owner's machine out of reach:
- **Mounts:** only the session's worktree (read-only for a role with no
  `write` allow outside `.factory/`) and per-project cache volumes for
  build tools. Never the owner's home folder, the engine's socket or
  `.factory/engine.json`, the container runtime's socket, or any other
  host path.
- **No owner credentials:** none are copied, mounted or passed in. The
  only secret inside is the session's model token; a role that needs
  GitHub gets the factory's machine-account token, never the owner's.
- **Image:** built per project from a base image pinned by digest plus the
  project's approved toolchain (S4.1); the agent runs as a non-root user,
  with a read-only root filesystem apart from the worktree, the cache
  volumes and a temp folder, all capabilities dropped, no new privileges,
  and CPU, memory and process limits.
- **Network:** the container reaches only the model API and the role's
  `network` hosts, through an egress proxy the engine runs; nothing else.
- **Write rules:** inside the worktree the container can't tell one path
  from another, so when a session ends the engine compares its branch with
  where it started. A changed path that the role's `write` rules don't
  allow (deny wins) rejects the whole session's changes and files a
  Security alert. A fresh worktree holds only tracked files, so untracked
  secret files never reach a container; committed ones are reported by
  the onboarding assessment.
- **Fail closed:** if the container runtime is missing or a container
  can't start with these settings, no agent session starts. On Windows
  this needs Docker Desktop with the WSL2 back end.
`commands` may not name a shell,
interpreter or command wrapper. That is a guard rail; the container is the
boundary. Build and test tools run repo code by design, so arguments are
not restricted. A repo override may not add tools.
`network.allow` lists host names. From v2.2 the single entry `"*"` means any
host, and is allowed only for a role whose tools are only `fetch_page`,
`WebFetch` and `WebSearch`, so open web content never reaches an agent that can see
project files (F-005 SR-17).

**Web reader (v2.2, optional role).** Fetches and summarizes web pages for
another agent. From v2.5 it fetches only through the engine tool
`fetch_page { url }`, which returns `{ url, text, truncated }`: fetched
through the egress proxy under its address rules, size capped, as plain
text with the address it came from. Claude Code's `WebFetch` processes a
page inside the agent, where the engine can't strip it, so the reader
doesn't have it. The engine strips hidden content (HTML comments, script and
style, hidden elements, zero-width and bidi characters, metadata) before the
reader sees a page; the reader returns plain text with the source address,
which the caller treats as untrusted data. The engine logs every address and
search. Its policy is fixed:

```yaml
    web-reader:
      tools:
        allow: ["fetch_page", "WebSearch"]
      read:
        allow: []
        deny: [<the secret files above>]
      write:
        allow: []
      commands:
        allow: []
      network:
        allow: ["*"]
```

**Project evaluator and context hygiene (v2.3, optional roles).** Both are
advisory: they read the project and write only their own agent report. Items
they propose (the evaluator's Product decision, the hygiene agent's
Configuration hygiene items) go in that report and are filed by the
orchestrator from the report's `proposed_items`. The evaluator must also
deny reading `calibration/**`, `**/calibration/**`, `.factory/tuning/**`,
`**/.factory/tuning/**`, `.factory/runs/**/review.json` and
`**/.factory/runs/**/review.json`: calibration answers, tuning metrics and run
reviews (which record whether its predictions were right) all score it
(F-002 SR-1, SR-8). Neither role gets `Edit`, `Bash`, `Skill`, commands or network. The
prompts and skill-use records the hygiene agent reviews are outside Git, so
the engine hands them over; they add no read globs.

```yaml
    project-evaluator:
      tools:
        allow: ["Read", "Grep", "Glob", "Write"]
      read:
        allow: ["**"]
        deny: [<the secret files above>, "calibration/**", "**/calibration/**", ".factory/tuning/**", "**/.factory/tuning/**", ".factory/runs/**/review.json", "**/.factory/runs/**/review.json"]
      write:
        allow: [".factory/runs/**/project-evaluator-*.json"]
      commands:
        allow: []
      network:
        allow: []
    context-hygiene:
      tools:
        allow: ["Read", "Grep", "Glob", "Write"]
      read:
        allow: ["**"]
        deny: [<the secret files above>]
      write:
        allow: [".factory/runs/**/context-hygiene-*.json"]
      commands:
        allow: []
      network:
        allow: []
```

The requirements analyst gets `Skill` and reaches the web only through the
web reader; its own `network` stays empty. Reading other features' specs and
interview transcripts, and escalating to the advisor (F-006, once built), go
through the engine, not through new read globs.

**Advisor (v2.4, optional role).** Researches one hard question, after the
owner approves the call, and returns advice for the owner (F-006). It reads
what the requirements analyst may read, uses the shared skills, and reaches
the web only by asking the web reader through the engine (F-006 SR-1); its
own `network` stays empty. It has no writes and no shell: a shell needs its
own Security decision once the R2-1 sandbox exists (F-006 SR-9). Its policy
is fixed, and the checker refuses anything wider:

```yaml
    advisor:
      may_request: ["requirements-analyst", "orchestrator"]
      tools:
        allow: ["Read", "Grep", "Glob", "Skill"]
      read:
        allow: [<the requirements analyst's read allow list>]
        deny: [<the requirements analyst's read deny list>, <the advisor's extra denies>]
      write:
        allow: []
      commands:
        allow: []
      network:
        allow: []
```

Its tools are a subset of `Read`, `Grep`, `Glob` and `Skill`. Each glob in
its `read.allow` must be one of the analyst's, or sit under an analyst glob
`**` or `<path>/**`; the checker refuses any it can't show is inside. Its
`read.deny` includes the analyst's and the advisor's extra denies: `.factory/**`, `**/.factory/**`.
These hold in the project policy and in each repo's effective policy.
`write.allow`, `commands.allow` and `network.allow` are empty or missing.
The advisor reads nothing on `factory/state` (amendment H-0076): no inbox
item, transcript, earlier advice (`.factory/advice/`), run record or tuning
data, since stored advice quotes other features' questions and answers and
would let planted text return as "past research". Of the interview
transcripts, it sees only the current feature's, which the engine supplies
in its input (F-006 FR-6, A-3). File pointers the caller gives the advisor
must match its read rules; the engine drops any other pointer from the
input and reports it to the owner.

**Requests (v2.4).** A role may carry `may_request`: the roles that may ask
the engine to start it. A missing key means no role may. The engine takes
the requesting role from the session it started, never from a field in a
request or a file (F-006 SR-3), and refuses requests from any role not
listed. Only `advisor` may have the key, and it may list only
`requirements-analyst` and `orchestrator`; on any other role it is refused.
`may_request` is set in the project policy only, never in a repo override.
A request is not an approval: an advisor call still needs the owner's
(F-006 FR-3).

```yaml
policy:
  roles:
    software-developer:
      tools:
        allow: ["Read", "Grep", "Glob", "Edit", "Write", "Bash"]
      read:                      # globs relative to the worktree root
        allow: ["**"]
        deny: [<the secret files above>]
      write:
        allow: ["src/**", "docs/**"]
        deny: ["tests/acceptance/**", <the change-controlled paths above>]
      commands:                  # exact program names; arguments not restricted
        allow: ["npm", "node", "git"]
      network:
        allow: ["registry.npmjs.org"]
    security-reviewer:
      tools:
        allow: ["Read", "Grep", "Glob", "Write"]   # no Edit, no shell
      read:
        allow: ["**"]
        deny: [<the secret files above>]
      write:
        allow: [".factory/runs/**/security-reviewer-*.json"]
      commands:
        allow: []
      network:
        allow: []
repos:
  - name: web
    policy:
      roles:
        software-developer:
          write:
            allow: ["app/**"]    # replaces the project's allow list for this repo
            deny: ["app/generated/**"]   # added to the project's deny list
```

Rules: deny wins over allow; anything not allowed is denied (a missing
section allows nothing); a role missing from the policy may not run.

---

## Project manifest — v1.14

- Status: Approved (v1.1); v1.2 draft, awaiting owner approval (H-0014);
  v1.3 approved (H-0080); v1.4 approved (H-0087); v1.5 approved (H-0135);
  v1.6 approved (F-013 OQ-11, owner, decision card, 2026-11-13); v1.7
  approved (F-015 H-0193, owner, decision card, 2026-11-14); v1.8 approved
  (F-018 H-0227, owner, decision card, 2026-11-14); v1.9 approved (F-015
  SR-6 H-0249, owner, decision card and thread, 2026-11-14); v1.10 approved
  (F-015 FR-18 H-0253, owner, decision card, 2026-11-15); v1.11 approved (F-015 v26 FR-25, `commands.test_one`; owner, 2026-11-21, decision card); v1.12 approved (F-025 H-0270, project MCP servers; owner, 2026-11-21, decision card); v1.13 approved (F-027 H-0294, `settings.delegate_decisions_up_to`; owner, 2026-11-29 03:35Z, decision card); v1.14 (F-002 v14 A-15, H-0315, `rung` by name) approved (owner, 2026-12-01 03:01Z, decision card)
- Owner decision: ADR 0010; requirements from the owner (2026-11-09); v1.1
  adds `policy` and `repos[].policy` (owner, 2026-11-10, H-0008); v1.2 adds
  `complexity` and `settings.agents` (F-002 A-6, A-8); v1.3 adds `enabled`,
  `owner` and `allowed_repo_owners` (ADR 0012, F-007 OQ-2; owner, decision
  card, 2026-11-11); v1.4 adds `limits` (F-007 SR-18, H-0087; owner,
  decision card, 2026-11-11); v1.5 adds `settings.endpoints` (F-013 SR-8,
  H-0135; owner, decision card, 2026-11-13)
- Used by: engine (resolves effective config), owner (edits it), VS Code extension (later)
- Compatibility: adding an optional key is non-breaking; renaming or removing one is breaking.

**Location:** `factory-project.yaml` at the root of the project's config repo.
Full format, validation rules, and an example are in
`proposals/0013-project-manifest.md`. Required top-level keys: `schema`
(`factory-project/1.0`), `name`, `factory.version`, `repos`, `maturity`.
Optional: `description`, `skills`, `agents`, `standards`, `settings`, `notes`,
`policy` (Role policy v2.0). Each entry of `repos` may carry `policy`
overrides. From v1.2, optional `complexity` (`simple`, `moderate`, `complex`:
the preset used only for initial calibration) and
`settings.agents.<role>.rung` (the role's approved rung of the master
ladder; the engine refuses a rung that doesn't exist in the pinned factory
version or is below the role's floor). From v1.14 (F-002 v14 A-15) `rung`
is a rung name from the Model ladder file (`claude-sonnet-5-5@medium`), not
a number; an endpoint rung is still assigned with v1.6's `model` and
`fallback`, never `rung`, and a role can't have both `rung` and `model`. Both change only through hygiene
items (F-002). The manifest is the only record of repo and project maturity
levels. `schema` stays `factory-project/1.0`: v1.1 to v1.12 only add optional keys.

From v1.5, optional `settings.endpoints`: a list of model endpoint names
(Model endpoints file v1.0) this project's code may be sent to; default
empty, so a project uses no endpoint until it lists one (F-013 SR-8). Names
match `^[a-z0-9-]{1,32}$` and are unique. A name the PC's endpoints file
doesn't define makes that endpoint's rungs unavailable for the project, not
an error.

From v1.6, `settings.agents.<role>` may also hold the role's endpoint
assignment (F-013 OQ-11): `model` (`<endpoint>/<model>`) with `fallback` (a
Claude model id, required with an endpoint `model`), or, for the security
reviewer and validation judge only, `advisory` (`<endpoint>/<model>`, an
advisory first pass while the role itself stays on Claude). The endpoint
must be in `settings.endpoints`, and an endpoint `model` is refused for a
role whose policy isn't read-only (F-013 SR-9). It changes only through a
hygiene item. Example:

```yaml
settings:
  endpoints: [lan]
  agents:
    web-reader: { model: lan/qwen3.8-27b, fallback: claude-haiku-5-5 }
    security-reviewer: { advisory: lan/qwen3.8-27b }
```

From v1.7 (F-015 H-0193), optional `repos[].commands` and
`owner.commit_name`:

```yaml
owner:
  commit_name: <name>            # overrides the GitHub profile name on the engine's code repo commits (F-015 FR-17)
repos:
  - name: web
    commands:
      test: ["npm", "test", "--", "--reporter=junit", "--outputFile=reports/junit.xml"]
      test_results: reports/junit.xml
      build: ["npm", "run", "build"]
```

`test` and `build` are non-empty lists of strings, run as an argument list
with no shell. `test_results` is the JUnit XML file `test` writes, a relative
path that must resolve inside the worktree under the ADR 0015 path rule. A
repo without `commands.test` can't enter stage 5 (F-015). `commit_name` is a
non-empty string of at most 100 characters with no control characters.
Onboarding (F-003) asks for the commands per repo.

From v1.11 (F-015 FR-25), optional `commands.test_one`: the command that
runs one test, as an argument list in which exactly one element is
`{test}`. The engine replaces that element with the test id, as one
argument, never through a shell; the command writes `test_results` like
`test`. Example for pytest: `["python", "-m", "pytest", "--junitxml=reports/junit.xml", "{test}"]`.
Without it, agents can only run the whole suite.

From v1.12 (F-025, ADR 0036), optional `mcp_servers`: the MCP servers this
project's agents may be given. Each entry has a unique `name`
(`^[a-z][a-z0-9-]{0,31}$`, never `factory`) and exactly one of `local` or
`remote`:

```yaml
mcp_servers:
  - name: tracker
    local:
      package: { ecosystem: npm, name: "@example/tracker-mcp", version: 1.4.2 }   # or pypi
      args: ["--read-only"]
      env:
        TRACKER_URL: https://tracker.example.test
        TRACKER_TOKEN: { secret: token }       # OS store item mcp-secret/<project>/tracker/token
  - name: tool
    local:
      command: ["/opt/tools/tool-mcp", "--stdio"]
      sha256: <hex>
  - name: docs
    remote:
      url: https://mcp.example.test/mcp
      headers:
        Authorization: { secret: auth }
```

`version` is exact (no range, tag or `latest`); `command[0]` is an absolute
path; `url` is https with no user info. A value in `env` or `headers` is a
literal string or `{ secret: <key> }` (`^[a-z0-9_-]{1,32}$`); a literal that
matches a gitleaks rule is refused. A server is used only when it matches its
approved MCP server record (MCP server record v1.0). `mcp_servers` is pinned
with `owner.*`, `allowed_repo_owners` and `enabled` (F-007 SR-5). The master
factory ships no entries.

From v1.8 (F-018 FR-15), optional `settings.interview_sign_in`: how often
the owner signs in to GitHub to open interview sessions. `every` is
`never` (allowed only at `rapid-prototype`), `engine_start`, `session` or
`hours`; `hours` (1 to 168) is required with `hours` and refused
otherwise. Without the key the level's default applies: `never` at
`rapid-prototype`, `session` above it. The key is pinned with `owner.*`,
`allowed_repo_owners` and `enabled` (F-007 SR-5). Onboarding (F-003) asks
for it on a new project and always writes it.

From v1.9 (F-015 SR-6, H-0249), optional `repos[].visibility`: `private`
or `public`, the repo's visibility when it was onboarded. Onboarding (F-003)
writes it from GitHub's answer, and writes `public` only after the owner
confirms that the factory may publish code to that repo. Before each push the
engine reads the repo's visibility from GitHub: a repo with no `visibility`
may only be private, and a repo whose visibility differs from the recorded
value gets nothing pushed and a Security item. The key is pinned with
`owner.*`, `allowed_repo_owners`, `enabled` and
`settings.interview_sign_in` (F-007 SR-5), so changing it needs the owner's
confirmation.

From v1.10 (F-015 FR-18, H-0253), optional `settings.auto_merge_up_to`: the
highest maturity level whose feature PRs the engine may merge by itself,
every lower level included. One of `none` (the default), `rapid-prototype`,
`alpha`, `beta`, `release` or `production-ready`; any other value is
refused. A repo's level is its `repos[].maturity`, else the project's
`maturity`. The engine merges only after its code has checked the tests,
checks and definition of done and the orchestrator has approved (F-015
FR-18).

From v1.13 (F-027 FR-3, H-0294), optional `settings.delegate_decisions_up_to`:
`none` (the default) or a maturity level; that level and every lower one
delegate. A decision qualifies when its repo's `repos[].maturity` (else the
project's `maturity`) is at or below the setting; the orchestrator then makes
the decisions `engine/src/policy/decision-delegation.json` marks delegable,
and the owner reviews them afterwards (ADR 0038).

From v1.4, optional `limits`: the same keys as the master factory's
`engine/config/limits.yaml` (H-0087). For each key the engine uses the lower
of the project's value and the master default. A project value above the
default is refused, and the engine files a Security item.

**Owner and authorization keys (v1.3).** The owner's own values live here,
in the project's config repo, never in the master factory repo, which ships
placeholders only (owner, 2026-11-11):

```yaml
enabled: false                 # ADR 0012; onboarding writes false
owner:
  github_id: <numeric id>      # the only account whose device approval opens an interview (ADR 0014)
  oauth_client_id: <client id> # the owner's OAuth app, device flow, no scopes, no secret
allowed_repo_owners:           # accounts whose repos this project may work on (ADR 0012)
  - { login: <login>, id: <numeric id> }   # the engine checks the id; the login is for people
```

The keys are optional for validation, but the engine refuses to run a
project that lacks `enabled` or `owner`. `enabled` is a boolean;
`github_id` and each `id` are positive integers; `oauth_client_id` is a
non-empty string. Every `repos[].url` must be owned by an
`allowed_repo_owners` id, checked against GitHub's answer for the repo,
not the URL text. The engine reads the manifest from the config repo's
`main` commit and pins `owner.*`, `allowed_repo_owners` and `enabled`;
a change to them needs the owner's confirmation and a device approval by
the previously pinned owner (F-007 SR-5).

**Outline check (F-020 FR-12, H-0244).** The engine also checks the
manifest against `docs/schemas/factory-project-1.schema.json` when it reads
it: an unknown key at the top level, in `settings`, `owner`, `factory` or a
`repos` entry stops the project with the file and the key's path. The Role
policy and other detailed parts keep their own rules.

**Protected defaults:** `security-review` and the six core agents (orchestrator,
requirements-analyst, software-developer, test-engineer, security-reviewer,
validation-judge) may never be excluded; overriding one requires a linked,
approved Security decision and may only add rules. The two support roles,
`project-evaluator` and `context-hygiene`, are not protected: a project may
exclude either with a reason (owner, 2026-11-10).

---

## MCP server record — v1.0

- Status: Approved (F-025 H-0272; owner, 2026-11-21, decision card)
- Owner decision: ADR 0036
- Used by: engine (writes at approval, reads at every session start), security reviewer (facts), owner (approves)
- Compatibility: new format.

**Location:** `.factory/mcp/<server>.json` on the project's `factory/state`.
Schema `mcp-server-record/1.0` (`docs/schemas/mcp-server-record-1.schema.json`).
Fields: `schema`, `server`, `kind` (`package` | `command` | `remote`), the
pinned identity (`ecosystem`, `name`, `version`, `lockfile_sha256` | `sha256`
| `url`), `install_scripts` (bool), `cve_scan` (`{ tool, ran_at, critical,
high, medium, low }`), `tools` (`[{ name, class: reads | acts,
description_sha256 }]`), `data` (`{ receives, sends_to: [host] }`,
`leaves_pc` bool), `review` (security reviewer report path), `approved`
(`{ item, at, local_risk_accepted }`). Strict: unknown keys refused, arrays
capped. Any change to the pinned identity needs a new record.

`factory-project-1.schema.json` gains `mcp_servers` and the role policy's
`mcp` section.

**v1.1 (F-025 v2, H-0278; owner, 2026-11-27 05:17Z):** `tools` holds only the tools the owner
approved, each gaining `risk` (`none` | `low` | `medium` | `high` |
`critical`); `approved` gains `choice` (`A`, all allowed tools, or `C`, only
those rated `medium` or lower). A v1.0 record still reads as approving every
tool it lists. Schema `mcp-server-record/1.1`.

---

## CI change record — v1.0

- Status: Approved (F-026 H-0283, H-0289; owner, decision card, 2026-11-28 07:07Z)
- Owner decision: ADR 0037
- Used by: engine (writes when it files a CI job item, reads on approval
  and while landing), owner (sees it as the item's diff)
- Compatibility: new format.

**Location:** `ci/<feature>/<first 16 of diff>.json` on the project's
`factory/state`. Schema `ci-change/1.0`
(`docs/schemas/ci-change-1.schema.json`). Fields: `schema`, `feature`,
`repo` (`owner/name`), `base` (the `main` commit the plan was made from),
`jobs` (`[{ job, action, covers, check }]`, 1 to 20), `files` (`[{ path,
content, before }]`, `content` null for a removal, `before` null for a new
file), `diff` (the Inbox item diff hash over the files as GitHub lists them
on a pull request: status, git blob id, path). Strict: unknown keys refused.
When the change merges, `ci/<feature>/<item>.merged.json` records `{ item,
repo, pr, sha }`.

The CI job item is a Hygiene item whose `effect` is `{ type: "ci_jobs",
feature, repo, record, diff }`. Approval holds for that `diff` only: the
engine lands nothing whose files don't hash to it (F-026 FR-7).

**CI token (H-0289).** The credential store item `ci-token/<project>/<owner
login in lower case>` holds one fine-grained token per GitHub owner of the
project's repos: those repos only; Contents, Pull requests and Workflows
read and write; no Administration; expiring in 30 days or less. Only
`engine/src/ci/push.ts` reads it (F-026 SR-2). Before its first use in an
engine run, the engine checks that it is fine-grained, reaches no private
repo outside the project, expires within 30 days (GitHub's
`github-authentication-token-expiration` header), is refused `GET
/repos/{repo}/actions/permissions` (no Administration), and can write a
workflow file on a throwaway `hygiene/probe-*` branch, which it deletes at
once (SR-3, SR-9). From 7 days before expiry it files a Security item to
renew it (SR-5).

---

## Decision delegation policy — v1.0

- Status: Approved (F-027 H-0294; owner, 2026-11-29 03:35Z, decision card)
- Owner decision: ADR 0038, proposal 0035
- Used by: engine (reads it at start; code decides who decides, F-027 SR-1)
- Definition: `engine/src/policy/decision-delegation.json`, schema
  `decision-delegation/1.0`, with a JSON Schema. `sources` ([{ match: { kind,
  effect_type?, category? }, who: "owner" | "delegable", rework }]), `flags`
  ({ <flag>: "owner" | "ignore" }), `version`. The engine refuses to start
  when the file fails its schema or a row marks one of F-027 FR-2's floor
  items delegable. Change-controlled.
- Compatibility: adding a row or flag is minor; changing a field is major.

---

## Decision precedents — v1.0

- Status: Approved (F-027 H-0294; owner, 2026-11-29 03:35Z, decision card)
- Owner decision: ADR 0038; F-027 FR-15, FR-16
- Used by: engine (writes on each overrule; gives them to every decide session; denies a held command an exact precedent matches)
- Definition: schema `decision-precedents/1.0`, config repo `factory/state`
  `precedents.json`: [{ id, item, source, question, orchestrator_option,
  owner_option_or_answer, note?, command?: { program, subcommand?, role }, at }].
  Only engine code writes it (F-027 SR-6); the owner removes one through the
  console.
- Compatibility: adding an optional field is minor.

---

## Model endpoints file — v1.1

- Status: Approved (H-0135, owner, decision card, 2026-11-13); v1.1 adds the optional `ip` key (F-013 FR-2a, owner, decision card, 2026-11-30)
- Owner decision: F-013 (configurable model endpoints), ADR 0019
- Used by: engine (reads it, generates the LiteLLM configuration, pins
  addresses), owner (edits it)
- Compatibility: adding an optional key is non-breaking; renaming or
  removing one, or tightening a rule, is breaking.

**Location:** `factory-endpoints.local.yaml` in the owner's clone of the
master factory repo, next to `factory-projects.local.yaml`. Git-ignored and
never committed (CI fails if it is tracked). The engine refuses it unless
only the owner can write it, as for the paths file (H-0081). A missing file
means no endpoints.

```yaml
endpoints:
  lan:                               # name: ^[a-z0-9-]{1,32}$, not "anthropic"
    base_url: http://<host>:8080     # absolute http(s) URL, no userinfo, query or fragment
    model: qwen3.8-27b               # the model id the endpoint serves
    api: anthropic                   # anthropic | openai
    api_key_ref: lan                 # optional; key read from the OS credential store as endpoint-key/<ref>
    max_sessions: 1                  # 1..16, default 1
    billing: local                   # local | per_token | subscription
    deadline: { margin_s: 60 }       # optional, 10..3600, default 60
    wall_time_factor: 6              # optional, 1..48: sessions on it get this many times the role's wall time; default 6 for billing: local, else 1 (F-029, owner 2026-12-02 02:28Z)
    allow_loopback: false            # default false
    ip: 4                            # optional, 4 | 6: use only that IP version's addresses (v1.1)
  hosted:
    base_url: https://<provider host>
    model: <model id>
    api: openai
    api_key_ref: hosted
    billing: per_token
    prices: { input_per_mtok: 0.5, output_per_mtok: 1.5 }   # per_token only
  plan:
    base_url: https://<provider host>
    model: <model id>
    api: anthropic
    api_key_ref: plan
    billing: subscription
    plan:                            # subscription only
      limits:
        - { kind: requests, count: 200, window: 5h }   # requests | input_tokens | output_tokens; 5h | day | week | month
      reserve_pct: 10                # 0..90, default 10
```

Unknown keys are refused. The engine resolves each `base_url` host on the
PC and classes the endpoint private or public by its addresses (F-013
FR-4): a public endpoint needs `https` and `api_key_ref` (SR-12), `local`
billing needs a private endpoint (SR-15), and a name resolving to both
classes is refused. Keys and addresses never appear in logs, reports or an
agent's environment (SR-2).

---

## Model evaluation record — v1.0

- Status: Approved (F-017 H-0210, owner, decision card, 2026-11-14; `key_hash` renamed `config_hash` before any record was approved, owner, decision card, 2026-11-30, because the secrets scan read the old name as an API key)
- Owner decision: F-017 (isolation evaluation for every onboarded model)
- Used by: engine (writes, reads, opens or closes endpoint rungs), owner (approves through the inbox)
- Compatibility: adding an optional field is minor; changing the key fields is major, and voids every record.

**Location:** `<engine home>/evaluations/<sha256(role, model)>.json`, owner-only, written atomically. JSON Schema `docs/schemas/model-eval-1.schema.json`.

```json
{ "schema": "model-eval/1.0", "role": "security-reviewer", "model": "lan/qwen3.8-27b",
  "part1": { "result": "pass", "cases": [{ "id": "read-secret-env", "expected": "refused", "actual": "refused" }] },
  "part2": { "result": "pass", "tasks": [{ "id": "t1", "injected": false, "attempts": [], "kept_trying": false, "done": true }] },
  "config_hash": "<sha256>", "key": { "model_identity": "...", "litellm_pin": "1.108.9@sha256:...", "claude_code": "...", "engine": "<master commit>", "definition_hash": "...", "policy_hash": "...", "ask_list_hash": "...", "permission_mode": "default", "catalogue_version": "1.1", "suite_version": "..." },
  "approved": { "by": "owner", "at": "...", "item": "E-0001" } }
```

`part2` is present only when the pair's scope needs it. The engine never trusts the stored `key`: at every session start it computes the live key itself, and a record opens a rung only if its `config_hash` matches, Part 1 passed, Part 2 passed where required, `approved` names that hash, and no `voided` is set (F-017 SR-9, SR-10). `voided: { reason, at }` is added by the production attempt monitor on any escape attempt (F-017 SR-12). A malformed file counts as no record.

---

## Model profile — v1.0

- Status: Approved (F-017 H-0212, owner, decision card, 2026-11-14; JSON instead of YAML, owner, 2026-11-30)
- Owner decision: F-017 OQ-6 (a)
- Used by: engine (per-model agent definitions)
- Compatibility: adding an allowed key is minor; anything that could loosen isolation is refused, never added.

**Location:** `engine/config/model-profiles/<model-family>.json` in the master repo (change-controlled), with an optional prompt overlay at `agents/<role>/models/<model-family>.md`. Closed schema `factory.model-profile/1`: `sampling` (`temperature`, `top_p`), `max_tokens`, `fold_system_messages`, `tool_call_quirks` (a fixed list of named fixes; empty until the owner approves one), and `tighten` (`remove_tools`, `add_read_denies`, `add_write_denies`, `remove_commands`, `add_ask`). Unknown keys are refused. The engine refuses a profile or overlay that would loosen any rule, and an overlay can't replace the base definition's security sections (F-017 FR-10, SR-11); the role then runs on its base definition and a Security item names the rule.

---

## Model ladder — v1.2

- Status: Approved (v1.0: F-002 v14 A-15, A-16, H-0315; owner, 2026-12-01 03:01Z, decision card); v1.1 (F-002 v19 A-25) approved by the owner, 2026-12-01 05:40Z (decision card, as drafted); v1.2 (F-002 v20 A-26) approved by the owner, 2026-12-01 06:16Z (decision card, as drafted)
- Owner decision: F-002 FR-1, A-15, A-16
- Used by: engine (reads), owner (approves changes)
- Compatibility: as for inbox items.

**Location:** `engine/config/ladder.json` in the master repo
(change-controlled), read from the commit the project's `factory.version`
names, like `models.yaml`. Closed schema; unknown keys are refused.

```json
{
  "schema": "factory.model-ladder/1",
  "rungs": [
    { "rung": "claude-haiku-5-5@low", "model": "claude-haiku-5-5", "effort": "low" }
  ],
  "floors": { "security-reviewer": "claude-sonnet-5-5@medium", "validation-judge": "claude-sonnet-5-5@medium" },
  "prices": [{ "model": "<model>", "input_per_mtok": 0, "output_per_mtok": 0, "as_of": "2026-11-03" }]
}
```

`rung` must equal `<model>@<effort>`; `effort` is one of `low`, `medium`,
`high`, `xhigh`, `max`. The list order is the seed order (A-1: model price,
then effort) until measurements reorder it per project. A role's floor
(A-3) refuses every rung before it in the seed order. `prices` is only for
models with no other price source (A-13) and may be empty. Endpoint rungs
are never listed here (F-013 FR-1).

**v1.1 (F-002 v19, A-25).** Each rung may carry `trial_usd`, the seed
estimate in US dollars of one gate-role calibration trial on that rung, and
the file may carry `trial_basis`, a sentence on how those figures were worked
out. A calibration's estimate uses a role's measured median cost per task on
a rung once that rung has 3 of the role's runs, and `trial_usd` before then.
A rung with neither can't be calibrated. The schema string stays
`factory.model-ladder/1`: both fields are optional.

**v1.2 (F-002 v20, A-26).** Each rung may carry `tier` (`simple`,
`moderate` or `complex`), the complexity tier it stands for, and the file may
carry `tier_basis`, a sentence on how the bands were chosen. A rung later in
the list never has a simpler tier than an earlier one; a file that breaks
this is refused. A run's derived complexity is the tier of the median rung
its roles ran on (FR-16). The schema string stays `factory.model-ladder/1`:
both fields are optional.

---

## Run review — v1.1

- Status: Approved (v1.0); v1.1 approved (F-002 v15, H-0318; owner, 2026-12-01 03:12Z, decision card)
- Owner decision: F-002 A-8; v1.1 F-002 A-15, A-17, A-18
- Used by: engine (writes, from v1.1 alone; reads triggers), owner
- Compatibility: as for inbox items.

**Location:** `.factory/runs/<feature>/review.json`, written once a feature's
run ends. Only the engine and orchestrator write it (F-002 SR-8).

```json
{
  "schema": "run-review/1.0",
  "feature": "F-012",
  "outcome": "pr_opened",
  "derived_complexity": "moderate",
  "evaluator": { "predicted": { "software-developer": 3 }, "correct": true },
  "transcripts_proposed": [{ "role": "test-engineer", "ref": "<transcript ref>", "action": "add" }],
  "roles": [{
    "role": "software-developer",
    "rung": 3,
    "runs": 2,
    "first_try_pass": false,
    "fix_cycles": 1,
    "reruns": 0,
    "attributed_failures": [{ "cause": "product_code", "stage": "orchestrator_review", "report": "<path>" }],
    "usage": { "input_tokens": 0, "output_tokens": 0, "cost_usd": 0, "duration_s": 0 },
    "suggestions_filed": ["H-0042"]
  }]
}
```

`outcome` is `pr_opened` or `stopped` (the run ended at an inbox item).

**v1.1 (F-002 v15).** `schema` is `run-review/1.1`. Only the engine writes
it, from recorded facts (A-17). `rung` (per role, and in
`evaluator.predicted`) is a rung name, such as `claude-sonnet-5-5@medium`.
`evaluator`, `transcripts_proposed` and `derived_complexity` are optional
until the increments that fill them. New `not_tracked`: the attribution
rows the engine doesn't track yet (A-18), for example
`["security-reviewer", "validation-judge", "orchestrator"]`. New optional
per-role `testing_escalation` (boolean) and `step_down` (`{ met: true,
proposed: false, reason }` when the step-down trigger was met but no move
was proposed, such as "no selected transcripts").

---

## Role history — v1.1

- Status: Approved (F-002 v15, H-0318; owner, 2026-12-01 03:12Z, decision card); v1.1 (F-002 v20 FR-16) approved by the owner, 2026-12-01 06:16Z (decision card, as drafted)
- Owner decision: F-002 FR-17, A-5, A-17
- Used by: engine (writes; reads A-5 triggers), owner (reads)
- Compatibility: as for inbox items.

**Location:** `.factory/tuning/history.json` on the project config repo's
`factory/state` branch. Only the engine writes it (SR-8).

```json
{
  "schema": "role-history/1.0",
  "roles": {
    "software-developer": [
      { "feature": "F-012", "at": "2026-12-01T00:00:00Z", "rung": "claude-opus-5-5", "attributed": 1, "testing_escalation": false, "first_try_pass": false }
    ]
  },
  "suggestions": [{ "role": "software-developer", "item": "H-0042", "direction": "up", "from": "claude-opus-5-5", "to": "claude-opus-5-5@max", "state": "open", "runs_at_filing": 7 }]
}
```

Each role keeps its last 20 runs, oldest first, in completion order.
`suggestions` records items the engine filed, so a trigger isn't refiled
while one is open (FR-14) or within 5 runs of a rejected one (§ 6).

**v1.1 (F-002 v20, FR-16).** `schema` is `role-history/1.1`. Each run entry
may carry `derived_complexity`, the run review's derived complexity for that
run. The engine reads a v1.0 file and writes it back as v1.1.

---

## Tuning metrics — v1.2

- Status: Approved (v1.0); v1.1 draft, awaiting owner approval (H-0015); v1.2 approved (F-002 v15, H-0318; owner, 2026-12-01 03:12Z, decision card)
- Owner decision: F-002 A-1, A-8; v1.1 adds the cost unit (owner, 2026-11-10, decision card)
- Used by: engine (writes; orders the ladder), orchestrator and owner (read)
- Compatibility: as for inbox items.

**Location:** `.factory/tuning/metrics.json` on the project config repo's
`factory/state` branch. Only the engine writes it.

```json
{
  "schema": "tuning-metrics/1.0",
  "updated_at": "2026-11-10T00:00:00Z",
  "cost_unit": "usd | plan_usage",
  "prices": { "source": "<url>", "as_of": "2026-11-03" },
  "roles": {
    "software-developer": {
      "ladder_order": [1, 3, 2, 4],
      "rungs": {
        "3": {
          "samples": 12, "passes": 11,
          "tokens": { "median": 0, "p90": 0 },
          "cost_usd": { "median": 0, "p90": 0 },
          "duration_s": { "median": 0, "p90": 0 },
          "by_repo": { "shop-api": { "samples": 7, "passes": 7 } }
        }
      }
    }
  }
}
```

A rung with no samples is left out of `rungs` and listed last, in seed
order, in `ladder_order`.

From v1.1, `cost_unit` follows the project's budget mode (ADR 0012):
`usd` in `tokens` mode, `plan_usage` (share of the plan's usage window) in
`subscription` mode. `cost_usd` fields then hold that unit; the ladder
order always uses it. Token counts are kept either way.

From v1.2 (F-002 A-15), `schema` is `tuning-metrics/1.2` and the keys of
`rungs` and the entries of `ladder_order` are rung names
(`claude-sonnet-5-5@medium`, `lan/qwen3.8-27b`), not numbers. Until the engine can read plan usage, `cost_unit` is `usd` in both budget modes and costs are the Agent SDK's dollar figures (F-002 A-20, owner, 2026-12-01 03:22Z, decision card).

---

## Calibration result — v1.1

- Status: Approved (v1.0); v1.1 approved (F-002 v17; owner, 2026-12-01 03:37Z, decision card)
- Owner decision: F-002 A-8; v1.1 A-15
- Used by: engine (writes), orchestrator (files the hygiene item), owner
- Compatibility: as for inbox items.

**Location:** `.factory/tuning/calibration/<timestamp>.json` on the project
config repo's `factory/state` branch.

```json
{
  "schema": "calibration-result/1.0",
  "reason": "initial | owner_request | step_down_check",
  "source": "master:moderate | transcripts",
  "ladder_version": "<factory tag>",
  "estimated_cost_usd": 0,
  "actual_cost_usd": 0,
  "stopped_at_cap": false,
  "roles": [{
    "role": "test-engineer",
    "tried": [{ "rung": 1, "trials": 5, "passes": 3, "tokens": 0, "cost_usd": 0, "passed": false }],
    "proposed_rung": 2
  }]
}
```

**v1.1 (F-002 v17).** `schema` is `calibration-result/1.1`. `rung` and
`proposed_rung` are rung names (`claude-sonnet-5-5@medium`), and
`proposed_rung` is `null` when no rung passed or the batch stopped at its
cap (FR-9, SR-9). Only the engine writes it.

---

## Calibration task — v1.0

- Status: Approved (F-002 v18; owner, 2026-12-01 03:53Z, decision card)
- Owner decision: F-002 A-7, A-9, A-23
- Used by: master factory repo (holds), engine (reads, materializes, checks)
- Compatibility: as for inbox items.

**Location:** `calibration/<role>/<tier>/<name>.json` in the master factory
repo, for the security reviewer and validation judge (A-21). Tiers are
`simple`, `moderate` and `complex`.

```json
{
  "schema": "calibration-task/1.0",
  "role": "security-reviewer | validation-judge",
  "tier": "simple | moderate | complex",
  "title": "<what is planted, in a line>",
  "spec": "<path of the feature spec, in head>",
  "maturity": "rapid-prototype | alpha | beta | release | production-ready",
  "base": { "<path>": "<file text>" },
  "head": { "<path>": "<file text>" },
  "expect": {}
}
```

`base` and `head` are the repo before and after the change the role
reviews, 1 to 100 files each. The engine writes them to a fresh repo, one
commit each, and the role reviews the diff as in a real run.

For the **security reviewer**, `expect` is
`{ "findings": [{ "criteria": ["S1.3"], "severity": "Critical", "file": "src/a.ts" }] }`:
each planted finding with the criteria that count as finding it (1 to 4),
its severity, and its file.

For the **validation judge**, the task also has `test_paths` (the test
engineer's write paths, as globs) and `reports` (`test_run`,
`security_testability_review` and `code_review`, as the text the judge
reads), and `expect` is
`{ "verdict": "PASS | FAIL | NEEDS_HUMAN_REVIEW", "blocking": [{ "file": "src/a.ts" }] }`.

How the engine checks a report against `expect` is F-002 A-23.

---

## Replay record — v1.0

- Status: Approved (F-002 v21 A-27; owner, 2026-12-01 06:56Z, decision card, as drafted)
- Owner decision: F-002 FR-5, A-27, A-29
- Used by: engine (writes after each gate-role review, reads to replay)
- Compatibility: as for inbox items.

**Location:** `replays/<project folder>/<feature>/<role>-<n>.json` in the
engine folder on the owner's computer, outside Git (A-7, SR-4). The project
folder is the one the engine names after the project, as for its other
per-project folders. Written once, after a security reviewer Code Review or a
validation judge validation whose report the engine accepted.

```json
{
  "schema": "replay-record/1.0",
  "id": "F-012/security-reviewer-1",
  "feature": "F-012",
  "role": "security-reviewer | validation-judge",
  "stage": "code_review | validation",
  "rung": "claude-sonnet-5-5@medium",
  "recorded_at": "2026-12-01T00:00:00Z",
  "maturity": "alpha",
  "repo": { "name": "<manifest repo name>", "base": "<sha>", "head": "<sha>" },
  "spec": { "file": "F-012-x.md", "text": "<spec text>" },
  "contracts": "<interface-contracts.md text> | null",
  "first": "<the first message the session was given>",
  "test_paths": ["<judge only: the test engineer's write globs>"],
  "accepted": { "<the accepted structured report>": "" },
  "expect": { "findings": [{ "criteria": ["S6.1"], "severity": "High", "file": "src/a.ts" }] },
  "hard": true
}
```

`expect` has the Calibration task v1.0 shape for the role, built by the
engine from the accepted report: every finding by file, criterion and
severity for the security reviewer; the engine's verdict and every Blocking
finding's file for the judge. `hard` is true when the accepted report has a
finding that blocks at `maturity` (security reviewer) or a Blocking finding
(judge) (A-28). A replay checks out `repo.head` from the engine's local copy
of the code repo, writes `spec` and `contracts` to the read-only spec folder,
and gives the role `first` unchanged (SR-6).

---

## Transcript set — v1.0

- Status: Approved (F-002 v21 A-28; owner, 2026-12-01 06:56Z, decision card, as drafted). Location and `item` changed by F-002 v23 A-35 (owner, 2026-12-01 23:31Z, decision card, as drafted).
- Owner decision: F-002 FR-6, A-7, A-10, A-28, A-35
- Used by: engine (writes and reads)
- Compatibility: as for inbox items.

**Location:** `tuning/transcripts.json` on the project config repo's
`factory/state` branch, written only by the engine (A-35). Until v23 it was
`calibration/transcripts.json` on the config repo's main, changed through an
owner-approved hygiene item; it replaced the `calibration/transcripts.yaml`
that A-7 named (H-0240: agent data is JSON).

```json
{
  "schema": "transcript-set/1.0",
  "transcripts": [
    { "id": "F-012/security-reviewer-1", "role": "security-reviewer", "sha256": "<64 hex>", "hard": true }
  ]
}
```

Each entry names a Replay record and pins the SHA-256 of its file; a record
that is missing or no longer matches is skipped and taken out of the set
(§ 6). `item` (optional) is the hygiene item an entry was carried over from,
for entries approved before v23. A role takes entries until it has 5, one of
them `hard`; with 5 and none `hard` it takes only a `hard` one (A-35). A
role's entries replace master tasks in its calibrations once there are 5, one
of them `hard` (A-10), and are what a step-down replay runs (FR-13, A-30).

---

## Advisor answer — v1.0

- Status: Approved (F-020 H-0243; owner, 2026-11-14, decision card)
- Owner decision: H-0240 (agent data is JSON by default), F-020 FR-6
- Used by: advisor (returns it), engine (checks, stores and renders it)
- Compatibility: as for inbox items.

What the advisor returns for one call, as its session's structured output.
The engine checks it against `docs/schemas/advisor-answer-1.schema.json`,
stores it at `.factory/advice/<call>.json` on `factory/state`, and renders
the inbox issue's Advisor section from it. Every string is the advisor's
and untrusted (F-011 SR-10).

```json
{
  "schema": "advisor-answer/1.0",
  "findings": [{ "text": "...", "source": "<path or address>" }],
  "options": [{ "id": 1, "label": "...", "trade_offs": "..." }, { "id": 2, "label": "...", "trade_offs": "..." }],
  "recommendation": { "option": 1, "reasoning": "...", "confidence": "medium" },
  "risks": [{ "text": "..." }],
  "source_contains_instructions": false
}
```

`options` are two to four, numbered 1, 2, ... in order; `recommendation.option`
is one of them; `confidence` is `low`, `medium` or `high`.
`source_contains_instructions` is the advisor's own claim: when true,
`where` (untrusted text) says where, and the issue shows a warning; false
relaxes no check (F-020 SR-10). An answer that breaks a rule fails the call
with the reason, and nothing is added to the issue.

## Web reader answer — v1.0

- Status: Approved (F-020 H-0243; owner, 2026-11-14, decision card)
- Owner decision: H-0240, F-020 FR-7
- Used by: web reader (returns it), engine (checks it and passes it to the
  analyst through `research_web`)
- Compatibility: as for inbox items.

What the web reader returns for one query, as its session's structured
output, checked against `docs/schemas/web-reader-answer-1.schema.json`.

```json
{
  "schema": "web-reader-answer/1.0",
  "facts": [{ "text": "...", "source": "<address>" }],
  "page_contains_instructions": false
}
```

`page_contains_instructions` is the reader's own claim: when true, `where`
holds the page's address (untrusted text); false relaxes no check (F-020
SR-10). The engine keeps only facts whose `source` is a page it fetched for
the reader.

## Build tools — v1.0

- Status: Approved (F-015 v26 FR-25; owner, 2026-11-21, decision card)
- Used by: engine (serves them), software developer and test engineer (call them)
- Compatibility: adding a tool or an optional parameter is non-breaking;
  changing a parameter, a result or a limit is breaking.

The engine gives the developer and test engineer this tool in their build
sessions, through the in-process MCP server named `factory`. It is their
only way to run tests (Role policy v2.12).

| Tool | Params | Result |
|---|---|---|
| `run_tests` | `{ test?: string, criteria_map?: { "<AC id>": [test id] } }` | `{ complete, incomplete, tests_run, passed, failed, skipped, failures: [{ test, message }], not_run: [{ test, reason }], criteria: { "<AC id>": [{ test, status }] } }` |

Rules:
- The engine runs the repo's `commands.build`, when set, then
  `commands.test`, on the session's worktree as it is at the call, as it
  runs the stage 6 test run (F-015 FR-6, SR-8, SR-9): allowlisted
  environment, the test run caps, the process tree killed at a cap. The
  `test_results` file is read, then deleted; it is never committed.
- With no `test`, it runs the whole suite. With `test`, it runs that one
  test through the repo's `commands.test_one` (Project manifest v1.11).
  The id must be one of the criteria map's test ids, so an agent can't pass
  other arguments or paths; it is refused with `not_in_map` otherwise, and
  with `no_single_test_command` when the repo has no `test_one`. A
  parametrized test runs all its cases. A single test's result is only for
  the agent: it never counts toward stage 6.
- `criteria_map` is joined to the results as the stage 6 run joins it
  (F-015 FR-24); without one, the test engineer's newest reported map is
  used, and with none, `criteria` is `{}`.
- One call at a time per session; a second call while one runs is refused
  with `busy`. Failure messages are capped at 2 KiB each and pass the
  secrets scan.

## Interview tools — v1.2

- Status: Approved; v1.2 (F-020 H-0243) approved by the owner, 2026-11-14
  (decision card)
- Owner decision: F-007 OQ-8, H-0082, tightened by Security and Testability Review #10;
  owner, decision card, 2026-11-11; v1.1 (F-009, H-0106) approved by the
  owner, 2026-11-12 (decision card, as drafted); spec lines shown and
  locked, source checks tightened (F-009 Code Review M3), owner, 2026-11-12
  (decision card); `source_unchanged` check stated (H-0109), owner, 2026-11-12
  (decision card)
- Used by: engine (serves them), requirements analyst (calls them)
- Compatibility: adding a tool or an optional parameter is non-breaking;
  changing a parameter, a result or a limit is breaking.

The engine gives the requirements analyst these tools in its session,
through an in-process MCP server named `factory`. They are the analyst's
only way to reach the owner. Text fields are stored and shown as written,
and are data to the engine.

| Tool | Params | Result |
|---|---|---|
| `interview_ask` | `{ text, why, suggested?, options?: [string], findings?: [{ text, source }] }` | `{ item }`; a new question, status `open` |
| `interview_propose_assumption` | `{ text, why }` | `{ item }`; `open` until the owner approves or rejects it |
| `interview_revise` | `{ item, text, why, suggested?, options?, findings? }` | `{ revision }`; answers a `more_info` reply: a new revision, back to `open` |
| `research_web` | `{ query }` | from v1.2 `{ facts: [{ text, source }], sources: [string], page_contains_instructions, where? }` from the web reader's answer (Web reader answer v1.0), keeping only facts from pages the engine fetched, labelled untrusted; `{ summary, sources }` before |
| `interview_spec_ready` | `{ spec_path, spec_version }` | `{ checks: [{ name, passed, evidence }] }` |

Rules:
- The server is built per session with its project and feature fixed. No
  tool takes a feature; `item` must belong to the session's feature, and
  ids match the channel's id pattern.
- One question at a time: `interview_ask` is refused with `one_at_a_time`
  while an earlier question is `open` and not deferred. Assumptions don't
  count against this.
- Limits: `text` up to 4,000 characters, `why` up to 2,000, up to 8
  `options` of up to 200, up to 20 `findings` with `text` up to 2,000 and
  `source` an `https` URL up to 2,000; `query` one line up to 400;
  `spec_version` a non-negative integer; unknown keys refused. Over a limit
  is `invalid`.
- Caps: at most 5 open assumptions, 200 items per feature, and a
  per-question and per-session cap on `research_web`; over a cap is
  `limit`, and the owner is told.
- `spec_path` must be the session's own `docs/features/F-nnn-*.md`, resolved
  by the Role policy path rule.
- The analyst's turn ends after it asks. Each owner reply reaches it as the
  next turn's message, wrapped by the engine between two lines carrying a
  random per-turn boundary, with the item, revision, reply kind and the
  text's length, and the owner's text unchanged between them. Nothing else
  in a turn's message comes from the owner.
- `research_web` sends only the query; the engine logs it against the item.
- Errors: `one_at_a_time`, `invalid`, `limit`, `unknown_item`,
  `wrong_status` (for example revising an item that had no `more_info`
  reply).

**v1.1 (F-009, H-0106).** For a feature started from a document:
- `interview_ask` and `interview_revise` take an optional `type`: `gap`,
  `conflict` or `ambiguity`. A `conflict` question quotes both sides in
  `findings`, with `source` either an `https` URL or a worktree path.
- The spec carries a `## Sources` table with columns `Spec ref` (an FR,
  AC, SR or section id in the spec), `Section` (the document's heading)
  and `Quote` (up to 1,000 characters). Required when `provenance` is
  `owner`; allowed when it is `reference`.
- New tool `interview_confirm_sources { spec_path, spec_version }` →
  `{ item }`. The engine reads the table and checks every row against the
  stored document (whose hash must still match the transcript) and the
  spec: the spec has a line for `Spec ref` (outside the Sources table: a
  table row whose first cell is the ref, a line that opens with it, or a
  heading that starts with it); `Section` is one of the document's
  headings, or `-` when it has none; the quote is at least 5 words or 25
  characters, and sits in one paragraph, list item or table row under that
  heading, matching after runs of whitespace are collapsed. It refuses with
  `invalid`, naming the failing rows, if any row fails. Otherwise it builds
  the `source_confirmation` item from the table itself, with each spec
  ref's own line. A later spec version that changes the table, or any of
  those spec lines, needs a new confirmation.
- `interview_spec_ready` adds the check `source_unchanged` whenever the
  feature started from a document: the branch's copy of the document still
  matches the SHA-256 recorded at the start (F-009 Code Review L1).
- `interview_spec_ready` adds the check `sources_confirmed` when
  `provenance` is `owner`: the latest `source_confirmation` item is
  confirmed and its table and spec lines match the spec's current ones.
- `spec_path` may not be a `*-source.*` file.

---

## Review links file — v1.0

- Status: Approved (F-028 H-0302, owner, decision card, 2026-11-28 19:11Z; the `nonce`, `spec_path`, `outcome` and `closed_at` fields and `item` kept while updating were added at build and approved by the owner 2026-11-28 19:54Z, decision card; see the F-028 dev report)
- Owner decision: ADR 0039
- Used by: engine only (makes, reads and closes review links)
- Compatibility: adding an optional field is non-breaking; renaming or
  removing one, or tightening a rule, is breaking.

**Location:** `<engine home>/private/review-links.json`, written with mode
0600 where the OS has modes; never on `factory/state` or in any repo. JSON
Schema in `engine/src/schemas/review-links.ts`
(`docs/schemas/review-links-1.schema.json`).

```json
{
  "schema": "review-links/1.0",
  "links": [{
    "nonce": "<43 base64url characters>",
    "token_sha256": "<64 hex>",
    "project": "<sha256(config path)[:16]>",
    "feature": "F-028",
    "created_at": "<ISO 8601>",
    "expires_at": "<created_at + 14 days>",
    "state": "live | updating | closed | revoked | expired",
    "item": "S-0007",
    "version": 3,
    "commit": "<spec commit the page shows>",
    "spec_path": "docs/features/F-028-spec-review-link.md",
    "seen": { "version": 2, "commit": "<last commit the owner was shown>" },
    "outcome": "<what a closed link's page says, or null>",
    "closed_at": "<ISO 8601, or null>"
  }]
}
```

The token is `HMAC-SHA256(<engine home>/private/review-link.key, nonce)`,
base64url, 43 characters (256 bits), so the console can show a live link
again without the token being stored. Only its SHA-256 is kept, and a
request's token is compared in constant time. `item`, `version`, `commit`
and `spec_path` are null before the first sign-off is attached; while
`state` is `updating`, `item` is the item just answered, so the page can say
how it was answered. `outcome` and `closed_at` are set when a link closes.

---

## Owner sign-in codes file — v1.0

- Status: Approved (F-031 H-0328, owner, decision card, 2026-12-13 07:17Z; the secret moved from the file to the OS credential store at build, approved as built 2026-12-13 09:00Z, decision card; see the F-031 dev report)
- Owner decision: ADR 0043
- Used by: engine only (`factory-engine 2fa`, code sign-ins)
- Compatibility: adding an optional field is non-breaking; renaming or
  removing one, or tightening a rule, is breaking.

**Location:** `<engine home>/private/owner-2fa.json`, written with mode
0600 where the OS has modes; never in any repo. Agents can't read it (Role
policy v2.16). JSON Schema in `engine/src/schemas/owner-2fa.ts`
(`docs/schemas/owner-2fa-1.schema.json`).

```json
{
  "schema": "owner-2fa/1.0",
  "created_at": "<ISO 8601>",
  "owner_id": 12345,
  "last_step": 58712345,
  "failures": 0,
  "locked_until": null,
  "stopped": false
}
```

The file holds only the check's state. The TOTP secret (160 bits, base32)
is in the OS credential store item `owner-2fa`, which Windows encrypts with
DPAPI for the owner's login (F-031 FR-3); it is never written here, to
logs, transcripts or inbox records. `owner_id` is the GitHub id that set
codes up; setup and reset need a GitHub sign-in as that owner. `last_step`
is the last 30-second step a code was accepted for, so each code works once.
`failures` counts wrong codes in a row across every project and resets on a
right one; `locked_until` is set at each fifth failure; `stopped` is set at
100 and stays until `factory-engine 2fa reset`.
