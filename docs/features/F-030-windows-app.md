# Feature: Windows app for the factory

- **Id:** F-030
- **Status:** Draft
- **Requested by / date:** Alex, 2026-12-12 ("I want to have a windows app
  for the factory client, similar to my headroom project built using C# and
  the dotnetsdk")
- **Spec version:** 1
- **Depends on:** F-021 (console answers, reconnect FR-16, held projects
  FR-18), F-023 (one engine for all projects, engine index FR-12), F-024
  (windowed console, `engine.transcript`), F-027 (Review items)

## 1. Objective and business purpose

The console is the owner's preferred way to work with the factory, and F-024
gave it windows drawn in a terminal. A native Windows app does the same work
with a real window: it can be left open beside other work, resized, read at
a glance and used with the mouse as well as the keys. It is for the owner on
the Windows PC where the engine runs.

The first version does everything the console does (owner, 2026-12-13,
decision card) and nothing more. The console stays as it is.

## 2. Expected behavior

The owner starts **Factory** (`SoftwareFactory.exe`). It finds the running
engine through the engine index, connects to the project's channel, and
shows one window:

- A **header strip**: the project, the engine's state ("Connected",
  "Engine away: reconnecting in 8s (attempt 4)", "On hold: <reason>"), and a
  summary ("2 features running, 1 item waiting").
- **Tabs**: Status, Inbox, Agents, Transcript, Log, each with a count when
  it has something new ("Inbox (2)").
- A **side pane**, always visible, listing running features with their
  stage and running agents with their role, as F-024 FR-15.
- The selected tab's content.

Opening an inbox item shows it whole in a details pane with its actions as
buttons; notes and confirm codes are typed into fields there. Opening an
interview question shows the analyst's item and lets the owner reply as the
terminal interview does. Every answer goes through the same channel calls as
the console, so what is recorded is unchanged.

When the engine stops, the app keeps its last content marked "(stale)",
counts down and reconnects on its own, as the console does.

## 3. Functional requirements

