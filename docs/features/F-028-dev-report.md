# F-028 development report

- **Feature:** F-028 Sign off a spec from a private link, spec v10 (approved 2026-11-28 19:13Z)
- **Contracts:** Inbox item v4.2, Engine control channel v1.11, Review links file v1.0, `engine.yaml` `review_link` block (H-0299 to H-0303, approved 19:11Z); ADR 0039 (H-0304)
- **Branch:** `claude/project-thread-x3cvtr`

## What was built

| Part | Where | Covers |
|---|---|---|
| `review_link: { enabled, port }` in `engine.yaml`, off by default, port 8743 | `engine/src/schemas/config.ts`, `config/engine-config.ts`, `cli.ts` | FR-13, H-0301 |
| Links file: 256-bit tokens kept only as SHA-256, compared in constant time; live, updating, closed, revoked, expired; 14-day life with renewal | `engine/src/review-link/store.ts`, `schemas/review-links.ts` | FR-1, FR-2, FR-6, FR-10, FR-11, H-0302 |
| HTTP server on 127.0.0.1 only: `Host` check, JSON from its own origin, 16 KB body cap, timeouts, 8 connections, security headers, fixed routes | `engine/src/review-link/server.ts` | FR-3, FR-4, FR-7, FR-14, SR-4, SR-8, SR-10 |
| Page: the spec rendered with markdown-it 15.0.3 (HTML off, links and images shown as text), readiness, changes since the last version seen, buttons at top and bottom, two-step Approve and Reject, required note on Request changes, "Updating" view that checks every 15 s and reloads | `engine/src/review-link/page.ts` | FR-3 to FR-7, FR-15 |
| Link answers through the inbox's lock and record path, `source: "link"`, `link_answer` proof, "Recorded from the review link" | `engine/src/inbox/store.ts`, `render.ts`, `schemas/inbox-record.ts` | FR-8, H-0300 |
| Spec sign-off Reject: a risky action; restarts the requirements interview (`why: "signoff_rejected"`) | `engine/src/inbox/model.ts`, `engine.ts`, `interview/model.ts`, `st-review/flow.ts` | FR-9, H-0299 |
| Link line on the sign-off issue and in the engine log; link closed on Approve or cancel; renewed after 14 days with a comment on the issue | `engine/src/engine.ts` | FR-1, FR-5, FR-11, OQ-5 |
| `review_link.list`, `.revoke`, `.new`; capability `review_link`; console "Review links" menu (open in the browser, revoke, new) | `engine/src/channel/methods.ts`, `mcp/operations.ts`, `terminal/interview.ts`, `constants.ts` | FR-10, H-0303 |

## Deviations and limits

Deviations 1 to 6 approved by the owner as built (decision card, 2026-11-28 19:54Z).

1. **The token is derived, not stored.** The token is `HMAC-SHA256(key, nonce)`, with a 32-byte key in `<engine home>/private/review-link.key` and a random nonce kept in the links file. That lets the console show a live link again (FR-10) while the file still holds only the token's hash. So the file has a `nonce` field that H-0302 didn't list. Anyone who can read both files can rebuild a token. Both sit in the owner-only `private` folder, which already holds the inbox's private detail.
2. **More fields in the links file.** `spec_path` (where the page reads the spec), `outcome` and `closed_at` (what a closed link's page says). While a link is `updating`, `item` keeps the item just answered instead of being null, so the page can say "your changes were sent on this page" or "in the console". `version` and `commit` keep the last version for the same reason.
3. **The console uses a menu, not typed commands.** H-0303 names `links`, `links revoke F-nnn`, `links new F-nnn` and `open S-nnnn`. The console answers from numbered menus, like the existing "Cancel a feature", so these are entries under "Review links" in the inbox menu. "Open in the browser" covers `open`.
4. **Error code for revoking with no live link.** H-0303 says -32001, which is `busy` in the channel's codes. The build uses -32003 (unknown feature or item), as `feature.cancel` does.
5. **Channel version.** H-0303 drafted v1.9 to v1.10, but v1.10 was already used by held projects (H-0277). The review link methods are v1.11.
6. **A closed link shows its outcome.** AC-4 lists closed tokens with the 404s, but FR-8 and AC-5 say the page shows the outcome after Approve. The build follows FR-8: a closed link shows only the outcome and its time. Revoked, expired and unknown tokens get the 404.
7. **The sign-off issue must exist before a new link can be posted to it.** If the owner makes a new link in the console before the issue workflow has opened the issue, the console shows the new link and the engine log says it wasn't posted on the issue.
8. **Items filed before the upgrade.** A Spec sign-off item filed, but not yet bound to its issue's action comments, before this engine starts, won't bind: the action list now has four entries. Answer it in the console, or wait for its next revision.
9. **AC-15 runs where Playwright is installed.** The test is skipped elsewhere, because Playwright isn't an engine dependency. It ran and passed in the build environment.

## Tests run locally

`engine`: `npm run typecheck`, and vitest on `test/f028-review-link` (23 tests: store, page, server, console menu, AC-1 to AC-15), `engine`, `inbox`, `f021-inbox`, `f020-schemas`, `f020-inbox-json`, `channel`, `console-model`, `f016-acceptance`. 191 tests passed. The repository's docs checks (`check_docs.py`, `check_placeholders.py`) pass.
