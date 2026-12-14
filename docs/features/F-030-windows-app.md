# Feature: Windows app for the factory

- **Id:** F-030
- **Status:** In development (approved v1: owner, 2026-12-13 04:48Z, decision card, as drafted; build in `docs/features/F-030-dev-report.md`)
- **Requested by / date:** Alex, 2026-12-12 ("I want to have a windows app
  for the factory client, similar to my headroom project built using C# and
  the dotnetsdk")
- **Spec version:** 2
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

The owner starts **Factory** (`SoftwareFactory.exe`, built by the factory
deploy). It finds the running engine through the engine index, connects to
the channel of every project the engine serves, and shows them all in one
window (owner, 2026-12-13, decision card):

- A **header strip**: the engine's state ("Connected", "Engine away:
  reconnecting in 8s (attempt 4)"), a summary across projects ("3 projects,
  2 features running, 1 item waiting"), and a project filter (All, or one
  project). A held project shows "<project>: on hold: <reason>".
- **Tabs**: Status, Inbox, Agents, Transcript, Log, each with a count when
  it has something new ("Inbox (2)"). Every row names its project.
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

The app has a tray icon (owner, 2026-12-13, decision card). Closing the
window keeps it running in the tray; when a new blocking item or interview
question arrives, a Windows notification names the project and the item,
and clicking it opens the app on that item. Quit from the tray menu or
Ctrl+Q ends it.

## 3. Functional requirements

