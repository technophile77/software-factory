# Maturity levels

Rules are in spec section 16. This file holds the numbers: what each
promotion needs, and how strict each gate is at each level.

**Status: Approved.** Both tables were approved by the owner on 2026-11-14
(H-0250). They change only through the configuration hygiene process.

Where levels are recorded: the project manifest, `repos[].maturity` for
each repo and `maturity` for the project (owner, 2026-11-10, H-0008).

## Promotion criteria (cumulative)

A jump past a level needs the evidence for every level in between.

| Move | Testing required | Other evidence |
|---|---|---|
| → Rapid prototype | Builds and a smoke test runs | Purpose written down |
| Rapid prototype → Alpha | Every acceptance criterion of core features has a passing test; unit tests on core logic; failure paths for core features | Code Review of the whole codebase; known issues listed |
| Alpha → Beta | All acceptance criteria tested, including edge cases; contract tests for every interface; integration tests; coverage, regression and stochastic bars in `testing-strategy.md` | No open Critical or High security findings; user-facing docs; tester feedback channel |
| Beta → Release | Full regression suite green on a clean environment; performance/load tests against stated targets; upgrade and rollback tested | Dependency audit; no open blocking bugs; release notes |
| Release → Production ready | Tests pass in a production-like environment; backup/restore tested; failure/recovery tested | Monitoring and alerting; runbook; full security review; owner sign-off |

## Gate bar per level

Every level runs every gate. Only the bar changes.

| Gate | Rapid prototype | Alpha | Beta | Release / Production ready |
|---|---|---|---|---|
| Requirements interview | Full | Full | Full | Full |
| Test engineer | Happy path for each acceptance criterion; unit tests on core logic | All acceptance criteria + core failure paths; unit, regression and stochastic tests to the Alpha bar | Plus edge cases and contract tests; Beta bar | Plus non-functional tests; Release bar (Production ready: every test type) |
| Security and Testability Review and Code Review (approved) | Critical blocks | Critical and High block | Critical and High block | Critical, High, and Medium block |
| Required CI jobs (approved) | None required; every job runs and reports (ADR 0030) | Build, smoke test, unit, acceptance tests, secret scan, static analysis (ADR 0024) | + contract, integration tests, dependency audit | + full regression, performance tests, coverage report |
| Validation judge (approved) | Full checklist; any number of Major findings (logged) | Full checklist; up to 3 Major | Full checklist; up to 1 Major | Full checklist; no Major |
| Tests before a PR opens (approved) | The tests covering the change pass locally (ADR 0030) | Same | Same | Same |
| Who merges a PR (approved) | Claude, once local tests pass and the owner approved the content (ADR 0030) | The owner, unless he keeps Claude merging when approving the promotion | Same as Alpha | Same as Alpha |
| Who decides non-security decisions after sign-off | The orchestrator, reviewed by the owner afterwards, where `settings.delegate_decisions_up_to` covers the level (ADR 0038); otherwise the owner | Same | Same | Same |

A promotion is approved only when the project has no open reviews (F-027 FR-10).

The engine merges a project's feature PRs only when that project's `settings.auto_merge_up_to` covers the repo's level, after its code has checked the tests, checks and definition of done and the orchestrator has approved (F-015 FR-18, H-0254). Otherwise the row above applies.

Every row is approved. The security row by open decision 7 (see `security-standards.md`), the validation judge row by open decision 8, the CI row by ADR 0008 (Rapid prototype column ADR 0030), and the last two rows by ADR 0030. The requirements interview and test engineer rows were approved on 2026-11-14 (H-0250); the interview is full at every level, Rapid prototype included.
