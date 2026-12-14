# F-032 development report

- **Feature:** F-032 Show the command and the agent's context on refused-call Security items, spec v1 (approved 2026-12-13 18:05Z)
- **Contracts:** Engine control channel v1.18 (H-0332), Refusal detail v1 (`f032.refusal-detail/1`, FR-3), approved 18:05Z
- **Branch:** `claude/project-thread-xq2srl`

## What was built

| Part | Where | Covers |
|---|---|---|
| Each refusal's whole call (every field, strings cut at 16 KB with the full length stated), the gate's reason, category, worktree, outside-content flag, one JSON file per refusal in `<engine home>/runs/<run>/refusals/` | `engine/src/evaluation/refusal-detail.ts`, `evaluation/monitor.ts`, `docs/schemas/refusal-detail-1.schema.json` | FR-1, FR-3, SR-1 |
| Context for the first voiding refusal of a role and model in a run: the system prompt as sent, the session's first turn, the run's last 20 live-transcript entries | `engine/src/agent/session.ts` (`GateRefusal.context`, `SessionInput.task`), `build/worker.ts`, `agent/reviewer.ts`, `agent/live-transcript.ts` (`recent`) | FR-2, SR-4 |
| The item: issue words name role, model, tool, category and run only; the call, task, steps, instructions, later refused calls and the session log are private sections, scrubbed for secrets by the inbox | `engine/src/engine.ts` (`monitorFor`, `escapeSections`), `evaluation/refusal-detail.ts` (`escapeAlertText`, `privateSections`) | FR-4, FR-5, SR-2, SR-3, SR-5 |
| Later refused calls in the run rewrite the item's private detail; no second item | `engine/src/inbox/store.ts` (`replacePrivate`), `evaluation/monitor.ts` (`onRepeat`) | FR-4 |
| Session log kept: the run's Claude Code `.jsonl` files copied to `<engine home>/private/<project>/sessions/<item>/` before the session home is deleted; over 50 MB keeps the newest 50 MB from a whole line | `engine/src/evaluation/session-log.ts`, `engine.ts` (`keepEscapeLogs`) | FR-6 |
| Deleted once the item is no longer open, or after 30 days; checked every 10 minutes and logged | `session-log.ts` (`sweepKeptLogs`), `engine.ts` (`watchEscapeLogs`) | FR-7 |
| Channel `inbox.sessionLog` (50 entries or 60,000 characters a page) and capability `refusal_context` | `engine/src/channel/methods.ts`, `constants.ts`, `docs/interface-contracts.md` | FR-8, H-0332 |
| Console: "Read the session log" in the item's menu, then Next page / Back to the item | `engine/src/mcp/operations.ts` (`inbox_log`), `terminal/interview.ts` | FR-8 |
| Windows app: "Open session log" button under the private detail, More for the next page; shown only when the engine lists `refusal_context` | `clients/windows/src/...Core/Channel/{Messages,ProjectClient}.cs`, `State/ProjectSession.cs`, `App/ItemViewModel.cs`, `MainWindow.xaml` | FR-8 |
| Hygiene | `docs/interface-contracts.md` (H-0332), `docs/features/F-024-windowed-console.md` FR-13 (H-0333), `docs/features/F-017-model-isolation-evaluation.md` SR-12 (H-0334) | H-0332 to H-0334 |

## Deviations and limits

1. **A kept log goes at the next 10-minute check after the answer, not at the answer itself (FR-7, AC-6).** Answers arrive from the console, from GitHub and from the orchestrator through several paths; one sweep that asks the inbox whether each item is still open covers all of them.
2. **Each private section shows at most 40,000 characters (FR-2).** That is the inbox's existing cap for private detail. The refusal file keeps up to 64 KB of the instructions and the task; only a longer role prompt is cut in the item.
3. **The task (first turn) is captured for the developer, the test engineer and the reviewers.** Those are the build sessions that make these items. For the analyst, web reader, classifier and orchestrator sessions the item shows their instructions and steps, and says the task wasn't captured for that kind of session.
4. **Runs in containers keep no session log.** Containers are dropped until Beta (ADR 0026), so only sessions on the PC are copied.
5. **H-0333 was applied to F-024 FR-13.** The live transcript's memory-only rule is F-024 FR-13; the spec drafted it as F-021 FR-18, which is where the code comment pointed. The spec, the comment and the hygiene row now name F-024 FR-13.
6. **The last steps include the refused call's own line.** The live transcript records a tool call before the gate decides on it.
7. **The console reads the log from a menu choice, not a single key (FR-8).** The item's answers are already a menu, so "Read the session log" is listed with them.
8. **Items filed before this build keep what they have (FR-9).** D-0096, D-0099 and D-0100 have no refusal files, steps or session logs; the engine has nothing more to add for them.

## Tests run locally

- Engine, new: `test/f032-refusal-context.test.ts` (13), covering AC-1 to AC-8. One new block in `test/f016-acceptance.test.ts` ("SR-3: inbox calls…") covers `inbox.sessionLog` over the channel.
- Engine, affected suites: agent, commands, evaluation-monitor, evaluation-outside, f020-schemas, f025-project-mcp, f031-console-code, live-transcript, host, channel, acceptance/mcp-tools, acceptance/terminal-f021, engine, f021-inbox, build-stage6, f027-delegation: all pass. Two expectations changed: the capability list (`refusal_context`) in `engine.test.ts` and the operation inputs (`inbox_log`) in `acceptance/mcp-tools.test.ts`.
- Engine typecheck (`npm run typecheck`) and build pass.
- Windows app: `SoftwareFactory.Client.Core.Tests` 67 passed (1 new: session log pages are cleaned and a bad entry is refused); the WPF app builds with `EnableWindowsTargeting`.
