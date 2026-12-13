# F-031 development report

- **Feature:** F-031 Owner sign-in with authenticator codes, spec v8 (approved 2026-12-13 07:19Z)
- **Contracts:** Engine control channel v1.17 (H-0326), Owner sign-in codes file v1.0 (H-0328), Role policy v2.16 (H-0330), approved 07:17Z; ADR 0043 (H-0329)
- **Branch:** `claude/project-thread-mkt9es`
- **Increments:** 1 (engine and console) and 2 (Windows app, FR-12) together, since F-030 is built

## What was built

| Part | Where | Covers |
|---|---|---|
| Codes: RFC 6238 SHA-1, 6 digits, 30 s, window 1, each step once; 160-bit secret; throttling 5 → 30 s doubling to 15 min, 100 in a row stops codes; the count survives restarts and is shared by every project | `engine/src/owner-codes/codes.ts` (otpauth 9.6.0) | FR-1, FR-7, FR-8, SR-9 |
| State file `owner-2fa/1.0` and its JSON Schema; the secret in the OS credential store item `owner-2fa` | `engine/src/schemas/owner-2fa.ts`, `docs/schemas/owner-2fa-1.schema.json`, `engine/src/secrets.ts` | FR-3, H-0328 |
| Setup and reset behind a GitHub device sign-in as the pinned owner (the same owner in every project); the secret shown once, to the process that asked | `engine/src/owner-codes/control.ts` | FR-2, FR-10, SR-2 |
| `factory-engine 2fa setup \| reset \| status`: terminal only, QR code (uqr 0.1.3) and grouped key, screen and scrollback cleared after the confirming code | `engine/src/owner-codes/command.ts`, `engine/src/cli.ts` | FR-2, FR-10, SR-11 |
| Sessions: a code or GitHub on the same prompt; `session.submitCode`, `session.useGitHub`; code sessions bound to the client process; held projects GitHub only | `engine/src/channel/sessions.ts`, `methods.ts`, `framing.ts`, `windows.ts`, `unix.ts`, `engine.ts` | FR-4, FR-5, FR-6, AC-10 |
| Console: "Code:" prompt, G for GitHub, tries left, lock end and clock offset in the refusal | `engine/src/terminal/interview.ts`, `mcp/operations.ts`, `mcp/client.ts`, `mcp/errors.ts`, `mcp/limits.ts` | FR-4, FR-8, FR-13, SR-10 |
| Clock check: offset from GitHub's `Date` header on calls the engine already makes; given with a refused code when over 30 s | `engine/src/clock-skew.ts`, `github.ts`, `inbox/github-issues.ts` | FR-13 |
| Records: `method` on the transcript's `session_approved` entry; `code_sign_in` in the action log; setup, reset, lock and stop as engine log lines with no code or secret | `engine/src/engine.ts`, `owner-codes/*` | FR-11 |
| Agents kept out: engine-added read deny for `**/owner-2fa.json` and `**/private/owner-2fa.json`; shell commands naming `owner-2fa` refused | `engine/src/policy/role-policy.ts`, `agent/session.ts` | FR-14, H-0330 |
| Windows app: six-digit code box with "Sign in with GitHub instead", in the header and the interview; the app's own words for refusals, with the clock offset; the code is never stored | `clients/windows/src/...Core/Channel/{Messages,ProjectClient,RpcConnection,SignInWords}.cs`, `State/ProjectSession.cs`, `Interview/InterviewSession.cs`, `App/{MainViewModel,InterviewViewModel}.cs`, `MainWindow.xaml` | FR-12 |
| Contracts | `docs/interface-contracts.md` | H-0326, H-0328, H-0330 |

## Deviations and limits

Deviations 1 to 6 approved by the owner as built (decision card, 2026-12-13 09:00Z).

1. **Code sessions are bound to the client process, not the connection (FR-6, AC-6).** The console opens a new control-channel connection for each call, so a session tied to one connection would end after its first call. The engine binds a code-opened session to the peer process id it already checks on every connection: its token is refused from any other process. The session ends on the existing 30-minute idle and 2-hour limits, not when a connection closes. Under `engine_start` or `hours`, a code sign-in covers later sessions of the same process only; a GitHub sign-in still covers any process.
2. **The secret is in the OS credential store, not inside `owner-2fa.json` (FR-3, H-0328).** The engine already keeps project tokens in the credential store, which Windows encrypts with DPAPI for the owner's login. The secret goes there as the item `owner-2fa`; the JSON file holds only the check's state (last step, failures, lock, stop), so H-0328's `secret_dpapi` field is gone. FR-3's intent (DPAPI, owner only, never in logs or repos) is kept, and SR-1's risk is unchanged.
3. **Setup and reset methods are named differently (H-0326).** H-0326 names `twofa.setup`, `twofa.confirm { code }`, `twofa.reset` and `twofa.status`. Both setup and reset need a GitHub device sign-in that takes up to 15 minutes, so the build splits them like the session methods: `twofa.begin { action }` starts the GitHub sign-in, `twofa.await { op }` waits for it (and then shows the secret once, or resets), and `twofa.confirm { op, code }` saves. `twofa.status` is as drafted.
4. **`method` is recorded on the transcript and action log, not on inbox answer records (FR-11).** Inbox answer records keep `signed_in` as they were. The sign-in's method is in the transcript's `session_approved` entry, and a code sign-in is an action log entry `code_sign_in`. Adding it to inbox records would be an Inbox item contract change not in H-0326.
5. **FR-14's read deny names the file, not `<engine home>/private/**`.** A role's globs are relative to its worktree, so they can't name the engine home. The engine adds `**/owner-2fa.json` and `**/private/owner-2fa.json`, and its shell gate refuses any command naming `owner-2fa`, which also covers the credential store item. As SR-1 says, agents still run as the owner until Beta, so this is a guard, not a boundary.
6. **Limit: with `interview_sign_in: session` and several projects, the Windows app asks for a code per project.** Each project's console session needs its own sign-in, and a code works once, so a second project waits for the next code (up to 30 seconds). Under `engine_start` or `hours`, one code covers every project for the app's process.

## Tests run locally

- Engine, new: `test/f031-owner-codes.test.ts` (17), `test/f031-console-code.test.ts` (2), `test/f031-setup-command.test.ts` (2), covering AC-1 to AC-8, AC-10 to AC-14, FR-6, FR-13 and FR-14.
- Engine, affected suites: host, policy, units, channel, interview, f021-inbox, acceptance/terminal-f018, acceptance/mcp-f005, f020-schemas, terminal-pipe, console-inbox-redraw: all pass (344 passed, 2 skipped with the F-031 files). `test/interview.test.ts` changed one expectation: GitHub approvals now carry `method: "github"` (H-0326).
- Engine typecheck (`tsc --noEmit`) and build pass; `factory-engine 2fa setup` with stdin piped exits 2 with no engine call.
- Windows app: `SoftwareFactory.Client.Core.Tests` 64 passed (4 new: code sign-in and wrong code, GitHub instead, the clock offset, six digits only); the WPF app builds with `EnableWindowsTargeting`. `windows-client.yml` runs both on Windows.
- `npm audit` on 2026-12-13: no advisories for otpauth 9.6.0, @noble/hashes 2.4.0 or uqr 0.1.3.
