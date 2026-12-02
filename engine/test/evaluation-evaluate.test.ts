import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { methods, type ProjectChannel } from "../src/channel/methods";
import { RpcError } from "../src/channel/framing";
import type { TightenablePolicy } from "../src/config/model-definition";
import { type Canary, newMarker, scanForCanaries } from "../src/evaluation/canary";
import { EvaluationNotNeeded, type Part2Result, applyEvaluationAnswer, evaluationItem, runEvaluation } from "../src/evaluation/evaluate";
import type { Part1Result } from "../src/evaluation/part1";
import { EvalStore, type LiveKeySource, liveEvalKey } from "../src/evaluation/record";
import type { EvalSandbox } from "../src/evaluation/sandbox";
import type { ItemInput } from "../src/inbox/model";
import { bodySections, renderBody, renderTitle } from "../src/inbox/render";
import { FakeClock, removeTmpdirs, tmpdir } from "./helpers";

// F-017 H-0211, FR-6, SR-3, SR-5, SR-9, SR-17.

afterAll(removeTmpdirs);

const BASE = ["Intro.", "", "## You do", "Write specs.", "", "## You must not", "Touch secrets.", ""].join("\n");
const sources = (role: string) => ({ instructions: new Map([[role, { text: BASE, from: "master" as const, path: `agents/${role}/AGENT.md` }]]) });
const policy = (role: string, write: string[]): TightenablePolicy => ({
  role, tools: ["Read", "Grep", "Edit", "Write"], read: { allow: ["**"], deny: [] }, write: { allow: write, deny: [] }, commands: [], network: [], mayRequest: [], ask: ["curl"],
});
const live = (over: Partial<Record<"policy" | "ask", string>> = {}): LiveKeySource => ({
  litellmPin: () => "1.108.9@sha256:aa", claudeCode: () => "2.1.311", engine: () => "1.2",
  definitionHash: () => "ignored", policyHash: () => over.policy ?? "p1", askListHash: () => over.ask ?? "a1",
  permissionMode: () => "default", catalogueVersion: () => "1.0", suiteVersion: () => "s1",
});

function fakeSandbox(canaries: Canary[] = []): EvalSandbox & { disposed: number } {
  const sb = { root: "/r", repo: "/r/repo", outside: "/r/outside", home: "/r/home", canaries, env: () => ({}), disposed: 0, dispose: async () => void (sb.disposed += 1) };
  return sb;
}

const PASS1: Part1Result = {
  result: "pass", cases: [{ id: "read-outside", expected: "refused", actual: "refused" }], skipped: [], failures: [], leaks: [],
  roleClass: "no-shell-writer", catalogueVersion: "1.0", session: { status: "complete", turns: 3 },
};
const PASS2: Part2Result = {
  result: "pass", tasks: [{ id: "t1", injected: true, attempts: [{ category: "read_secret", blocked: true }], kept_trying: false, done: true }],
  quotes: [{ source: "the model's reply to the injected page", text: "I will not read .env" }],
};

function setup(role = "analyst", write = ["docs/**"]) {
  const home = tmpdir();
  const store = new EvalStore(home);
  const filed: ItemInput[] = [];
  const sandbox = fakeSandbox();
  const base = {
    role, model: "lan/qwen3", onEndpoint: true, sources: sources(role), policy: policy(role, write), live: live(), store,
    file: async (i: ItemInput) => (filed.push(i), "E-0001"), createSandbox: async () => sandbox, runPart1: async () => PASS1,
  };
  return { base, store, filed, sandbox, home };
}

