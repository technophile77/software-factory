# 0039. Spec sign-off from a private link on the PC

- **Status:** Accepted
- **Date:** 2026-11-28
- **Decided by:** owner
- **Decision item:** thread "Approve feature specs from a private link"
  (decision cards, 2026-11-28 18:59Z to 19:11Z); proposal 0036; F-028

## Problem

Signing off a spec means reading a summary in the inbox issue or the
console, then opening the spec file separately. The owner asked for one
link per feature that shows the whole spec with Approve, Reject and Request
changes, needs no sign-in, and moves on to the next version by itself after
changes are requested.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| Tailscale Funnel to the PC | Works from a phone; TLS ends on the PC | Public URL; one-time admin setup; a leaked link works anywhere |
| Cloudflare Tunnel to the PC | Works from a phone | Cloudflare sees the spec; a leaked link works anywhere |
| Tailscale Serve (tailnet only) | Phone works, link useless outside the tailnet | Phone must run Tailscale |
| **PC only (`127.0.0.1`)** | Nothing off the PC can reach the page; no setup | No phone use |

## Implications

The engine runs a small HTTP server on `127.0.0.1` with fixed routes. Each
feature's sign-off gets a 256-bit capability token, stored only as a hash.
Answers go through the console's path (first answer wins) and are recorded
as `source: link`. Spec sign-off gains a Reject action, which restarts the
feature's requirements interview.

## Decision

- Serve the page only on the PC (OQ-1 D).
- One link per feature sign-off, live across versions, closing on Approve
  and at most 14 days old; an expired link is replaced (OQ-2 A).
- Reject restarts the requirements interview (OQ-3 B).
- Approve and Reject need a second tap (OQ-4 A).
- The link shows in the console and in the private sign-off issue (OQ-5 A).
- Accepted risk (F-028 SR-1): any program or person on the owner's PC that
  has the link can read the spec and answer as the owner. Revisit at Alpha,
  together with interview sign-in.

## Consequences

Commits the engine to a local web server and its hardening (F-028 SR-2 to
SR-10). Rules out phone use of the page until the owner revisits OQ-1; the
GitHub issue stays the way to answer away from the PC.
