# F-010 Security and Testability Review of the v33 refresh

- **Feature:** F-010 Triage GitHub issues into the factory, spec v36 (draft)
- **Reviewer role:** security-reviewer, against `docs/security-standards.md`
- **Date:** 2026-11-30
- **Scope:** only what v33 to v36 changed (R-1 to R-15, OQ-9 to OQ-11,
  H-0309 to H-0314). The review of v14 (`F-010-security-testability-review.md`)
  and the owner's decisions on it stand.
- **Maturity level:** Rapid prototype. Only Critical findings block there.
- **Result:** 8 findings: 0 Critical, 2 High, 3 Medium, 2 Low, 1 Info.
  None blocks at Rapid prototype. Both High findings come from one change
  made after v32 was approved: since ADR 0017 the engine writes to GitHub
  with the owner's own token, so every issue reply and label is posted
  under the owner's GitHub account. #1 needs an owner decision (Security);
  #5 asks the owner to accept a stated risk.
- **Threat model (S9.7):** the v14 model holds. The new paths are the
  issue transfer to the intake repo (Tampering, Information disclosure),
  the auto-merge path for owner and collaborator issues (Elevation of
  privilege), and replies under the owner's identity (Spoofing,
  Repudiation; OWASP Agentic "identity abuse").

| # | Criterion | Severity | Blocks? | Finding | Recommendation |
|---|---|---|---|---|---|
| 1 | S9.6, S9.2, owner rule "agents never answer on the owner's behalf" | High | No | Replies and labels are posted under the owner's own GitHub account. v32 assumed a factory account (ADR 0006). Since ADR 0017 the engine runs in `owner_token` mode with the owner's fine-grained token (F-015), so "We've reproduced this bug and a fix is underway" appears as the owner's own comment on a public issue. Readers can't tell it was automated, and the owner answers for text he didn't write at that moment. The question slot (SR-11) makes this sharper: a crafted issue can choose words that the owner's account then posts. | **Owner decision (Security).** (a) Keep the replies. Each one opens with a fixed line, "Automated reply from this project's issue triage.", which can't be overridden (FR-16), and the question slot is turned off by default (SR-15's per-repo switch starts off). (b) Labels only, with no replies; `needs_info` then becomes a Product item for the owner. (c) Replies come from a separate machine account for this project (ADR 0006 `machine_account` mode), at the cost of one more account and token. Recommended: (a). It keeps the reporter loop the owner asked for (OQ-3), says plainly that the text is automated, and keeps outsider-chosen words off his account unless he turns questions on for a repo. |
| 2 | S9.3, S6.1 | High | No | The engine tells its own writes apart from others' by account (FR-2: "issues opened by the factory's own account are skipped"; FR-15 and the "Reply loops" edge case: "the factory's own comments are not read"). With the owner's token the factory's account is the owner's, so the engine would skip every issue the owner opens and ignore every comment he writes, including his own answers on a `needs_info` issue he opened. | Add SR-31: the engine identifies its own writes only by the ids it recorded (comment ids in `actions.jsonl`, inbox issue numbers in the inbox records), never by author. An issue or comment by the owner's account that the engine didn't record is treated as the owner's own. |
| 3 | S8.3, S6.1 | Medium | No | The security intake repo has to be in the project's repos, or F-015's token check stops the project (it refuses a token that reaches a private repo outside the project). Listed there, it looks like a code repo: the engine could build in it, propose CI jobs for it (F-026), or turn triage on for it, which would then triage the vulnerability reports moved into it. | Add SR-32: a repo named as any repo's `security_intake` is never built, triaged, onboarded for CI, or used as a feature's repo; its issues are read only to confirm a transfer. The engine refuses a manifest that turns `issues.enabled` on for an intake repo. |
| 4 | S2.1, S8.3 | Medium | No | FR-20 decides "owner or collaborator" from the snapshot's `author_association`. That value is taken when the issue opens and goes stale if the author is removed later, and `MEMBER` means any member of the organization that owns the repo, which is wider than "repo collaborator" (OQ-9). | Add SR-33: just before the auto-merge code checks, the engine asks GitHub for the issue author's permission on the repo (`GET /repos/{owner}/{repo}/collaborators/{username}/permission`, added to SR-1's call list) and lets the fix PR follow the setting only for `admin`, `maintain` or `write`. Anything else, an error, or an author whose account is gone means the owner merges. FR-20 and AC-30 change to match. |
| 5 | S8.2, S8.5, ADR 0026 risk 1 | Medium | No | The project's owner token gains Issues write on every repo it covers (H-0313). Until Beta, code any agent runs can read the owner's credentials (ADR 0026 risk 1, restated in ADR 0037). An agent that went wrong, or a prompt-injected one, could use the token to comment on, label, close, edit or lock issues on all the project's repos, under the owner's name. Today it can already push branches and open PRs with that token. | Owner accepts the risk until Beta, stated as above (SR-34), or keeps triage off until Beta. The engine's fixed call list (SR-17) limits what the engine does; it can't limit what code that reads the token does. Recommended: accept until Beta. It is the same exposure the token's Contents and Pull requests rights already carry, and the owner chose usability on the same grounds for ADR 0026. |
| 6 | S3.2, SR-30 | Low | No | After the transfer, a reporter who isn't a collaborator on the intake repo can no longer see their issue, and the old link shows "not found". If the owner takes a while to open the advisory, the reporter may think the report was deleted and post it again in public. | Add SR-35: the Security item gives the reporter's login and the steps to open the advisory and add them, and says the reporter can't see the issue until then. It shows at the top of the owner's inbox (high priority, as now). |
| 7 | F-027 SR-3 | Low | No | H-0314 adds delegation rows. F-027's floor tests fail if a floor item becomes delegable, but the new triage effect types aren't floor items by name, so a later table edit could make `triage_run_test` delegable without a test failing. | Add SR-36: `triage_run_test` is filed with category Security, so F-027's code floor keeps it with the owner, and a test fails if any of H-0314's rows becomes delegable. |
| 8 | S8.3 | Info | No | R-14 gives the triager a read-only worktree at `main` instead of the repo context in its input. Its reads are bounded by Role policy read globs, which deny secret files and `.factory/**`, as before. It has no shell, so the v2.15 command refusals don't apply. | No change. |

## Testability
New acceptance criteria AC-28 to AC-31 are testable with the engine's
existing fakes: the lease (F-023's fake remote), a CI-only test (F-015's
run report fixture), auto-merge (F-015's automerge tests) and the
delegation table (F-027's table tests). SR-31 to SR-36 each get an AC when
the owner approves them.