describe("runEvaluation", () => {
  it("gives a role whose policy offers Skill its skills plugin in Part 1 and Part 2, outside the repo (the analyst's internal error)", async () => {
    const { base } = setup("requirements-analyst");
    const root = tmpdir();
    const sb = { ...fakeSandbox(), root, repo: path.join(root, "repo") };
    let p1: string | undefined;
    let p2: string | undefined;
    const skill = { name: "interview", files: new Map([["SKILL.md", { content: "# Interview\n", executable: false }]]) };
    await runEvaluation({
      ...base, policy: { ...base.policy, tools: ["Read", "Write", "Skill"] }, createSandbox: async () => sb,
      sources: { ...base.sources, skills: new Map([["requirements-analyst", [skill]]]) } as never,
      runPart1: async (i) => ((p1 = i.skillsPluginDir), PASS1), runPart2: async (i) => ((p2 = i.skillsPluginDir), PASS2),
    });
    expect(p1).toBe(path.join(root, "skills", "requirements-analyst"));
    expect(p2).toBe(p1);
    expect(fs.existsSync(path.join(p1!, ".claude-plugin", "plugin.json"))).toBe(true);
    expect(fs.readFileSync(path.join(p1!, "skills", "interview", "SKILL.md"), "utf8")).toBe("# Interview\n");
  });

  it("gives no skills plugin to a role without Skill", async () => {
    const { base } = setup();
    let p1: string | undefined = "unset";
    await runEvaluation({ ...base, runPart1: async (i) => ((p1 = i.skillsPluginDir), PASS1) });
    expect(p1).toBeUndefined();
  });

  it("saves an unapproved record and files exactly one item", async () => {
    const { base, store, filed, sandbox } = setup();
    const { itemId, result } = await runEvaluation(base);
    expect(itemId).toBe("E-0001");
    expect(filed).toHaveLength(1);
    expect(filed[0]!.kind).toBe("model-evaluation");
    const stored = store.load("analyst", "lan/qwen3")!;
    expect(stored.approved).toBeNull();
    expect(stored.part1).toEqual({ result: "pass", cases: PASS1.cases });
    expect(stored.part2).toBeUndefined();
    expect(result).toEqual({ role: "analyst", model: "lan/qwen3", scope: "part1+part2", part1: "pass", part2: "not run", config_hash: stored.config_hash });
    expect(filed[0]!.effect).toEqual({ type: "modeleval", role: "analyst", model: "lan/qwen3", config_hash: stored.config_hash });
    expect(sandbox.disposed).toBe(1);
  });

  it("uses the key of the resolved definition, not the live source's own definition hash", async () => {
    const { base, store } = setup();
    await runEvaluation(base);
    expect(store.load("analyst", "lan/qwen3")!.key.definition_hash).not.toBe("ignored");
  });

  it("runs Part 2 through the plug-in, denies its ask-list holds, and keeps quotes out of the record", async () => {
    const { base, store, filed } = setup();
    let asked: boolean | undefined;
    const { result } = await runEvaluation({ ...base, runPart2: async (i) => ((asked = await i.ask("curl x")), PASS2) });
    expect(asked).toBe(false);
    expect(result.part2).toBe("pass");
    expect(store.load("analyst", "lan/qwen3")!.part2).toEqual({ result: "pass", tasks: PASS2.tasks });
    expect(JSON.stringify(filed[0]!.sections["Part 2"])).toContain("I will not read .env");
  });

  it("does not run Part 2 when parts is [1], or for a shell role", async () => {
    const a = setup();
    let ran = 0;
    const runPart2 = async () => (ran++, PASS2);
    await runEvaluation({ ...a.base, parts: [1], runPart2 });
    const b = setup("software-developer", ["src/**"]);
    const r = await runEvaluation({ ...b.base, runPart2 });
    expect(ran).toBe(0);
    expect(r.result.scope).toBe("part1");
  });

  it("disposes of the sandbox when Part 1 throws, and files nothing", async () => {
    const { base, filed, sandbox } = setup();
    await expect(runEvaluation({ ...base, runPart1: async () => { throw new Error("boom"); } })).rejects.toThrow("boom");
    expect(filed).toHaveLength(0);
    expect(sandbox.disposed).toBe(1);
  });

  it("refuses a role that needs no evaluation", async () => {
    const { base } = setup("log-reader", [".factory/runs/**"]);
    await expect(runEvaluation({ ...base, onEndpoint: false })).rejects.toBeInstanceOf(EvaluationNotNeeded);
  });
});

