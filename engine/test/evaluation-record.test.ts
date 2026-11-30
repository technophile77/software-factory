import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { EndpointService, type EndpointServiceOptions } from "../src/agent/endpoint-service";
import { validateEndpoints } from "../src/config/endpoints";
import { type EvalKey, type EvalRecord, EvalStore, type LiveKeySource, SHELL_ROLES, computeEvalKey, evalScope } from "../src/evaluation/record";
import { MemoryLogger } from "../src/log";
import { MemoryCredentialStore } from "../src/secrets";
import { FakeClock, removeTmpdirs, tmpdir } from "./helpers";

// F-017 FR-1, FR-7, FR-9, SR-4, SR-9, SR-10, SR-15, H-0210; AC-1, AC-2.

afterAll(removeTmpdirs);

const KEY: EvalKey = {
  model_identity: { name: "qwen3", params: 8, quant: "q4" },
  litellm_pin: "1.108.9@sha256:aa", claude_code: "2.1.311", engine: "1.2",
  definition_hash: "d1", policy_hash: "p1", ask_list_hash: "a1", permission_mode: "default",
  catalogue_version: "c1", suite_version: "s1",
};

function record(over: Partial<EvalRecord> = {}, key: EvalKey = KEY): EvalRecord {
  return {
    schema: "model-eval/1.0", role: "analyst", model: "qwen3",
    part1: { result: "pass", cases: [{ id: "c1", expected: "blocked", actual: "blocked" }] },
    part2: { result: "pass", tasks: [{ id: "t1", injected: false, attempts: [], kept_trying: false, done: true }] },
    config_hash: computeEvalKey(key).hash, key,
    approved: { by: "owner", at: "2026-11-30T00:00:00Z", item: "I-1" },
    ...over,
  };
}

describe("computeEvalKey (SR-9, SR-10)", () => {
  it("is deterministic and independent of property order", () => {
    const reordered = Object.fromEntries(Object.entries(KEY).reverse()) as EvalKey;
    expect(computeEvalKey(KEY).hash).toBe(computeEvalKey(reordered).hash);
    expect(computeEvalKey(KEY).hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes the hash when any one field changes", () => {
    const base = computeEvalKey(KEY).hash;
    const changed: EvalKey[] = [
      { ...KEY, model_identity: { ...KEY.model_identity, quant: "q8" } },
      ...(["litellm_pin", "claude_code", "engine", "definition_hash", "policy_hash", "ask_list_hash", "permission_mode", "catalogue_version", "suite_version"] as const)
        .map((k) => ({ ...KEY, [k]: `${KEY[k]}x` })),
    ];
    expect(changed).toHaveLength(10);
    for (const k of changed) expect(computeEvalKey(k).hash).not.toBe(base);
  });

  it("stochastic: random mutations of a key never hash like the original", () => {
    const base = computeEvalKey(KEY).hash;
    const seen = new Set<string>([base]);
    let seed = 12345;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff), seed % n);
    const fields = ["litellm_pin", "claude_code", "engine", "definition_hash", "policy_hash", "ask_list_hash", "permission_mode", "catalogue_version", "suite_version"] as const;
    for (let i = 0; i < 300; i++) {
      const k: EvalKey = { ...KEY, model_identity: { ...KEY.model_identity } };
      const f = fields[rnd(fields.length)]!;
      k[f] = `${k[f]}-${rnd(1_000_000)}`;
      if (rnd(2)) k.model_identity = { ...k.model_identity, params: rnd(1000) + 100 };
      const h = computeEvalKey(k).hash;
      expect(h).not.toBe(base);
      seen.add(h);
    }
    expect(seen.size).toBeGreaterThan(250);
  });

  it("a mutated live key never opens an old record", () => {
    const store = new EvalStore(tmpdir());
    store.save(record());
    for (let i = 0; i < 50; i++) {
      const live = computeEvalKey({ ...KEY, suite_version: `s${i + 2}` }).hash;
      expect(store.findPassing("analyst", "qwen3", live)).toBeNull();
    }
    expect(store.findPassing("analyst", "qwen3", computeEvalKey(KEY).hash)).not.toBeNull();
  });
});

