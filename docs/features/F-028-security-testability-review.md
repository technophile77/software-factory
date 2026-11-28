# F-028 Security and Testability Review (requirements review)

- **Feature:** F-028 Sign off a spec from a private link, spec v7 with OQ-1
  to OQ-5 answered and SR-1 to SR-8 approved (owner, decision cards,
  2026-11-28 18:59Z to 19:05Z)
- **Reviewer role:** security-reviewer, against `docs/security-standards.md`
- **Date:** 2026-11-28
- **Maturity level:** Rapid prototype. Only Critical findings block there
  (`security-blocking.json`); Beta needs no open Critical or High.
- **Result:** 6 findings: 0 Critical, 0 High, 1 Medium, 5 Low. Nothing
  blocks. The owner's answers are not re-opened. Two recommendations are
  proposed as SR-9 and SR-10; the rest are covered by approved SRs or are
  testability notes folded into the acceptance criteria.

| # | Criterion | Severity | Blocks? | Finding | Recommendation |
|---|---|---|---|---|---|
| 1 | S4 | Medium | No | FR-5 may add a Markdown library to the engine. A renderer that passes raw HTML through, or an unpinned one, would undo SR-7. | SR-9: the renderer is pinned like every engine dependency, passes the engine's OSV check, and is configured with raw HTML off; AC-3 runs against the pinned version. If the engine already ships one, reuse it. |
| 2 | S5, S8 | Low | No | FR-3 and FR-7 set no limit on request size or time. A local program could tie up the engine's event loop with a large or slow POST. | SR-10: request bodies over 16 KB get 413 without being read further; headers must arrive within 10 s and the body within 10 s; at most 8 open connections. |
| 3 | S3 | Low | No | OQ-5 puts the link in the private GitHub issue, so GitHub, the config repo's collaborators and any app with access to it learn the token. Off the PC it opens nothing (OQ-1), so the exposure is the same as SR-1's. | Covered by SR-1 and SR-6. No change. |
| 4 | S2 | Low | No | Browser extensions and synced browser history on the PC can read the URL (W3C TAG Capability URLs §4.1). | Covered by SR-1 (accepted) and SR-5 (closes on Approve, 14-day expiry). No change. |
| 5 | Testability | Low | No | AC-15 "with scripts off" and "no horizontal scroll" need a named way to test. | Test with Playwright (already used by the engine's UI tests if present, else the pre-installed browser in CI): one run with `javaScriptEnabled: false`, one with a 360 px viewport checking `scrollWidth <= clientWidth`. |
| 6 | Testability | Low | No | FR-12's "more than 20 in a minute" and FR-11's 14 days need a controllable clock. | Use the engine's existing `Clock` (engine/src/clock.ts) so AC-11 and AC-14 run with a fake clock. |

## Threat model (S9.7)

STRIDE over what this feature adds: the local HTTP server, the token, the
page, the answer path and the review links file.

| Threat | Where | Covered by |
|---|---|---|
| Spoofing the owner | Anyone with the link answers | SR-1 (accepted, PC only), SR-4 confirm step |
| Cross-site request from a web page | Browser on the PC posts an answer | FR-7 `Origin` + JSON, FR-14 `Host` check (DNS rebinding), SR-8 |
| Tampering with what was approved | Answer for an old version | FR-7 `version`, F-016 SR-3 commit check at Approve |
| Information disclosure | Token or spec leaking | FR-4 headers, SR-2 hashed tokens, SR-6, FR-14 localhost only |
| Denial of service | Large or slow requests | SR-10 |
| Repudiation | Who answered | H-0300 `source: link`, FR-12 console event |
| Elevation | Page as a way into the engine | FR-3 fixed routes only, SR-7 escaped Markdown |