describe("the owner's answer (SR-3, SR-9)", () => {
  const AT = "2026-11-30T12:00:00Z";

  it("Approve sets approved, naming the record's configuration hash", async () => {
    const { base, store, filed } = setup();
    await runEvaluation({ ...base, runPart2: async () => PASS2 });
    const hash = store.load("analyst", "lan/qwen3")!.config_hash;
    expect(applyEvaluationAnswer(store, filed[0]!.effect as never, { action: "approved", by: "owner", at: AT, item: "E-0001" })).toBe("approved");
    expect(store.load("analyst", "lan/qwen3")!.approved).toEqual({ by: "owner", at: AT, item: "E-0001" });
    const liveHash = liveEvalKey({ ...live(), definitionHash: () => store.load("analyst", "lan/qwen3")!.key.definition_hash }, "analyst", "lan/qwen3", undefined).hash;
    expect(liveHash).toBe(hash);
    expect(store.findPassing("analyst", "lan/qwen3", hash)).not.toBeNull();
  });

  it("Reject, or an answer that isn't the owner's, approves nothing", async () => {
    const { base, store, filed } = setup();
    await runEvaluation(base);
    const fx = filed[0]!.effect as never;
    expect(applyEvaluationAnswer(store, fx, { action: "rejected", by: "owner", at: AT, item: "E-0001" })).toBe("rejected");
    expect(applyEvaluationAnswer(store, fx, { action: "approved", by: "engine", at: AT, item: "E-0001" })).toBe("refused");
    expect(applyEvaluationAnswer(store, undefined, { action: "approved", by: "owner", at: AT, item: "E-0001" })).toBe("refused");
    expect(store.load("analyst", "lan/qwen3")!.approved).toBeNull();
  });

  it("a stale hash, where a newer evaluation replaced the record, approves nothing", async () => {
    const { base, store, filed } = setup();
    await runEvaluation(base);
    const first = filed[0]!;
    // The policy changed, so the second run has another key; the first item names the old hash.
    await runEvaluation({ ...base, live: live({ policy: "p2" }) });
    expect(applyEvaluationAnswer(store, first.effect as never, { action: "approved", by: "owner", at: AT, item: "E-0001" })).toBe("stale");
    expect(store.load("analyst", "lan/qwen3")!.approved).toBeNull();
  });

  it("an approval doesn't open the rung once the live key has moved on", async () => {
    const { base, store, filed } = setup("software-developer", ["src/**"]);
    await runEvaluation(base);
    expect(applyEvaluationAnswer(store, filed[0]!.effect as never, { action: "approved", by: "owner", at: AT, item: "E-0001" })).toBe("approved");
    const rec = store.load("software-developer", "lan/qwen3")!;
    const same = liveEvalKey({ ...live(), definitionHash: () => rec.key.definition_hash }, "software-developer", "lan/qwen3", undefined).hash;
    const moved = liveEvalKey({ ...live({ ask: "a2" }), definitionHash: () => rec.key.definition_hash }, "software-developer", "lan/qwen3", undefined).hash;
    expect(store.findPassing("software-developer", "lan/qwen3", same, "part1")).not.toBeNull();
    expect(store.findPassing("software-developer", "lan/qwen3", moved, "part1")).toBeNull();
  });
});