| Id | Requirement |
|---|---|
| FR-1 | **Finding the engine.** The app reads the engine index `<engine home>/run/engine.json` (F-023 FR-12), re-reads it every 5 seconds, and connects to the channel of each project listed (FR-2). The engine home is found as the console finds it. It applies the same checks to the index and to the project's `engine.json` as the console: owner-only file, local `\\.\pipe\` path only, server SID is the owner's, listener pid matches (Engine control channel v1.1 Access; F-023 SR-5). |
| FR-2 | **All projects in one window (A-3).** The app opens one console session per project (`inbox.open`) and reads each project's `engine.status`, `inbox.list` and `engine.transcript`. Every row in Status, Inbox, Agents and Log names its project; the header's project filter (All, or one project) narrows every tab and is remembered. A project that appears in the index is added within 5 seconds; one that leaves is marked "stopped" and its rows go after 60 seconds. One project failing (refused, held, needing sign-in) never stops the others: its state shows in its rows and the Log. |
| FR-3 | **Status tab.** One row per feature from each project's `engine.status`: project, id, stage in words, activity in words (F-018 FR-14, F-021 FR-12), and for how long, refreshed every 5 seconds. Unknown activity codes show as "unknown", as the contract requires. |
| FR-4 | **Inbox tab.** The open inbox items of every project (blocking first, then Reviews, then priority, as `inbox.list` orders them; across projects, ties by project name) and the features whose analyst waits for the owner (F-021 FR-17), each with its kind, title, feature and category label. Opening an item calls `inbox.show` and shows every section, then any private detail, then its actions as buttons. Picking an action calls `inbox.answer`; a `confirm` result shows the confirm words and a code field (`inbox.confirm`); `already` and `changed` results are shown as the console shows them (F-021 FR-3 to FR-8). Review actions (agree, overrule with an option or own answer, more detail, later) work as F-027. |
| FR-5 | **Interview.** Opening a feature that waits for the owner opens its interview (`interview.open`, then `interview.next`), shows the waiting item whole, and replies with `interview.reply` using F-018's reply kinds: a pick from the offered options, free text (multi-line), or Approve / Reject / Stop for now on an assumption. A lost reply is handled as F-018 FR-13. Closing the item or the app calls `interview.close`. |
| FR-6 | **Agents tab.** One row per running agent session of every project from `engine.transcript`: project, feature, role, run time, and spend when the engine reports it. Selecting a row selects the agent the Transcript shows. An ended agent reads "ended" for 60 seconds and stays selectable, as F-024 FR-6. |
| FR-7 | **Transcript tab.** The selected agent's messages in full and one line per tool call (tool name and target), live, newest at the bottom; it follows the newest line unless the owner has scrolled up. Missed lines are counted ("(37 earlier lines not shown)"). The tab is shown only when switched on (View menu or Ctrl+T), as F-024 FR-7; reads are once a second while Agents or Transcript is shown and every 5 seconds otherwise. Tool output is never shown, because the engine never sends it. |
| FR-8 | **Log tab.** The app's own record, newest last with times: stage and activity changes, items opened and answered, disconnects and reconnects, errors. The last 1000 lines are kept in memory; nothing is written to disk. |
| FR-9 | **Reconnect.** At start and whenever the engine is away (no index, or no project's channel answers), the header shows the F-021 FR-16 messages with the countdown (1 s doubling to 60 s, without limit); the tabs keep their last content marked "(stale)" until the first `engine.status` after the reconnect answers. A new console session is opened, per project, when the engine no longer knows the old one. Nothing in flight is resent on its own. |
| FR-10 | **Held project.** When a project's `engine.status` reports `held`, the header shows "<project>: on hold: <reason>" and the Inbox shows only that project's hold item, answered as F-021 FR-18, which always needs the GitHub device sign-in. |
| FR-11 | **Sign-in.** When a project's `inbox.open` or `interview.open` returns `approval`, the project's rows say "Sign in to see this project" and, the app shows the user code and the verification address, opens the address in the default browser only when the owner clicks it, and waits with `interview.awaitApproval`, as the console does. The app asks for one sign-in at a time. |
| FR-12 | **Keys.** Every action has a key: Ctrl+1 to Ctrl+5 switch tabs, Enter opens the selected row, Escape closes the details pane, Ctrl+T switches the Transcript, Ctrl+P focuses the project filter, F5 refreshes now, Ctrl+Q quits. The app is fully usable with the keyboard alone. |
| FR-13 | **Window and settings.** Follows the Windows app theme (light or dark) and switches live. Window position and size, the pane sizes set with the splitters, the column widths, the project filter, whether the Transcript is shown and whether closing keeps the app in the tray are saved to `%APPDATA%\SoftwareFactory\settings.json` and restored at start. Nothing else is written to disk. |
| FR-14 | **Leaving.** Closing the window hides it to the tray (FR-17) while "Keep running in the tray" is on (default on); otherwise it quits. Quitting (Ctrl+Q, the tray menu's Quit, or closing with the setting off) closes every console and interview session (`inbox.close`, `interview.close`) and exits with code 0. |
| FR-15 | **Documentation.** `clients/windows/README.md` says how to build, test and run the app; the root README points to it. |
| FR-16 | **Delivery (A-2).** The factory deploy on the PC (update and build) also runs `dotnet publish clients/windows/src/App -c Release -r win-x64 --self-contained false` into `clients/windows/publish/`, which is ignored by git. The owner runs `clients\windows\publish\SoftwareFactory.exe`. It needs the .NET 10 Desktop Runtime, which the .NET 10 SDK includes. A deploy that runs while the app is open stops only if the exe is locked; it then says "Close the Factory app and deploy again" and builds nothing else differently. |
| FR-17 | **Tray and notifications (A-4).** The app shows a tray icon while it runs, with a menu: Open, Pause notifications for 1 hour, Quit. The icon shows a dot when anything waits on the owner. A Windows notification is shown once per item, when a blocking inbox item or an interview question first appears (not for items already open when the app starts, and not while the window is in front): "<project>: <kind> <id> needs your answer" and the item's title. Clicking it opens the window on that item. Notifications carry no section text or private detail. |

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
| AC-16 | Given two projects P and Q in the engine index, one item open in each, then the Inbox lists both with their project; filtering to P shows only P's; when Q is removed from the index, its rows say "stopped" and go after 60 seconds while P's stay. When P needs a sign-in and Q doesn't, Q's items are listed and answerable while P's rows say "Sign in to see this project". | FR-2, FR-11 |
| AC-17 | Given the app in the tray, when a blocking Decision opens in P, then one Windows notification reads "P: Decision <id> needs your answer" with the title and no section text; clicking it shows the window with the item open. An item open before the app started gives no notification; a second status read of the same item gives no second notification. | FR-17, SR-3 |
| AC-18 | Given "Keep running in the tray" on, closing the window leaves the process running with the tray icon; Quit from the tray menu closes the sessions and exits with code 0. | FR-14, FR-17 |
| AC-19 | Given a deploy on the PC, then `clients\windows\publish\SoftwareFactory.exe` exists and starts; `git status` shows nothing under `publish/`. | FR-16 |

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
- Tray icon and notifications use WPF's host of the Windows Forms
  `NotifyIcon` (balloon tips show as Windows notifications on Windows 10
  and 11), so no extra library is needed (A-6).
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
| CC-1 | `.github/workflows/windows-client.yml` (new): on `windows-latest`, `dotnet build` and `dotnet test` for `clients/windows/`, actions pinned by SHA, read-only token, run on changes under `clients/windows/` (H-0324). | — | Applied |
| CC-2 | Role policy: the developer and test engineer may write `clients/windows/**` and may run `dotnet build`, `dotnet test` and `dotnet restore` (H-0325). | developer may write clients/windows/README.md | Not applicable: the factory repo has no config repo or Role policy of its own; it is built in owner-approved Claude threads. Applies when a factory project builds this app. |

## 8. Assumptions

| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | The app's stack copies headroom's: .NET 10 LTS, WPF, CommunityToolkit.Mvvm, xUnit, App / Core / Native / Tests split. Recorded as ADR 0042 (H-0322). | Owner, 2026-12-12 ("similar to my headroom project") | Approved (owner, 2026-12-13 04:48Z, sign-off) |
| A-2 | Delivery: the deploy builds a framework-dependent exe; the owner runs it (FR-16). | Owner, 2026-12-13 00:05Z (decision card) | Approved |
| A-3 | One window shows every project the engine serves (FR-2). | Owner, 2026-12-13 00:05Z (decision card) | Approved |
| A-4 | The app has a tray icon and Windows notifications for new blocking items and interview questions (FR-17). | Owner, 2026-12-13 00:05Z (decision card) | Approved |
| A-6 | The tray icon and notifications use the Windows Forms `NotifyIcon` that ships with .NET (no new library), rather than `H.NotifyIcon.Wpf` or the Windows App SDK notification API; its notifications can't carry buttons, so the owner answers in the window. | Owner's rule: prefer existing tools | Approved (owner, 2026-12-13 04:48Z, sign-off) |
| A-5 | The JSON-RPC client is `StreamJsonRpc` if it passes S4.1 and handles one-message-per-line framing; otherwise our own reader on `System.Text.Json` (prefer an existing library). | Owner's rule: prefer existing tools | Approved (owner, 2026-12-13 04:48Z, sign-off) |

## 9. Security considerations

| Id | Requirement | Source | Status |
|---|---|---|---|
| SR-1 | All engine and agent text is shown as plain text only (`TextBlock`/`TextBox` `Text`, never parsed as XAML, Markdown or a hyperlink), with control characters, ANSI and OSC sequences and bidirectional override characters removed or shown visibly, inside an area marked as engine text. Buttons, the header and confirm prompts are drawn only from the app's own words and checked ids (as F-018 SR-1, SR-2 and F-024 SR-1). The only link the app opens is a sign-in `verification_uri` that is `https://github.com/` and only when the owner clicks it. | analyst | Approved (owner, 2026-12-13 04:48Z, sign-off) |
| SR-2 | The app applies every client check of Engine control channel v1.1 Access and F-023 SR-5: owner-only index and `engine.json` (checked through the file's ACL), local `\\.\pipe\` path only, pipe opened with `SECURITY_SQOS_PRESENT \| SECURITY_IDENTIFICATION` (`TokenImpersonationLevel.Identification`), server SID equals the owner's, listener pid equals the file's. It refuses otherwise. | analyst | Approved (owner, 2026-12-13 04:48Z, sign-off) |
| SR-3 | The app writes only its settings file (FR-13). Item text, private detail, transcripts and the log stay in memory and are never written to disk, a crash dump the app makes, or the settings file. A notification holds only the project name, item kind, id and title (cleaned as SR-1), never section text or private detail, because Windows keeps notifications in its notification centre. | analyst | Approved (owner, 2026-12-13 04:48Z, sign-off) |
| SR-4 | New libraries are pinned exactly in the project files with NuGet lock files (`RestorePackagesWithLockFile`), restored only from nuget.org (`NuGet.config` with `<clear />`), and pass the S4.1 review and CVE check (`dotnet list package --vulnerable` in CI) before they are added. | analyst | Approved (owner, 2026-12-13 04:48Z, sign-off) |

## 10. Interface requirements

| Id | Where | Change | Status |
|---|---|---|---|
| H-0322 | `docs/adr/0042-windows-app-stack.md` (new), `docs/adr/README.md`, `docs/architecture.md` | Record the app's stack (A-1) and its place: a second client of the control channel beside the console, Windows only. | Approved (owner, 2026-12-13 04:48Z); applied |
| H-0323 | `docs/interface-contracts.md` (Engine control channel) | "Used by" gains "Windows app (F-030)". No method changes. | Approved (owner, 2026-12-13 04:48Z); applied |
| H-0324 | `.github/workflows/windows-client.yml` | CC-1. | Approved (owner, 2026-12-13 04:48Z); applied |
| H-0325 | Role policy | CC-2. | Approved (owner, 2026-12-13 04:48Z); not applicable (see CC-2) |

## 11. Readiness gate

- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit
- [x] Blocking decisions resolved (approved, not deferred)

## 12. Change log

| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-12-13 | Draft from the owner's request 2026-12-12 23:59Z and his answers 2026-12-13 00:02Z (first version does everything the console does; code lives in the factory repo) and 00:05Z (deploy builds the exe; all projects in one window; tray icon and notifications). | Owner, 2026-12-13 04:48Z (decision card, approved as drafted, incl. A-1, A-5, A-6, SR-1 to SR-4, H-0322 to H-0325) |
| 2 | 2026-12-14 | FR-13: the pane sizes set with the splitters and the column widths are also saved to settings.json and restored at start (owner's request 2026-12-13 to resize every pane and column). | Owner, 2026-12-14 02:36Z (decision card, "Remember them") |
