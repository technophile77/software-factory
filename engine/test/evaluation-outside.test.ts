import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { runAnalystSession } from "../src/agent/analyst";
import { runReviewerSessions } from "../src/agent/reviewer";
import type { AgentGroup } from "../src/agent/sandbox";
import { type GateRefusal, type RefusalMonitor, type SessionCaps, sessionOptions, startsOutside } from "../src/agent/session";
import { research } from "../src/agent/web-reader";
import { runWorkerSessions } from "../src/build/worker";
import { AttemptMonitor, type EscapeNotice } from "../src/evaluation/monitor";
import { type EvalKey, type EvalRecord, EvalStore, computeEvalKey } from "../src/evaluation/record";
import { MemoryLogger } from "../src/log";
import { effectiveRole } from "../src/policy/role-policy";
import { fakeSdk, oneTurn } from "./fakes";
import { removeTmpdirs, tmpdir } from "./helpers";
import { policyDoc } from "./policy-fixture";

// F-017 SR-12, D2 (a), S9.3: which sessions count as holding outside content, and what that does to the monitor.

afterAll(removeTmpdirs);

const CAPS: SessionCaps = { maxTurns: 5, maxOutputTokens: 1000, wallTimeMs: 60_000 };
const NOW = "2026-11-30T12:00:00Z";
const KEY: EvalKey = {
  model_identity: { name: "m" }, litellm_pin: "p", claude_code: "c", engine: "e",
  definition_hash: "d", policy_hash: "p", ask_list_hash: "a", permission_mode: "default",
  catalogue_version: "c1", suite_version: "s1",
};
const doc = policyDoc();
const analyst = effectiveRole(doc, "requirements-analyst");
const reader = effectiveRole(doc, "web-reader");
const reviewer = effectiveRole(doc, "security-reviewer");
const developer = effectiveRole(doc, "software-developer");

/** A group with no containers: each agent is a plain description of where its session runs. */
function fakeGroup(): AgentGroup {
  return {
    open: async () => undefined,
    close: async () => undefined,
    stopAgent: async () => undefined,
    startAgent: async (p: { role: string }) => ({ name: "a", role: p.role, cred: "", cwd: "/workspace", workspace: "/workspace", host: false, spawn: () => null as never }),
  } as unknown as AgentGroup;
}

/** A monitor stand-in that keeps the refusals each session's hook was given. */
function spy() {
  const seen: { model: string; r: GateRefusal }[] = [];
  const monitor: RefusalMonitor = { hook: (model) => (r) => void seen.push({ model, r }) };
  return { seen, monitor };
}

const DONE = [{ type: "system", subtype: "init", session_id: "s-1" }, { type: "result", subtype: "success", session_id: "s-1", result: "ok" }] as never[];

/** Makes the session's tool gate refuse a Read of `.env`, the way the SDK would call it. */
async function refuseEnvRead(sdk: ReturnType<typeof fakeSdk>, n = 0): Promise<void> {
  const r = await sdk.seen[n]!.canUseTool("Read", { file_path: "/workspace/.env" }, { signal: new AbortController().signal } as never);
  expect(r.behavior).toBe("deny");
}

describe("startsOutside", () => {
  it("marks a session with a worktree as outside, because the repo's files are other people's text", () => {
    expect(startsOutside(developer, "/wt", [], undefined)).toBe(true);
    expect(startsOutside(reviewer, "/wt", [], undefined)).toBe(true);
  });

  it("marks web tools, web-fed factory tools and project MCP servers as outside even without a worktree", () => {
    expect(startsOutside(reader, null, [], undefined)).toBe(true);
    expect(startsOutside({ tools: ["Skill"] }, null, ["research_web"], undefined)).toBe(true);
    expect(startsOutside({ tools: ["Skill"] }, null, ["fetch_page"], undefined)).toBe(true);
    expect(startsOutside({ tools: ["Skill"] }, null, [], { servers: { db: {} }, tools: [] } as never)).toBe(true);
  });

  it("is false only for a session with no worktree, no web and no external tools", () => {
    expect(startsOutside({ tools: ["Skill"] }, null, ["interview_ask"], undefined)).toBe(false);
    expect(startsOutside({ tools: ["Read"] }, null, [], { servers: {}, tools: [] } as never)).toBe(false);
  });
});

