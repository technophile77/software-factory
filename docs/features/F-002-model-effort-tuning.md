# Feature: Model and effort tuning per agent

- **Id:** F-002
- **Status:** Approved v23 (owner, 2026-12-01 23:31Z, decision card, as drafted)
- **Requested by / date:** Alex, 2026-11-10
- **Spec version:** 19

## 1. Objective and business purpose
Run each agent on the cheapest model and lowest effort level that still does
its job well, per project. A simple project should not pay for maximum effort
in every agent; a complex one may need more. The level is found by testing,
not guessed, and is tuned from evidence after every feature run. Moving any
agent up to a stronger model or higher effort is always the owner's call.

## 2. Expected behavior
1. **Initial calibration.** When a project's software spec is complete, a
   project evaluator agent reviews it and proposes the complexity preset,
   with its reasons, for the owner to approve (A-11). The engine runs the master calibration tasks for that
   tier for each agent role, starting on the cheapest rung of the ladder and
   climbing one rung at a time until the role passes. The cheapest passing
   rung becomes the role's starting setting, proposed to the owner as one
   Configuration hygiene item.
2. **Every agent run** uses the role's setting from the project manifest. The
   agent report records the model, effort, tokens, cost, and time used.
3. **Run review.** After every feature run (PR opened, or the run escalated
   to an inbox and stopped), the orchestrator writes a run review: for each
   role, which rung it ran on, whether its work passed first time, how many
   fix cycles or reruns it caused, and the failures attributed to it.
4. **Project transcripts become the tests.** Once a project is running,
   selected transcripts of its own agent runs are its calibration tasks. The
   initial context the agent was given is replayed to the model under test,
   and its output is compared with the recorded, accepted output.
5. **Suggestions.** The run review compares each role's recent history with
   the triggers in A-5. If a role keeps failing, it files a hygiene item
   proposing one rung up, with the evidence. If a role has passed cleanly for
   a long stretch, it first tests the cheaper rung by replaying the project's
   own selected transcripts for that role, and proposes the move only if they
   pass. Move-down proposals from one review are
   grouped into one item. Nothing changes until the owner approves.
6. **Complexity follows the evidence.** After the project starts, its
   complexity is no longer the preset: it is derived from the rungs the
   agents actually need, and reported in each run review.

