# 0042. A native Windows app as a second client of the control channel

- **Status:** Accepted
- **Date:** 2026-12-13
- **Decided by:** owner
- **Decision item:** F-030 decision cards, 2026-12-13 00:02Z to 00:05Z, and spec v1 sign-off 04:48Z (H-0322)

## Problem
The owner wants the factory's client as a native Windows app, "similar to my
headroom project built using C# and the dotnetsdk" (2026-12-12). The engine
and the console are TypeScript; the app needs a stack, a place in the repo
and a way to reach the engine.

## Options considered
| Option | Pros | Cons |
|---|---|---|
| C# / .NET 10 / WPF, as headroom | The owner's own working pattern; built-in controls; long-term support release; no web runtime | Windows only; a second language in the repo |
| C# / .NET 10 / WinUI 3 (Windows App SDK) | Newer controls and native notifications | Extra SDK and packaging; not what headroom uses |
| Electron or Tauri reusing the engine's TypeScript | One language | Not what the owner asked for; large runtime |

## Implications
The app is one more client of the Engine control channel, beside the
console; the channel is unchanged and remains the only way in. It runs on
Windows 11 x64 only. The engine, console and plugin stay cross-platform and
never depend on the app. The app's libraries go through the same S4.1
review and CVE checks as the engine's, with NuGet lock files.

## Decision
C# on .NET 10 (LTS), WPF, `net10.0-windows`, x64; MVVM with
`CommunityToolkit.Mvvm`; built-in WPF controls only; xUnit. The code lives
in `clients/windows/` as `Core` (no WPF, no Win32, fully unit-tested),
`Native` (P/Invoke), `App` (WPF) and tests. The factory deploy builds it
framework-dependent into `clients/windows/publish/`. A dedicated workflow
builds and tests it on a Windows runner.

## Consequences
Contributors on the app need the .NET 10 SDK. Channel changes must keep the
app working, so the contract lists it under "Used by". Running on macOS or
Linux is ruled out for this client; the console remains the cross-platform
one.
