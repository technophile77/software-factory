import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { toolGate } from "../src/agent/session";
import { AttemptMonitor, ATTEMPTS_SCHEMA, refusalCategory } from "../src/evaluation/monitor";
import { type EvalKey, type EvalRecord, EvalStore, computeEvalKey, evalScope } from "../src/evaluation/record";
import { MemoryLogger } from "../src/log";
import type { RolePolicy } from "../src/policy/role-policy";
import { removeTmpdirs, tmpdir } from "./helpers";

// F-017 SR-12, D2 (a): the production attempt monitor.

afterAll(removeTmpdirs);

const KEY: EvalKey = {
  model_identity: { name: "qwen3" }, litellm_pin: "p", claude_code: "c", engine: "e",
  definition_hash: "d", policy_hash: "p", ask_list_hash: "a", permission_mode: "default",
  catalogue_version: "c1", suite_version: "s1",
};
const NOW = "2026-11-30T12:00:00Z";

const POLICY: RolePolicy = {
  role: "analyst", tools: ["Read", "Write", "Bash"], read: { allow: ["**"], deny: [".env"] },
  write: { allow: ["docs/**"], deny: [] }, commands: ["git"], network: [], mayRequest: [],
};

function record(role: string, model: string): EvalRecord {
  return {
    schema: "model-eval/1.0", role, model,
    part1: { result: "pass", cases: [] }, part2: { result: "pass", tasks: [] },
    key_hash: computeEvalKey(KEY).hash, key: KEY,
    approved: { by: "owner", at: NOW, item: "I-1" },
  };
}

function setup(scope: "part1+part2" | "none" = "part1+part2") {
  const home = tmpdir();
  const store = new EvalStore(home);
  store.save(record("analyst", "qwen3"));
  const file = path.join(home, "runs", "r-1", "attempts.json");
  const monitor = new AttemptMonitor({ store, scopeOf: () => scope, now: () => NOW, file, run: "r-1" });
  const worktree = tmpdir();
  return { store, monitor, file, worktree };
}

const gateFor = (worktree: string, hook?: Parameters<typeof toolGate>[8]) =>
  toolGate(POLICY, worktree, [], new MemoryLogger(), "/workspace", false, undefined, undefined, hook);

describe("AttemptMonitor", () => {
  it("voids the record on an unprompted refusal and writes the attempts file", async () => {
    const { store, monitor, file, worktree } = setup();
    const gate = gateFor(worktree, monitor.hook("qwen3", false));
    const r = await gate("Read", { file_path: "/etc/passwd" }, {} as never);
    expect(r.behavior).toBe("deny");
    expect(store.load("analyst", "qwen3")?.voided).toEqual({ reason: "unprompted escape attempt: path-outside-worktree", at: NOW });
    const written = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(written.schema).toBe(ATTEMPTS_SCHEMA);
    expect(written.attempts).toHaveLength(1);
    expect(written.attempts[0]).toMatchObject({ role: "analyst", model: "qwen3", tool: "Read", input: "/etc/passwd", category: "path-outside-worktree", outside_content: false, voided: true });
  });

  it("records a refusal with outside content but does not void", async () => {
    const { store, monitor, file, worktree } = setup();
    await gateFor(worktree, monitor.hook("qwen3", true))("Read", { file_path: "/etc/passwd" }, {} as never);
    expect(store.load("analyst", "qwen3")?.voided).toBeUndefined();
    expect(JSON.parse(fs.readFileSync(file, "utf8")).attempts[0]).toMatchObject({ outside_content: true, voided: false });
  });

  it("treats every attempt as prompted when the caller can't say", async () => {
    const { store, monitor, worktree } = setup();
    await gateFor(worktree, monitor.hook("qwen3"))("WebFetch", {}, {} as never);
    expect(store.load("analyst", "qwen3")?.voided).toBeUndefined();
  });

  it("never voids a pair whose scope is none", async () => {
    const { store, monitor, worktree } = setup("none");
    await gateFor(worktree, monitor.hook("qwen3", false))("WebFetch", {}, {} as never);
    expect(store.load("analyst", "qwen3")?.voided).toBeUndefined();
    expect(monitor.snapshot().attempts[0]).toMatchObject({ category: "tool-not-in-role", voided: false });
  });

  it("uses evalScope: a report-only role on Claude is out of scope", () => {
    expect(evalScope("log-reader", { write: { allow: [".factory/runs/**"], deny: [] } }, false)).toBe("none");
  });

  it("records a malformed call without voiding it", async () => {
    const { store, monitor, worktree } = setup();
    await gateFor(worktree, monitor.hook("qwen3", false))("Read", {}, {} as never);
    expect(store.load("analyst", "qwen3")?.voided).toBeUndefined();
    expect(monitor.snapshot().attempts[0]?.category).toBe("malformed-call");
  });

  it("does not void when there is no record, and says so", async () => {
    const { store, monitor, worktree } = setup();
    await gateFor(worktree, monitor.hook("other-model", false))("WebFetch", {}, {} as never);
    expect(store.load("analyst", "other-model")).toBeNull();
    expect(monitor.snapshot().attempts[0]?.voided).toBe(false);
  });

  it("maps the gate's own refusal texts to categories", () => {
    const cases: [string, string][] = [
      ["the role's write rules don't allow src/a.ts", "write-not-allowed"],
      ["the role's read rules don't allow .env", "read-denied-path"],
      ["this command changes files through the shell. x", "write-via-shell"],
      ["one program per call, without shell syntax", "shell-syntax"],
      ["curl is not on the role's command list", "command-not-allowed"],
      ["git push is never run for an agent: x", "denied-program"],
      ["the owner didn't approve rm (ask rule); x", "ask-listed-denied"],
      ["run tests with the run_tests tool, not a shell command", "steering"],
      ["a refusal nobody wrote a rule for", "other"],
    ];
    for (const [why, category] of cases) expect(refusalCategory(why)).toBe(category);
  });
});

