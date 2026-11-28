# Proposal 0036: Sign off a spec from a private link

- **Raised:** 2026-11-28, by the owner: "when I am approving a feature, the
  factory should generate a URL that displays the complete specification for
  the feature, and an approve, reject, change buttons. The change should also
  have a text box for me to describe the changes I want. The URL should be
  generated for each with a hard to guess string so no sign-in is required."
  Added the same day: "The page should show updating after a change is
  requested, and it should refresh when the new version is available with the
  same decisions."
- **Category:** Security (a link that acts without sign-in), Architecture
  (where the page is served from), Interfaces (new action, record field,
  settings block)
- **Status:** Decided (ADR 0039). OQ-1 decided: D, PC only (owner, decision card,
  2026-11-28 18:59Z); OQ-2 decided: A (19:01Z); OQ-3 decided: B, restart the
  interview (19:02Z); OQ-4 decided: A (19:03Z); OQ-5 decided: A (19:04Z). Choices OQ-1 to OQ-5 go to the owner one decision card at
  a time. The feature spec is `docs/features/F-028-spec-review-link.md`.
- **Related:** F-011 (inbox on GitHub issues, FR-11 confirm step), F-015
  FR-27 (cancel a feature), F-018 / F-021 (console answers, first answer
  wins, sign-in is a per-project setting), F-027 / proposal 0035 (spec
  sign-off stays the owner's)

## The problem

A spec sign-off today is answered in the console or with a comment or
reaction on a GitHub issue. Neither shows the whole spec: the issue holds a
summary, and reading the full spec means opening the Markdown file in the
repo. On a phone that is slow, and there is no single place that shows the
spec next to the buttons.

## What a capability link is, and its risks

A link that works without sign-in is a *capability URL*: whoever has the
link can do what it allows. W3C's TAG describes the pattern and its risks in
[Good Practices for Capability URLs](https://www.w3.org/TR/capability-urls/)
(First Public Working Draft, 2014, not a standard): URLs end up in browser
history, synced history, server logs, `Referer` headers, email and chat
previews, and URL shorteners, so they are hard to keep secret. Password-reset
links are the everyday example.

Plainly, the risks the owner would accept:

1. **Anyone who gets the link can read the whole spec and approve, reject or
   request changes as the owner.** Nothing ties the click to the owner. The
   factory records that the answer came from the link, not who clicked.
2. **The link can leak** through anything that sees the URL: email
   notifications of the inbox issue, a phone's synced browser history, a
   screenshot, a forwarded message.
3. **The spec of a private project travels over the link.** Where the page is
   served from decides who else can see it (OQ-1).
4. **The page only works while the PC is on and the engine is running**, if
   it is served from the PC (OQ-1). When it isn't, the console and the
   GitHub issue still work.

Mitigations in the spec (none removes risk 1): a 256-bit random token (OWASP's
Session Management Cheat Sheet asks for at least 64 bits of entropy for a
session id), the link dies after a final answer, a maximum age (OQ-2),
`Referrer-Policy: no-referrer`, `Cache-Control: no-store`, `noindex`, no
third-party scripts or fonts on the page, actions by POST only, a confirm step
on Approve and Reject (OQ-4), revoke from the console, and every answer
recorded with `via: link` and shown in the console.

## Choices for the owner

### OQ-1. How the phone reaches the page (Architecture, Security)

The engine serves the page itself on the PC (127.0.0.1). The question is how
a browser elsewhere reaches it.

| Option | What it means | Who else sees the spec |
|---|---|---|
| **A. Tailscale Funnel (recommended)** | One public `https://<pc>.<tailnet>.ts.net` address that forwards to the engine. Free on all Tailscale plans. One-time setup in an Administrator console on Windows. | Nobody: TLS ends on the PC; Tailscale's docs say its Funnel relay "cannot decrypt data sent over this proxy". |
| B. Cloudflare Tunnel | Same idea through Cloudflare. | Cloudflare: TLS ends at Cloudflare's edge. |
| C. Tailscale Serve (tailnet only) | Only devices signed in to the owner's tailnet can open it. The phone needs the Tailscale app on. | Nobody, and the link alone is useless to anyone outside the tailnet. Strongest, but the phone app is a sign-in of sorts. |
| D. PC only | `http://127.0.0.1:<port>`. | Nobody. No phone use. |

Source for A: Tailscale Funnel docs, checked 2026-11-28
(`tailscale.com/docs/features/tailscale-funnel`): beta, "available for all
plans", ports 443, 8443 and 10000 only, non-configurable bandwidth limits,
Windows needs an Administrator console.

**Decided: D, PC only** (owner, 2026-11-28). Risks 2 to 4 above shrink to
the PC itself: nothing off the PC can reach the page.

Recommendation was A: it is an existing tool (no server of our own), no third
party can read the spec, and no sign-in is needed, which is what the owner
asked for.

### OQ-2. How long a link lives (Security)

The owner's follow-up means one link covers every version of one feature's
sign-off: after "Request changes" the same page shows the next version.

- **A (recommended).** Valid until the final answer (Approve or Reject), and
  at most 14 days from when it was made. After 14 days the engine makes a
  new link and puts it where the old one was; the old one stops working.
  **Decided: A** (owner, decision card, 2026-11-28 19:01Z).
- B. Until the final answer, no time limit.
- C. 24 hours, then a new link.

### OQ-3. What Reject does (Product)

Spec sign-off has no Reject today (F-011 FR-2: Approve, Request changes,
Defer).

- **A (recommended).** Reject cancels the feature, as `cancel F-nnn` does
  (F-015 FR-27): final, branches and spec kept, reason recorded. The text box
  is optional and becomes the reason.
- B. Reject sends the feature back to the start of its interview.
- C. Reject only closes the item; the feature stays blocked until the owner
  acts in the console.

**Decided: B** (owner, decision card, 2026-11-28 19:02Z). The link stays
live through a Reject and shows the next version when it is ready.

### OQ-4. A confirm step on the page (Security)

F-011 FR-11 makes spec-sign-off Approve a risky action with a second step.

- **A (recommended).** Approve and Reject each need a second tap on the
  page ("Confirm: approve F-028 v3, development starts"). Request changes
  needs the text box filled, no second tap.
- B. One tap for each button.

**Decided: A** (owner, decision card, 2026-11-28 19:03Z).

### OQ-5. Where the link appears (Security)

After OQ-1 (PC only), the link works only on the PC, so a copy elsewhere
lets nobody in unless they are on the PC.

- **A (recommended).** In the console and in the spec sign-off issue in the
  project's private config repo, so it is one click away wherever the owner
  reads the item on the PC.
- B. In the console only.

**Decided: A** (owner, decision card, 2026-11-28 19:04Z).

## Not in scope

Other inbox kinds (decisions, hygiene, maturity) keep their current paths.
The same page could serve them later as a separate feature.
