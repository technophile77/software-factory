import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runReviewerSessions } from "../src/agent/reviewer";
import type { AgentGroup } from "../src/agent/sandbox";
import { changedPaths, checkoutState, pathList } from "../src/build/checkout-state";
import { MemoryLogger } from "../src/log";
import { effectiveRole } from "../src/policy/role-policy";
import { fakeSdk } from "./fakes";
import { removeTmpdirs, tmpdir } from "./helpers";
import { policyDoc } from "./policy-fixture";

// A read-only session's checkout check names what changed (mesbot D-0058 to D-0062 said only that something had).

afterAll(removeTmpdirs);

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1", HOME: cwd } });

function checkout(): { repo: string; wt: string; gitDir: string; base: string; head: string; state: () => ReturnType<typeof checkoutState> } {
  const repo = tmpdir();
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@example.com");
  git(repo, "config", "user.name", "t");
  fs.writeFileSync(path.join(repo, ".gitignore"), "__pycache__/\n");
  fs.mkdirSync(path.join(repo, "app"));
  fs.writeFileSync(path.join(repo, "app", "a.py"), "import os\n");
  fs.writeFileSync(path.join(repo, "app", "b.py"), "x = 1\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "base");
  const base = git(repo, "rev-parse", "HEAD").trim();
  fs.writeFileSync(path.join(repo, "app", "a.py"), "import os\nimport subprocess\n");
  fs.writeFileSync(path.join(repo, "app", "c.py"), "y = 2\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "feature");
  const head = git(repo, "rev-parse", "HEAD").trim();
  const wt = path.join(tmpdir(), "co");
  git(repo, "worktree", "add", "-q", "--detach", wt, head);
  const gitDir = path.resolve(wt, /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(wt, ".git"), "utf8"))![1]!.trim());
  const state = () => checkoutState((args) => Promise.resolve(git(wt, "--git-dir", gitDir, "--work-tree", wt, ...args)), wt);
  return { repo, wt, gitDir, base, head, state };
}

describe("checkoutState and changedPaths", () => {
  it("finds nothing in a checkout nobody touched", async () => {
    const c = checkout();
    expect(changedPaths(await c.state(), await c.state())).toEqual([]);
  });

  it("names a changed tracked file, a new file, an ignored cache, a deleted file and the .git link", async () => {
    const c = checkout();
    const before = await c.state();
    fs.appendFileSync(path.join(c.wt, "app", "a.py"), "# note\n");
    fs.writeFileSync(path.join(c.wt, "notes.txt"), "mine\n");
    fs.mkdirSync(path.join(c.wt, "app", "__pycache__"));
    fs.writeFileSync(path.join(c.wt, "app", "__pycache__", "a.cpython-312.pyc"), "\0");
    fs.rmSync(path.join(c.wt, "app", "b.py"));
    fs.appendFileSync(path.join(c.wt, ".git"), "\n");
    expect(changedPaths(before, await c.state())).toEqual([".git", "app/__pycache__/a.cpython-312.pyc", "app/a.py", "app/b.py", "notes.txt"]);
  });

  it("names a second edit to a file that was already changed before the session", async () => {
    const c = checkout();
    fs.appendFileSync(path.join(c.wt, "app", "a.py"), "# first\n");
    const before = await c.state();
    fs.appendFileSync(path.join(c.wt, "app", "a.py"), "# second\n");
    expect(changedPaths(before, await c.state())).toEqual(["app/a.py"]);
  });

  it("finds nothing after Semgrep's baseline scan, which resets the checkout to the merge base and back", async () => {
    const c = checkout();
    const before = await c.state();
    git(c.wt, "reset", "-q", "--hard", c.base);
    git(c.wt, "reset", "-q", "--hard", c.head);
    expect(changedPaths(before, await c.state())).toEqual([]);
  });

  it("lists at most the first paths, then a count", () => {
    expect(pathList(["a", "b", "c"], 2)).toBe("a, b and 1 more");
    expect(pathList(["a"])).toBe("a");
  });
});

describe("a read-only reviewer session that changed its checkout", () => {
  it("is invalid with the changed paths named", async () => {
    const group = {
      open: async () => undefined, close: async () => undefined, stopAgent: async () => undefined,
      startAgent: async (p: { role: string }) => ({ name: "a", role: p.role, cred: "", cwd: "/workspace", workspace: "/workspace", host: false, spawn: () => null as never }),
    } as unknown as AgentGroup;
    const sdk = fakeSdk([{ type: "system", subtype: "init", session_id: "s-1" }, { type: "result", subtype: "success", session_id: "s-1", result: "ok" }] as never[]);
    const r = await runReviewerSessions({
      sdk, docker: {} as never, group, policy: effectiveRole(policyDoc(), "security-reviewer"), worktree: tmpdir(), instructions: "i",
      caps: { maxTurns: 5, maxOutputTokens: 1000, wallTimeMs: 60_000 }, model: "m", first: "go",
      onUsed: () => undefined, billingCheck: () => null, check: async () => null,
      verify: async () => ({ status: "rejected", breaches: [{ path: "app/__pycache__/a.cpython-312.pyc", reason: "not_allowed" }, { path: ".pytest_cache/README.md", reason: "not_allowed" }] }),
      onBreach: async () => undefined, onSessionId: () => undefined, log: new MemoryLogger(),
    });
    expect(r).toMatchObject({ breach: true, invalid: "it changed files outside its report (app/__pycache__/a.cpython-312.pyc, .pytest_cache/README.md)" });
  });
});