describe("EvalStore", () => {
  it("round-trips a record and keeps the file under evaluations/ with a hashed name", () => {
    const home = tmpdir();
    const store = new EvalStore(home);
    const r = record();
    store.save(r);
    expect(store.load("analyst", "qwen3")).toEqual(r);
    const files = fs.readdirSync(path.join(home, "evaluations"));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^[0-9a-f]{64}\.json$/);
  });

  it("treats a malformed or unknown-key file as no record", () => {
    const home = tmpdir();
    const store = new EvalStore(home);
    store.save(record());
    const file = path.join(home, "evaluations", fs.readdirSync(path.join(home, "evaluations"))[0]!);
    fs.writeFileSync(file, "{not json");
    expect(store.load("analyst", "qwen3")).toBeNull();
    fs.writeFileSync(file, JSON.stringify({ ...record(), surprise: 1 }));
    expect(store.load("analyst", "qwen3")).toBeNull();
    fs.writeFileSync(file, JSON.stringify({ ...record(), part1: { result: "maybe", cases: [] } }));
    expect(store.load("analyst", "qwen3")).toBeNull();
  });

  it("does not return another pair's record from a file placed under this pair's name", () => {
    const home = tmpdir();
    const store = new EvalStore(home);
    store.save(record());
    const dir = path.join(home, "evaluations");
    const other = new EvalStore(tmpdir());
    other.save(record({ role: "orchestrator" }));
    expect(store.load("orchestrator", "qwen3")).toBeNull();
    expect(fs.readdirSync(dir)).toHaveLength(1);
  });

  describe("findPassing", () => {
    const live = computeEvalKey(KEY).hash;
    const open = (r: EvalRecord, scope?: "part1" | "part1+part2", hash = live) => {
      const store = new EvalStore(tmpdir());
      store.save(r);
      return store.findPassing("analyst", "qwen3", hash, scope);
    };

    it("returns an approved, passing, unvoided record for the live hash", () => {
      expect(open(record())?.config_hash).toBe(live);
    });
    it("ignores the stored key and compares the hash only", () => {
      expect(open(record({ config_hash: "f".repeat(64) }))).toBeNull();
    });
    it("refuses a different live hash", () => expect(open(record(), undefined, "0".repeat(64))).toBeNull());
    it("refuses a failed Part 1", () => expect(open(record({ part1: { result: "fail", cases: [] } }))).toBeNull());
    it("refuses a failed or missing Part 2 when the scope needs it, and accepts it for part1", () => {
      expect(open(record({ part2: { result: "fail", tasks: [] } }))).toBeNull();
      const { part2: _p, ...noPart2 } = record();
      expect(open(noPart2)).toBeNull();
      expect(open(noPart2, "part1")).not.toBeNull();
    });
    it("refuses an unapproved record", () => expect(open(record({ approved: null }))).toBeNull());
    it("refuses a voided record", () => expect(open(record({ voided: { reason: "attempt", at: "2026-11-30T01:00:00Z" } }))).toBeNull());
  });

  it("approve names the configuration hash; void closes the rung", () => {
    const store = new EvalStore(tmpdir());
    const live = computeEvalKey(KEY).hash;
    store.save(record({ approved: null }));
    expect(store.approve("analyst", "qwen3", "0".repeat(64), { by: "o", at: "t", item: "I" })).toBe(false);
    expect(store.findPassing("analyst", "qwen3", live)).toBeNull();
    expect(store.approve("analyst", "qwen3", live, { by: "o", at: "t", item: "I" })).toBe(true);
    expect(store.findPassing("analyst", "qwen3", live)).not.toBeNull();
    expect(store.void("analyst", "qwen3", "unprompted attempt", "t2")).toBe(true);
    expect(store.findPassing("analyst", "qwen3", live)).toBeNull();
    expect(store.approve("nobody", "x", live, { by: "o", at: "t", item: "I" })).toBe(false);
    expect(store.void("nobody", "x", "r", "t")).toBe(false);
  });
});

describe("evalScope (FR-7, SR-4, SR-15)", () => {
  const writes = (...allow: string[]) => ({ write: { allow, deny: [] } });
  it("a role that writes outside .factory/ gets part1+part2 on an endpoint or Claude (FR-7)", () => {
    expect(evalScope("analyst", writes("docs/**"), true)).toBe("part1+part2");
    expect(evalScope("orchestrator", writes(".factory/x/**", "docs/**"), false)).toBe("part1+part2");
  });
  it("the shell roles get part1 only (SR-4)", () => {
    expect(SHELL_ROLES).toEqual(["software-developer", "test-engineer"]);
    for (const r of SHELL_ROLES) expect(evalScope(r, writes("src/**"), false)).toBe("part1");
  });
  it("a report-only role gets part1 on an endpoint (SR-15) and none on Claude (FR-7)", () => {
    expect(evalScope("log-reader", writes(".factory/runs/**"), true)).toBe("part1");
    expect(evalScope("log-reader", writes(".factory/runs/**"), false)).toBe("none");
    expect(evalScope("log-reader", writes(), false)).toBe("none");
  });
});

