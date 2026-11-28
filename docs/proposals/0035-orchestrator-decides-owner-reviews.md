# Proposal 0035: The orchestrator decides, the owner reviews afterwards

- **Raised:** 2026-11-28, by the owner: "based on the decisions that I have
  made so far, I want the orchestrator to make the majority of the
  decisions, with a review done by me, that doesn't block progress. I still
  want to make the security decisions. Feed the reviews into the same
  console, and show which decision was made, but if I decide to overrule
  it, then it may have to be reworked. Propose a mechanism to achieve this
  for me to approve before building it."
- **Category:** Product (who decides what), with Architecture and
  Interfaces parts listed in F-027 section 10
- **Status:** Proposed; choices 1 to 4 decided by the owner on
  2026-11-28. **On hold (owner, 2026-11-28 19:17Z):** the owner will
  approve it through F-028's spec review link once that is built. Nothing
  is built until then.
- **Feature spec:** `docs/features/F-027-orchestrator-decides-owner-reviews.md` (draft)
- **ADR:** 0038 is reserved. It is written once the owner decides, as
  `docs/adr/README.md` requires.

## What changes, plainly

Today every decision waits for the owner and blocks the work it belongs to.
With this proposal, a decision that the policy table marks as delegable is
made by the orchestrator at once, the work carries on with that answer, and
the decision appears in the owner's console (and as a GitHub issue) as a
**review**: what was asked, which option the orchestrator chose, and why.
The owner can agree, or overrule. An overrule puts the owner's answer in
place and sends the affected work back to be redone.

Security decisions do not change. They still go to the owner first and
still block.

## Rules this relaxes or amends

This is a deliberate change to rules the owner set. Approving the proposal
approves these amendments, and nothing else:

| Rule today | Source | After this proposal |
|---|---|---|
| Agents never answer on the owner's behalf; an assumption needs the owner's approval | Owner, 2026-11-10; spec 2.2, 3 ("No feature proceeds with unapproved assumptions") | For a **delegable** decision, the orchestrator answers. It answers as itself, never as the owner: records say `decided_by: orchestrator`, and an assumption it approves is marked "approved by the orchestrator, owner review open". Security-class decisions keep the old rule. |
| Architecture decisions belong to the owner, approved before implementation | Spec 7.1 | Delegable at the levels the project's setting covers, reviewed afterwards. A new third-party dependency stays the owner's (it is a supply-chain question, so Security class). |
| A blocking decision stops its feature until the owner answers | Spec 4.1, readiness check 6 | A delegable blocking decision is answered by the orchestrator, so it no longer waits. Readiness check 6 counts the orchestrator's answer as resolved. |
| Nothing significant changes silently | Spec 15 | Unchanged. A delegated decision is never silent: it is a review item in the console and on GitHub until the owner looks at it. |

Rules that stay exactly as they are: the five decision categories; code,
not a model, decides policy; agents report facts as JSON; decisions show in
the console and as GitHub issues with private detail only in the console;
risky actions need a confirmation step; credentials, releases and accepting
a risk are the owner's; change-controlled files need the owner's approval
for every edit.

## How it works

### 1. Code decides who decides

A new policy table, `engine/src/policy/decision-delegation.json`, read only
by code, lists every kind of decision the engine files and says whether it
is `owner` or `delegable`. A model never decides whether it may decide.

Two things are hard-coded in the engine and cannot be changed by the table:

- Every item in the **Security** category goes to the owner, except the
  two the owner moved to the orchestrator on 2026-11-28 (below).
- These always go to the owner: credentials and tokens, releases and tags,
  accepting a risk, MCP server and tool approvals, CI jobs (F-026),
  maturity promotions, configuration hygiene, spec sign-off, and the
  auto-merge hold (the orchestrator would be judging its own review).

Two Security items move to the orchestrator (owner, 2026-11-28 18:42Z):

