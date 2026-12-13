# 0043. Authenticator codes for owner sign-in

- **Status:** Accepted
- **Date:** 2026-12-13
- **Decided by:** owner
- **Decision item:** thread "Add 2FA to owner sign-ins" (owner's message
  2026-12-13 04:49Z; decision cards 04:52Z to 07:17Z); F-031
- **Amends:** [0014](0014-owner-approval-github-device-flow.md)

## Problem

GitHub's device sign-in (ADR 0014) is the only way the owner proves it is
them. It is slow enough that it is off at Rapid prototype, so any program
running as the owner that reaches the engine can answer in the owner's name
(F-018 SR-8, F-021 SR-4). The owner asked for a code from Authy instead.

## Options considered

| Option | Pros | Cons |
|---|---|---|
| GitHub device sign-in only (today) | No secret on the PC | About 30 s per sign-in; needs GitHub |
| **Authenticator code (RFC 6238) or GitHub, either one** | About 5 s; works offline; any authenticator app | The secret is on the PC; agents running as the owner could read it until Beta |
| Code and GitHub together | Strongest | Slowest |
| Secret held by a separate Windows service account | Agents can't read the secret | Admin install, more to build; an agent can still change the engine itself |

## Decision

- Wherever `settings.interview_sign_in` asks for a sign-in (console, Windows
  app, interview sessions), the owner may sign in with a six-digit
  authenticator code or with GitHub's device flow; either one is enough.
- The setting alone decides how often; codes are asked once per sign-in,
  never per approval, at every level.
- The secret is kept DPAPI-encrypted in the engine's private folder.
- Setting up and resetting codes needs the GitHub sign-in; held-project
  confirms still need GitHub.
- The spec review link (F-028) takes no code.

## Implications

- **Accepted risk until Beta (F-031 SR-1):** agents run as the owner (ADR
  0026), so one that sets out to can decrypt the secret and make codes, or
  change the engine. Codes stop programs that only reach the engine's pipe,
  copies of the engine folder and other Windows users. GitHub's device
  flow has the same engine-tampering limit. The risk ends when agents leave
  the owner's account.
- A code-opened session is bound to its control-channel connection, so its
  token can't be reused from another process.
- New engine dependencies: `otpauth` and `uqr`, pinned.
