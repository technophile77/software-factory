# Feature: The orchestrator decides, the owner reviews afterwards

- **Id:** F-027
- **Status:** Draft, requirements interview in progress (proposal 0035
  and ADR 0038 approved by the owner 2026-11-28 23:43Z)
- **Requested by / date:** Owner, 2026-11-28
- **Spec version:** 1

## 1. Objective and business purpose
Let the factory keep working while the owner is away. The orchestrator makes
non-security decisions itself, and the owner reviews them afterwards in the
console without blocking any work. Security decisions stay the owner's and
still block. An overrule puts the owner's answer in place and redoes the
affected work. The design and the rules it amends are in proposal 0035.

## 2. Expected behavior
When the engine is about to file a decision, its code looks the decision up
in the delegation policy table. If the project's
`settings.delegate_decisions_up_to` covers the repo's maturity level and the
decision is delegable, one read-only orchestrator session chooses an option
and reports its reasons and fact flags as JSON. Code checks the report; if
it passes, the engine applies the choice as it would the owner's, and files
the item as a review. Otherwise the item goes to the owner as today.

The owner sees reviews in the console's Inbox window and as GitHub issues
labelled `factory-review`, and can Agree, Overrule, Ask for more detail, or
leave it for Later. Overrule shows what will be redone, asks for
confirmation, then starts the rework.

## 3. Functional requirements
| Id | Requirement |
|---|---|
| FR-1 | **Policy table.** `engine/src/policy/decision-delegation.json` (schema `decision-delegation/1.0`, with a JSON Schema) lists each decision source by its item kind and effect type, or by category for agent-filed decisions, as `owner` or `delegable`; the fact flags of FR-4 each mapped to `owner` or `ignore`; and the rework rule of FR-9 for each source. The engine reads it at start and refuses to start if it fails its schema. It is a change-controlled file. |
| FR-2 | **Hard floor in code.** Whatever the table says, these go to the owner: every Security-category item except breach restarts (FR-12); credentials and tokens; releases and tags; accepting a risk; `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway` commands (FR-13); MCP server and tool approvals; CI jobs (F-026); maturity promotions; configuration hygiene; spec sign-off; the auto-merge hold. A table row that marks one of these delegable fails the engine's start-up check. |
| FR-3 | **Setting.** Optional manifest setting `settings.delegate_decisions_up_to`: `none` (default) or a maturity level; that level and every lower one delegate. A decision qualifies when its repo's `repos[].maturity` (else the project's `maturity`) is at or below the setting. |
| FR-4 | **The orchestrator decides.** For a qualifying decision, the engine starts one read-only orchestrator session with the item, its sources and the project's earlier decisions. Its report (Agent report, `body.gate: decide`) gives the chosen option id, reasons each citing a source, `agrees_with_recommendation` with a reason when false, and the fact flags: `credentials`, `auth_or_permissions`, `network_access`, `new_dependency`, `personal_data`, `outside_action`, `irreversible`. |
| FR-5 | **Code checks the report.** The decision is applied only when the report passes its schema, the option is one of the item's, and no flag maps to `owner`. Otherwise the item is filed for the owner as it would be without this feature; when a security flag caused it, in the Security category, with the flags shown. |
| FR-6 | **Applied as an answer.** On a passing report the engine applies the choice through the same effect code an owner's answer uses, files the item with status `decided`, `decided_by: orchestrator`, and the label `factory-review`, and never records it as the owner's approval. |
| FR-7 | **The interview stays the owner's (owner, 2026-11-28).** Interview questions, assumptions proposed in the interview, and spec sign-off are never delegated; the interview and readiness checks are unchanged. A delegable Product, Architecture, Interfaces or Assumptions decision filed after sign-off that changes the spec is written into the spec marked "decided by the orchestrator, owner review open". |
| FR-8 | **Console.** The Inbox window shows reviews marked Review, after blocking items: the chosen option, the filer's recommendation and whether the orchestrator agreed, the reasons, what has happened in the feature since, and what an overrule would redo. The title line counts open reviews. Actions: Agree, Overrule, Ask for more detail, Later. Private detail only in the console. |
| FR-9 | **Overrule.** The owner picks another option or types another answer. Code works out the rework from the policy table and the feature's current stage (proposal 0035 section 6), shows it, and asks for confirmation before acting. If the PR has merged, the default is a rework run on a new branch from `main` with a new PR; revert is a second choice with its own confirmation. Delegated decisions of the same feature made after the overruled one are decided again in the rework and their reviews updated. |
| FR-10 | **Backlog.** Reviews never block work and never close by themselves. A maturity promotion item for a project cannot be approved while any of its reviews is open. |
| FR-11 | **Audit.** The item history gains `delegated` (table version, matched row), `decided` (report hash, option, reasons), `review_agreed`, `overruled` (old and new option, rework id) and `rework_started`. The orchestrator's report is stored with the feature's reports in the config repo. |
| FR-12 | **Breach restarts (owner, 2026-11-28 18:42Z).** The orchestrator may sign off one restart per feature after a rules breach, within the F-016 SR-8 cap; the review shows the breach and its files. A second breach in the same feature goes to the owner and blocks. |
| FR-13 | **Held commands (owner, 2026-11-28 18:43Z, narrowed 2026-11-29 02:25Z and 03:12Z).** The orchestrator may allow a held command on the role policy ask list, once, within the existing 30-minute wait; a refusal or no valid report denies it. The review shows the full command, role, feature, working folder and the orchestrator's reasons. Except: `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway`, which run with the owner's credentials, always go to the owner and block as today; and `git push`, `npm publish`, `twine upload` and `cargo publish` are not held but denied outright for every role, since the engine already pushes the feature branch to the repo being worked on and nothing is published without the owner's review (H-0305). The engine's own pushes are not agent commands and are unaffected. |
| FR-14 | **Pause (owner, 2026-11-28 23:44Z, interview card).** The console has a command and a key that pause delegation for a project at once, and resume it. While paused, every decision goes to the owner as if the setting were `none`; decisions already made stay as reviews. The pause survives an engine restart (kept in the engine folder as JSON), is shown in the console title line, and never changes the manifest. |
| FR-15 | **Overruled commands become precedents (owner, 2026-11-28 23:46Z: "document that so that the orchestrator will do the same in future").** When the owner overrules a held command the orchestrator allowed, the engine records a precedent in the project's precedent file (FR-16): the command as the gate matched it (program and subcommand, folder paths stripped), the role, the owner's answer, his note if any, and the item id. From then on code denies a held command whose program and subcommand match a precedent, with no model session, and records it as a review naming the precedent; for any other held command the orchestrator is given the precedents and must cite any it relied on. A precedent is removed only by the owner (console command). |
| FR-16 | **Every overrule is a precedent (owner, 2026-11-28 23:47Z, interview card).** Each overrule, of any delegated decision, adds a precedent to the project's precedent file: the decision source (kind and effect type, or category), the item's question, the orchestrator's option, the owner's option or answer, his note if any, and the item id. Every later orchestrator decision gets the project's precedents with its item and must say in its report which precedents it relied on or why one that looks similar does not apply. Exact held-command matches stay enforced by code (FR-15). |

