# 0041. Endpoint sessions run on the PC, router on loopback

- **Status:** Accepted
- **Date:** 2026-12-02
- **Decided by:** owner
- **Decision item:** F-029 decision cards, 2026-12-02 00:22Z ("On the PC, router on loopback") and 00:58Z ("Yes, direct from its container")

Replaces H-0204 decision b (endpoint sessions only in containers).

## Problem
Since ADR 0026 Claude sessions run on the owner's PC in worktrees, but a
session on an endpoint model could only run in a container next to the
LiteLLM router, on the router's internal network. F-029 lets every role run on
an endpoint model, so endpoint sessions need the same place Claude sessions
have, and F-017 Part 2 needs to reach the endpoint model from the PC.

## Options considered
| Option | Pros | Cons |
|---|---|---|
| Sessions on the PC, router container publishing on 127.0.0.1 only | Same worktree, tools and proxy as Claude sessions; Part 2 can reach it | Any local process can reach the router port (the PC is trusted) |
| Endpoint sessions in containers (H-0204 b) | Router never reachable from the PC | Writing roles can't run there until Beta; two ways to run a role |

## Implications
The router keeps its pinned, approved image (F-013 SR-17) and alone holds the
endpoint key. The engine proxy alone holds the router's master key; sessions
get the same dummy key and per-session credential as for Claude. The engine
checks after start that the router's port is bound to 127.0.0.1 only and
refuses endpoint sessions otherwise (F-029 SR-1). The router sits on a Docker
bridge network of its own and reaches its endpoints directly, not through the
engine proxy (owner accepted the residual risk, F-029 SR-5).

## Decision
Endpoint sessions run on the PC like Claude sessions. The router runs in its
pinned container with its port published on 127.0.0.1 only.

## Consequences
Every role can run on an endpoint model wherever it runs on Claude. The
router's own traffic isn't filtered by the proxy while sessions run on the PC.