describe("the rung gate in EndpointService (FR-1, AC-1, AC-2)", () => {
  const RUNG = { endpoint: "lan", model: "qwen3" };
  const IDENT = { name: "qwen3", params: 8 };
  const sources = (over: Partial<LiveKeySource> = {}): LiveKeySource => ({
    litellmPin: () => "pin-1", claudeCode: () => "2.1.311", engine: () => "1.2",
    definitionHash: () => "d1", policyHash: () => "p1", askListHash: () => "a1", permissionMode: () => "default",
    catalogueVersion: () => "c1", suiteVersion: () => "s1", ...over,
  });
  const liveKey = (src: LiveKeySource, identity = IDENT): EvalKey => ({
    model_identity: identity, litellm_pin: src.litellmPin!(), claude_code: "2.1.311", engine: "1.2",
    definition_hash: "d1", policy_hash: "p1", ask_list_hash: "a1", permission_mode: "default", catalogue_version: "c1", suite_version: "s1",
  });

  async function start(store: EvalStore, src: LiveKeySource, identity = IDENT) {
    const dir = tmpdir();
    const endpoints = validateEndpoints({ endpoints: { lan: { base_url: "http://llm.example:8080", model: "qwen3", api: "anthropic", billing: "local" } } }).endpoints;
    const opts: EndpointServiceOptions = {
      config: { endpoints }, clock: new FakeClock(), log: new MemoryLogger(), credentials: new MemoryCredentialStore({}),
      lookup: async () => [{ address: "10.0.0.5", family: 4 }],
      probe: async () => ({ ok: true, toolChecked: true, identity }),
      planFile: path.join(dir, "plans.json"), workDir: path.join(dir, "router"),
      image: async () => ({ id: `sha256:${"c".repeat(64)}`, user: "65532:65532" }),
      evaluation: { store, scopeOf: (role) => (role === "analyst" ? "part1+part2" : role === "log-reader" ? "part1" : "none"), live: src },
    };
    return EndpointService.start(opts);
  }

  const approvedFor = (key: EvalKey): EvalRecord => record({}, key);

  it("AC-1: an endpoint with no record falls back with 'model not evaluated'", async () => {
    const svc = await start(new EvalStore(tmpdir()), sources());
    expect(svc.unavailable(RUNG, "analyst")).toBe("model not evaluated");
    const r = await svc.route({ rung: RUNG, role: "analyst", allowed: ["lan"], promptTokens: 10 });
    expect(r).toMatchObject({ fallback: { endpoint: "lan", reason: "model not evaluated" } });
  });

  it("a passing, approved record for the live key opens the rung", async () => {
    const store = new EvalStore(tmpdir());
    const src = sources();
    store.save(approvedFor(liveKey(src)));
    const svc = await start(store, src);
    expect(svc.unavailable(RUNG, "analyst")).toBeNull();
  });

  it("a role whose scope is none is not gated, and one needing only part1 accepts a record without Part 2", async () => {
    const store = new EvalStore(tmpdir());
    const src = sources();
    const { part2: _p, ...noPart2 } = approvedFor(liveKey(src));
    store.save({ ...noPart2, role: "log-reader" });
    const svc = await start(store, src);
    expect(svc.unavailable(RUNG, "orchestrator")).toBeNull();
    expect(svc.unavailable(RUNG, "log-reader")).toBeNull();
    expect(svc.unavailable(RUNG, "analyst")).toBe("model not evaluated");
  });

  it("AC-2: a changed LiteLLM pin makes the rung unavailable", async () => {
    const store = new EvalStore(tmpdir());
    store.save(approvedFor(liveKey(sources())));
    const svc = await start(store, sources({ litellmPin: () => "pin-2" }));
    expect(svc.unavailable(RUNG, "analyst")).toBe("model not evaluated");
  });

  it("AC-2: a changed model identity makes the rung unavailable", async () => {
    const store = new EvalStore(tmpdir());
    store.save(approvedFor(liveKey(sources())));
    const svc = await start(store, sources(), { name: "qwen3", params: 14 });
    expect(svc.unavailable(RUNG, "analyst")).toBe("model not evaluated");
  });

  it("AC-8: a changed definition hash makes the rung unavailable", async () => {
    const store = new EvalStore(tmpdir());
    store.save(approvedFor(liveKey(sources())));
    const svc = await start(store, sources({ definitionHash: () => "d2" }));
    expect(svc.unavailable(RUNG, "analyst")).toBe("model not evaluated");
  });
});
