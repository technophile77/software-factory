# 0038. The orchestrator decides non-security build decisions; the owner reviews afterwards

- **Status:** Accepted
- **Date:** 2026-11-28
- **Decided by:** owner
- **Decision item:** decision cards in the project thread "Let the orchestrator decide with my review", 2026-11-28 18:39Z to 23:43Z; proposal 0035

## Problem
Every decision waited for the owner and blocked its feature. The owner wants
the orchestrator to make most decisions, reviewed by him afterwards without
blocking, while security decisions stay his.

## Options considered
| Option | Pros | Cons |
|---|---|---|
| Delegate by a JSON policy table read by code, review afterwards | Work never waits on non-security calls; code draws the line; every decision visible and reversible | Rework when the owner overrules late; more items to read |
| Orchestrator decides only when the owner is away | Owner keeps first say when present | Still waits; timing-dependent, hard to test |
| Orchestrator pre-fills, owner approves | No rework | Still blocks |
| A model judges what is security | Fewest owner items | Breaks "code decides policy" |

## Implications
The owner's rule that agents never answer for him is relaxed for delegable
decisions: the orchestrator answers as itself, recorded as such, never as the
owner's approval. Spec sections 2.2, 3, 4.1 and 7.1 are amended to match for
decisions filed after spec sign-off. Held commands use the owner's own credentials;
letting the orchestrator allow those outside his list is a risk he accepted.
Overrules can cost rework, including a rework PR after merge.

## Decision
- A JSON policy table read only by code (`decision-delegation.json`) marks
  each decision source `owner` or `delegable`; a floor in code keeps
  Security items, credentials, releases and tags, accepting a risk, MCP
  approvals, CI jobs, hygiene, maturity promotions, spec sign-off and the
  auto-merge hold with the owner.
- The requirements interview, its assumptions and spec sign-off stay the
  owner's. Delegable: build-time decisions (judge calls, test disputes, what
  next, cancelled dependency) and Product, Architecture, Interfaces or
  Assumptions decisions filed after sign-off.
- Restarting after a rules breach (one per feature; a second breach goes to
  the owner) moves to the orchestrator. Held commands: `gh`, `ssh`, `terraform`, `aws`, `az`, `gcloud`, `gsutil`, `bq`, `kubectl`, `helm`, `pulumi` and `railway` stay the owner's; `git push`, `npm publish`, `twine upload`, `cargo publish`, `vercel`, `netlify`, `fly`/`flyctl`, `heroku`, `doppler`, `op`, `vault`, `npm login`, `git credential` and `gam` are refused to agents outright; the orchestrator may allow the rest (today `docker` and `git remote`), and code refuses any it reports as using the owner's credentials (owner, 2026-11-29, narrowing his 2026-11-28 choice before this ADR merged). The risk of the rest is accepted by the owner.
- The orchestrator reports its choice, reasons and fact flags as JSON; code
  applies it only when the report passes, and sends flagged items to the
  owner.
- Per-project setting `settings.delegate_decisions_up_to`, default `none`.
- Reviews appear in the console and as `factory-review` issues; Agree,
  Overrule (with confirmation and rework), Ask for more detail, Later.
- Overruling merged work starts a rework PR; revert is a second choice.
- Reviews never block; a project's reviews must be closed before promotion.

## Consequences
F-027 specifies and builds this through the full process. The changes to
`CLAUDE.md`, `docs/`, `agents/` and the contracts are hygiene items H-0292 to
H-0298, each approved before it is applied. Until F-027 is built, nothing
changes in how decisions reach the owner.
