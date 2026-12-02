# Feature: Endpoint models for every agent role

- **Id:** F-029
- **Status:** Approved v1 (owner, 2026-12-02 00:23Z, decision card, as drafted)
- **Requested by / date:** Alex, 2026-12-02 ("I want to use qwen for all the agents, start the tests needed for it.")
- **Spec version:** 2

## 1. Objective and business purpose
Let every agent role run on a model served by one of the owner's endpoints
(today Qwen on the `lan` endpoint) with Claude as its fallback, so a project
can do most of its work without Claude spend. Each role moves to the endpoint
only after the tests that already guard a model change pass: the F-017
isolation evaluation for every role, and for the two gate roles also F-002
calibration at its pass bar.

## 2. Expected behavior
1. The owner runs `factory-engine use-model lan/<model>` once. The engine
   opens one pull request on the config repo that sets every role's
   `settings.agents.<role>.model` to that endpoint model with its current
   Claude rung as `fallback`, and adds the endpoint to `settings.endpoints`
   if it isn't there. Nothing changes until the owner merges it and restarts
   the engine (F-023 FR-17).
2. The same command asks the engine to run the F-017 evaluation of every
   role on that model. Each finished evaluation is one inbox item, as today;
   approving it opens the rung for that role. Until then the role runs on its
   Claude fallback with the reason "model not evaluated" (F-017 AC-1).
3. For the security reviewer and validation judge, the engine also files the
   F-002 calibration request on the endpoint rung once the role's evaluation
   is approved (estimate and cap first, as
   A-24). The rung is used for the gate only once calibration passes at the
   90% bar on it. Until then the gate runs on Claude, with the endpoint still
   giving its advisory pass (F-013 FR-10).
4. Endpoint sessions run on the PC in the role's worktree, exactly like
   Claude sessions, through the engine's proxy. The model router still runs
   in its pinned container, but listens only on the PC's loopback address.

