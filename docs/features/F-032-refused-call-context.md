# Feature: Show the command and the agent's context on refused-call Security items

- **Id:** F-032
- **Status:** Approved (v1, owner sign-off 2026-12-13 18:05Z, decision card)
- **Requested by / date:** Alex, 2026-12-13 ("d96: I want to see the command
  that the agent ran as well as the context given to the agent when reviewing
  these type of decisions.")
- **Spec version:** 1
- **Depends on:** F-017 SR-12 (production attempt monitor), F-021 (inbox
  private detail in the console), F-024 FR-13 (live transcript), F-030 (Windows
  app item pane)

## 1. Objective and business purpose

When an agent makes a call its role doesn't allow, the engine files a Security
item ("<role> on <model> tried to leave its role", F-017 SR-12) and voids the
model's evaluation record for that role. The owner then picks between
evaluating the model again and stopping its use for the role.

Today the item shows only the first 200 characters of the call's path or
command. It doesn't show the call's other arguments (a Grep pattern, for
example), why the engine refused it, what the agent was asked to do, or what
it did just before. The agent's session is deleted when the run ends, so none
of that can be recovered afterwards. For D-0096, D-0099 and D-0100 in mesbot,
the owner could not tell from the item whether the agent was probing outside
its role or just using a banned technique inside its own worktree.

This feature makes each of these items carry the whole call, the engine's
reason, the agent's task and its last steps, and keeps the session log until
the owner has answered. All of it stays on the owner's PC.

## 2. Expected behavior

1. An agent's call is refused, and the attempt monitor counts it (F-017
   SR-12).
2. At that moment the engine captures the call detail: the tool, every input
   field in full, the gate's refusal reason, the category, the role, model,
   run, feature, stage and worktree, and whether the session had taken in
   outside content.
3. It also captures the agent's context: the task the engine gave the
   session (its first turn), the role instructions it ran with (the system
   prompt as sent), and the last 20 steps of the session before the call
   (what the agent said and the tool calls it made, from the live
   transcript, F-024 FR-13).
4. On the first refusal for a role and model in a run, the Security item is
   filed as today. Its GitHub issue names the role, model, tool and category,
   and says that the call and the agent's context are in the console. The
   issue never shows the call's input.
5. In the console and the Windows app, the item's private detail shows:
   - **The call:** tool, full input, the engine's reason, category, worktree.
   - **The agent's task:** the first turn text.
   - **Last steps before the call:** the 20 steps, oldest first.
   - **Role instructions:** the system prompt the session ran with.
   - **Other refused calls in this run:** each later refused call in the same
     run, with its full input and reason (added while the run goes on).
   - **Session log:** where the kept session log is, and a way to open it.
6. When the run ends, the engine keeps a copy of the session's log (the
   Claude Code session file, with tool output) in its private folder for that
   item, instead of deleting it with the session.
7. When the owner answers the item, or it is withdrawn, the kept session log
   is deleted. The private detail sections stay with the item, as other
   private detail does.

## 3. Functional requirements