- **Restarting a feature stopped for a rules breach.** The orchestrator
  signs off one restart per feature; the breach and its files are shown in
  the review. A second breach in the same feature comes to the owner and
  blocks, and the existing restart cap (F-016 SR-8) still applies.
  Residual risk: if the breach came from injected text in the feature's
  inputs, the restart runs the agent on the same input once more. The
  breaching writes are never committed, so the cost is one more run.
- **Held commands (role policy ask list), all of them.** The orchestrator
  may allow any held command, once, as the owner's approval does today.
  **Risk accepted by the owner (2026-11-28 18:43Z, decision card "All of
  them, risk accepted"):** a held command uses the owner's own credentials
  on his PC (`gh`, `ssh`, `git push`, `npm publish`, `terraform` and
  others), so a model lets another model act with his accounts, including
  pushing code, publishing packages, running commands on remote hosts over
  SSH and changing cloud resources. Text injected into a feature's inputs
  could steer both models, and many of these actions cannot be undone. The
  review shows the full command, role, feature and folder, and the
  orchestrator's reasons.

What the table marks delegable (recommended starting set):

| Decision | Filed by | Today |
|---|---|---|
| The validation judge's NEEDS HUMAN REVIEW | Engine, stage 8 | Product, blocking |
| Developer and test engineer disagree on a test | Engine, stage 6 | Product, blocking |
| "What next for F-nnn?" | Engine | Product, blocking |
| A dependency was cancelled | Engine | Product, blocking |
| A Product, Architecture, Interfaces or Assumptions decision an agent files after spec sign-off | Orchestrator, developer, test engineer, judge | Blocking or not, as filed |

The requirements interview stays entirely the owner's (owner, 2026-11-28,
scope card): every interview question and every assumption proposed in the
interview is answered by him, as today, and so is the spec sign-off. Only
decisions filed after sign-off, during the build, are delegable.

### 2. Facts can pull a decision back to the owner

When the orchestrator decides, it also reports facts about the decision as
JSON flags: does it touch credentials or secrets, authentication or
permissions, network access, a new third-party dependency, personal data, a
message or action outside the project, or something that cannot be undone?
Code reads those flags against the same policy table. Any flag the table
maps to `owner` turns the item into a normal blocking owner decision, filed
in the Security category when the flag is a security one. The orchestrator
reports; code decides.

### 3. How the orchestrator picks

One read-only orchestrator session per decision, with the item, its
sources (spec, diff, reports) and the project's earlier decisions. It
returns a JSON report (Agent report, `body.gate: decide`):

- the option it chose;
- its reasons, each pointing at a source;
- whether it agrees with the filer's recommendation, and why not if it
  doesn't;
- the fact flags of section 2.

Default behaviour: take the filer's recommendation unless the sources show
it is wrong. Code then checks the report: the choice must be one of the
item's options, the report must pass its schema, and no flag may route it
to the owner. If any check fails, the item goes to the owner as today. Only
then does the engine apply the choice, exactly as if the owner had picked
it.

### 4. Tied to maturity, per project

A new manifest setting, `settings.delegate_decisions_up_to`, works like
`settings.auto_merge_up_to` (F-015 FR-18): the highest maturity level at
which delegation happens, every lower level included. `none` is the
default, so nothing changes for a project until the owner sets it. At a
level above the setting, every item goes to the owner as today.

### 5. What a review looks like

In the console's Inbox window, a review sits with the other items, marked
**Review** and sorted after anything that blocks:

```
Review  D-0187  F-031: the validation judge needs your call       Product
  Decided by the orchestrator, 2026-11-28 18:40, policy v1
  Chosen: B. Treat the missing retry message as a spec gap and add it
  Recommended by the filer: B (agreed)
  Why: AC-4 names the message (spec line 88); the judge's finding 2 shows
       it is absent in src/retry.ts; option A would ship without it.
  Since then: F-031 went through stages 5 to 7; PR #212 is open.
  If you overrule: F-031 goes back to stage 5 with your option.
  [a] Agree   [o] Overrule...   [m] Ask for more detail   [d] Later
```

