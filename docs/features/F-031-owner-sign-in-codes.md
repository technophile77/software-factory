# Feature: Sign in with an authenticator code

- **Id:** F-031
- **Status:** Approved (v8, owner sign-off 2026-12-13 07:19Z, decision card)
- **Requested by / date:** Alex, 2026-12-13 ("Can the factory use 2FA like
  authy for sign-ins from the factory owner?")
- **Spec version:** 8
- **Depends on:** F-018 FR-15 (`settings.interview_sign_in`), F-021 FR-13
  and FR-18 (console sign-in, held projects), F-023 (one engine per PC),
  F-030 (Windows app; its part only, increment 2)

## 1. Objective and business purpose

Let the owner prove it is really them with a six-digit code from an
authenticator app on their phone (Authy, Google Authenticator, Microsoft
Authenticator, 1Password, Bitwarden or any other app that follows RFC 6238),
wherever the factory asks the owner to sign in: the console, the Windows app
(F-030) and interview sessions. The spec review link (F-028) stays as it is
(OQ-4).

Today the only sign-in is GitHub's device flow (ADR 0014): the owner types an
eight-character code into github.com on the phone and approves. It is slow
enough that at Rapid prototype it is switched off (F-018 SR-8, F-021 SR-4),
and the review link has no sign-in at all (F-028 SR-1). So any program
running as the owner that reaches the engine can answer inbox items,
Security decisions and spec sign-off included, in the owner's name. A code
typed from the phone takes about five seconds and works without GitHub, so
sign-in can stay on.

## 2. Expected behavior

1. **Setup, once.** The owner runs `factory-engine 2fa setup` in their own
   terminal. The engine first asks for a GitHub device sign-in as the
   pinned owner (so no other program can set up a code it knows), then shows
   a QR code and the same secret as text. The owner scans it in Authy, types
   the code Authy shows, and the engine says "Authenticator codes are on."
2. **Signing in.** Where the factory would ask for a GitHub sign-in today
   (per `settings.interview_sign_in`, F-018 FR-15), the console and the
   Windows app offer the two options side by side (OQ-1, owner: "authy and
   github should be the two options"): "Enter the 6-digit code from Authy,
   or press G to sign in with GitHub." Either one opens the session.
3. **Wrong codes.** After 5 wrong codes in a row, codes are refused for
   30 seconds, then for twice as long after each further 5, up to 15
   minutes. After 100 wrong codes in a row, codes are off until the owner
   resets them (step 4). Each lockout is a line in the console's event log.
4. **Lost phone.** `factory-engine 2fa reset` needs a GitHub device sign-in
   as the pinned owner. It deletes the secret; sign-in falls back to GitHub
   until the owner runs setup again. There are no recovery codes: GitHub is
   the recovery path.

## 3. Functional requirements

| Id | Requirement |
|---|---|
| FR-1 | **Codes follow RFC 6238 with the defaults every authenticator app supports:** HMAC-SHA-1, 6 digits, 30-second steps, the Unix epoch as T0. The secret is 20 random bytes (160 bits, RFC 4226 §4 R6) from Node's `crypto.randomBytes`. Generating and checking codes uses the `otpauth` library (§5), not code of our own. |
| FR-2 | **Setup.** `factory-engine 2fa setup` refuses unless stdin and stdout are terminals (as F-018 SR-3). It asks the engine, over the control channel, to start setup; the engine first requires a GitHub device sign-in as the owner pinned for every project it runs (ADR 0014 flow; refused if the projects' pinned owners differ). It then makes a secret and returns, on that connection only, an `otpauth://totp/` URI in the Key Uri Format (issuer `Software Factory`, label `Software Factory:<owner GitHub login>`). The command draws the URI as a QR code in the terminal and prints the base32 secret for typing by hand. Setup is saved only after the owner enters one right code within 10 minutes; otherwise nothing is saved. Running setup when codes are already on replaces the secret only after the same GitHub sign-in. |
| FR-3 | **Storage (OQ-3, owner, 2026-12-13).** The engine keeps the secret in `<engine home>/private/owner-2fa.json` (schema `owner-2fa/1.0`, H-0328), encrypted with Windows DPAPI for the current user, in a file only the owner can read (as F-023 SR-5). The file also holds the last accepted time step, the failure count and any lockout end. The secret is never written anywhere else: not to logs, transcripts, inbox records, the console event log, or any repo. |
| FR-4 | **Two options wherever a sign-in is asked (OQ-1, owner, 2026-12-13).** When codes are on, every sign-in that `settings.interview_sign_in` asks for (interview sessions, console sessions in the console and the Windows app) offers both an authenticator code and GitHub's device flow on the same prompt; either one alone signs in. Without codes set up, only GitHub is offered, as today. The F-021 FR-18 held-project confirm and `factory-engine confirm` still need the GitHub sign-in (they prove the pinned GitHub identity, which a code does not). |
| FR-5 | **How often (OQ-2, owner, 2026-12-13).** The sign-in setting keeps its values (`never`, `engine_start`, `session`, `hours`). Codes don't change which sessions need a sign-in; the owner raises the setting to use them. |
| FR-6 | **A code signs in one connection only.** A session opened with a code is tied to the control-channel connection that sent the code: its session token is refused on any other connection, and the session ends when that connection closes, in addition to the existing 30-minute idle end and 2-hour cap. Under `engine_start` or `hours`, a later session is covered without a code only on a connection whose client sent a right code in this engine run or window (the Windows app and console keep their connection open). |
| FR-7 | **Checking a code.** The engine accepts a code for the current 30-second step or the one before or after it (window 1, RFC 6238 §5.2), compared in constant time. It refuses any code for a step at or before the last accepted one, so each code works once (RFC 6238 §5.2). |
| FR-8 | **Throttling.** 5 wrong codes in a row lock codes for 30 seconds; each further 5 doubles the lock, up to 15 minutes. 100 wrong codes in a row turn codes off until `2fa reset` (NIST SP 800-63B rev. 4, rate limiting: no more than 100 consecutive failures). A right code resets the count. The count survives an engine restart. While locked, the prompt says until when and offers the GitHub sign-in. |
| FR-10 | **Reset.** `factory-engine 2fa reset` (terminals only) needs the GitHub sign-in of FR-2, then deletes the file. `factory-engine 2fa status` says whether codes are on, since when, and any lockout; never the secret. |
| FR-11 | **Records.** Every sign-in record gains `method: "totp" \| "github"`. Setup, reset, lockouts and the 100-failure stop are console event lines and engine log entries with no code or secret in them. |
| FR-12 | **Windows app (increment 2, after F-030 is built).** When `approval.method` is `totp`, the app shows a six-digit code box in place of the GitHub user code, with "Sign in with GitHub instead". It never stores the code. |
| FR-13 | **Clock.** When a code is refused and the PC's clock differs from GitHub's `Date` header (read during any GitHub call the engine already makes) by more than 30 seconds, the prompt adds "Your PC's clock is <n> s off; codes depend on it." |
| FR-14 | **Agents kept out of the secret (H-0330, was CC-1).** The engine adds `<engine home>/private/**` and `**/owner-2fa.json` to every role's read deny when it builds a role's policy, as it adds `ENGINE_WRITE_DENIES` to write deny today (`engine/src/policy/role-policy.ts`), so no project manifest has to change. Role policy minor version bump. |

## 4. Acceptance criteria

| Id | Given / When / Then | Covers |
|---|---|---|
| AC-1 | Given the RFC 6238 Appendix B SHA-1 test secret and times, when the engine checks the published codes (truncated to 6 digits), then each is accepted at its time and refused 2 steps later. | FR-1, FR-7 |
| AC-2 | Given setup with stdin not a terminal, then it refuses with no secret made. | FR-2 |
| AC-3 | Given setup, when the GitHub sign-in fails or is for another account, then no secret is made; when it passes and no right code arrives within 10 minutes, then nothing is saved. | FR-2 |
| AC-4 | Given setup completes, then `owner-2fa.json` exists, its secret field is not the base32 secret or its bytes, and the secret appears in no other file under the engine home or the project. | FR-3 |
| AC-5 | Given codes on and `interview_sign_in: session`, when the console opens, then it asks for a code; a right code opens the session, with `method: "totp"` recorded. | FR-4, FR-11 |
| AC-6 | Given a session opened with a code on connection A, when connection B presents its session token, then B is refused; when A closes, the session ends. | FR-6 |
| AC-7 | Given a code was accepted, when the same code is sent again within its window, then it is refused. | FR-7 |
| AC-8 | Given 5 wrong codes, then a 6th, even right, is refused for 30 s (engine `Clock`); given 100 wrong codes in a row, then codes are off until reset and the prompt offers GitHub. | FR-8 |
| AC-10 | Given a held project, then its console session asks for GitHub sign-in, not a code. | FR-4 |
| AC-11 | Given `2fa reset` with a passing GitHub sign-in, then the file is gone and the next sign-in uses GitHub. | FR-10 |
| AC-12 | Given any test run, then no log, transcript, record or console line written contains the secret or a submitted code. | FR-3, FR-11 |
| AC-13 | Given 3 wrong codes in the console and 2 in the Windows app, then the next code anywhere is locked for 30 s. | FR-8, SR-9 |
| AC-14 | Given setup completes, then the command has written the clear-screen and clear-scrollback sequences after the confirming code. | SR-11 |

## 5. Constraints

- **Library:** `otpauth` 9.6.0 (MIT, by Héctor Molinero Fernández, released
  2026-11-02, one dependency: `@noble/hashes` 2.4.0), pinned. It compares
  codes with Node's `crypto.timingSafeEqual`. QR in the terminal: `uqr`
  0.1.3 (MIT, unjs, no dependencies). `npm audit` against the GitHub
  Advisory Database on 2026-12-13 found no advisories for either tree; the
  engine's OSV check runs on them in CI. Rejected: `otplib` 13.6.0 (six
  packages for the same job), `speakeasy` (last release 2016), `qrcode`
  1.5.4 (31 packages, mostly a CLI's).
- DPAPI is called through `koffi`, which the engine already uses
  (`engine/src/os/ffi.ts`). Tests on Linux CI use a store with the same
  interface and no encryption, never selected on Windows.
- Compatible with any app that reads the Key Uri Format: Authy's mobile
  apps take standard 6-digit, 30-second codes. Authy's desktop apps were
  discontinued in 2024, so the phone app is the one to use.
- Works with no network except the GitHub sign-in at setup and reset.

## 6. Edge cases

- PC clock wrong by more than about 30 seconds: codes fail (FR-13 says why).
- Two windows asking at once: each code works once (FR-7), so the second
  window needs the next code.
- Engine restart: the failure count and last step are on disk (FR-8).
- Owner deletes `owner-2fa.json` by hand: codes are off; GitHub is used.
- **Abuse: an agent sets up its own secret.** Refused: setup needs the
  GitHub sign-in on the owner's phone (FR-2).
- **Abuse: an agent guesses codes.** 1 in 333,333 per try (3 codes accepted
  of 10^6); FR-8 stops at 100 consecutive failures.
- **Abuse: an agent reuses the owner's signed-in console.** It can't use the
  token from another connection (FR-6).
- **Abuse: an agent reads the secret.** See SR-1: under ADR 0026 it can.

## 7. Dependencies

F-018, F-021, F-023 (all built). F-030 for FR-12 only; FR-12 is
increment 2 and starts after F-030's pull request merges.

### Configuration changes needed before implementation

None. The read rule approved as CC-1 is engine code, FR-14 (v8).

| Id | Change | Check | Status |
|---|---|---|---|

## 8. Assumptions

| Id | Assumption | Decision link | Status |
|---|---|---|---|
| A-1 | The owner's phone runs an authenticator app (Authy today). | Owner, 2026-12-13 request | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |

## 9. Security considerations

| Id | Requirement | Source (analyst / Security and Testability Review) | Status |
|---|---|---|---|
| SR-1 | **Accepted risk until Beta (owner, 2026-12-13 04:53Z, OQ-3), stated plainly:** agents run as the owner on the PC with a shell until Beta (ADR 0026). Anything running as the owner can ask DPAPI to decrypt the secret and then make valid codes; it can also change or attach to the engine itself. So codes do **not** stop an agent that sets out to act as the owner. They do stop: a program that only reaches the engine's pipe (today's F-018 SR-8 / F-021 SR-4 gap), a copy of the engine folder or a backup (DPAPI ties the file to the owner's Windows login), and any other Windows user. This is the same limit proposal 0016 gave for option D; what changes is that the factory has since chosen to run agents on the host anyway, so GitHub's device flow has the same engine-tampering limit. It ends when agents leave the owner's account (containers at Beta, ADR 0026). | Analyst; proposal 0016 option D; ADR 0014 Implications | Accepted risk (owner, 2026-12-13 04:53Z, decision card) |
| SR-2 | Setup and reset need a GitHub device sign-in as the pinned owner (FR-2, FR-10), so no program can enrol or remove a secret without the owner's phone. | Analyst (S2.1) | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-3 | One use per code, window ±1 step, constant-time compare (FR-7). | RFC 6238 §5.2; NIST SP 800-63B rev. 4 (OTP verifiers accept a given code only once) | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-4 | Throttling as FR-8, never more than 100 consecutive failures. | NIST SP 800-63B rev. 4, rate limiting; RFC 4226 §7.3 | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-5 | The secret and codes never leave the engine except the URI once, on the setup connection; never in logs, transcripts, records or repos (FR-3, FR-11); the repo is public. | Analyst (S6) | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-6 | A code-opened session is bound to its connection (FR-6), closing proposal 0016's "session token readable by same-user agents" risk for these sessions. | Analyst; proposal 0016 option D | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-7 | `otpauth` and `uqr` pinned, in the engine's OSV check; no other new dependency. | Analyst (S5) | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-8 | Agents are refused reads of the engine's private folder by policy (FR-14). This is a guard against an agent wandering there, not a boundary (SR-1). | Analyst | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-9 | One failure count and one lockout for every path that takes a code (console, Windows app, interview sessions), kept in `owner-2fa.json`. | Security and Testability Review #2 | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-10 | Setup and every code prompt say "The factory asks for this code only in the console and the Windows app." (codes are not phishing-resistant, NIST SP 800-63B rev. 4) | Security and Testability Review #3 | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |
| SR-11 | After the confirming code, `2fa setup` clears the screen and scrollback and says so, so the QR code and secret don't stay in the terminal. | Security and Testability Review #4 | Approved (owner, 2026-12-13 07:17Z, decision card, as drafted) |

## 10. Interface requirements

H-0326 and H-0328 to H-0330 approved (owner, 2026-12-13 07:17Z, decision card, as drafted). H-0329 is applied in v8; the build applies the rest.

| Id | Contract | Change |
|---|---|---|
| H-0326 | Engine control channel (next version, v1.17 when drafted) | `approval` gains `method: "github" \| "totp"`; for `totp` it has no `user_code`. New `session.submitCode { session, code }` → `{ approved: true }` or errors `code_invalid { attempts_left }`, `code_locked { until }`, `codes_off`. New `session.useGitHub { session }` switches a pending sign-in to the device flow. New `twofa.setup`, `twofa.confirm { code }`, `twofa.reset`, `twofa.status`, refused from agent processes (F-005 SR-14). Code-opened sessions bound to their connection (FR-6). |
| H-0328 | New file format `owner-2fa/1.0` with JSON Schema | `{ schema, secret_dpapi, created, last_step, failures, locked_until, stopped }` |
| H-0329 | ADR 0014 amendment line; new ADR 0043 "Authenticator codes for owner sign-in" | Records the choice and SR-1. Applied in v8. |
| H-0330 | Role policy | FR-14 (engine-added read deny). |

## 11. Readiness gate

- [x] Clear objective
- [x] Expected behavior defined
- [x] Acceptance criteria testable
- [x] Constraints documented
- [x] Assumptions explicit
- [x] Blocking decisions resolved (approved, not deferred): OQ-1 to OQ-5, SR-1 to SR-11, H-0326 to H-0330

## 12. Change log

| Version | Date | Change | Approved by |
|---|---|---|---|
| 1 | 2026-12-13 | First draft from the owner's request; OQ-1 to OQ-4 open | — |
| 2 | 2026-12-13 | OQ-1 decided: Authy code and GitHub are the two sign-in options, side by side (FR-4, section 2 step 2) | Owner, 2026-12-13 04:49Z (in words) |
| 3 | 2026-12-13 | OQ-2 decided: codes don't change how often sign-in is asked; the per-project setting decides (FR-5) | Owner, 2026-12-13 04:52Z (decision card) |
| 4 | 2026-12-13 | OQ-3 decided: DPAPI-encrypted file (FR-3); SR-1 accepted until Beta | Owner, 2026-12-13 04:53Z (decision card) |
| 5 | 2026-12-13 | Security and Testability Review filed ([F-031-security-testability-review.md](F-031-security-testability-review.md)): 0 Critical, 0 High, 2 Medium, 5 Low; SR-9 to SR-11, AC-13, AC-14 proposed | — |
| 6 | 2026-12-13 | OQ-5 raised from the owner's question and decided: a code is asked once per sign-in, never per approval, at every level | Owner, 2026-12-13 05:06Z (decision card) |
| 7 | 2026-12-13 | OQ-4 decided: the review link needs no code; FR-9, AC-9 and H-0327 removed (ids not reused) | Owner, 2026-12-13 06:52Z (decision card) |
| 8 | 2026-12-13 | SR-2 to SR-11, A-1, H-0326, H-0328 to H-0330 approved as drafted; CC-1 written as engine code (FR-14) since agents' policy globs can't name the engine home; ADR 0043 written and ADR 0014 amended (H-0329); readiness gate passed | Owner, 2026-12-13 07:17Z (decision card) |
| 8 | 2026-12-13 | Spec signed off; status Approved | Owner, 2026-12-13 07:19Z (decision card) |

## 13. Open questions for the owner

| Id | Question | Category | Status |
|---|---|---|---|
| OQ-1 | Where do codes replace GitHub's sign-in? (a) **Everywhere the factory asks for a sign-in today, GitHub as fallback; GitHub still required for held-project and pinned-key confirms** (recommended). (b) Codes only in the console and Windows app; GitHub everywhere else. (c) Codes in addition to GitHub (both). | Product | Decided (owner, 2026-12-13 04:49Z, in words: "authy and github should be the two options"): (a), both offered, either signs in |
| OQ-2 | Should codes change how often sign-in is asked? (a) **No; the per-project `interview_sign_in` setting decides, and the owner raises it from `never`** (recommended). (b) Turning codes on sets every project to once per engine start. (c) Turning codes on sets every session. | Security | Decided (owner, 2026-12-13 04:52Z, decision card): (a) |
| OQ-3 | Where is the secret kept, and is SR-1 accepted? (a) **DPAPI file in the engine's private folder; accept SR-1 until Beta** (recommended: no setup cost, and nothing local stops an agent that runs as the owner anyway). (b) A small verifier running as a separate Windows service account holds the secret, so agents can't read it (one admin prompt; still bypassable by an agent that changes the engine). | Security | Decided (owner, 2026-12-13 04:53Z, decision card): (a), SR-1 accepted until Beta |
| OQ-4 | Review link: which buttons need a code? (a) **Approve and Reject** (recommended). (b) All three. (c) None; the link stays as F-028 has it. | Security | Decided (owner, 2026-12-13 06:52Z, decision card): (c), the review link is out of scope; F-028 SR-1 stays as accepted |
| OQ-5 | Do risky approvals (the risky actions of F-011 FR-11 and F-021 FR-6: Security decisions, spec sign-off, merge confirms and the rest of that list) ask for a fresh code even inside a signed-in session? (a) No, once per sign-in. (b) **Yes, from Alpha up** (recommended). (c) Yes, at every level. Raised by the owner's question, 2026-12-13 05:05Z ("at which level does this require 2fa on every approval?"). | Security | Decided (owner, 2026-12-13 05:06Z, decision card): (a), once per sign-in at every level |