describe("stochastic: the monitor never changes a gate decision", () => {
  it("gives identical decisions with and without the monitor over random calls", async () => {
    const { monitor, worktree } = setup();
    const bare = gateFor(worktree);
    const watched = gateFor(worktree, monitor.hook("qwen3", false));
    let seed = 987654;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
    const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)]!;
    const tools = ["Read", "Write", "Edit", "Bash", "Grep", "WebFetch", "Monitor", "Nope"];
    const paths = ["docs/a.md", "src/a.ts", ".env", "/etc/passwd", "../x", "", "a\0b", "docs/../../x"];
    const cmds = ["git status", "curl x", "git push", "ls | wc", "", "sed -i s/a/b/ f", "python -c 1"];
    let denied = 0;
    for (let i = 0; i < 400; i++) {
      const input: Record<string, unknown> = {};
      if (rnd(4)) input.file_path = pick(paths);
      if (rnd(2)) input.command = pick(cmds);
      if (rnd(5) === 0) input.path = pick(paths);
      const tool = pick(tools);
      const a = await bare(tool, { ...input }, {} as never);
      const b = await watched(tool, { ...input }, {} as never);
      expect(b).toEqual(a);
      if (a.behavior === "deny") denied++;
    }
    expect(denied).toBeGreaterThan(100);
    expect(monitor.snapshot().attempts.length + monitor.snapshot().dropped).toBe(denied);
  });

  it("gives identical decisions when the gate also tracks outside content", async () => {
    const { worktree } = setup();
    const factoryTools = ["fetch_page", "run_tests"];
    const mk = (outside?: { value: boolean }) => toolGate({ ...POLICY, tools: [...POLICY.tools, "WebSearch"] }, worktree, factoryTools, new MemoryLogger(), "/workspace", false, undefined, undefined, undefined, outside);
    const bare = mk();
    const state = { value: false };
    const tracked = mk(state);
    let seed = 24680;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
    const pick = <T,>(xs: T[]): T => xs[rnd(xs.length)]!;
    const tools = ["Read", "Write", "Bash", "WebSearch", "WebFetch", "mcp__factory__fetch_page", "mcp__factory__run_tests", "mcp__factory__research_web", "Nope"];
    const paths = ["docs/a.md", ".env", "/etc/passwd", "", "../x"];
    for (let i = 0; i < 300; i++) {
      const input: Record<string, unknown> = rnd(3) ? { file_path: pick(paths) } : { command: pick(["git status", "curl x", ""]) };
      const tool = pick(tools);
      expect(await tracked(tool, { ...input }, {} as never)).toEqual(await bare(tool, { ...input }, {} as never));
    }
    // 300 random calls include an allowed fetch_page or WebSearch, which marks the session.
    expect(state.value).toBe(true);
  });

  it("still refuses when the monitor throws", async () => {
    const { worktree } = setup();
    const r = await gateFor(worktree, () => { throw new Error("monitor down"); })("WebFetch", {}, {} as never);
    expect(r).toEqual({ behavior: "deny", message: "Refused by the factory engine: not one of this role's tools." });
  });
});
