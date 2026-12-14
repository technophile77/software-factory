# Factory for Windows

A native Windows app for the software factory (F-030, ADR 0042). It does
everything the console (`factory-engine inbox` and `interview`) does, for
every project the engine serves, in one window:

- **Header**: the engine's state (connected, or the reconnect countdown),
  a summary ("3 projects, 2 features running, 1 item waiting"), each
  project's state, and a project filter (All projects, or one).
- **Tabs**: Status, Inbox, Agents, Transcript (when switched on) and Log.
  Every row names its project.
- **Side pane**: the running features with their stage and the running
  agents with their role, always visible on the right.
- **Decision pane**: in the Inbox tab, the list of items is on top and the
  selected one is shown whole below it (its sections, then private
  detail, then its actions as buttons), or a feature's interview question
  with its choices. Selecting a row, or Enter, shows it; Escape empties
  the pane and puts focus back on the list. Answers go through the same
  channel calls as the console, so what is recorded is the same;
  whichever answer comes first (GitHub, console, app or review link) counts.
- **Resizing**: drag the bar between the Inbox list and the decision, between
  the tabs and the side pane, or between the side pane's two lists; or focus a
  bar (Tab) and press the arrow keys. Every table column can be dragged by its
  header edge. The pane sizes and column widths are saved when the app quits
  and restored at start (F-030 FR-13).
- **Tray icon**: closing the window keeps the app in the tray. A new
  blocking item or interview question shows a Windows notification with
  the project, the item's kind, id and title (never its text); clicking it
  opens the item. The tray menu has Open, Pause notifications for 1 hour,
  and Quit.

Engine and agent text is shown as plain text only, in boxes marked as
engine text: nothing in it is a link, markup or a button.

## Prerequisites

- Windows 11, x64
- [.NET 10 SDK](https://dotnet.microsoft.com/download/dotnet/10.0) to build;
  the .NET 10 Desktop Runtime (included in the SDK) to run
- A running engine (`factory-engine start`)

## Build, test, run

From `clients/windows`:

```
dotnet build
dotnet test
dotnet run --project src/SoftwareFactory.Client.App
```

The factory deploy builds the app with:

```
dotnet publish src/SoftwareFactory.Client.App -c Release -o publish
```

and you run `clients\windows\publish\SoftwareFactory.exe` (pin it to the
taskbar if you like). The App project sets `win-x64` and framework-dependent
itself, so no `-r` is passed. If the app is open, the publish fails because
the exe is in use: quit it from the tray and deploy again.

`SoftwareFactory.Client.Core.Tests` runs on any OS. The Windows tests
(`SoftwareFactory.Client.Windows.Tests`: the pipe and file checks, and the
window's view models) run only on Windows; CI runs both on `windows-latest`.

## Keys

| Key | Does |
|---|---|
| Ctrl+1 to Ctrl+5 | Status, Inbox, Agents, Transcript, Log |
| Enter (in Inbox) | Open the selected item |
| Escape | Empty the decision pane (focus returns to the Inbox list) |
| Ctrl+T | Show or hide the Transcript |
| Ctrl+P | Go to the project filter |
| F5 | Read everything again now |
| Ctrl+Q | Quit (closes every console and interview session) |

## How it finds the engine

The engine writes an index of the projects it serves to
`%LOCALAPPDATA%\software-factory\engine\run\engine.json`
(`engine-index/1.0`). The app reads it every 5 seconds and connects to each
project's channel. Before trusting anything it checks that:

- the index is a plain file you own that only you, SYSTEM and
  Administrators can change;
- each channel is a local `\\.\pipe\` pipe, opened for identification only;
- the pipe's server process is the engine the index names and runs as you.

If the engine runs with `--home <folder>`, set `EngineHome` in the settings
file to that folder.

## Settings

`%APPDATA%\SoftwareFactory\settings.json` (or the file named by the
environment variable `SOFTWARE_FACTORY_APP_SETTINGS`) is the only file the
app writes. Comments and trailing commas are allowed.

| Key | Meaning |
|---|---|
| `ProjectFilter` | The project shown, or absent for all projects. |
| `TranscriptOn` | Whether the Transcript tab is shown. |
| `KeepInTray` | Whether closing the window keeps the app in the tray (default `true`). |
| `EngineHome` | The engine's folder when it isn't the default. |
| `Window` | The window's last position and size. |
| `Panes` | The splitter-set sizes: `InboxList`, `Decision`, `SidePane`, `SideFeatures`, `SideAgents`, each `{ "Value": 2, "Star": true }` (a share) or `{ "Value": 320, "Star": false }` (pixels). A missing or unusable entry keeps the built-in size. |
| `ColumnWidths` | Table column widths by stable id (`inbox.title`, `agents.role`, ...), same `Value`/`Star` form; widths under 50 are raised to 50. An unknown id is ignored. |

## Themes and readability

The window follows the Windows app mode (light or dark) and switches live. In
Windows high contrast mode it uses the system colours instead.

Every colour is written once, in `SoftwareFactory.Client.Core/Theming/Palette.cs`
(`Palette.Light`, `Palette.Dark`). `ThemeService` turns each palette role into a
`Brush.<Role>` resource, and the styles and templates in `App.xaml` (buttons, tabs,
combo boxes, check boxes, text boxes, lists, grids, scroll bars, tooltips) bind
only to those brushes: the stock Windows templates are not used, because they
hard-code light colours for their mouse-over, pressed and disabled states. The
tray menu is a standard Windows menu and follows the system.

`Palette.TextRolePairs` and `Palette.NonTextRolePairs` list every text-on-background
and border-on-background pair the styles draw, states included. The tests
(`Wcag`, `PaletteTests`, `ThemeXamlTests`) check, for both themes, that each text
pair reaches WCAG 2.x contrast 4.5:1 (disabled text too) and each border pair 3:1,
that every role is in some pair, and that no XAML file writes a colour literal.
To add a colour pair, add it to the palette lists first.

## Layout

| Project | Contents |
|---|---|
| `SoftwareFactory.Client.Core` | The channel client (line-delimited JSON-RPC on `System.Text.Json`), strict readers for every answer, text cleaning, all-projects state and reconnects, notifications, interview choices, palette, settings. No WPF, no Win32. |
| `SoftwareFactory.Client.Native` | The pipe and file checks (P/Invoke). |
| `SoftwareFactory.Client.App` | The WPF window, view models, theme and tray. |
| `tests/` | xUnit: Core tests (any OS) and Windows tests. |