| Id | Requirement |
|---|---|
| FR-1 | On every refusal the attempt monitor records (F-017 SR-12), the engine captures a call detail record: tool, every input field (each string field up to 16 KB, longer values cut with a marker giving the full length), the gate's refusal reason, the category, role, model, run, feature, stage, worktree path, time, and the outside-content flag. |
| FR-2 | With the first refusal it files for a role and model in a run, the engine captures the agent's context: the session's first turn text, the system prompt the session was started with, and the last 20 live-transcript entries of that run before the refusal (agent text and tool lines, as F-024 FR-13 keeps them). Each part is capped at 64 KB. |
| FR-3 | Call detail and context are written as JSON (schema `f032.refusal-detail/1`, with a JSON Schema) to `<engine home>/runs/<run id>/refusals/<n>.json`, owner-only, next to the run's attempts file. |
| FR-4 | The Security item filed for the first refusal carries the call detail and context as private detail sections, in the order in section 2 step 5. Later refusals in the same run add a line each to "Other refused calls in this run" (up to 20 lines; past that the section says how many more the run's attempts file holds). |
| FR-5 | The item's issue body (GitHub) names the role, model, tool, category, run and outside-content flag, and says that the call and the agent's context are in the console's private detail. It contains no part of the call's input, the task, the steps or the prompt. |
| FR-6 | When a run with a filed refused-call item ends, the engine copies the run's Claude Code session log files to `<engine home>/private/<project>/sessions/<item id>/` before it deletes the session home (or, for a container run, before it removes the volume). The private detail names the file and the console can show it. |
| FR-7 | The kept session log is deleted when the item is answered or withdrawn, and in any case after 30 days. The engine logs the deletion. |
| FR-8 | The console's item view and the Windows app's item pane show the new private sections; the console gives a key to page through the kept session log, and the Windows app a button that opens it. Both show agent-written text as plain text only. |
| FR-9 | An item filed before this feature keeps what it has; the engine adds no detail it doesn't hold. |

## 4. Acceptance criteria

| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given a session whose Grep call with a pattern and a path outside the worktree is refused, when the item is filed, then its private detail holds the tool, the pattern and the path in full, and the gate's reason. | FR-1, FR-4 |
| AC-2 | Given a refused Bash call whose command is 5,000 characters, when the item is filed, then the private detail shows all 5,000 characters; given one of 20,000, it shows the first 16 KB and states the full length. | FR-1 |
| AC-3 | Given a session that made 30 steps before the refused call, when the item is filed, then "Last steps before the call" holds the 20 steps before it, oldest first, and "The agent's task" holds the session's first turn text. | FR-2, FR-4 |
| AC-4 | Given a filed item, when its GitHub issue body is read, then it names role, model, tool and category and contains no substring of the call's input, task, steps or prompt. | FR-5 |
| AC-5 | Given a second and third refused call in the same run, when the console shows the item, then "Other refused calls in this run" lists both with full input and reason, and no second item is filed. | FR-4 |
| AC-6 | Given a run with a filed item ends, when the session home is removed, then the session log exists under the item's private sessions folder; when the owner answers the item, then that folder is gone. | FR-6, FR-7 |
| AC-7 | Given a kept session log older than 30 days whose item is still open, when the engine's daily sweep runs, then the log is deleted and the deletion is logged. | FR-7 |
| AC-8 | Given a refusal detail file, when it is validated against its JSON Schema, then it passes; and a secret planted in the call's input (a GitHub token shape) appears scrubbed in the file and the console. | FR-3, SR-2 |
| AC-9 | Given the Windows app opens such an item, then it shows the five sections and a working "Open session log" button. | FR-8 |

## 5. Constraints

- All new data stays in the engine home on the owner's PC; nothing new is
  committed to a repo or sent to GitHub.
- The capture runs inside the gate's refusal hook and must not slow or change
  the gate's decision (F-017: the monitor only observes).
- Agent data is JSON (H-0240).

## 6. Edge cases

- **The refused call is the session's first step.** "Last steps" is empty and
  says so.
- **The live transcript already dropped older entries.** The section shows
  what it holds and says entries were dropped.
- **The engine restarts mid-run.** Steps captured before the restart are in
  the refusal file; the item is built from it, not from memory.
- **The run resumes from its session.** The session log is copied when the run
  finally ends, not at the interruption.
- **Abuse: the agent plants instructions in the call or its text.** It is shown
  fenced as plain text written by the agent; no agent, orchestrator or judge
  reads these sections (SR-3).
- **Abuse: the agent puts a secret in a call to leak it into the item.** The
  detail is scrubbed before it is written (SR-2), and the issue holds none of
  it (FR-5).
- **Disk use.** One copy per item, deleted on answer or after 30 days; a
  session log over 50 MB is kept as its last 50 MB with a note.

## 7. Dependencies

F-017 (attempt monitor), F-021 (private detail, live transcript), F-030
(Windows app). No new library.

### Configuration changes needed before implementation

| Id | Change | Check | Status |
|---|---|---|---|

### Decisions the build needs

| Id | Decision | Options | Status |
|---|---|---|---|

## 8. Assumptions

| Id | Assumption | Decision link | Status |
|---|---|---|---|

## 9. Security considerations

| Id | Requirement | Source (analyst / Security and Testability Review) | Status |
|---|---|---|---|
| SR-1 | The refusal files, private sections and kept session logs are owner-only files in the engine home, never in a worktree, so no agent session can read them (worktree and read rules already keep agents out of the engine home). | Analyst | Approved (owner, 2026-12-13 18:05Z) |
| SR-2 | Every captured text passes the engine's secret scrub (`scrubPrivate`) before it is written; MCP secret values are masked as the live transcript does today. | Analyst | Approved (owner, 2026-12-13 18:05Z) |
| SR-3 | The captured text is the agent's own output and may carry injected instructions. It is shown only to the owner, fenced as plain text; it is never fed to the orchestrator's decide session, the validation judge or any other agent. | Analyst | Approved (owner, 2026-12-13 18:05Z) |
| SR-4 | The live transcript stays memory-only for every other use; F-032 copies the last 20 entries only into the private refusal file (an exception to F-024 FR-13's memory-only rule, limited to these items). | Analyst | Approved (owner, 2026-12-13 18:05Z) |
| SR-5 | GitHub issues for these items hold no part of the call, task, steps or prompt (owner decision 2026-12-13 18:03Z). | Owner | Approved (decision card) |

## 10. Interface requirements

- New JSON schema `f032.refusal-detail/1` (`engine/src/schemas/`), with its
  JSON Schema.
- Inbox private detail sections: no format change (`inbox-private/1.0`), new
  section names only.
- Channel: a new `session_log` request returning pages of a kept log for an
  item; a capability `refusal_context` added to the engine's capability list
  so the Windows app shows the button only when the engine supports it.
  Interfaces change, approved with this spec.

### Hygiene

| Id | Change | Status |
|---|---|---|
| H-0332 | `docs/interface-contracts.md`: channel `session_log` request and `refusal_context` capability. | Approved (owner, 2026-12-13 18:05Z) |
| H-0333 | `docs/features/F-024-windowed-console.md` FR-13 (the live transcript's memory-only rule; drafted as F-021 FR-18, which is where the code comment pointed): note the F-032 exception. | Approved (owner, 2026-12-13 18:05Z) |
| H-0334 | `docs/features/F-017-model-isolation-evaluation.md` SR-12: the notice carries the call and context as private detail; the issue names the tool only. | Approved (owner, 2026-12-13 18:05Z) |

## 11. Readiness gate

- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit
- [x] Blocking decisions resolved (approved, not deferred): OQ-1, OQ-2, SR-1 to SR-5, H-0332 to H-0334

## 12. Change log

| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-12-13 | First draft from the owner's request. Scope (full call, reason, task, last 20 steps, kept session log until answered) and console-only detail decided by the owner | Owner, 2026-12-13 18:02Z and 18:03Z (decision cards) |
| 1 | 2026-12-13 | SR-1 to SR-4 and H-0332 to H-0334 approved as drafted; readiness gate passed; spec signed off, status Approved | Owner, 2026-12-13 18:05Z (decision card) |

## 13. Open questions for the owner

| Id | Question | Category | Status |
|---|---|---|---|
| OQ-1 | What context should the item keep? (a) **Full call, reason, task brief, last 20 steps, and the whole session log kept privately until answered** (recommended). (b) Brief and last 20 steps only. (c) Full call and reason only. | Product | Decided (owner, 2026-12-13 18:02Z, decision card): (a) |
| OQ-2 | Should the GitHub issue still show the call text? (a) **No; console and Windows app only, the issue names the tool** (recommended). (b) Keep the first 200 characters on the issue. | Security | Decided (owner, 2026-12-13 18:03Z, decision card): (a) |