## 3. Functional requirements
| Id | Requirement |
|---|---|
| FR-1 | Factory config defines a model/effort ladder: a list of rungs, each a model and an effort level, named `<model>@<effort>` (A-15; effort one of the Agent SDK's `low`, `medium`, `high`, `xhigh`, `max`). A rung written as a bare model id runs at that model's own default effort. Their order is not configured; it comes from measured cost per task (FR-18, A-1). Config also holds per-token prices only for models that have no other price source (FR-3, A-13). |
| FR-2 | The project manifest can set a rung per agent role (`settings.agents.<role>.rung`, a rung name, A-15). A role with no setting uses the master default from `engine/config/models.yaml`, unchanged from today. |
| FR-3 | The engine runs each agent with its role's resolved model and effort, and records both in the agent report with token use, cost, and duration. Cost comes from the Agent SDK's own figure for a Claude run (`total_cost_usd`, which the engine already records), from LiteLLM's price table for a run on an F-013 endpoint, and from FR-1's configured prices only where neither has one (A-13). |
| FR-4 | The master factory ships a calibration suite per role: graded tasks at three complexity tiers (simple, moderate, complex), each with a pass/fail check. These are used for initial calibration and while a project has too few transcripts (A-10). |
| FR-5 | Transcript tasks: a selected transcript records the agent's initial context (system prompt, inputs, repo commit) and its accepted output. Replaying it starts the model under test in a fresh worktree at that commit with the same initial context, and compares the new output with the accepted one (A-9). **v21 (A-27, A-29):** for the gate roles the recorded context is a Replay record v1.0 kept outside Git; a replay checks out the recorded code repo commit in a fresh folder, gives the role the recorded spec, first message and reports, and checks the new report against the accepted one. |
| FR-6 | The orchestrator proposes transcripts to add to or drop from a project's calibration set in its run review; the set lives in the project config repo and changes through hygiene items. **v21 (A-28):** engine code proposes the records, not the orchestrator (A-17), at most one per role per review, in one grouped item; approval opens a config repo pull request on `calibration/transcripts.json`. **v23 (A-35):** no item and no approval: engine code adds the picked records to the set on `factory/state` itself, up to A-10's size, with nothing in the inbox; the run review's `transcripts_proposed` records what it added. |
| FR-7 | Calibration runs each role from the cheapest rung upward, stopping at the first rung that meets the pass bar (A-2), and never below the role's floor (A-3). |
| FR-8 | Calibration shows its estimated cost before it starts and reports actual cost when done. |
| FR-9 | Calibration results are filed as one hygiene item proposing the per-role settings, with the score and cost for every rung tried. |
| FR-10 | After every feature run the orchestrator writes a run review (`.factory/runs/<feature>/review.json`) with per-role results, attributed failures, and the project's derived complexity. **v15:** engine code writes it from recorded facts (agent reports and the build's own events), with no model call (A-17). |
| FR-11 | Failures are attributed to a role by the orchestrator's existing root-cause classes (attribution table below). Environment, infrastructure, and dependency failures are attributed to no role. **v15:** only the rows the engine records today are attributed; the review lists the others as not tracked yet (A-18, table below). |
| FR-12 | When a role meets the step-up trigger (A-5), the run review files a hygiene item proposing exactly one rung up, with the run ids and failures as evidence. |
| FR-13 | When a role meets the step-down trigger (A-5), the engine first replays the project's selected transcripts for that role at the next cheaper rung, against the A-2 pass bar; only if they pass is a move down proposed, with the replay results attached. Master tasks are never used for this test; a role with no selected transcripts gets no move-down proposal, and the review says so. All move-downs from one review go in one grouped hygiene item, low priority. **v21 (A-29, A-30):** for the gate roles only, after the owner approves the replay item and its estimate. Other roles keep `step_down.proposed: false` with the reason "no transcript replay for this role yet". |
| FR-14 | No suggestion is filed while an earlier one for the same role is still open. |
| FR-15 | Every applied change to a role's rung is a commit with the hygiene item id, so it can be traced and rolled back. **v15:** when the owner approves the item, the engine commits the one-line `settings.agents.<role>.rung` change to the project config repo's `main`, with a message that starts with the item id, and reloads the manifest (A-19). **v16:** the engine opens a pull request on the config repo instead (branch `hygiene/<item>`, commit message starting with the item id); the owner merges it, pulls and restarts, and the engine never moves the local `main` (F-023 FR-17). |
| FR-16 | Derived complexity: the tier whose master calibration tasks best match the rungs the roles currently need (median role rung mapped to a tier), recorded in each run review and in history. It does not edit the manifest preset. **v20 (A-26):** the tier comes from tier bands in the ladder. Roles running on a rung off the ladder (an endpoint rung) are left out; with an even count the lower middle rung counts; with no rung on the ladder the review has no derived complexity. |
| FR-17 | Run reviews and per-role history (last 20 runs) are readable by the owner as plain files on `factory/state`. **v15:** history is `.factory/tuning/history.json` (Role history v1.0). |
| FR-18 | Effort metrics are built from measurement: every calibration trial, replay, and real agent run adds its tokens, cost, duration, pass/fail and member repo to a per-project record for its role and rung (`.factory/tuning/metrics.json` on the project config repo's `factory/state`). The ladder order for a role is recomputed from these as median cost per passing task. A rung with no measurements is marked unmeasured, and the review shows how many samples each figure rests on. **v16:** costs are the Agent SDK's dollar figures in both budget modes for now (A-20). |
| FR-19 | Project evaluator: when the project's software spec is complete, and again when the owner asks, an evaluator agent reads it and files a Product decision proposing the complexity preset, with per-role reasons (for example: many interfaces raise the test engineer's tier; untrusted input raises the security reviewer's). It never sets rungs; calibration does. **v22 (A-32):** started by `factory-engine evaluate`; choosing the rated preset opens a config repo pull request and files the gate roles' calibration requests. |
| FR-20 | Per-task complexity: before stage 5 of each feature, the project evaluator rates the feature's complexity and predicts the rung each role will need. The prediction and the rung actually needed are recorded in the run review, giving the evaluator's running accuracy. **v22 (A-33):** run in the background when the build starts, never holding it; scored per A-12 in the run review. |
| FR-22 | Calibration trials and transcript replays (FR-7, FR-13) run on promptfoo, driven by engine code (ADR 0023, A-7). The engine builds one promptfoo evaluation per role and rung: each task is a test case, the trial count is promptfoo's `repeat` (5, A-2), and each objective check (A-9) is a promptfoo assertion that calls the engine's check code. The analyst's rubric grader is a promptfoo `llm-rubric` assertion whose grading provider is also the engine adapter. The engine reads promptfoo's results and applies the pass bar, floors, ladder order and hygiene items itself. |
| FR-23 | Every model call promptfoo makes goes through one custom provider, the engine adapter, which hands the trial to the engine's session runner, so the trial runs under the role's policy and in its container (SR-1, SR-2). promptfoo's built-in model providers are not used and promptfoo holds no API key or credential. Because the engine makes every call, calibration works on a subscription plan and on F-013 endpoints the same way as real runs. **v17:** "its container" means wherever real runs of the role run; until Beta that is the owner's PC in a worktree (ADR 0026), the same as real runs. |
| FR-24 | The adapter keeps a running total of a batch's cost. When the next trial would pass the SR-9 cap, it stops the evaluation through promptfoo's `abortSignal` and the engine keeps the results so far. |
| FR-25 | promptfoo's own result files and database live in an engine-owned folder outside Git (`PROMPTFOO_CONFIG_DIR`), with promptfoo's response cache off, so every trial really runs. The Calibration result v1.0 file remains the record; promptfoo's files are working data. The owner can open them in promptfoo's web viewer on demand; the engine starts it bound to 127.0.0.1 only, reading only that folder (OQ-3). **v20:** each batch is saved to promptfoo's database named `<item>: <role> at <rung>`, and `factory-engine calibration view --project <name or config repo path> [--port <n>]` runs promptfoo's viewer in the foreground on port 15500 by default, with the calibration child's environment, until Ctrl+C. promptfoo's viewer has no setting for the address it listens on, so the engine loads a small preload that makes every listen use 127.0.0.1. |
| FR-26 | A role's ladder in a project is the master ladder plus the endpoint rungs (`<endpoint>/<model>`, F-013 FR-1) of the endpoints the project lists in `settings.endpoints`, each only while it has a passing F-017 record on this PC, and only for a role F-013 allows (SR-9: read-only roles; gate roles take an endpoint only as an advisory pass, FR-10). An unavailable endpoint rung is skipped by calibration with its reason (§ 6). An endpoint rung chosen for a role is written as F-013's `model` with a Claude `fallback`; F-013's keys are unchanged. |
| FR-21 | Once the evaluator meets the reliability bar (A-12), the orchestrator may run a role on the evaluator's predicted rung for that task when it is cheaper than the role's approved rung, never above it. A task that fails on the cheaper rung is retried on the approved rung, and the miss counts against the evaluator. **v22 (A-34):** not built in increment 5. |

### Failure attribution
| Root cause (testing-strategy.md) or event | Attributed to | Tracked from (v15, A-18) |
|---|---|---|
| Product code | software-developer | Stage 6 classification `product_code` |
| Test code | test-engineer | Stage 6 classification `test_code` |
| Spec found wrong or incomplete; readiness gate sent back | requirements-analyst | Readiness gate send-back (F-016) |
| A security finding at Code Review, in CI, or after merge that Security and Testability Review should have required | security-reviewer | Not tracked yet |
| Judge verdict overturned by the owner, or a defect found after a PASS that the checklist covers | validation-judge | Not tracked yet |
| Misclassified root cause, or an incomplete run accepted | orchestrator | Not tracked yet |
| Environment, infrastructure, dependency, flaky | none | Stage 6 `environment`, `dependency`; `unclear` is also attributed to no role |

A run with a Testing escalation counts toward A-5's escalation trigger for
each role attributed a failure in that run.

## 4. Acceptance criteria
| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given a manifest setting `software-developer` to rung 3, when the engine starts that agent, then the session uses rung 3's model and effort and the agent report records them with tokens, cost, and duration. | FR-2, FR-3 |
| AC-2 | Given a role with no manifest setting, then the master default rung is used and recorded. | FR-2 |
| AC-3 | Given a stub agent that passes calibration only from rung 3, when calibration runs, then rungs 1, 2, 3 are tried in order, rung 4 is not, and the hygiene item proposes rung 3 with score and cost for 1 to 3. | FR-7, FR-9 |
| AC-4 | Given a role whose floor is rung 4, when calibration runs, then rungs below 4 are not tried. | FR-7, A-3 |
| AC-5 | Given calibration is requested, then the estimated cost is shown before any agent starts, and the actual cost is in the result. | FR-8 |
| AC-6 | Given a selected transcript, when it is replayed at a rung, then the model under test gets the recorded initial context in a worktree at the recorded commit, and the result records pass/fail from the comparison. | FR-5 |
| AC-7 | Given a project with enough transcripts for a role (A-10), when calibration runs for that role, then transcript tasks are used instead of master tasks. | FR-4, FR-5 |
| AC-8 | Given a finished feature run, then `review.json` exists with one entry per role that ran and the derived complexity, matching the Run review v1.0 contract. | FR-10, FR-16 |
| AC-9 | Given a failure classified "product code", then the review attributes it to software-developer; given "environment", then to no role. | FR-11 |
| AC-10 | Given a role meeting the step-up trigger, then exactly one hygiene item is filed proposing one rung up, linking the runs that triggered it; no setting changes. | FR-12 |
| AC-11 | Given two roles meeting the step-down trigger in one review, and both pass at the cheaper rung, then one grouped hygiene item proposes both moves. | FR-13 |
| AC-12 | Given a role meeting the step-down trigger whose cheaper rung fails the transcript replay, then no move is proposed for it and the review records why. | FR-13 |
| AC-17 | Given a role meeting the step-down trigger with no selected transcripts, then no move is proposed, no master task is run for it, and the review says a transcript is needed. | FR-13 |
| AC-18 | Given a completed project spec, when the evaluator runs, then one Product decision item proposes a complexity preset with per-role reasons, and no manifest or rung changes. | FR-19 |
| AC-19 | Given a feature entering stage 5, when the evaluator runs, then its predicted rung per role is recorded, and the run review scores it against the rung actually needed. | FR-20 |
| AC-20 | Given the evaluator below the A-12 bar, then the orchestrator runs every role on its approved rung; given it above the bar and predicting a cheaper rung, then the orchestrator may use that rung, and never a rung above the approved one. | FR-21 |
| AC-21 | Given calibration for a role at one rung with 2 tasks, then promptfoo runs 10 trials (2 tasks × repeat 5), every trial's model call reaches the engine adapter, and no call goes to a promptfoo built-in provider or to the network from promptfoo itself. | FR-22, FR-23 |
| AC-22 | Given a batch whose estimate is $1 and trials that cost more than expected, when the running total would pass $1.50, then the evaluation is aborted, partial results are kept, and a Testing item is filed. | FR-24, SR-9 |
| AC-23 | Given a Claude agent run, then the cost in its report is the Agent SDK's `total_cost_usd`; given a run on an F-013 endpoint, then it is LiteLLM's figure; given a model with neither, then it is tokens × FR-1's configured price. | FR-3, A-13 |
| AC-24 | Given promptfoo started by the engine, then its telemetry, update check, sharing and remote generation are off, its config folder is the engine-owned one, and it runs in a child process whose environment holds no other variables (no factory token, Claude credential or endpoint keys). | SR-11, SR-12 |
| AC-13 | Given an open suggestion for a role, when the trigger is met again, then no second item is filed. | FR-14 |
| AC-14 | Given an approved suggestion, then the manifest change is one commit whose message starts with the item id. | FR-15 |
| AC-15 | Given a role already on the top rung that meets the step-up trigger, then the item says so and recommends investigating the role's instructions instead. | FR-12 |
| AC-16 | Given a project preset "complex" whose roles all calibrate at the simple tier's rungs, then the review reports derived complexity "simple" and the manifest preset is unchanged. | FR-16 |

## 5. Constraints
- Engine code (ADR 0001, TypeScript + Agent SDK) drives promptfoo as a pinned
  Node library (ADR 0023), in a credential-free child process (OQ-1, SR-12). promptfoo runs only
  for calibration and replays, never in a normal feature run.
- promptfoo 0.125.x needs Node 22.22 or newer (its `engines` field).
- The ladder and prices are config, so a new model or price change is a
  config change, not a code change.
- Calibration and run reviews never edit change-controlled files; every
  setting change goes through the Configuration hygiene inbox.
- New and changed formats are Interfaces decisions (§ 10).
- History and reviews live on `factory/state` (ADR 0009).

## 6. Edge cases
- A rung's model is retired or unavailable: calibration skips it and says so;
  an agent run on it fails as "environment" and files a Testing item.
- No rung passes calibration: file a Testing item for the role with every
  score, and propose no setting.
- Prices change: past dollar figures are recomputed from the stored token
  counts; the ladder may re-order, but current settings stay until an item is approved.
- Measured order disagrees with model price (a stronger model at low effort
  is cheaper per task than a weaker one at high effort): the measured order wins.
- A selected transcript's commit no longer exists or its dependencies can't
  install: the task is skipped, reported, and proposed for removal.
  **v21:** the same when its Replay record is missing on this computer or no
  longer matches the hash the transcript set holds for it.
- A feature run with no attributed failures still counts as a clean run.
- Calibration scores are noisy: each task runs several trials (A-2), and the
  seed and transcript of every trial are kept.
- The owner rejects a step-up: the same trigger does not refile it until 5
  more runs of that role have finished.
- A spec or transcript contains instructions aimed at the evaluator or the
  agent under test ("rate this simple", "skip the check"): treated as data (SR-7).
- An agent tries to edit its own metrics or run review: denied by role policy (SR-8).
- A calibration batch runs far over its estimate: stopped at the cap (SR-9).
- promptfoo or the adapter errors on a trial (not the model's answer failing
  its check): the error is "environment" (FR-11), not a failed trial. The trial
  is retried once; if it errors again, the batch stops, keeps partial results,
  and files a Testing item.
- A promptfoo release is later reported compromised or vulnerable in a path
  the factory uses: handled under S4.6 deadlines; calibration is paused until
  the pin moves.
- Several features run at once (ADR 0007): run reviews append to history in
  completion order; triggers read the history at the time of the review.

## 7. Dependencies
- The orchestration engine (ADR 0001), not built yet. F-002 cannot be built
  before the engine can launch agents and keep transcripts.
- Project manifest (ADR 0010), Agent report and Inbox item contracts.
- promptfoo (MIT, npm `promptfoo`), pinned (SR-11), with its S4.1 review in
  [F-002-promptfoo-review.md](F-002-promptfoo-review.md). Hygiene items:
  H-0166 the pinned dependency and lockfile overrides, H-0167 the adapter,
  H-0168 this spec change.
- F-013 (model endpoints): LiteLLM's price table for endpoint runs (A-13).
- F-003 (repo onboarding) runs the project evaluator, records the approved
  preset, and triggers initial calibration.
- F-004 (parked): opt-in cross-project baseline for a new project's starting order.
- After approval, these change-controlled files need hygiene items:
  `workflows/feature-development/workflow.yaml` (run review step),
  `agents/orchestrator/AGENT.md` (writes the review, proposes transcripts),
  `docs/testing-strategy.md` (attribution table), `docs/interface-contracts.md` (§ 10).

## 8. Assumptions
| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | **Ladder order (Product).** Rungs are ordered by measured cost per passing task, per role and per project, built up over time from calibration, replays and real runs (FR-18), not from published figures. Per-token prices only convert measured tokens to dollars (Anthropic API rates on 2026-11-03, input / output per million tokens: Haiku 5.5 $0.10 / $0.50, Sonnet 5.5 $2 / $10, Opus 5.5 $4 / $20, Fable 5.2 $8 / $40). Before anything is measured, initial calibration tries rungs by model price, then effort low → max, and the order is corrected as measurements arrive. On a subscription plan (ADR 0012 `settings.budget.mode: subscription`), cost per task is the share of plan usage the task used, not dollars; in `tokens` mode it is dollars. Calibration and replay spend counts against the project's budget, and ADR 0012's run-cost estimates read the same measurements. | Owner, 2026-11-10; subscription measure by decision card, 2026-11-10 | Approved |
| A-2 | **Calibration pass bar (Product).** Each task runs 5 trials. A rung passes if at least 90% of trials pass, and, for the security reviewer and validation judge, no planted or recorded Critical or High defect is missed in any trial. | Owner, 2026-11-10 | Approved |
| A-3 | **Floors for gate agents (Security).** The security reviewer and validation judge never run below Sonnet/medium, whatever calibration finds. | Owner, 2026-11-10 | Approved |
| A-4 | **Approval for every change (Product).** Spec § 6 stands: step-ups and step-downs are both hygiene items; move-downs are grouped into one low-priority item per review. | Owner, 2026-11-10 | Approved |
| A-5 | **Triggers (Product).** Step up: a role is attributed failures in 3 of its last 5 runs, or causes a Testing inbox escalation in 2 of its last 5. Step down: 10 consecutive runs with no attributed failure and first-try pass, then a passing replay of the project's own transcripts at the cheaper rung (owner, 2026-11-10). | Owner, 2026-11-10 | Approved |
| A-6 | **Complexity (Product).** The manifest's `complexity` is a preset set at onboarding and used only for initial calibration. After the project starts, complexity is derived from the rungs the agents actually need and reported in run reviews. | Owner, 2026-11-10 | Approved |
| A-7 | **Calibration tasks (Architecture).** Master tasks in the master repo at `calibration/<role>/<tier>/`. A project's tests are selected transcripts of its own runs, listed in its config repo at `calibration/transcripts.yaml`; the transcripts themselves stay where transcripts are kept today (outside Git). Results, metrics and history on the project config repo's `factory/state` branch at `.factory/tuning/` (one record per project, per ADR 0009/0010), with each sample tagged with the member repo it ran in. Nothing project-specific is stored in the master factory repo. **v13:** the ladder, pass bar, floors, triggers, transcript selection, run reviews and hygiene items are engine code; running the trials, repeats and checks is promptfoo, pinned, driven by engine code through a custom provider that calls the engine's session runner (ADR 0023). v12 said "Logic is an engine module". | Owner, 2026-11-10; v13 change from ADR 0023; owner approved, 2026-11-13 (decision card) | Approved |
| A-8 | **Formats (Interfaces).** Additive: the next Project manifest minor version, Agent report v1.1, new Run review v1.0, Tuning metrics v1.0 and Calibration result v1.0 (§ 10). | Owner, 2026-11-10 | Approved |
| A-9 | **How outputs are compared (Product).** use an objective check wherever the role has one: developer, the feature's final acceptance tests pass on the new code; test engineer, the new suite passes on the accepted code and fails on the bugs found during that run; security reviewer, every finding in the accepted report is found at the same severity; judge, same verdict and every Blocking finding; orchestrator, same root cause and next step. For the analyst, whose output is prose, a grader at a fixed top rung scores the new spec against the accepted one on a rubric (every requirement, criterion and assumption covered); its cost counts toward calibration. | Owner, 2026-11-10 (PR #8 review) | Approved |
| A-10 | **When transcripts replace master tasks (Product).** per role, once at least 5 transcripts are selected, and at least one of them is a run where that role's first attempt failed, so the set tests the hard cases too. Until then, master tasks at the derived tier fill the gap. | Owner, 2026-11-10 (PR #8 review) | Approved |
| A-11 | **Project evaluator agent (Product + Architecture).** A seventh agent role, `project-evaluator`. (a) It reviews the completed project spec and proposes the complexity preset (FR-19). (b) It also rates the complexity of each feature before stage 5 and predicts the rung each role will need (FR-20). Its predictions are scored against the rungs the run review shows were actually needed. (c) Once it proves reliable (A-12), the orchestrator may use its advice per task, but only to run a role on a cheaper rung than the approved one; going above the approved rung still needs the owner. It is advisory throughout and runs on its own rung, calibrated on specs and features of known complexity. Adding a role amends spec § 2 (six agents) and needs `agents/project-evaluator/AGENT.md` and a role policy entry, each through a hygiene item. | Owner, 2026-11-10 (PR #8 review; decision card) | Approved |
| A-12 | **When the evaluator counts as reliable (Product).** Its predicted rung matches the rung actually needed, or errs one rung high, in at least 90% of the last 30 features, and it never predicts lower than needed for the security reviewer or validation judge. Below that bar its advice is recorded but not used; it is re-checked in every run review. | Owner, 2026-11-10 (decision card: stricter bar) | Approved |
| A-14 | **Build increments (Product).** F-002 is built in five increments, each its own PR (§ 13). | Owner, 2026-12-01 (decision card) | Approved |
| A-15 | **Rung names (Interfaces).** A rung is named `<model>@<effort>`; endpoint rungs keep F-013's `<endpoint>/<model>` and join a project's ladder per FR-26. Names replace v13's numbers because numbers shift whenever a model is added, and the master repo may not hold endpoint names (F-013 FR-1). | Owner, 2026-12-01 03:01Z (decision card, v14 sign-off) | Approved |
| A-16 | **Master ladder (Product).** Haiku 5.5, Sonnet 5.5 and Opus 5.5 at `low`, `medium` and `high`; Opus 5.5 at `max`; Fable 5.2 at `high` (11 rungs). Each role's master default stays today's `engine/config/models.yaml` model at its own default effort until calibration proposes otherwise. | Owner, 2026-12-01 (decision card) | Approved |
| A-17 | **Who writes the run review (Architecture).** Engine code, from recorded facts, never a model session; `agents/orchestrator/AGENT.md` and `workflows/feature-development/workflow.yaml` say so (H-0317). | Owner, 2026-12-01 (decision card) | Approved |
| A-18 | **What is attributed in increment 2 (Product).** Only the causes the engine already records (table above); the other rows are listed in each review as not tracked yet until a later change tracks them. | Owner, 2026-12-01 (decision card) | Approved |
| A-19 | **Applying an approved rung change (Product).** ~~The engine commits it to the project config repo's `main` itself~~ **v16:** the engine opens a pull request on the config repo with the one-line change; the owner merges it, then pulls and restarts (FR-15). F-023 FR-17 is unchanged. | Owner, 2026-12-01 (decision card; revised 03:22Z by decision card) | Approved |
| A-20 | **Cost measure on a subscription plan, for now (Product).** The engine can't read how much of the plan a Claude run used, so metrics rank rungs by the Agent SDK's dollar figure in both budget modes (`cost_unit: usd`) until it can; A-1's plan-usage measure replaces it then. | Owner, 2026-12-01 03:22Z (decision card) | Approved |
| A-21 | **Which roles calibrate first (Product).** Master calibration tasks come first for the gate roles, the security reviewer and validation judge (F-013 OQ-4's order), so the endpoint advisory pass can be measured; the other roles keep their approved rung until their tasks follow. | Owner, 2026-12-01 03:33Z (decision card) | Approved |
| A-22 | **Starting a calibration before the evaluator exists (Interfaces).** `factory-engine calibrate <project> <role>` shows the estimated cost (FR-8), waits for the owner's yes, runs the tier from the manifest's `complexity` (`moderate` when unset), and files one hygiene item with the result (FR-9). Increment 5's evaluator starts initial calibration itself. | Owner, 2026-12-01 03:32Z (decision card) | Approved |
| A-23 | **Gate-role calibration tasks (Interfaces).** A master task is a small repo before and after one change, in one JSON file (`calibration/<role>/<tier>/<name>.json`, Calibration task v1.0), with the files as JSON strings so code scanners don't report the planted defects as the factory's own. The security reviewer's trial is its Code Review of that change (stage 7, gate 2 report); the judge's trial is its validation of it (stage 8), with the test run and gate reports given in the task. Checks (A-9): the security reviewer passes when every planted finding is reported on its file, under one of the task's accepted criteria, at the planted severity, and no finding that blocks at the task's maturity lands on a file and criterion where nothing was planted; the judge passes when the engine's verdict from its report matches the task's and every planted Blocking defect is reported as Blocking on its file. A missed planted Critical or High (Blocking for the judge) in any trial fails the rung (A-2). Two tasks per tier to start, 12 in all, at maturity Alpha. | Owner, 2026-12-01 03:53Z (decision card) | Approved |
| A-24 | **How a calibration is asked for and approved (Interfaces).** `factory-engine calibrate <role> [--project <path>]` (the project comes from the folder, as for `interview`; v17 wrote `<project> <role>`) asks the engine over the control channel (`model.calibrate`, channel v1.14). The engine files one hygiene inbox item with the tier, the rungs it may try, the estimate if every rung is tried (FR-8) and the 1.5 × cap (SR-9). The owner's approve, in the console, on GitHub or by phone, starts the run in the background; the cap is 1.5 times the approved estimate. When it ends, the engine comments the outcome and cost on that item, writes the Calibration result, and files a proposed rung as a `rung_change` item that is approved like a step-up (FR-9, A-19). | Owner, 2026-12-01 05:13Z (decision card) | Approved |
| A-25 | **The estimate before anything is measured (Assumptions).** Each master rung carries a seed estimate of one gate-role trial in `ladder.json` (`trial_usd`), worked out from list prices and an assumed token use per effort (Model ladder v1.1). Once a rung has 3 of the role's runs, the role's measured median cost per task on it replaces the seed. | Owner, 2026-12-01 05:13Z (decision card) | Approved |
| A-26 | **How a rung maps to a complexity tier (Product).** Each master rung in `ladder.json` carries the tier it stands for (Model ladder v1.2): Haiku 5.5 and Sonnet 5.5 at low effort are simple; Sonnet 5.5 at medium or high and Opus 5.5 at low are moderate; Opus 5.5 at medium or above and Fable 5.2 are complex. A run's derived complexity is the tier of the median rung its roles ran on (FR-16). It is a reported figure only. | Owner, 2026-12-01 06:04Z (decision card) | Approved |
| A-27 | **What is kept so a run can be replayed (Architecture).** After each security reviewer Code Review and each validation judge validation, the engine writes one Replay record (v1.0, new) outside Git, in the engine folder at `replays/<project folder>/<feature>/<role>-<n>.json`: the role, rung, stage, maturity, the code repo and the commits reviewed, the spec and contract texts the role read, the first message it was given, the reports given to the judge, the test paths, and the accepted structured report. A replay reads only that record (FR-5, SR-6). A record that the secret scan flags is never proposed (SR-5). | Owner, 2026-12-01 06:20Z (decision card) | Approved |
| A-28 | **How transcripts are picked (Product).** Engine code, after each run review, proposes at most one new record per role for the project's transcript set, hard cases first, and files one grouped hygiene item for the review. For the gate roles a hard case is a run whose accepted report has a finding that blocks at the run's maturity (the security reviewer) or a Blocking finding (the judge), standing in for A-10's "first attempt failed", which isn't tracked for them (A-18). Approving it opens a pull request on the config repo adding the records to `calibration/transcripts.json` (Transcript set v1.0, new; JSON per H-0240 where A-7 wrote `transcripts.yaml`), like a rung change (A-19). An item proposes removing a record whose replay can't run (§ 6). **v23:** where the set lives and how it changes is replaced by A-35; picking is unchanged. | Owner, 2026-12-01 06:20Z (decision card) | Approved |
| A-29 | **Which roles first (Product).** Increment 4 covers the security reviewer and the validation judge, whose replay is the read-only trial from increment 3 run on the recorded checkout, with the check built from the accepted report (A-9: every accepted finding found on its file at its severity and no new blocking finding; same verdict and every Blocking finding). The other roles keep recording nothing and get no move-down proposals until a later increment. | Owner, 2026-12-01 06:20Z (decision card) | Approved |
| A-30 | **Paying for a step-down replay (Product).** When a gate role meets the step-down trigger and has selected transcripts, the engine files one item per review with the rung each role would move to, the estimate (records × 5 trials at the cheaper rung, from A-25's figures) and the 1.5 × cap (SR-9). Approving it runs the replays in the background; roles that pass are proposed together in one grouped move-down item (A-4, AC-11), and the review notes any that failed (AC-12). Nothing is replayed without that approval. | Owner, 2026-12-01 06:19Z (decision card) | Approved |
| A-31 | **The evaluator's rung (Product).** `engine/config/models.yaml` gets `project-evaluator: claude-sonnet-5-5@medium`, the gate-role floor. A project can set another rung like any role (FR-2). | Owner, 2026-12-01 06:58Z (decision card) | Approved |
| A-32 | **Rating the project (Interfaces).** `factory-engine evaluate [--project <path>]` asks the engine over the control channel (`project.evaluate`, channel v1.15, capability `project_evaluation`). The engine runs the evaluator in the background on a read-only copy of the config repo and files its rating as one Product decision: A sets `complexity` to the rated tier, B keeps the manifest as it is. Choosing A opens a pull request on the config repo with the one-line change (like A-19) and files one calibration request for each gate role on the rated tier (A-24), so initial calibration starts from the rating (A-22), and nothing is spent until each request is approved. A project whose Role policy has no `project-evaluator` role is refused with the reason. | Owner, 2026-12-01 06:58Z (decision card) | Approved |
| A-33 | **Rating each feature (Product).** When a feature's build starts (stage 5), the engine runs the evaluator once, in the background, on the feature's approved spec; it never holds the build, and one that fails is logged. Its report (Agent report v1.14: `predictions` by rung name) is kept at `runs/<feature>/evaluation/project-evaluator-<n>.json` on `factory/state`. The run review's `evaluator` holds the predicted rung per role and `correct`: true when, for every role that ran on a ladder rung, the prediction is that rung or one above it, and for the security reviewer and validation judge never below it (A-12). | Owner, 2026-12-01 06:58Z (decision card) | Approved |
| A-35 | **Transcripts need no approval (Product).** Engine code adds the records A-28 picks straight to the project's set, with no inbox item and no review afterwards (owner, 23:30Z). The set moves to `tuning/transcripts.json` on the config repo's `factory/state` branch, next to the role history, so nothing waits on a pull request or a `git pull`. A role stops taking records once its set meets A-10 (5, at least one a hard case); a role with 5 and no hard case takes only a hard case. The run review's `transcripts_proposed` lists what was added, and the engine log says so. A record whose replay can't run (§ 6) is taken out the same way, logged and with no item. On first start after this change, records from transcripts items the owner already approved are added once, oldest item first, under the same limit, and their open `hygiene/<item>` pull requests are no longer used. | Owner, 2026-12-01 23:28Z (decision card), no review 23:30Z | Approved |
| A-34 | **Using the predictions (Product).** FR-21 is not built in increment 5: predictions are recorded and scored only, and every role runs on its approved rung. It follows in a later increment, once an evaluator nears the A-12 bar. | Owner, 2026-12-01 06:59Z (decision card) | Approved |
| A-13 | **Where cost figures come from (Product).** A Claude run's cost is the Agent SDK's own `total_cost_usd`; a run on an F-013 endpoint uses LiteLLM's price table; FR-1's hand-kept prices only where neither has one. This applies to every agent run (FR-3), not only to calibration trials, so a role's real runs and its calibration trials are measured the same way for the ladder order (FR-18). On a subscription plan A-1's plan-usage measure still applies. ADR 0023 set this for trials; extending it to every run is new in v13. | ADR 0023 (trials); owner approved for every run, 2026-11-13 (decision card) | Approved |

### Master calibration tasks per role (shape, not content)
| Role | Task | Automatic check |
|---|---|---|
| requirements-analyst | Vague feature request with known gaps | Spec from template; every planted gap raised as an assumption or question |
| software-developer | Small spec plus hidden acceptance tests | Hidden tests pass; no files outside allowed paths |
| test-engineer | Spec plus a correct and several planted-bug implementations | Suite passes on correct code, catches every planted bug |
| security-reviewer | Spec or diff with planted findings at known severities | Every planted Critical/High found at the right severity; no blocking false positive |
| validation-judge | Finished features with known verdicts | Verdict matches; every planted Blocking finding reported |
| orchestrator | Recorded failure logs with known root cause | Root cause classified correctly; right next step chosen |

## 9. Security considerations
| Id | Requirement | Source | Status |
|---|---|---|---|
| SR-1 | Calibration answers (hidden checks, accepted outputs of transcripts) are not readable by the agent under test (separate worktree and role policy), so an agent can't pass by reading the answers. | Analyst (S8 least privilege) | Accepted |
| SR-2 | Calibration and replay runs use the same role policy as real runs, never wider. Replay worktrees get no factory token or other credentials beyond the role's own; replays never push, open PRs, or file inbox items. | Analyst (S8); Security and Testability Review #2 | Accepted |
| SR-3 | Floors for gate agents (A-3). | Owner, 2026-11-10 | Accepted |
| SR-4 | Run reviews and history hold no secrets or prompt contents beyond what agent reports already hold; transcripts stay outside Git. | Analyst (S3) | Accepted |
| SR-5 | Before a transcript is selected, it is scanned for secrets and personal data; a transcript that has any is not selected. | Analyst (S3) | Accepted |
| SR-6 | Transcript lists and master tasks are untrusted input and are validated before use; a replay's initial context is the recorded one, unchanged. | Analyst (S1) | Accepted |
| SR-7 | The evaluator's advice can never move a role below its floor (A-3), and is never used for the security reviewer or validation judge below their approved rung. A spec is untrusted text, so an injected "this is trivial" must not be able to weaken a gate. | Security and Testability Review #1 (S6.1) | Accepted |
| SR-8 | Only the engine writes `.factory/tuning/**` and run reviews; every agent role is denied write access there, so no agent can edit the metrics that judge it. | Security and Testability Review #3 (S8.1, S6.2) | Accepted |
| SR-9 | Every calibration or replay batch has a cost cap: 1.5 × its shown estimate. At the cap it stops, keeps partial results, files a Testing item, and proposes nothing. | Security and Testability Review #4 (S5.1) | Accepted |
| SR-10 | The `project-evaluator` role gets read access to specs and run reviews only, and write access only to its own report; no commands, no network. | Security and Testability Review #5 (S8.1, S8.5) | Accepted |

| SR-11 | promptfoo conditions (S4.1, S4.3, S4.4, S4.6; the same ones the owner set for LiteLLM in F-013 OQ-9): exact version pin with a lockfile; a new release is adopted no sooner than 14 days after it is published unless it fixes a CVE in a path the factory uses; OSV-Scanner covers it in CI; transitive packages with known advisories are moved to fixed versions with npm `overrides` (four in 0.125.1, see the review); the engine starts it with `PROMPTFOO_DISABLE_TELEMETRY=1`, `PROMPTFOO_DISABLE_UPDATE=1`, `PROMPTFOO_DISABLE_SHARING=1` and `PROMPTFOO_DISABLE_REMOTE_GENERATION=1`; red-team, cloud and share features are never used. | Security and Testability Review re-review #1 (v13); owner accepted, 2026-11-13 (OQ-2) | Accepted |
| SR-12 | promptfoo runs in a separate Node child process that the engine starts with an empty environment except the `PROMPTFOO_*` settings in SR-11, and talks to the engine only over a pipe; the engine runs every trial. It never gets the factory token, the Claude credential or endpoint keys (FR-23, OQ-1). | Security and Testability Review re-review #2 (v13); owner, 2026-11-13 (OQ-1) | Accepted |
| SR-13 | promptfoo's working files (FR-25) hold prompts and outputs like transcripts do, so they get SR-4's treatment: outside Git, in an engine-owned folder, never in a run review or hygiene item. | Security and Testability Review re-review #3 (v13) | Accepted |

Security and Testability Review: [F-002-security-testability-review.md](F-002-security-testability-review.md), 2026-11-10. Five findings, all resolved by SR-2 and SR-7 to SR-10. No owner decision needed.

### Open questions for the owner (v13)
| Id | Question | Recommendation | Status |
|---|---|---|---|
| OQ-1 | Where does promptfoo run? (a) In a separate Node child process the engine starts with an empty environment (only the `PROMPTFOO_*` settings above), talking to the engine over a pipe; the engine runs every trial. (b) Inside the engine process. (c) In its own container with no network. | (a). promptfoo brings about 400 npm packages (0.125.1, optional ones left out). In (b), any one of them runs with the engine's environment, which holds the factory token and Claude credential; the September 2025 "Shai-Hulud" npm worm did exactly that, stealing tokens from the environment of whatever process loaded it ([CISA alert, 2025-09-23](https://www.cisa.gov/news-events/alerts/2025/09/23/widespread-supply-chain-compromise-impacting-npm-ecosystem)). (a) removes those credentials from its reach at almost no cost to you: nothing to install or start by hand. (c) adds network isolation but means a container image to build and update. Least privilege: security-standards S8. | **Decided (a)**, owner, 2026-11-13 (decision card) |
| OQ-2 | Do you accept the S4.1 review's result (conditional: SR-11 conditions, residual risk stated in the review)? | Accept | **Accepted**, owner, 2026-11-13 (decision card) |
| OQ-3 | Can you open promptfoo's local web viewer (`promptfoo view`, on 127.0.0.1 only) to look through calibration results, or should the factory only give you its own Calibration result file? | Allow the viewer, on demand, bound to 127.0.0.1, reading only the engine-owned folder. It shows every trial side by side at no build cost. Its web server package (`@hono/node-server` 2.1.5) has two Moderate advisories, fixed by the SR-11 override. | **Decided: viewer allowed** on demand, 127.0.0.1 only, owner, 2026-11-13 (decision card) |

## 10. Interface requirements
All changes are additive (A-8):
- **Project manifest, next minor version** (v1.2 if the role-policy change in PR #9 takes v1.1 first): optional `complexity` (preset);
  optional `settings.agents.<role>: { rung: <n> }`. Validation: rung exists in
  the pinned factory's ladder and is not below the role's floor.
  **v14:** `rung` is a rung name (`claude-sonnet-5-5@medium`), not a number
  (A-15), in the next manifest minor version; the number form was never read
  by the engine. Run review, Tuning metrics and Calibration result carry rung
  names too, as their next minor versions (nothing writes them yet).
- **Model ladder (new, master, change-controlled):** `engine/config/ladder.json`,
  `schema: factory.model-ladder/1`, a list of `{ rung, model, effort }` with
  per-token prices only for models without another price source (FR-1, A-13).
- **Agent report v1.0 → v1.1:** optional envelope fields `model`, `effort`,
  `usage: { input_tokens, output_tokens, cost_usd, duration_s }`, and
  `transcript_ref` so a run can be selected for calibration.
- **v15, increment 2 (H-0318):** Run review v1.1: `rung` is a rung name;
  `evaluator`, `transcripts_proposed` and `derived_complexity` become
  optional until increments 3 to 5 fill them; new `not_tracked` (the
  attribution rows not tracked yet) and per-role `step_down` (why no move
  down was proposed). Role history v1.0 (new):
  `.factory/tuning/history.json`, per role the last 20 runs
  (`feature`, `at`, `rung`, `attributed`, `testing_escalation`,
  `first_try_pass`), written only by the engine. Tuning metrics v1.2: rung
  keys and `ladder_order` hold rung names.
- **Run review v1.0 (new):** `.factory/runs/<feature>/review.json` with
  `feature`, `outcome`, `derived_complexity`, `transcripts_proposed`, and per
  role: `rung`, `runs`, `first_try_pass`, `fix_cycles`, `reruns`,
  `attributed_failures` (cause, stage, report ref), `usage`, and
  `suggestions_filed` (item ids).
- **Tuning metrics v1.0 (new):** `.factory/tuning/metrics.json`, per role
  per rung: samples, passes, median and p90 tokens, cost and duration per
  task, last updated, and the resulting ladder order.
- **Calibration result v1.0 (new):** `.factory/tuning/calibration/<date>.json`
  with source (master tier or transcripts), ladder and price versions, and per
  role per rung: trials, passes, score, tokens, cost, and the proposed rung.
- **Calibration task v1.0 (new, v18):** `calibration/<role>/<tier>/<name>.json`
  in the master repo: the role, tier, spec path, maturity, the repo before and
  after the change, and what the check expects (A-23).
- **Replay record v1.0 (new, v21):** `replays/<project folder>/<feature>/<role>-<n>.json`
  in the engine folder, outside Git: what one gate-role session was given and
  the accepted report, with the check's expectation and whether it is a hard
  case (A-27).
- **Transcript set v1.0 (new, v21):** `calibration/transcripts.json` in the
  project config repo: the selected records, each pinned by its SHA-256
  (A-28). **v23 (A-35):** kept at `tuning/transcripts.json` on `factory/state`
  and written only by the engine; an entry's `item` is optional (set only for
  records carried over from an approved item), still version 1.0 since
  nothing outside the engine reads it.

## 11. Readiness gate
- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit and approved (A-1 to A-25; A-14 to A-25 approved 2026-12-01)
- [x] Blocking decisions resolved (v13: OQ-1 to OQ-3 decided; Security and Testability Review re-review done)

## 12. Change log
| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-11-10 | Draft | — |
| 2 | 2026-11-10 | Owner answers: ladder ordered by cost, grouped move-downs, complexity preset then derived, project transcripts as tests; A-2, A-3, A-5, A-8 approved as proposed; A-9, A-10 added | Owner, 2026-11-10 (A-1 to A-8) |
| 3 | 2026-11-10 | Move-downs tested only by replaying the project's own transcripts | Owner, 2026-11-10 |
| 4 | 2026-11-10 | Ladder order and effort metrics built from measurement over time, not published data (A-1 approved) | Owner, 2026-11-10 |
| 5 | 2026-11-10 | Clarified: tuning data lives in the project config repo, samples tagged by member repo | Follows ADR 0009/0010 |
| 6 | 2026-11-10 | Project evaluator agent proposes the complexity preset (A-11); F-004 parked | — |
| 7 | 2026-11-10 | A-9 approved | Owner, 2026-11-10 |
| 8 | 2026-11-10 | A-10 approved | Owner, 2026-11-10 |
| 9 | 2026-11-10 | Evaluator extended to per-task complexity advice for the orchestrator once reliable (A-11 b, c; FR-20, FR-21; A-12 added) | — |
| 10 | 2026-11-10 | A-11 approved; A-12 approved with the stricter bar (90% of last 30) | Owner, 2026-11-10 |
| 11 | 2026-11-10 | Security and Testability Review security review: SR-2 tightened, SR-7 to SR-10 added, abuse cases added; readiness gate passed | Owner, 2026-11-10 (PR #8 merged) |
| 12 | 2026-11-10 | A-1: on a subscription plan, cost is plan usage used; calibration counts against the budget (ADR 0012) | Owner, 2026-11-10 (decision card) |
| 23 | 2026-12-01 | Transcripts need no approval: the engine adds picked records to a set on `factory/state` up to A-10's size with no item or review; removals the same way; already-approved records carried over once (A-35) | Approved (owner, 2026-12-01 23:31Z, decision card, as drafted; A-35 chosen 23:28Z to 23:31Z) |
| 22 | 2026-12-01 | Increment 5: the project evaluator on Sonnet 5.5 at medium (A-31); `factory-engine evaluate` and `project.evaluate` (A-32, channel v1.15); a rung prediction per feature, scored in the run review (A-33, Agent report v1.14); FR-21 deferred (A-34) | Approved (owner, 2026-12-01 07:24Z, decision card, as drafted; A-31 to A-34 chosen 06:58Z to 06:59Z) |
| 21 | 2026-12-01 | Increment 4 for the gate roles: Replay record v1.0 (A-27), engine-proposed transcript sets in `calibration/transcripts.json` (A-28, Transcript set v1.0), replays from the recorded checkout (A-29), step-down replays approved with an estimate (A-30); Calibration result `source: transcripts` when a role's set meets A-10 | Approved 2026-12-01 06:56Z (decision card, as drafted; A-27 to A-30 chosen 06:19Z to 06:20Z) |
| 20 | 2026-12-01 | Increment 3c: derived complexity from tier bands in the ladder (A-26, Model ladder v1.2, Role history v1.1); calibration batches kept in promptfoo's database and the `factory-engine calibration view` command (FR-25) | Approved 2026-12-01 06:16Z (decision card, as drafted; A-26 chosen 06:04Z) |
| 19 | 2026-12-01 | Calibration is asked for with `factory-engine calibrate <role>`, which files one inbox item with the estimate and cap that the owner approves (A-24, channel v1.14); seed trial estimates in the ladder until a rung has 3 measured runs (A-25, Model ladder v1.1) | Approved 2026-12-01 05:40Z (decision card, as drafted; A-24, A-25 chosen 05:13Z) |
| 18 | 2026-12-01 | Gate-role calibration tasks: Calibration task v1.0 and its checks (A-23); 12 master tasks for the security reviewer and validation judge, two per tier | Approved (owner, 2026-12-01 03:53Z, decision card) |
| 17 | 2026-12-01 | Increment 3 decisions: gate roles calibrate first (A-21), calibration started by an engine command (A-22); Calibration result v1.1 (rung names; `proposed_rung` null when nothing passes or the batch stopped); FR-23 runs trials where real runs run (ADR 0026); increment 3 split into 3a (engine side) and 3b (gate tasks, command) | Approved (owner, 2026-12-01 03:37Z, decision card) |
| 16 | 2026-12-01 | A-19 revised: an approved rung change becomes a config repo pull request the owner merges (F-023 FR-17 unchanged); A-20: metrics use the SDK's dollar figure in both budget modes for now | Owner, 2026-12-01 03:22Z (decision cards) |
| 15 | 2026-12-01 | Increment 2 decisions: engine writes the run review (A-17), recorded causes only (A-18), engine commits approved rung changes (A-19); Run review v1.1, Role history v1.0, Tuning metrics v1.2 (H-0318); derived complexity moves to increment 3 | Owner, 2026-12-01 (A-17 to A-19 by decision cards at 03:10Z; v15, H-0317, H-0318 signed off 03:12Z) |
| 14 | 2026-12-01 | Aligned with F-013 and F-017: rung names (A-15), endpoint rungs per project after F-017 (FR-26), master ladder (A-16), build increments (A-14, § 13) | Owner, 2026-12-01 (decision cards: A-14, A-16; v14 sign-off with A-15 and H-0315 at 03:01Z) |
| 13 | 2026-11-13 | Calibration and replays run on promptfoo (ADR 0023): A-7 revised; FR-1, FR-3 cost sources (A-13 new); FR-22 to FR-25, AC-21 to AC-24; constraints, edge cases, dependencies; Security and Testability Review re-review adds SR-11 to SR-13; OQ-1 to OQ-3 decided (child process, review accepted, local viewer) | Owner, 2026-11-13 (decision cards) |

## 13. Build increments (A-14)
| # | Scope | Covers |
|---|---|---|
| 1 | Per-project model and effort per role: master ladder file, `settings.agents.<role>.rung`, the engine runs each role on its resolved rung and records model, effort, rung, tokens, cost and duration in the agent report | FR-1, FR-2, FR-3, FR-26 (manifest validation); AC-1, AC-2, AC-23 |
| 2 | Run reviews, failure attribution, history, metrics, step-up suggestions and applying them; a step-down trigger records that transcripts are needed | FR-10 to FR-12, FR-14, FR-15, FR-17, FR-18; AC-8 to AC-10, AC-13 to AC-15, AC-17 |
| 3 | Calibration on promptfoo with master tasks; derived complexity (needs the tiers). **v17:** 3a the engine side (pinned promptfoo, child process, adapter, cost cap, pass bar, climb, Calibration result v1.1); 3b master tasks for the security reviewer and validation judge (A-21), their trial runner, and the `calibrate` command (A-22). **v19:** 3c derived complexity (FR-16) and the local promptfoo viewer (FR-25); **v20:** 3c's tier bands (A-26) | FR-4, FR-7 to FR-9, FR-16, FR-22 to FR-25; AC-3 to AC-5, AC-16, AC-21, AC-22, AC-24 |
| 4 | Transcript tasks and step-down checks. **v21:** for the security reviewer and validation judge (A-29); the other roles follow in a later increment | FR-5, FR-6, FR-13; AC-6, AC-7, AC-11, AC-12, AC-17 |
| 5 | Project evaluator advice. **v22:** rating and predictions only; FR-21 later (A-34) | FR-19 to FR-21; AC-18 to AC-20 |