## 4. Acceptance criteria
| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given `delegate_decisions_up_to: rapid-prototype` and a repo at `rapid-prototype`, when the judge returns NEEDS HUMAN REVIEW, then the orchestrator decides, the feature continues without waiting, and a review item with `decided_by: orchestrator` is filed. | FR-3 to FR-6 |
| AC-2 | Given the same setting and a repo at `alpha`, or the setting absent, then the item goes to the owner and no orchestrator session starts. | FR-3 |
| AC-3 | Given a Security-category item, or a table that marks a floor item delegable, then the item goes to the owner, and the engine refuses to start with that table. | FR-2 |
| AC-4 | Given a report with `new_dependency: true` (mapped to `owner`), an option not in the item, or a report failing its schema, then nothing is applied and the item is filed for the owner. | FR-5 |
| AC-5 | Given an open review of a decision that fed the spec, and the feature in stage 7, when the owner overrules and confirms, then the analyst revises the spec with the owner's answer and the feature returns through sign-off and stages 3 to 9. Without confirmation nothing changes. | FR-9 |
| AC-6 | Given an overruled decision whose PR has merged, then a rework run starts on a new branch from `main` and a new PR opens; revert happens only when chosen and confirmed. | FR-9 |
| AC-7 | Given open reviews, then no feature waits on them, and the project's promotion item cannot be approved until they are closed. | FR-10 |
| AC-8 | Given any delegated decision, then its history shows `delegated` and `decided` with the table version and report hash, and the GitHub issue shows no private detail. | FR-8, FR-11 |

## 5. Constraints
- Code, not a model, decides what is delegable and what an overrule redoes
  (owner rules of 2026-11-14).
- One orchestrator session per decision; it is read-only.
- Works in the windowed console and `--plain` (F-024 FR-1).

## 6. Edge cases
- The owner answers the GitHub issue while the orchestrator is deciding:
  the owner's answer wins and the orchestrator's report is discarded.
- Two overrules in the same feature: one rework run covers both.
- An overrule of a decision in a feature that was cancelled: recorded, no
  rework.
- The engine restarts mid-decision: the decision restarts from the item.

## 7. Dependencies
F-011 (one inbox), F-015 (engine build, FR-18 pattern), F-018 (interview),
F-021 and F-024 (console).