| Id | Requirement |
|---|---|
| FR-1 | **Finding the engine.** The app reads the engine index `<engine home>/run/engine.json` (F-023 FR-12) and connects to the channel of the selected project (FR-2). It applies the same checks to the index and to the project's `engine.json` as the console: owner-only file, local `\\.\pipe\` path only, server SID is the owner's, listener pid matches (Engine control channel v1.1 Access; F-023 SR-5). |
| FR-2 | **Projects.** See A-3: <one window for all projects / one project per window>. Until the owner decides, the spec is written for one project at a time, picked from the projects in the engine index, with the last one remembered. |
| FR-3 | **Status tab.** One row per feature from `engine.status`: id, stage in words, activity in words (F-018 FR-14, F-021 FR-12), and for how long, refreshed every 5 seconds. Unknown activity codes show as "unknown", as the contract requires. |
| FR-4 | **Inbox tab.** The open inbox items (`inbox.list` order: blocking first, then Reviews, then priority) and the features whose analyst waits for the owner (F-021 FR-17), each with its kind, title, feature and category label. Opening an item calls `inbox.show` and shows every section, then any private detail, then its actions as buttons. Picking an action calls `inbox.answer`; a `confirm` result shows the confirm words and a code field (`inbox.confirm`); `already` and `changed` results are shown as the console shows them (F-021 FR-3 to FR-8). Review actions (agree, overrule with an option or own answer, more detail, later) work as F-027. |
| FR-5 | **Interview.** Opening a feature that waits for the owner opens its interview (`interview.open`, then `interview.next`), shows the waiting item whole, and replies with `interview.reply` using F-018's reply kinds: a pick from the offered options, free text (multi-line), or Approve / Reject / Stop for now on an assumption. A lost reply is handled as F-018 FR-13. Closing the item or the app calls `interview.close`. |
| FR-6 | **Agents tab.** One row per running agent session of the project from `engine.transcript`: feature, role, run time, and spend when the engine reports it. Selecting a row selects the agent the Transcript shows. An ended agent reads "ended" for 60 seconds and stays selectable, as F-024 FR-6. |
| FR-7 | **Transcript tab.** The selected agent's messages in full and one line per tool call (tool name and target), live, newest at the bottom; it follows the newest line unless the owner has scrolled up. Missed lines are counted ("(37 earlier lines not shown)"). The tab is shown only when switched on (View menu or Ctrl+T), as F-024 FR-7; reads are once a second while Agents or Transcript is shown and every 5 seconds otherwise. Tool output is never shown, because the engine never sends it. |
| FR-8 | **Log tab.** The app's own record, newest last with times: stage and activity changes, items opened and answered, disconnects and reconnects, errors. The last 1000 lines are kept in memory; nothing is written to disk. |
| FR-9 | **Reconnect.** At start and whenever the engine is away, the header shows the F-021 FR-16 messages with the countdown (1 s doubling to 60 s, without limit); the tabs keep their last content marked "(stale)" until the first `engine.status` after the reconnect answers. A new console session is opened when the engine no longer knows the old one. Nothing in flight is resent on its own. |
| FR-10 | **Held project.** When `engine.status` reports `held`, the header shows "On hold: <reason>" and the Inbox shows only the hold item, answered as F-021 FR-18, which always needs the GitHub device sign-in. |
| FR-11 | **Sign-in.** When `inbox.open` or `interview.open` returns `approval`, the app shows the user code and the verification address, opens the address in the default browser only when the owner clicks it, and waits with `interview.awaitApproval`, as the console does. |
| FR-12 | **Keys.** Every action has a key: Ctrl+1 to Ctrl+5 switch tabs, Enter opens the selected row, Escape closes the details pane, Ctrl+T switches the Transcript, F5 refreshes now, Ctrl+Q quits. The app is fully usable with the keyboard alone. |
| FR-13 | **Window and settings.** Follows the Windows app theme (light or dark) and switches live. Window position and size, the selected project and whether the Transcript is shown are saved to `%APPDATA%\SoftwareFactory\settings.json` and restored at start. Nothing else is written to disk. |
| FR-14 | **Leaving.** Closing the window or Ctrl+Q closes the console and interview sessions (`inbox.close`, `interview.close`) and exits. |
| FR-15 | **Documentation.** `clients/windows/README.md` says how to build, test and run the app; the root README points to it. |
| FR-16 | **Delivery.** See A-2. |
| FR-17 | **Notifications.** See A-4. |

## 4. Acceptance criteria

| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given an engine serving project P with one feature building and one blocking Decision open, when the app starts, then the header shows P, "Connected" and "1 feature running, 1 item waiting", the Status tab lists the feature with its stage and activity in words, and the Inbox tab reads "Inbox (1)". | FR-1, FR-3, FR-4 |
| AC-2 | Given an engine index or `engine.json` that is writable by another user, a pipe path that is not a local `\\.\pipe\` one, or a pipe whose server is not the owner, then the app does not connect and the header says which check failed. | FR-1, SR-2 |
| AC-3 | Given a Decision item, when the owner opens it, then every section is shown before the actions; picking an action records it as F-021 AC-1; an action that needs a confirm code shows the words and a code field, and a wrong code is refused with the engine's words. | FR-4 |
| AC-4 | Given an item answered on GitHub while it is open in the app, when the owner picks an action, then the app shows it was already answered on GitHub and with which action. | FR-4 |
| AC-5 | Given a Review item (F-027), then Agree, Overrule, More detail and Later are offered; Overrule offers the options and an own-answer field. | FR-4 |
| AC-6 | Given a feature whose analyst waits on an assumption, when the owner opens it, then the item is shown whole with Approve, Reject and Stop for now, and the reply is sent as F-018 AC-1. | FR-5 |
| AC-7 | Given two running agents, then Agents lists both; with the Transcript switched on, it shows only the selected agent's lines; selecting the other agent switches it. No tool output appears. | FR-6, FR-7 |
| AC-8 | Given the Transcript switched off, then `engine.transcript` is read every 5 seconds; switched on, once a second while Agents or Transcript is shown. | FR-7 |
| AC-9 | Given more than 500 entries since the last read, then the Transcript shows "(<n> earlier lines not shown)". | FR-7 |
| AC-10 | Given the engine stops, then the header counts down "Reconnecting in 1s (attempt 1)" doubling to 60 s, the tabs are marked "(stale)", and when the engine is back the mark goes after the first status answer, a new console session is opened, an item that opened meanwhile is listed, and the Log has both events. Given no engine at start, the app waits the same way. | FR-8, FR-9 |
| AC-11 | Given a held project, then the header shows "On hold: <reason>", the Inbox shows only the hold item and answering it asks for the GitHub sign-in. | FR-10, FR-11 |
| AC-12 | Given engine text holding control characters, ANSI or OSC sequences, bidirectional override characters, XAML or a URL, in an item, a status row or a transcript line, then it is shown as plain text: nothing is interpreted, no link is made from it, and it stays inside its own area marked as engine text. | SR-1 |
| AC-13 | Given the app closed with Ctrl+Q while a console session and an interview are open, then `inbox.close` and `interview.close` are called and the process exits with code 0. | FR-14 |
| AC-14 | Given every action in FR-12, then each can be done with the keyboard alone. | FR-12 |
| AC-15 | Given the Windows theme switched from dark to light while the app runs, then the app switches with it, and every text colour reaches WCAG 2.2 contrast 4.5:1 on its background in both themes. | FR-13 |

## 5. Constraints

- Stack as the owner's headroom app (A-1): C# on .NET 10 (LTS), WPF,
  `net10.0-windows`, x64; MVVM with `CommunityToolkit.Mvvm`; the built-in
  WPF controls, no third-party UI kit; xUnit for tests.
- Layout in the factory repo (owner, 2026-12-13, decision card):
  `clients/windows/` with `SoftwareFactory.Client.slnx`, a `Core` project
  (channel client, JSON-RPC framing, view state; no WPF, no Win32; fully
  unit-tested), a `Native` project (P/Invoke: pipe server SID and pid
  checks, file owner checks), an `App` project (WPF shell, view models,
  styles) and a `Tests` project. Shared build settings in
  `Directory.Build.props` (nullable on, warnings as errors, latest
  recommended analysis).
- JSON-RPC over the named pipe uses `StreamJsonRpc` only if it passes the
  S4.1 review and fits the line-delimited framing; otherwise
  `System.Text.Json` with a small line reader (A-5).
- The app uses the Engine control channel v1.16 as it is: no new or changed
  method.
- Windows 11 x64 only. The engine, the console and the rest of the factory
  stay cross-platform; nothing in them depends on the app.
- The app must not slow the engine: its reads are the console's reads.
- Public repo: no owner-specific path, project name or setting is
  committed; everything comes from the engine index at run time.

## 6. Edge cases

- The engine isn't running at start or restarts (FR-9).
- The engine index lists no projects: the app says so and keeps checking
  every 5 seconds.
- The selected project disappears from the index: the app says so and
  offers the projects that remain.
- An engine without the `transcript` capability: Agents and Transcript say
  "This engine can't show agents; update it"; the rest works.
- An engine whose channel version is older than the app needs: the header
  names both versions and says to update the engine.
- Another interview session holds the feature's lock: the app offers to
  take it over (`takeover: true`) only after the owner confirms.
- The console and the app are both open: the first answer recorded wins, as
  for GitHub and the console (F-021); the other sees `already`.
- **Abuse:** engine or agent text imitates a button, a confirm code or the
  header, or carries escapes or markup (SR-1).
- **Abuse:** another process on the PC creates a pipe or index file to
  impersonate the engine (SR-2).

## 7. Dependencies

- F-021, F-023, F-024 and F-027 (merged).
- .NET 10 SDK on the build machine and in CI (Windows runner).
- New libraries, each reviewed under S4.1 with a CVE check before it is
  added and pinned exactly: `CommunityToolkit.Mvvm`, `xunit`,
  `xunit.runner.visualstudio`, `Microsoft.NET.Test.Sdk`, and
  `StreamJsonRpc` if chosen (A-5).

### Configuration changes needed before implementation

| Id | Change | Check | Status |
|---|---|---|---|
| CC-1 | `.github/workflows/windows-client.yml` (new): on `windows-latest`, `dotnet build` and `dotnet test` for `clients/windows/`, actions pinned by SHA, read-only token, run on changes under `clients/windows/` (H-0324). | — | Pending |
| CC-2 | Role policy: the developer and test engineer may write `clients/windows/**` and may run `dotnet build`, `dotnet test` and `dotnet restore` (H-0325). | developer may write clients/windows/README.md | Pending |

## 8. Assumptions

| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | The app's stack copies headroom's: .NET 10 LTS, WPF, CommunityToolkit.Mvvm, xUnit, App / Core / Native / Tests split. Recorded as ADR 0042 (H-0322). | Owner, 2026-12-12 ("similar to my headroom project") | Pending |
| A-2 | Delivery: <pending owner's choice>. | Pending decision card | Pending |
| A-3 | Projects: <pending owner's choice>. | Pending decision card | Pending |
| A-4 | Notifications: <pending owner's choice>. | Pending decision card | Pending |
| A-5 | The JSON-RPC client is `StreamJsonRpc` if it passes S4.1 and handles one-message-per-line framing; otherwise our own reader on `System.Text.Json` (prefer an existing library). | Owner's rule: prefer existing tools | Pending |

## 9. Security considerations

| Id | Requirement | Source | Status |
|---|---|---|---|
| SR-1 | All engine and agent text is shown as plain text only (`TextBlock`/`TextBox` `Text`, never parsed as XAML, Markdown or a hyperlink), with control characters, ANSI and OSC sequences and bidirectional override characters removed or shown visibly, inside an area marked as engine text. Buttons, the header and confirm prompts are drawn only from the app's own words and checked ids (as F-018 SR-1, SR-2 and F-024 SR-1). The only link the app opens is a sign-in `verification_uri` that is `https://github.com/` and only when the owner clicks it. | analyst | Pending |
| SR-2 | The app applies every client check of Engine control channel v1.1 Access and F-023 SR-5: owner-only index and `engine.json` (checked through the file's ACL), local `\\.\pipe\` path only, pipe opened with `SECURITY_SQOS_PRESENT \| SECURITY_IDENTIFICATION` (`TokenImpersonationLevel.Identification`), server SID equals the owner's, listener pid equals the file's. It refuses otherwise. | analyst | Pending |
| SR-3 | The app writes only its settings file (FR-13). Item text, private detail, transcripts and the log stay in memory and are never written to disk, a crash dump the app makes, or the settings file. | analyst | Pending |
| SR-4 | New libraries are pinned exactly in the project files with NuGet lock files (`RestorePackagesWithLockFile`), restored only from nuget.org (`NuGet.config` with `<clear />`), and pass the S4.1 review and CVE check (`dotnet list package --vulnerable` in CI) before they are added. | analyst | Pending |

## 10. Interface requirements

| Id | Where | Change | Status |
|---|---|---|---|
| H-0322 | `docs/adr/0042-windows-app-stack.md` (new), `docs/adr/README.md`, `docs/architecture.md` | Record the app's stack (A-1) and its place: a second client of the control channel beside the console, Windows only. | Pending |
| H-0323 | `docs/interface-contracts.md` (Engine control channel) | "Used by" gains "Windows app (F-030)". No method changes. | Pending |
| H-0324 | `.github/workflows/windows-client.yml` | CC-1. | Pending |
| H-0325 | Role policy | CC-2. | Pending |

## 11. Readiness gate

- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [ ] Assumptions explicit (A-2 to A-4 wait on the owner)
- [ ] Blocking decisions resolved (approved, not deferred)

## 12. Change log

| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-12-13 | Draft from the owner's request 2026-12-12 23:59Z and his answers 2026-12-13 00:02Z (first version does everything the console does; code lives in the factory repo). | — |