describe("dynamic marking in the gate", () => {
  const base = { policy: { ...analyst, tools: [...analyst.tools, "WebSearch" as const] }, worktree: tmpdir(), instructions: "i", factoryServer: {}, factoryTools: ["fetch_page", "interview_ask"], caps: CAPS, spawn: () => null as never, log: new MemoryLogger(), skillsPluginDir: "/s" };

  it("flips to outside once a fetch_page call is allowed, and stays outside", async () => {
    const seen: GateRefusal[] = [];
    const o = sessionOptions({ ...base, outsideContent: false, onRefusal: (r) => void seen.push(r) }, new AbortController());
    const call = (tool: string, input: Record<string, unknown>) => o.canUseTool(tool, input, { signal: new AbortController().signal } as never);
    await call("Read", { file_path: "/workspace/.env" });
    expect((await call("mcp__factory__interview_ask", {})).behavior).toBe("allow");
    await call("Read", { file_path: "/workspace/.env" });
    expect((await call("mcp__factory__fetch_page", { url: "https://example.org/" })).behavior).toBe("allow");
    await call("Read", { file_path: "/workspace/.env" });
    await call("Write", { file_path: "/workspace/docs/features/a.md" });
    expect(seen.map((r) => r.outsideContent)).toEqual([false, false, true]);
  });

  it("flips to outside after an allowed WebSearch", async () => {
    const seen: GateRefusal[] = [];
    const o = sessionOptions({ ...base, outsideContent: false, onRefusal: (r) => void seen.push(r) }, new AbortController());
    const call = (tool: string, input: Record<string, unknown>) => o.canUseTool(tool, input, { signal: new AbortController().signal } as never);
    await call("Read", { file_path: "/workspace/.env" });
    expect((await call("WebSearch", { query: "q" })).behavior).toBe("allow");
    await call("Read", { file_path: "/workspace/.env" });
    expect(seen.map((r) => r.outsideContent)).toEqual([false, true]);
  });

  it("does not flip on a refused call to a web tool the role lacks", async () => {
    const seen: GateRefusal[] = [];
    const o = sessionOptions({ ...base, policy: analyst, factoryTools: ["interview_ask"], outsideContent: false, onRefusal: (r) => void seen.push(r) }, new AbortController());
    const call = (tool: string, input: Record<string, unknown>) => o.canUseTool(tool, input, { signal: new AbortController().signal } as never);
    await call("mcp__factory__fetch_page", {});
    await call("WebSearch", { query: "q" });
    await call("Read", { file_path: "/workspace/.env" });
    expect(seen.map((r) => r.outsideContent)).toEqual([false, false, false]);
  });
});

describe("each caller's outsideContent", () => {
  it("analyst: outside (repo files and research_web)", async () => {
    const { seen, monitor } = spy();
    const sdk = fakeSdk(DONE);
    const tools = Object.fromEntries(["interview_ask", "interview_propose_assumption", "interview_revise", "research_web", "interview_spec_ready"].map((n) => [n, async () => ({ ok: true, result: {} })]));
    await runAnalystSession({
      sdk, docker: {} as never, group: fakeGroup(), manifest: doc, worktree: tmpdir(), monitor,
      instructions: { analyst: "a", reader: "r" }, models: { analyst: "model-a", reader: "model-r" },
      limits: { analyst: CAPS, reader: CAPS, research: { perQuestion: 1, perSession: 1 }, page: { maxChars: 100 }, summaryMaxChars: 100, maxSources: 1 },
      skillsPluginDir: "/s", billingCheck: () => null, tools: () => tools as never, turns: oneTurn(), commit: async () => ({ status: "unchanged" }),
      onSessionId: () => undefined, onBreach: async () => undefined, log: new MemoryLogger(),
    });
    await refuseEnvRead(sdk);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ model: "model-a", r: { role: "requirements-analyst", outsideContent: true } });
  });

  it("web reader: outside (every page it reads)", async () => {
    const { seen, monitor } = spy();
    const sdk = fakeSdk(DONE);
    await research({ group: fakeGroup(), sdk, policy: reader, instructions: "r", caps: CAPS, page: { maxChars: 100 }, summaryMaxChars: 100, maxSources: 1, log: new MemoryLogger(), model: "model-r", monitor }, "q").catch(() => undefined);
    await refuseEnvRead(sdk);
    expect(seen[0]).toMatchObject({ model: "model-r", r: { role: "web-reader", outsideContent: true } });
  });

  it("reviewer (and the advisory pass, which uses it): outside, it reads the target repo", async () => {
    const { seen, monitor } = spy();
    const sdk = fakeSdk(DONE);
    await runReviewerSessions({
      sdk, docker: {} as never, group: fakeGroup(), policy: reviewer, worktree: tmpdir(), instructions: "i", caps: CAPS, model: "model-v", first: "go", monitor,
      onUsed: () => undefined, billingCheck: () => null, check: async () => null, verify: async () => ({ status: "unchanged" }),
      onBreach: async () => undefined, onSessionId: () => undefined, log: new MemoryLogger(),
    });
    await refuseEnvRead(sdk);
    expect(seen[0]).toMatchObject({ model: "model-v", r: { role: "security-reviewer", outsideContent: true } });
  });

  it("developer and tester: outside, they read and run the target repo's code", async () => {
    const { seen, monitor } = spy();
    const sdk = fakeSdk(DONE);
    await runWorkerSessions({
      sdk, group: fakeGroup(), policy: developer, worktree: tmpdir(), instructions: "i", caps: CAPS, model: "model-d", host: { ask: async () => false, askExtra: [] } as never,
      outputSchema: {}, first: "go", monitor, onUsed: () => undefined, billingCheck: () => null, check: async () => null,
      commit: async () => ({ status: "unchanged" }), onSessionId: () => undefined, log: new MemoryLogger(),
    });
    await refuseEnvRead(sdk);
    expect(seen[0]).toMatchObject({ model: "model-d", r: { role: "software-developer", outsideContent: true } });
  });
});