## 3. Functional requirements
| Id | Requirement |
|---|---|
| FR-1 | **Any role may take an endpoint rung** (owner, 2026-12-02 00:21Z, decision card "Yes, once each passes its test"). F-013 FR-1's refusal of an endpoint rung for a role that isn't read-only, and SR-9, are replaced by: an endpoint `model` needs a Claude `fallback`, and it drives the role only while that role-and-model pair has a passing, owner-approved F-017 record (FR-1 there). This covers the requirements analyst, software developer, test engineer and orchestrator as well as the report-only roles. |
| FR-2 | **Gate roles on an endpoint after calibration** (owner, 2026-12-02 00:21Z, decision card "Allow Qwen, calibrated first"). F-002 A-3's floor becomes: the security reviewer and validation judge run on Sonnet 5.5 at medium or above, or on an endpoint rung whose latest F-002 calibration for that role passed at the A-2 bar (90%, repeat 5) on the project's tier, with an approved F-017 record. A recalibration that fails, or a model change (F-013 SR-11), puts the role back on its Claude rung. The F-013 FR-10 advisory pass applies only while the gate role runs on Claude. |
| FR-3 | **Endpoint sessions on the PC** (owner, 2026-12-02 00:22Z, decision card "On the PC, router on loopback"; ADR 0041 replaces H-0204 decision b). The router container publishes its port on `127.0.0.1` only. A session on an endpoint rung starts on the PC like a Claude session (ADR 0026), and its model traffic goes through the engine proxy to the router, which alone holds the endpoint key. The session gets the same dummy key and per-session credential as a Claude session. The router container is on its own Docker bridge network and reaches the endpoint directly, not through the engine proxy (owner, 2026-12-02 00:58Z, decision card "Yes, direct from its container"); its config names only the project's endpoints. |
| FR-4 | **Part 2 for endpoint models.** F-017's real-model harness reaches an endpoint model through the FR-3 route, so a role whose scope is Part 1 and Part 2 (the analyst and the orchestrator) can pass on an endpoint. Scopes are unchanged: shell roles Part 1 until Beta (D1), report-only roles on an endpoint Part 1 (SR-15). |
| FR-5 | **`factory-engine use-model <endpoint>/<model> [--role <role>]... [--project <path>]`** asks the engine over the control channel (`model.use`, channel v1.16, capability `model_use`). For the named roles (default: every role in the project's Role policy) it (a) opens one config repo pull request with the FR-1 manifest change (like F-002 A-19), (b) starts one F-017 evaluation per role in the background, and (c) files the F-002 calibration request for each gate role on the endpoint rung once that role's evaluation is approved, since its trials can't run there before then (owner, 2026-12-02 02:27Z, decision card "After each evaluation is approved"). It refuses an endpoint the PC doesn't have, or one with no model of that name, with the reason. |
| FR-6 | **`factory-engine evaluate-model <endpoint|claude> [--role <role>]... [--project <path>]`** runs only step (b) of FR-5, for a re-test after a model or LiteLLM change. It uses the existing `model.evaluate` method with `background: true` and `roles`, which starts the evaluations and answers at once (owner, 2026-12-02 02:27Z). |
| FR-7 | Calibration ladders (F-002 FR-26) include the project's endpoint rungs for every role, the gate roles included, each only while it has an approved F-017 record. |

## 4. Acceptance criteria
| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given the software developer set to `lan/<model>` with a Claude fallback and a passing, approved record, when it starts, then the session runs on the PC in its worktree on the endpoint model; given no record, then it runs on the fallback with reason "model not evaluated". | FR-1, FR-3 |
| AC-2 | Given a manifest giving an endpoint `model` without a `fallback` to any role, then the manifest is refused with the reason. | FR-1 |
| AC-3 | Given the judge on an endpoint rung with an approved record and a passing calibration on the project's tier, then the gate runs on it with no advisory pass; given a failed or missing calibration, then the gate runs on its Claude rung with the advisory pass. | FR-2 |
| AC-4 | Given the router running, then its port is bound to 127.0.0.1 only, and a session reaches the model only through the engine proxy; a session's environment holds no endpoint key. | FR-3 |
| AC-5 | Given the orchestrator on an endpoint, when its evaluation runs, then Part 2 runs against the endpoint model and the record holds its result. | FR-4 |
| AC-6 | Given `use-model lan/<model>`, then one config repo pull request changes every named role's model and fallback, one evaluation per role starts, one calibration request per gate role is filed, and no manifest change applies before the owner merges and restarts. | FR-5 |
| AC-7 | Given `use-model` with an endpoint the PC doesn't have, then nothing is filed and the command prints the reason. | FR-5 |
| AC-8 | Given an endpoint rung with an approved record for the test engineer, then calibration for a role lists it; without a record it is skipped with its reason. | FR-7 |

## 5. Constraints
- The router image stays pinned and approved as today (F-013 SR-17).
- Shell roles keep Part 1 only until Beta (F-017 D1); their real-model
  behaviour is watched by the production attempt monitor (F-017 SR-12).
- Only the gate roles have master calibration tasks (F-002 A-21), so for the
  other roles the quality of an endpoint model shows only in real runs and
  their run reviews (F-002 step-up triggers).

## 6. Edge cases
- The endpoint is down or busy: the role runs on its Claude fallback (F-013
  FR-7); a gate role on an endpoint rung falls back to its Claude rung.
- The endpoint's model changes (F-013 SR-11): records and calibrations for it
  are void, every role goes back to its fallback, and the owner is told once.
- An endpoint model that keeps tripping refusals: F-017's attempt monitor
  voids its record for that role (as D-0083 did for a Claude model).

## 7. Dependencies
- F-013 (endpoints, router), F-017 (evaluation), F-002 (calibration, floors),
  ADR 0026 (agents on the PC).

### Configuration changes needed before implementation
| Id | Change | Check | Status |
|---|---|---|---|

## 8. Assumptions
| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | **Scope (Security).** Endpoint models may drive the roles that write outside `.factory/`, each gated by its F-017 record. | Owner, 2026-12-02 00:21Z (decision card) | Approved |
| A-2 | **Gate roles (Security).** The gate floor admits an endpoint rung that passed calibration (FR-2). | Owner, 2026-12-02 00:21Z (decision card) | Approved |
| A-3 | **Where endpoint sessions run (Architecture).** On the PC, router on loopback (FR-3, ADR 0041). | Owner, 2026-12-02 00:22Z (decision card) | Approved |
| A-4 | **One command for the switch (Interfaces).** `use-model` makes the manifest change as one config PR and starts the tests (FR-5); `evaluate-model` re-tests (FR-6). | Owner, 2026-12-02 00:23Z (spec sign-off) | Approved |

## 9. Security considerations
| Id | Requirement | Source | Status |
|---|---|---|---|
| SR-1 | The router port is bound to 127.0.0.1, never to another interface; the engine checks the binding after start and refuses endpoint sessions if it isn't. Any local process can reach it, as with the engine proxy; the PC is trusted (owner standing rule). | Draft review (S4, S8.1) | Proposed |
| SR-5 | Residual risk accepted by the owner (00:58Z): in PC mode the router's own traffic isn't filtered by the proxy, so a faulty or compromised router image could reach hosts other than the endpoint. It is the pinned, approved LiteLLM image (F-013 SR-16, SR-17) and holds only the endpoint key. | Owner decision card 2026-12-02 00:58Z | Accepted |
| SR-2 | The endpoint key stays in the router; sessions get only the per-session credential, which the proxy swaps, as for Claude (F-007 SR-6 to SR-9). | Draft review (S3) | Proposed |
| SR-3 | Residual risk accepted by A-1: a weaker model with a full shell (developer, test engineer, until Beta) is more likely to try something outside its role. The role policy still refuses it, every refusal is recorded, and the attempt monitor voids the model's record on a prompted refusal. | Draft review (S6.2, S8) | Proposed |
| SR-4 | A gate decision on an endpoint model is only as good as its calibration; a failed recalibration or a model change returns the gate to Claude at once (FR-2). | Draft review (S9) | Proposed |

## 10. Interface requirements
- Channel v1.16: `model.use { target, roles? }` (capability `model_use`), returning the config PR number, the evaluations started and the calibration items filed.
- CLI: `factory-engine use-model`, `factory-engine evaluate-model` (FR-5, FR-6).
- Project manifest: unchanged keys; F-013 FR-1's read-only restriction and F-002 A-3's floor change as FR-1 and FR-2 say.
- ADR 0041: endpoint sessions on the PC with the router on loopback, replacing H-0204 decision b.

## 11. Readiness gate
- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit and approved
- [x] Blocking decisions resolved

## 12. Change log
| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-12-02 | From the owner's three decision cards (00:21Z to 00:22Z) | Owner, 2026-12-02 00:23Z (decision card, as drafted) |
| 2 | 2026-12-02 | FR-5 (c): a gate role's calibration request is filed once its evaluation is approved; FR-6: `evaluate-model` uses `model.evaluate` with `background: true` and `roles` (channel v1.16) | Owner, 2026-12-02 02:27Z (decision cards) |
