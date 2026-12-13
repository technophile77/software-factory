# F-030 development report

- **Feature:** F-030 Windows app for the factory, spec v1 (approved 2026-12-13 04:48Z)
- **Contracts:** Engine control channel v1.16, unchanged; engine index `engine-index/1.0` (F-023 FR-12, H-0257) built here; ADR 0042 (H-0322)
- **Branch:** `claude/project-thread-yqw04l`

## What was built

| Part | Where | Covers |
|---|---|---|
| Engine index `<engine home>/run/engine.json`: each served project's name, config repo, channel version, capabilities, channel, and `held`; rewritten when a project's channel comes or goes, removed at stop; JSON Schema | `engine/src/engine.ts`, `engine/src/schemas/engine-index.ts`, `docs/schemas/engine-index-1.schema.json`, `docs/interface-contracts.md` | F-023 FR-12, SR-5; F-030 FR-1 |
| Channel client: line-delimited JSON-RPC with the 1 MiB frame limit, timeouts, notifications ignored; strict readers that fail closed on anything off the contract; checked ids, inbox ids and action ids; sign-in shown only for GitHub's device address and a well-formed code | `clients/windows/src/SoftwareFactory.Client.Core/Channel/` | FR-1, FR-4 to FR-7, FR-11, SR-1 |
| Text cleaning with the console's rules (escape sequences whole; controls, format, private use, unassigned, surrogates, separators and invisible characters dropped) | `Core/Text/EngineText.cs` | SR-1 |
| All projects in one window: index read every 5 s, one session per project, a project that leaves marked "stopped" and dropped after 60 s; per-project console session, sign-in, hold, reconnect with 1 s doubling to 60 s, "(stale)" until the first status answers; Log of 1000 lines in memory | `Core/State/` | FR-2, FR-3, FR-8 to FR-11 |
| Notifications decided by code: once per item, never for what a project shows on its first read | `Core/State/NotificationTracker.cs`, `FactoryState.cs` | FR-17 |
| Interview choices as the terminal interview offers them; replies with a kept reply id, never resent on their own | `Core/Interview/` | FR-5 |
| Pipe and file checks: local `\\.\pipe\` only, identification-only impersonation, server pid equals the index's, server process runs as the owner; index owned by the owner and writable only by the owner, SYSTEM and Administrators | `clients/windows/src/SoftwareFactory.Client.Native/` | FR-1, SR-2 |
| WPF window: header, project filter, tabs with counts, side pane, details pane for items and interviews, keys, settings file, light and dark palettes that follow Windows live, tray icon with a dot and Windows notifications | `clients/windows/src/SoftwareFactory.Client.App/` | FR-2 to FR-17 |
| CI: build, locked restore, vulnerable-package check and tests on `windows-latest` | `.github/workflows/windows-client.yml` (merged with the spec) | CC-1, SR-4 |

## Deviations and limits

Deviations 1 to 5 approved by the owner as built (decision card, 2026-12-13 05:17Z).

1. **The engine index was not built before.** F-030 FR-1 reads the index of
   F-023 FR-12, which the owner approved on 2026-11-19 but which had never
   been built. It is built here as F-023 specified it; its contract text
   (H-0257, "text drafted at build") is now in the Engine control channel
   section.
2. **A-5: own JSON-RPC reader, not StreamJsonRpc.** The S4.1 review of
   StreamJsonRpc 2.26.154 found twelve dependencies, among them two
   MessagePack serializers and Newtonsoft.Json, for a client that only
   sends requests and reads answers one line at a time. The approved
   fallback, a small reader on `System.Text.Json`, has no dependency at all.
3. **Publish command.** FR-16 names `dotnet publish ... -r win-x64
   --self-contained false`. Passing `-r` changes the RID of every project
   the app references and breaks the locked restore, so the App project
   sets `win-x64` and framework-dependent itself and the deploy runs
   `dotnet publish src/SoftwareFactory.Client.App -c Release -o publish`.
   The result is the same exe.
4. **CC-2 (Role policy) does not apply** to this repo: it has no config
   repo of its own. A factory project that builds this app needs it.
5. **Found, not fixed: `agree_all` is offered but refused.** `inbox.show`
   lists `agree_all:<n>` on a Review alike to others (F-027 FR-19 b), but
   `inbox.answer`'s action pattern doesn't accept it, so the console and the
   app both get "action must be an inbox action". The app shows the
   engine's refusal. This is an engine bug for its own fix.
6. **Transcript memory.** The app keeps at most 2000 lines per running
   agent and drops a run's lines when the engine stops listing it.
7. **Windows tests run in CI, not here.** This build ran in a Linux
   container: the Core tests ran here; the Windows tests (pipe and file
   checks, view models) and the WPF window run only on Windows, so CI on
   `windows-latest` is their first run.
8. **Icon.** The tray uses Windows' generic application icon, with a dot
   while anything waits. A designed icon can come later.

## Library review (S4.1, S4.4)

| Package | Version | Use | Review |
|---|---|---|---|
| CommunityToolkit.Mvvm | 8.4.2 | App: observable objects and commands | .NET Foundation, MIT; no dependencies on .NET 8 and later; no install scripts; no known CVEs (`dotnet list package --vulnerable`, 2026-12-13); the owner's headroom app uses the same version |
| xunit | 2.9.3 | Tests only | .NET Foundation, Apache-2.0; no known CVEs |
| xunit.runner.visualstudio | 3.1.4 | Tests only | as above |
| Microsoft.NET.Test.Sdk | 17.14.1 | Tests only | Microsoft, MIT; no known CVEs |

All are pinned exactly, locked with `packages.lock.json`, restored only from
nuget.org (`NuGet.config` clears other sources), and CI fails on any
vulnerable package, transitive ones included.

## Tests run locally

- `dotnet test tests/SoftwareFactory.Client.Core.Tests` (60 passed): text
  cleaning, words, backoff, notifications, interview choices, index
  parsing, channel framing and limits, every answer result, sign-in
  checks, all projects, a project leaving, engine restart and new session,
  held project, sign-in in one project while another works, answers and
  closing every session.
- `dotnet build SoftwareFactory.Client.slnx -c Release` and
  `dotnet restore --locked-mode` (all five projects, including the Windows
  ones, compile with warnings as errors).
- `npx vitest run test/f023-project-files.test.ts -t "engine index"` (2
  passed) and `npx vitest run test/f020-schemas.test.ts` (19 passed);
  `npx tsc --noEmit`.
- `python scripts/check_docs.py`, `python scripts/check_placeholders.py`.
