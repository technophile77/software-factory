# F-031 Security and Testability Review (requirements review)

- **Feature:** F-031 Sign in with an authenticator code, spec v4 with OQ-1
  to OQ-3 answered (owner, 2026-12-13) and SR-1 accepted until Beta
- **Reviewer role:** security-reviewer, against `docs/security-standards.md`
- **Date:** 2026-12-13
- **Maturity level:** Rapid prototype. Only Critical findings block there
  (`security-blocking.json`); Beta needs no open Critical or High.
- **Result:** 7 findings: 0 Critical, 0 High, 2 Medium, 5 Low. Nothing
  blocks. The owner's answers are not re-opened. Three recommendations are
  proposed as SR-9 to SR-11; the rest are covered by existing SRs or are
  testability notes folded into the acceptance criteria.

| # | Criterion | Severity | Blocks? | Finding | Recommendation |
|---|---|---|---|---|---|
| 1 | S2.1 | Medium | No | Anything running as the owner can decrypt the DPAPI file and make codes, or change the engine. | Covered by SR-1 (accepted until Beta, owner, 2026-12-13). No change. |
| 2 | S2.1, S8 | Medium | No | FR-8 doesn't say whether the console, the Windows app, interview sessions and the review link share one failure count. Separate counts would multiply the guesses allowed before the 100-failure stop. | SR-9: one failure count and one lockout for every path that takes a code, kept in `owner-2fa.json`. |
| 3 | S2 | Low | No | Codes are not phishing-resistant (NIST SP 800-63B rev. 4 lists OTPs as not verifier-impersonation resistant). A program could show the owner a fake prompt and use the code first, within its 30 s step. | SR-10: setup, and every prompt, says "The factory asks for this code only in the console, the Windows app and the review page." Covered otherwise by SR-1. |
| 4 | S6 | Low | No | The QR code and base32 secret stay in the terminal's scrollback after setup. | SR-11: after the confirming code, the setup command clears the screen and scrollback (ANSI `ESC[3J`, `ESC[2J`) and says it did. |
| 5 | S5 | Low | No | Two new dependencies. | Covered by SR-7 (pinned, OSV check). `npm audit` on 2026-12-13: no advisories. |
| 6 | Testability | Low | No | FR-7, FR-8 and AC-7, AC-8 need control of time steps and lockouts. | Use the engine's `Clock` and pass its time to `otpauth`'s `validate({ timestamp })`; AC-1 uses RFC 6238 Appendix B vectors. |
| 7 | Testability | Low | No | AC-4 needs real DPAPI, which runs only on Windows. | Run the DPAPI store test in the Windows CI job added by F-030 (`windows-client.yml`) or an engine Windows job; on Linux the plain test store is used and never chosen on Windows. |

## Threat model (S9.7)

STRIDE over what this feature adds: the secret file, code entry on the
control channel and the review link, and setup and reset.

| Threat | Where | Covered by |
|---|---|---|
| Spoofing the owner | Code guessed, replayed, or made from a stolen secret | FR-7 one use, FR-8 / SR-9 throttling, SR-1 (accepted) |
| Spoofing the owner | An agent enrols or removes its own secret | SR-2 GitHub sign-in for setup and reset |
| Session reuse | Token from a code-opened session used elsewhere | FR-6 / SR-6 bound to its connection |
| Information disclosure | Secret in logs, scrollback or the repo | FR-3, SR-5, SR-11 |
| Denial of service | Locking the owner out with wrong codes | GitHub sign-in stays offered on every prompt (FR-4) |
| Repudiation | Which method signed in | FR-11 `method` and `code_checked` |
| Elevation | Code prompt as a path into the engine | Codes only reach FR-7's check; channel methods refused from agent processes (H-0326) |
