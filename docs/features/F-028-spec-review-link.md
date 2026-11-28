# Feature: Sign off a spec from a private link

- **Id:** F-028
- **Status:** Approved (v10, owner sign-off 2026-11-28 19:13Z, decision card)
- **Requested by / date:** Alex, 2026-11-28 ("when I am approving a feature,
  the factory should generate a URL that displays the complete specification
  for the feature, and an approve, reject, change buttons ... a hard to guess
  string so no sign-in is required"; "The page should show updating after a
  change is requested, and it should refresh when the new version is
  available with the same decisions")
- **Spec version:** 10
- **Proposal:** [0036](../proposals/0036-spec-review-link.md) (options,
  risks and sources for OQ-1 to OQ-5)
- **Depends on:** F-011 (inbox on GitHub issues, FR-11 confirm step),
  F-015 FR-27 (cancel a feature), F-021 (console answers, first answer wins,
  private detail only on the PC), F-023 (one factory per PC, `engine.yaml`)

## 1. Objective and business purpose

When a spec is ready for sign-off, the owner gets one link that shows the
whole spec with Approve, Reject and Request changes buttons, and opens in any
browser on the owner's PC with no sign-in. Today the owner reads a summary
in the inbox issue or the console and has to open the spec file separately.

## 2. Expected behavior

1. The engine files a Spec sign-off item as today. It also makes a review
   link, `http://127.0.0.1:<port>/r/<token>`, and shows it in the console and in the item's
   issue (OQ-5).
2. The owner opens the link. The page shows the project, feature id and
   title, spec version, the readiness result, and the complete spec rendered
   from its Markdown. When this is not the first version, a "Changed since
   v<n>" section comes first, showing the diff from the version the owner
   last saw.
3. Three buttons sit at the top and bottom of the page:
   - **Approve**, then a second tap to confirm (OQ-4): "Confirm: approve
     F-028 v3. Development starts."
   - **Reject**, with an optional reason box, then a second tap to confirm:
     "Confirm: reject F-028 v3. Its requirements interview starts again."
     (OQ-3)
   - **Request changes**, with a text box that must not be empty.
4. After **Request changes**, the page says "Updating: your changes were
   sent at <time>. This page refreshes when v<n+1> is ready." It checks every
   15 seconds. When the engine files the next sign-off for the same feature,
   the same link shows the new version with the same three buttons, without
   the owner reloading.
5. After **Reject**, the page says "Updating: the interview has started again.
   Answer the analyst in the console." and, like after Request changes,
   shows the next version with the same buttons when it is ready.
6. After **Approve**, the page says what was recorded and when. The link
   then stops showing the spec (FR-8).
7. An answer given in the console or on the issue first wins, as today
   (F-021). The page then shows "Answered in the console at <time>" and no
   buttons.

## 3. Functional requirements

| Id | Requirement |
|---|---|
| FR-1 | When the engine files a Spec sign-off item and the review link is enabled in `engine.yaml` (H-0301), it makes a review link for the feature, unless one is already live for that feature, in which case the item reuses it (FR-6). The token is 32 bytes from Node's `crypto.randomBytes`, base64url, 43 characters (256 bits). |
| FR-2 | The engine stores only the SHA-256 of each token, with the project, feature, created time, expiry and state, in a JSON file under `<engine home>/private/review-links.json` (schema `review-links/1.0`, H-0302). A token is compared in constant time (`crypto.timingSafeEqual` on the hashes). |
| FR-3 | The engine runs an HTTP server bound to `127.0.0.1` on the port set in `engine.yaml` (default 8743). It serves only `GET /r/<token>`, `GET /r/<token>/state` (JSON for the page's refresh check), `POST /r/<token>/answer`, and one fixed stylesheet and script. Any other path, and any unknown, expired or closed token, gets the same plain 404 with no body detail. |
| FR-4 | Every response carries `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Content-Security-Policy: default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`. The page loads nothing from another host. |
| FR-5 | The spec is rendered from the spec file at the commit the sign-off item names, with raw HTML in the Markdown escaped, never passed through, and links shown as text with their target, not followed automatically. The diff section (Expected behavior 2) compares that file with the version at the commit of the last sign-off item the owner saw for the feature. |
| FR-6 | One link covers one feature's sign-off across all its versions. A `changes` or `reject` answer leaves the link live; the next sign-off item for the same feature reuses it, and the page shows the new version. The link closes on Approve, the feature being cancelled any other way (F-015 FR-27), its expiry (OQ-2), or a revoke (FR-10). |
| FR-7 | `POST /r/<token>/answer` takes `{action, note?, confirm?, version}` as JSON. `action` is `approve`, `reject` or `changes`. `version` must equal the spec version on the page, so an answer to an older version is refused with "A newer version is ready; the page has been refreshed." `approve` and `reject` are recorded only with `confirm: true` (OQ-4). `changes` needs a `note` of 1 to 4,000 characters. `reject` takes an optional note up to 4,000 characters. The request must carry `Content-Type: application/json` and an `Origin` header equal to the page's own origin (`http://127.0.0.1:<port>`). |
| FR-8 | An answer goes through the same path as a console answer (F-021): the per-project lock, first answer wins, the issue is closed with "Recorded from the review link: <action>.", and the inbox record's history entry carries `source: "link"` (H-0300). After a final answer the page at that link shows only the outcome and its time, never the spec again. |
| FR-9 | `reject` on a Spec sign-off item sends the feature back to the start of its requirements interview (OQ-3, owner, 2026-11-28). The engine withdraws the item, returns the feature to the interview stage with a return of `why: "signoff_rejected"` (and the note, if any), and launches the analyst. The analyst's instructions, built in code as for `signoff_changes`, say: the owner rejected spec v<n>; run the full requirements interview again from the first question, using the rejected spec only as background and the note as the reason. The spec keeps its file and its version numbering (the next sign-off is v<n+1>), and its change log records the rejection. A `changes` answer, by contrast, keeps the interview going from the current spec. The Inbox item contract gains `reject` as a Spec sign-off action (H-0299), available in the console and on the issue too. |
| FR-10 | The console lists live review links (`links`) with project, feature, age and expiry, and revokes one (`links revoke F-nnn`). A revoked link gets the 404 of FR-3. A new link for that feature is made when the next sign-off item is filed, or at once with `links new F-nnn`. |
| FR-11 | A link expires 14 days after it was made (OQ-2). On expiry while the sign-off is still open, the engine makes a new link, updates the issue and console with it, and the old one gets the 404 of FR-3. |
| FR-12 | Each answer through a link shows in the console's event log as "<feature>: <action> from the review link at <time>". Every request with a wrong token is counted; more than 20 in a minute adds one console event line "Review link: <n> requests with unknown tokens in the last minute" at most once a minute. |
| FR-13 | When the review link is disabled, or the server can't bind its port, sign-off works exactly as today and the console says why there is no link. The engine never fails to start because of the review link. |
| FR-14 | The page works only on the owner's PC (OQ-1, owner, 2026-11-28: "PC only"). Links are `http://127.0.0.1:<port>/r/<token>`. The server answers only requests whose `Host` header is `127.0.0.1:<port>` or `localhost:<port>`, so a web page using DNS rebinding can't reach it. Nothing exposes the port beyond the PC; the engine never opens a tunnel or a firewall rule. In the console, `open S-nnnn` (or the key shown next to the link) opens the link in the default browser. |
| FR-15 | The page works in a browser window 360 px wide without sideways scrolling, and with scripts off it still shows the spec and buttons; only the auto-refresh needs the script. |

## 4. Acceptance criteria

| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given the link is enabled, when a Spec sign-off item is filed, then the console and the issue show a link whose token is 43 base64url characters, and `review-links.json` holds its hash, not the token. | FR-1, FR-2 |
| AC-2 | Given a live link, when it is opened, then the page shows the full spec text of the named commit, the readiness result and the three buttons, and the response has every FR-4 header. | FR-3, FR-4, FR-5 |
| AC-3 | Given a spec whose Markdown holds `<script>` and an `<img onerror>`, when the page renders, then both show as text. | FR-5 |
| AC-4 | Given an unknown, expired, revoked or closed token, or any other path, then the reply is the same 404 with the same body. | FR-3, FR-6, FR-10, FR-11 |
| AC-5 | Given a live link, when Approve is posted without `confirm: true`, then nothing is recorded; with it, the item is approved, the issue closes with the link wording, the record's history has `source: "link"`, and the link then shows only the outcome. | FR-7, FR-8 |
| AC-6 | Given a live link, when Request changes is posted with an empty note, it is refused; with a note, the changes go to the analyst as from the console, the link stays live, and `/state` reports `updating`. When the next sign-off item for the feature is filed, `/state` reports the new version and the page shows it with a "Changed since" section. | FR-6, FR-7 |
| AC-7 | Given the page shows v2 and v3 has been filed, when an answer for v2 is posted, then it is refused and nothing is recorded. | FR-7 |
| AC-8 | Given a live link on v3, when Reject is confirmed with a reason, then the feature is back in the interview stage, the analyst's instructions say to start the interview over with the reason, the link stays live and `/state` reports `updating`, and the next sign-off is v4 on the same link. | FR-6, FR-9 |
| AC-9 | Given the owner answered in the console first, when the page refreshes or a button is posted, then the page shows "Answered in the console" and nothing else is recorded. | FR-8 |
| AC-10 | Given a POST with a wrong `Origin` or a non-JSON content type, then it is refused. | FR-7 |
| AC-11 | Given a link made 14 days ago on an open sign-off, when the engine checks, then a new link replaces it in the issue and console and the old one returns 404. | FR-11 |
| AC-12 | Given `links revoke F-028`, then the link returns 404 and `links` no longer lists it. | FR-10 |
| AC-13 | Given the port is taken, when the engine starts, then it runs, sign-off items have no link, and the console says why. | FR-13 |
| AC-14 | Given 25 wrong-token requests in a minute, then the console event log has one warning line. | FR-12 |
| AC-15 | Given a 360 px wide viewport (Playwright), then `scrollWidth <= clientWidth`; with `javaScriptEnabled: false`, the spec and buttons still show. | FR-15 |

## 5. Constraints

- Node's built-in `http` and `crypto` modules for the server and tokens; no
  web framework. Markdown rendering uses a library already in the engine if
  there is one, else a maintained one with raw HTML off (picked at build,
  pinned, listed in the dev report).
- Works on Windows (the owner's PC) and Linux CI.
- The page is the engine's own static HTML, CSS and script; nothing from
  another host.

## 6. Edge cases

- The owner is away from the PC: the link can't be used (OQ-1). The console
  is reachable only on the PC too; the GitHub issue works from anywhere.
- The PC sleeps or the engine stops: the link can't be reached. The console
  and the issue still work; the link works again once the engine is back,
  unless it expired meanwhile (FR-11 runs on start).
- Two sign-off items for two features: two links, each covering its own
  feature only.
- The owner opens the link on two devices and answers on both: first answer
  wins (FR-8); the second sees the outcome.
- Request changes, then the analyst asks the owner a question instead of
  producing a new version: the page keeps saying "Updating" and adds "The
  analyst has a question for you in the console" when a Decision item for the
  feature is open.
- Another program or user on the PC that learns the token can read the spec
  and answer. That is the remaining risk (SR-1).
- A web page open in the owner's browser can't read or answer: it doesn't
  know the token, a cross-site POST fails the `Origin` check (FR-7), and DNS
  rebinding fails the `Host` check (FR-14).
- Abuse: guessing a 256-bit token is not feasible; wrong-token traffic is
  counted (FR-12).

## 7. Dependencies

F-011, F-015 (FR-27), F-021, F-023.

### Configuration changes needed before implementation

| Id | Change | Check | Status |
|---|---|---|---|

## 8. Assumptions

| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | Withdrawn in v2: no tunnel (OQ-1 "PC only"). | OQ-1 | Withdrawn |
| A-2 | Withdrawn in v2: the link doesn't work from a phone (OQ-1). | OQ-1 | Withdrawn |

## 9. Security considerations

| Id | Requirement | Source (analyst / Security and Testability Review) | Status |
|---|---|---|---|
| SR-1 | Risk the owner accepts: any program or person on the owner's PC that has the link can read the full spec and approve, reject or request changes as the owner; the record says only that the answer came from the link. Nobody off the PC can reach it (OQ-1). Revisit at Alpha alongside interview sign-in. | Analyst; W3C TAG, Good Practices for Capability URLs (2014 draft) §4.1 | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-2 | 256-bit tokens from a CSPRNG, stored only as SHA-256 hashes, compared in constant time (FR-1, FR-2). Exceeds the 64-bit minimum in the OWASP Session Management Cheat Sheet. | Analyst; OWASP Session Management Cheat Sheet | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-3 | No `Referer` leak, no caching, no indexing, no third-party content, no framing (FR-4). | Analyst; W3C TAG Capability URLs §4.1 | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-4 | Answers only by POST with JSON, a matching `Origin`, the current version and, for Approve and Reject, a confirm flag (FR-7, OQ-4), so a link preview or a cross-site form can't answer. | Analyst; OWASP CSRF Prevention Cheat Sheet | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-5 | The link closes on Approve, expires after 14 days (OQ-2), and can be revoked (FR-10). | Analyst; W3C TAG Capability URLs | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-6 | The spec never leaves the PC through this feature (OQ-1). The token never goes into a public repo, a log the engine writes, or the inbox record. | Analyst | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-7 | Spec Markdown is untrusted text: raw HTML escaped, links not auto-followed (FR-5). | Analyst | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-8 | The server binds only to `127.0.0.1` and checks the `Host` header (FR-14) against DNS rebinding. | Analyst; OWASP Server-Side Request Forgery / DNS rebinding guidance | Approved (owner, decision card, 2026-11-28 19:05Z) |
| SR-9 | The Markdown renderer is pinned, passes the engine's OSV check and runs with raw HTML off; an existing engine dependency is reused if there is one. | Security and Testability Review #1 | Approved (owner, decision card, 2026-11-28 19:11Z) |
| SR-10 | Request bodies over 16 KB get 413 unread; headers and body each have a 10 s limit; at most 8 open connections. | Security and Testability Review #2 | Approved (owner, decision card, 2026-11-28 19:11Z) |

## 10. Interface requirements

Text approved by the owner as drafted (decision card, 2026-11-28 19:11Z). H-0304 (ADR 0039) is applied in this spec's PR; H-0299 to H-0303 are applied in the build.

**H-0299, Inbox item v4.1 to v4.2 (minor), and F-011 FR-2.**
- Spec sign-off actions: Approve, Reject, Request changes, Defer
  (`actionsFor("spec")` gains `reject`). The command grammar already holds
  `/reject`, so it doesn't change.
- Reject on a Spec sign-off item is a risky action (F-011 FR-11). Its confirm
  target: the feature, the spec version, and "its requirements interview
  starts again".
- F-011 FR-2's Spec sign-off list reads "(Approve, Reject, Request changes,
  Defer)".
- Spec sign-off issue body: a new line at the end of the Summary section,
  `Review the full spec on the PC that runs the factory: <link>`, written
  only while a live link exists (OQ-5).

**H-0300, Inbox item v4.2, review link answers.**
- Owner history entries may have `source: link`, with `link_answer` (sha256
  of the local answer file's entry, `<engine home>/answers/<project>/<id>.<n>.json`,
  as for the console) and no `comment_id`, `reaction_id`, `actor_id`,
  `ref` or `signed_in`. `confirmed_by` may be `{ source: link }`.
- New engine comment: `Recorded from the review link: <action>.`
- Records keep `schema: inbox-record/4.0`; the new fields are optional.

**H-0301, Engine settings (`engine.yaml`) and its JSON Schema.**
```yaml
review_link:
  enabled: false   # true makes links for Spec sign-off items
  port: 8743       # 1024 to 65535; the server binds 127.0.0.1 only
```
Missing block: disabled. An invalid value stops the engine with the schema
error, as for the rest of `engine.yaml`; a taken port does not (FR-13).

**H-0302, Review links file v1.0 (new contract).**
`<engine home>/private/review-links.json`, never on `factory/state` or in a
repo. JSON Schema in `engine/src/schemas/review-links.ts`.
```json
{
  "schema": "review-links/1.0",
  "links": [{
    "token_sha256": "<64 hex>",
    "project": "<sha256(config path)[:16]>",
    "feature": "F-028",
    "created_at": "<ISO 8601>",
    "expires_at": "<created_at + 14 days>",
    "state": "live | updating | closed | revoked | expired",
    "item": "S-0007",
    "version": 3,
    "commit": "<spec commit the page shows>",
    "seen": { "version": 2, "commit": "<last commit the owner was shown>" }
  }]
}
```
`item`, `version` and `commit` are null while `state` is `updating`.

**H-0303, Engine control channel v1.9 to v1.10 (minor).** New methods, each
needing an approved console session (`inbox.open`) and scoped to its
project; `engine.json` capabilities list `"review_link"`.

| Method | Params | Result |
|---|---|---|
| `review_link.list` | `{ session }` | `{ links: [{ feature, state, created_at, expires_at, url }] }` |
| `review_link.revoke` | `{ session, feature }` | `{ revoked: true }`; no live link: -32001 |
| `review_link.new` | `{ session, feature }` | `{ url }`; no open sign-off for the feature: -32602 |

The console's `links`, `links revoke F-nnn`, `links new F-nnn` and `open
S-nnnn` call these. `url` is the only place the token leaves the engine
besides the issue line of H-0299.

**H-0304, ADR 0039: Spec sign-off from a link on the PC.** Records: a
capability link per feature sign-off (proposal 0036), served only on
`127.0.0.1` (OQ-1), living until Approve or 14 days (OQ-2); Reject restarts
the interview (OQ-3); the accepted risk SR-1, to be revisited at Alpha with
interview sign-in.

## 11. Readiness gate

- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit (A-1, A-2 withdrawn)
- [x] Blocking decisions resolved (OQ-1 to OQ-5, SR-1 to SR-10, H-0299 to H-0304 all approved)

Readiness gate passed 2026-11-28 (spec v9).

## 12. Change log

| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-11-28 | First draft from the owner's request and follow-up | — |
| 2 | 2026-11-28 | OQ-1 decided: the page works only on the PC. FR-14 rewritten (localhost link, `Host` check, `open` in the console); Tailscale removed; A-1, A-2 withdrawn; SR-1, SR-6, SR-8 narrowed | Owner (OQ-1, decision card) |
| 3 | 2026-11-28 | OQ-2 decided: a link lives until the final answer, at most 14 days (FR-6, FR-11 as drafted) | Owner (OQ-2, decision card) |
| 4 | 2026-11-28 | OQ-3 decided: Reject restarts the feature's requirements interview (FR-9, AC-8 rewritten; the link stays live through a Reject; Expected behavior 4 to 6) | Owner (OQ-3, decision card) |
| 5 | 2026-11-28 | OQ-4 decided: Approve and Reject need a second tap (FR-7 as drafted) | Owner (OQ-4, decision card) |
| 6 | 2026-11-28 | OQ-5 decided: the link shows in the console and in the private sign-off issue (FR-1, Expected behavior 1 as drafted). All open questions decided | Owner (OQ-5, decision card) |
| 7 | 2026-11-28 | Section 10: full drafts of H-0299 to H-0304; the history field is `source: link`, matching the console's `source: console` | — |
| 8 | 2026-11-28 | SR-1 to SR-8 approved; Security and Testability Review filed (`F-028-security-testability-review.md`): 0 Critical, 0 High; SR-9, SR-10 proposed; AC-11, AC-14 use the engine `Clock`; AC-15 tested with Playwright | Owner (SR-1 to SR-8, decision card, 19:05Z) |
| 9 | 2026-11-28 | SR-9, SR-10 and H-0299 to H-0304 text approved; ADR 0039 written (H-0304); readiness gate passed | Owner (decision card, 19:11Z) |
| 10 | 2026-11-28 | Spec v9 signed off; status Approved | Owner (decision card, 2026-11-28 19:13Z) |

## 13. Open questions for the owner

| Id | Question | Recommendation | Status |
|---|---|---|---|
| OQ-1 | How the phone reaches the page | A. Tailscale Funnel | Decided: D, PC only (owner, decision card, 2026-11-28 18:59Z) |
| OQ-2 | How long a link lives | A. Until the final answer, at most 14 days | Decided: A (owner, decision card, 2026-11-28 19:01Z) |
| OQ-3 | What Reject does | A. Cancels the feature (F-015 FR-27) | Decided: B, restart the interview (owner, decision card, 2026-11-28 19:02Z) |
| OQ-4 | Confirm step on the page | A. Second tap for Approve and Reject | Decided: A (owner, decision card, 2026-11-28 19:03Z) |
| OQ-5 | Where the link appears | A. Console and the private inbox issue | Decided: A (owner, decision card, 2026-11-28 19:04Z) |