The GitHub issue is the same item, labelled `factory-review` as well as its
kind and category, with the chosen option and reasons; private detail stays
in the console, as for every item. The console's title line counts open
reviews ("3 to review").

Owner actions on a review:

- **Agree.** Closes it as agreed.
- **Overrule.** Pick another option (or type another answer). The console
  shows what will be redone and asks for confirmation (risky-action rule)
  before anything happens.
- **Ask for more detail.** The orchestrator adds its sources and reasoning
  in more depth. Nothing changes in the work.
- **Later.** Keeps it open, lower in the list. Not an agreement.

### 6. What overrule does

Code decides the rework from where the feature is now and what the decision
fed, using a table in the same policy file:

| What the decision fed | Feature not yet past that point | Feature already past it |
|---|---|---|
| The spec (a Product, Architecture, Interfaces or Assumptions decision filed during the build) | The owner's answer replaces it; nothing to redo | Analyst revises the spec with the owner's answer, the spec is signed off again, then stages 3 to 9 run again on the same branch |
| A build step (judge call, test disagreement, what next) | The owner's answer replaces it | The feature goes back to the stage that decision sent it from |
| Anything, and the PR has merged | — | The engine starts a rework run of the same feature on a new branch from `main` and opens a new PR that changes the code to the owner's answer. A revert is offered as a second choice in the overrule dialog, with its own confirmation. |

Later delegated decisions of the same feature that were made after the
overruled one are decided again during the rework, and their reviews are
updated, so the owner sees the new answers.

### 7. Reviews never block, but they don't vanish

An unreviewed decision never stops work and never expires into an
agreement. It stays open until the owner agrees, overrules, or the project
is promoted: a maturity promotion needs every review of that project closed
first, since promotion is where the owner signs off on the project's state.

### 8. Audit trail

The item's history (Inbox item, JSON) gains: `delegated` (policy table
version and the row that matched), `decided` (orchestrator report hash,
option, reasons), `effect_done`, and the owner's `review_agreed` or
`overruled` (old and new option, rework started). The orchestrator's report
is kept with the feature's other reports in the config repo. Nothing is
deleted when a review closes.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| **A. Delegate by policy table, review afterwards (recommended)** | Work never waits on non-security calls; code, not a model, draws the line; every decision visible and reversible | Rework when the owner overrules late; more items in the console |
| B. Orchestrator decides only when the owner is away longer than N hours | Owner keeps first say when present | Work still waits; the outcome depends on timing, which is hard to test and to explain |
| C. Orchestrator only pre-fills its choice; owner still approves | No rework ever | Still blocks; does not meet the ask |
| D. Let the orchestrator judge which decisions are security | Fewest owner items | Breaks "code decides policy"; a model could talk itself out of asking |

## Choices for the owner

Asked on decision cards, one at a time:

1. **Scope. Decided (owner, 2026-11-28 18:39Z):** the starting set in
   section 1, with the requirements interview, its assumptions and the spec
   sign-off staying entirely the owner's.
1b. **Held commands. Decided (owner, 2026-11-28 18:43Z, decision card):**
   all of them go to the orchestrator, risk accepted.
2. **Tie to maturity. Decided (owner, 2026-11-28 18:42Z, decision card):**
   the per-project setting of section 4, default `none`.
3. **Overrule after merge. Decided (owner, 2026-11-28 18:44Z, decision
   card):** a rework PR forward, with revert offered as a second choice.
4. **Unreviewed backlog. Decided (owner, 2026-11-28 18:45Z, decision
   card):** reviews never block; a project's reviews must be closed before
   it is promoted.
5. **Approve the proposal**, including the rule amendments above. F-027
   then goes through the full process (interview, Security and Testability
   Review, readiness) before any code.
