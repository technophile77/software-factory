# F-027 Security and Testability Review (requirements review)

- **Feature:** F-027 The orchestrator decides, the owner reviews afterwards,
  spec v6 with the interview answered (owner, decision cards, 2026-11-28
  23:44Z to 23:48Z)
- **Reviewer role:** security-reviewer, against `docs/security-standards.md`
- **Date:** 2026-11-28
- **Maturity level:** Rapid prototype. Only Critical findings block there
  (`security-blocking.json`); Beta needs no open Critical or High.
- **Result:** 7 findings: 0 Critical, 1 High (risk already accepted by the
  owner), 2 Medium, 4 Low. Nothing blocks. The owner's answers are not
  re-opened. Four recommendations are proposed as SR-4 to SR-7.

| # | Criterion | Severity | Blocks? | Finding | Recommendation |
|---|---|---|---|---|---|
| 1 | S9 (owner actions), S6 | High | No (Rapid prototype; risk accepted) | FR-13 lets the orchestrator allow any held command, which runs with the owner's own credentials (`gh`, `ssh`, `git push`, `npm publish`, `terraform` ...). Text injected into a feature's inputs could steer both the requesting agent and the orchestrator, and many of these actions cannot be undone. | SR-4 records the owner's acceptance (decision card 2026-11-28 18:43Z) in the spec, to be revisited at Alpha with the other accepted risks; FR-15 precedents make a repeat impossible once overruled. **Narrowed in v8:** `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway` stay the owner's and `git push`, `npm publish`, `twine upload`, `cargo publish` are denied (owner, 2026-11-29). |
| 2 | S1.2, S6 | Medium | No | The decide session reads text written by other agents and by the owner; an injected instruction could aim the choice. SR-2 covers how the text is treated, but not what the session may do. | SR-5: the decide session is read-only with no commands and no network (Read, Grep, Glob, and Write of its one report only), like the readiness gate's orchestrator role. |
| 3 | S6, S7 | Medium | No | The precedent file (FR-15, FR-16), the pause state (FR-14) and the policy table decide what code does. An agent able to write any of them could unpause delegation, delete a precedent or widen the table. | SR-6: only engine code writes the precedent file and the pause state; every role policy denies writes to them and to `decision-delegation.json`; the engine checks the precedent file against its schema and its last recorded hash at start and refuses delegation (everything goes to the owner) when it does not match. |
| 4 | S8 | Low | No | Each delegable decision starts a model session; a feature that keeps raising decisions could run up cost. | SR-7: decide sessions count against the project's existing run and budget limits; when a limit is reached, decisions go to the owner. |
| 5 | S6 | Low | No | FR-12 restarts after a breach. If injected text caused the breach, one more run sees it. | Covered by FR-12 (one restart per feature) and F-016 SR-8. No change. |
| 6 | Testability | Low | No | The orchestrator's choice and flags are model output, so tests can't rely on them. | Tests feed fixed `decide` reports (valid, invalid schema, unknown option, each flag) through the code path; AC-3 and AC-4 need no model. |
| 7 | Testability | Low | No | FR-9's rework table depends on the feature's stage and PR state. | One table-driven test per row of proposal 0035 section 6, using the existing feature state fixtures. |

## Threat model (S9.7)

| Threat | Where | Covered by |
|---|---|---|
| Spoofing the owner | Orchestrator answer taken as the owner's | FR-6 `decided_by: orchestrator`, never an owner approval |
| Tampering with policy | Table, precedents, pause state | FR-2 floor, SR-3, SR-6 |
| Repudiation | Who decided | FR-11 history, report hash, table version |
| Information disclosure | Private detail on GitHub | FR-8, F-021 private detail stays on the PC |
| Denial of service / cost | Many decide sessions | SR-7 |
| Elevation | Orchestrator allowing credentialed commands | SR-4 (accepted, narrowed), SR-5, FR-13 owner-only and denied commands, FR-15 precedents |