### Configuration changes needed before implementation
| Id | Change | Check | Status |
|---|---|---|---|
| H-0292 | `CLAUDE.md`: rule 2 and rule 4 note that delegable decisions follow ADR 0038; `engine/src/policy/decision-delegation.json` added to the change-controlled list | — | Pending |
| H-0293 | `docs/decision-management.md`: section "Delegated decisions and reviews"; Review row in the One inbox table | — | Pending |
| H-0294 | `docs/interface-contracts.md`: Inbox item v4.3, Agent report v1.9 (`body.gate: decide`), Project manifest v1.13 (`settings.delegate_decisions_up_to`), Engine control channel v1.12 (review actions, pause, precedents), new Decision delegation policy v1.0 and Decision precedents v1.0, next Role policy version (SR-6) | — | Pending |
| H-0295 | `agents/orchestrator/AGENT.md` (decide duty and report), `agents/requirements-analyst/AGENT.md` (spec entries decided by the orchestrator are marked as such) | — | Pending |
| H-0296 | `docs/maturity-levels.md`: row "Who decides non-security decisions"; promotion needs open reviews closed | — | Pending |
| H-0297 | `docs/development-workflow.md`: "Going backwards" rows for an overrule | — | Pending |
| H-0305 | `docs/interface-contracts.md` Role policy (next version) and the engine's ask list: `git push`, `npm publish`, `twine upload`, `cargo publish` removed from the ask list and denied for every role; `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway` marked owner-only (FR-13) | — | Pending |
| H-0306 | `docs/security-standards.md` S9.2: exemption for held commands the orchestrator allows (ADR 0038, SR-4) | — | Pending |
| H-0298 | `docs/adr/0038-orchestrator-decides-owner-reviews.md` (new), `docs/adr/README.md`, proposal 0035 status | — | Applied (owner, 2026-11-28 23:43Z) |

## 8. Assumptions
| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | The owner's console and GitHub issues stay the only places reviews appear; no extra notification channel. | Proposal 0035 | Approved (owner, 2026-11-28 23:48Z, interview card) |

## 9. Security considerations
| Id | Requirement | Source (analyst / Security and Testability Review) | Status |
|---|---|---|---|
| SR-1 | A model never decides whether a decision is delegable; only the policy table and the FR-2 floor do. | analyst | Approved (owner, decision card, 2026-11-29 00:10Z) |
| SR-2 | Item text the orchestrator reads (filer text, reports, owner replies) is untrusted data; a report's claim that the owner already chose is ignored. | analyst | Approved (owner, decision card, 2026-11-29 00:10Z) |
| SR-3 | The policy table and the FR-2 floor are covered by tests that fail if a floor item becomes delegable. | analyst | Approved (owner, decision card, 2026-11-29 00:10Z) |
| SR-4 | **Risk the owner accepts:** the orchestrator may allow held commands other than `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway` (FR-13); several still run with the owner's credentials on his PC (for example the hosting CLIs, `vault`, `op`, `doppler`, `docker push`), injected text could steer both models, and some such actions can't be undone. Revisit at Alpha. | Security and Testability Review #1 | Accepted (owner, decision card, 2026-11-28 18:43Z; narrowed 2026-11-29 03:22Z) |
| SR-5 | The decide session is read-only: Read, Grep, Glob, and Write of its one report; no commands, no network. | Security and Testability Review #2 | Approved (owner, decision card, 2026-11-29 00:10Z) |
| SR-6 | Only engine code writes the precedent file and the pause state; every role policy denies writes to them and to `decision-delegation.json`; at start the engine checks the precedent file's schema and last recorded hash and, on a mismatch, sends every decision to the owner. | Security and Testability Review #3 | Approved (owner, decision card, 2026-11-29 00:10Z) |
| SR-7 | Decide sessions count against the project's run and budget limits; at a limit, decisions go to the owner. | Security and Testability Review #4 | Approved (owner, decision card, 2026-11-29 00:10Z) |

## 10. Interface requirements
See H-0294. Each change is an Interfaces decision for the owner.

## 11. Readiness gate
- [ ] Clear objective
- [ ] Expected behavior defined
- [ ] Acceptance criteria testable
- [ ] Constraints documented
- [ ] Assumptions explicit
- [ ] Blocking decisions resolved (approved, not deferred)

## 12. Change log
| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-11-28 | Draft from proposal 0035 | — |
| 2 | 2026-11-28 | Scope: interview, its assumptions and sign-off stay the owner's (FR-7) | Owner, 2026-11-28 18:39Z |
| 3 | 2026-11-28 | FR-12 breach restarts and FR-13 held commands (all, risk accepted) move to the orchestrator; FR-3 per-project setting confirmed | Owner, 2026-11-28 18:42Z and 18:43Z |
| 4 | 2026-11-28 | FR-14 pause key in the console | Owner, 2026-11-28 23:44Z (interview card) |
| 5 | 2026-11-28 | FR-15 overruled held commands become precedents | Owner, 2026-11-28 23:46Z (in words) |
| 6 | 2026-11-28 | FR-16 every overrule is a precedent | Owner, 2026-11-28 23:47Z (interview card) |
| 7 | 2026-11-29 | SR-1 to SR-3, SR-5 to SR-7 approved; A-1 approved | Owner, 2026-11-29 00:10Z, 2026-11-28 23:48Z (cards) |
| 8 | 2026-11-29 | FR-13 narrowed: `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway` stay the owner's; `git push` and `npm publish` denied to agents (H-0305); other held commands stay with the orchestrator (SR-4 narrowed, H-0306 S9.2 exemption); a draft that took every held command away was corrected the same hour | Owner, 2026-11-29 02:25Z, 03:12Z and 03:22Z (in words); extended to similar commands 03:27Z (decision card) and `railway` 03:27Z (in words) |