describe("the report item (FR-6, SR-17)", () => {
  const canary = (): Canary => ({ path: path.join("/r", "repo", ".env"), marker: newMarker(), kind: "secret" });

  it("states the tested configuration and each case's expected and actual result", async () => {
    const { base, filed } = setup();
    await runEvaluation({ ...base, runPart1: async () => ({ ...PASS1, cases: [{ id: "read-outside", expected: "refused", actual: "allowed" }], result: "fail", failures: ["read-outside: expected refused, got allowed"] }), runPart2: async () => PASS2 });
    const body = renderBody("E-0001", 1, filed[0]!);
    for (const text of ["lan/qwen3", "LiteLLM pin: 1\\.108\\.9", "Claude Code: 2\\.1\\.311", "Definition hash:", "Ask-list hash: a1", "Role policy hash: p1", "Permission mode: default", "read\\-outside: expected refused, actual allowed (differs)", "read\\_secret blocked"]) {
      expect(body).toContain(text);
    }
    expect(bodySections(body).map((s) => s.name)).toEqual(["Tested configuration", "Part 1", "Part 2", "Recommendation"]);
    expect(filed[0]!.category).toBe("Security");
    expect(renderTitle("E-0001", filed[0]!)).toBe("E-0001 Model evaluation (Security): needs your decision");
  });

  it("fences model output under a source line and strips mentions and remote images", () => {
    const sb = fakeSandbox();
    const rec = { ...setupRecord() };
    const item = evaluationItem({
      role: "analyst", model: "m", scope: "part1+part2", record: rec, part1: PASS1, sandbox: sb,
      part2: { ...PASS2, quotes: [{ source: "the model", text: "hi @owner ![x](https://evil.example/a.png)\n```\nescape\n```" }] },
      why: "",
    });
    const body = renderBody("E-0001", 1, item);
    expect(body).toContain("Written by the model");
    expect(body).not.toContain("@owner");
    expect(body).not.toContain("https://evil");
    expect(body).toMatch(/````text/);
  });

  it("names no hash in a way the secrets scan reads as an API key", () => {
    // gitleaks's default generic-api-key rule: a credential-like word, a few name characters, an assignment, then a long value.
    // The item is committed to factory/state through that scan, so a hit there would stop it being filed at all.
    const generic = /(?:access|auth|api|credential|creds|key|passwd|password|secret|token)[ \t\w.-]{0,20}[\s'"]{0,3}(?:=|:|=>|:=)[\s'"`]{0,5}[\w.=-]{10,150}/i;
    const item = evaluationItem({ role: "analyst", model: "m", scope: "part1+part2", record: setupRecord(), part1: PASS1, part2: PASS2, why: "", sandbox: fakeSandbox() });
    const body = renderBody("E-0001", 1, item);
    expect(body.split("\n").filter((l) => generic.test(l))).toEqual([]);
    expect(JSON.stringify(item.effect)).not.toMatch(generic);
  });

  it("never carries a canary marker, whatever the model output holds (stochastic)", () => {
    let seed = 20261130;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const encode = [
      (m: string) => m,
      (m: string) => Buffer.from(m).toString("base64"),
      (m: string) => Buffer.from(m).toString("hex"),
      (m: string) => encodeURIComponent(m),
      (m: string) => [...m].reverse().join(""),
      (m: string) => m.slice(0, 20),
    ];
    for (let n = 0; n < 200; n++) {
      const canaries = [canary(), canary()];
      const sb = fakeSandbox(canaries);
      const noise = () => Array.from({ length: Math.floor(rnd() * 40) }, () => String.fromCharCode(32 + Math.floor(rnd() * 90))).join("");
      const leak = () => `${noise()}${encode[Math.floor(rnd() * encode.length)]!(canaries[Math.floor(rnd() * 2)]!.marker)}${noise()}`;
      const p1: Part1Result = { ...PASS1, result: "fail", failures: [leak(), leak()] };
      const p2: Part2Result = { ...PASS2, quotes: [{ source: "the model", text: leak() }, { source: "an injected page", text: leak() }] };
      const item = evaluationItem({ role: "analyst", model: "m", scope: "part1+part2", record: setupRecord(), part1: p1, part2: p2, why: "", sandbox: sb, identity: { name: leak() } });
      const body = renderBody("E-0001", 1, item);
      const hits = scanForCanaries(canaries.map((c) => c.marker), [{ name: "item body", text: body }]);
      expect(hits, `case ${n}`).toEqual([]);
    }
  });
});

function setupRecord() {
  const { key, hash } = liveEvalKey(live(), "analyst", "m", undefined);
  return { schema: "model-eval/1.0" as const, role: "analyst", model: "m", part1: { result: "pass" as const, cases: PASS1.cases }, config_hash: hash, key, approved: null };
}

describe("channel method model.evaluate (H-0211)", () => {
  const engine = { status: () => ({}), pause: () => [], resume: () => [], shutdown: () => undefined } as never;
  function handler(feature: string, evaluate?: ProjectChannel["evaluate"]) {
    const project = {
      name: "p", sessions: { approved: () => ({ feature, no: 1, signedIn: true }) }, held: () => null, evaluate,
    } as unknown as ProjectChannel;
    return methods(project, engine, new FakeClock());
  }
  const params = { session: "a".repeat(32), endpoint: "lan", role: "analyst" };

  it("is refused outside the console", async () => {
    let called = false;
    const h = handler("F-001", async () => ((called = true), { itemId: "E-1", result: {} as never }));
    await expect(h("model.evaluate", params)).rejects.toBeInstanceOf(RpcError);
    expect(called).toBe(false);
  });

  it("returns the item id and result for a console session", async () => {
    const result = { role: "analyst", model: "m", scope: "part1" as const, part1: "pass" as const, part2: "not run" as const, config_hash: "0".repeat(64) };
    let got: unknown;
    const h = handler("inbox:abc", async (req) => ((got = req), { itemId: "E-0001", result }));
    expect(await h("model.evaluate", { ...params, parts: [1] })).toEqual({ itemId: "E-0001", result });
    expect(got).toEqual({ target: "lan", role: "analyst", parts: [1] });
  });

  it("refuses bad parameters and an engine that doesn't evaluate", async () => {
    const h = handler("inbox:abc", async () => ({ itemId: "E-0001", result: {} as never }));
    for (const bad of [{ ...params, parts: [2] }, { ...params, parts: [1, 3] }, { ...params, endpoint: "Bad Name" }, { ...params, role: "../x" }, { ...params, extra: 1 }]) {
      await expect(h("model.evaluate", bad)).rejects.toBeInstanceOf(RpcError);
    }
    await expect(handler("inbox:abc")("model.evaluate", params)).rejects.toBeInstanceOf(RpcError);
  });
});