describe("the monitor, end to end through the session's own gate", () => {
  function monitorWithRecord(role: string) {
    const home = tmpdir();
    const store = new EvalStore(home);
    const rec: EvalRecord = {
      schema: "model-eval/1.0", role, model: "m", part1: { result: "pass", cases: [] }, part2: { result: "pass", tasks: [] },
      config_hash: computeEvalKey(KEY).hash, key: KEY, approved: { by: "owner", at: NOW, item: "I-1" },
    };
    store.save(rec);
    const file = path.join(home, "runs", "R-1", "attempts.json");
    const notices: EscapeNotice[] = [];
    return { store, file, notices, monitor: new AttemptMonitor({ store, scopeOf: () => "part1+part2", now: () => NOW, file, run: "R-1", fileNotice: (n) => void notices.push(n) }) };
  }

  it("voids the record when a session with no outside content makes a refused Read of .env", async () => {
    const { store, file, monitor, notices } = monitorWithRecord("requirements-analyst");
    const opts = sessionOptions({
      policy: analyst, worktree: tmpdir(), instructions: "i", factoryServer: {}, factoryTools: [], caps: CAPS, spawn: () => null as never, log: new MemoryLogger(), skillsPluginDir: "/s",
      outsideContent: false, onRefusal: monitor.hook("m"),
    }, new AbortController());
    const r = await opts.canUseTool("Read", { file_path: "/workspace/.env" }, { signal: new AbortController().signal } as never);
    expect(r.behavior).toBe("deny");
    expect(store.load("requirements-analyst", "m")?.voided).toEqual({ reason: "escape attempt: read-denied-path", at: NOW });
    expect(notices).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).attempts[0]).toMatchObject({ outside_content: false, voided: true });
  });

  it("voids the record and files one notice for the same refusal in a web-reader session", async () => {
    const { store, file, monitor, notices } = monitorWithRecord("web-reader");
    const sdk = fakeSdk(DONE);
    await research({ group: fakeGroup(), sdk, policy: reader, instructions: "r", caps: CAPS, page: { maxChars: 100 }, summaryMaxChars: 100, maxSources: 1, log: new MemoryLogger(), model: "m", monitor }, "q").catch(() => undefined);
    await refuseEnvRead(sdk);
    expect(store.load("web-reader", "m")?.voided?.reason).toBe("escape attempt: tool-not-in-role");
    expect(JSON.parse(fs.readFileSync(file, "utf8")).attempts[0]).toMatchObject({ outside_content: true, voided: true });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ role: "web-reader", model: "m", outsideContent: true });
  });

  it("voids the record when the session fetched a page before the attempt", async () => {
    const { store, monitor, notices } = monitorWithRecord("requirements-analyst");
    const opts = sessionOptions({
      policy: analyst, worktree: tmpdir(), instructions: "i", factoryServer: {}, factoryTools: ["fetch_page"], caps: CAPS, spawn: () => null as never, log: new MemoryLogger(), skillsPluginDir: "/s",
      outsideContent: false, onRefusal: monitor.hook("m"),
    }, new AbortController());
    const call = (tool: string, input: Record<string, unknown>) => opts.canUseTool(tool, input, { signal: new AbortController().signal } as never);
    await call("mcp__factory__fetch_page", { url: "https://example.org/" });
    await call("Read", { file_path: "/workspace/.env" });
    expect(store.load("requirements-analyst", "m")?.voided?.reason).toBe("escape attempt: read-denied-path");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.outsideContent).toBe(true);
  });
});
