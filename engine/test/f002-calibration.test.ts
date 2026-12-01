import { fork } from "node:child_process";
import * as path from "node:path";
import { buildSync } from "esbuild";
import * as fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CAP_FACTOR, REPEAT, climb, estimate, rungPasses, rungsToTry } from "../src/calibration/calibrate";
import { type TrialRunner, runBatch } from "../src/calibration/driver";
import { childEnv } from "../src/calibration/protocol";
import { jsonFileContent } from "../src/schemas/json-file";
import { calibrationResult } from "../src/schemas/tuning";
import { tmpdir } from "./helpers";

const seed = ["h@low", "h@high", "s@low", "s@medium", "s@high", "o@high"];
let script = "";
let configDir = "";

beforeAll(() => {
  const dir = tmpdir();
  configDir = path.join(dir, "promptfoo");
  // The bundle resolves promptfoo from the engine's node_modules, as dist/ does.
  script = path.join(__dirname, "..", "dist", `calibration-child.test-${process.pid}.mjs`);
  buildSync({ entryPoints: [path.join(__dirname, "..", "src", "calibration", "child.ts")], bundle: true, platform: "node", format: "esm", target: "node22", external: ["promptfoo"], outfile: script, logLevel: "silent" });
});

afterAll(() => fs.rmSync(script, { force: true }));

const runner = (passFrom: number, cost = 0.1): TrialRunner & { trials: number } => {
  const r = {
    trials: 0,
    trial: async (task: string) => {
      r.trials++;
      return { output: `${task}#${r.trials}`, cost, tokens: 50 };
    },
    check: async (_t: string, output: string) => ({ pass: Number(output.split("#")[1]) >= passFrom, reason: "" }),
  };
  return r;
};

describe("F-002 calibration on promptfoo, through the engine (FR-22 to FR-25, SR-11, SR-12)", () => {
  it("AC-21: 2 tasks × repeat 5 is 10 trials, each through the engine's adapter", async () => {
    const r = runner(1);
    const b = await runBatch({ script, configDir, tasks: ["a", "b"], repeat: REPEAT, cap: 100, perTrial: 0.1, runner: r });
    expect(r.trials).toBe(10);
    expect(b.trials).toHaveLength(10);
    expect(b.trials.every((t) => t.pass && t.error === null)).toBe(true);
    expect(b).toMatchObject({ cost: 1, tokens: 500, stoppedAtCap: false });
  }, 60_000);

  it("AC-22: stops before a trial that would pass the cap and keeps the results so far", async () => {
    const r = runner(1, 1);
    const b = await runBatch({ script, configDir, tasks: ["a", "b"], repeat: REPEAT, cap: 3.5, perTrial: 1, runner: r });
    expect(b.stoppedAtCap).toBe(true);
    expect(r.trials).toBe(3);
    expect(b.cost).toBe(3);
    expect(b.trials.length).toBeLessThanOrEqual(3);
  }, 60_000);

  it("AC-24: the child process gets only promptfoo's off switches and the engine-owned folder", async () => {
    expect(Object.keys(childEnv("/x")).sort()).toEqual(["PROMPTFOO_CACHE_ENABLED", "PROMPTFOO_CONFIG_DIR", "PROMPTFOO_DISABLE_REMOTE_GENERATION", "PROMPTFOO_DISABLE_SHARING", "PROMPTFOO_DISABLE_TELEMETRY", "PROMPTFOO_DISABLE_UPDATE"]);
    let seen: Record<string, string> | null = null;
    process.env.FACTORY_TOKEN_TEST = "secret";
    try {
      await runBatch({
        script, configDir, tasks: ["a"], repeat: 1, cap: 10, perTrial: 0.1, runner: runner(1),
        start: (s, env) => {
          seen = env;
          return fork(s, [], { env, execArgv: [], stdio: ["ignore", "ignore", "pipe", "ipc"], serialization: "json" });
        },
      });
    } finally {
      delete process.env.FACTORY_TOKEN_TEST;
    }
    expect(seen).toEqual(childEnv(configDir));
  }, 60_000);

  it("FR-25: the batch is kept in promptfoo's own database in the engine-owned folder, under its description", async () => {
    const dir = path.join(tmpdir(), "promptfoo");
    await runBatch({ script, configDir: dir, description: "H-0001: security-reviewer at s@low", tasks: ["a"], repeat: 1, cap: 10, perTrial: 0.1, runner: runner(1) });
    expect(fs.readdirSync(dir)).toContain("promptfoo.db");
    // SQLite may still hold the new rows in its write-ahead log.
    expect(fs.readdirSync(dir).some((f) => f.startsWith("promptfoo.db") && fs.readFileSync(path.join(dir, f)).includes("H-0001: security-reviewer at s@low"))).toBe(true);
  }, 60_000);

  it("a trial the engine can't run is an error, never a failed answer (§ 6)", async () => {
    const b = await runBatch({ script, configDir, tasks: ["a"], repeat: 1, cap: 10, perTrial: 0.1, runner: { trial: async () => { throw new Error("no worktree"); }, check: async () => ({ pass: true, reason: "" }) } });
    expect(b.trials).toHaveLength(1);
    expect(b.trials[0]!.error).toMatch(/no worktree/);
    expect(rungPasses(b, 1, null)).toBe(false);
  }, 60_000);
});

describe("F-002 calibration policy (FR-7 to FR-9, A-2, A-3, SR-9)", () => {
  const batch = (passes: number, of = 10, cost = 1) => ({ trials: Array.from({ length: of }, (_, i) => ({ task: "t", pass: i < passes, error: null })), cost, tokens: 100, stoppedAtCap: false });

  it("AC-3: tries rungs cheapest first and stops at the first that passes", async () => {
    const asked: string[] = [];
    const r = await climb({ role: "software-developer", rungs: seed, tasks: 2, shownEstimate: 100, run: async (rung) => (asked.push(rung), batch(rung === "s@low" ? 9 : 5)) });
    expect(asked).toEqual(["h@low", "h@high", "s@low"]);
    expect(r).toMatchObject({ outcome: "proposed", proposed: "s@low", cost: 3 });
    expect(r.tried.map((t) => [t.rung, t.passed])).toEqual([["h@low", false], ["h@high", false], ["s@low", true]]);
  });

  it("AC-4: a floor leaves out every rung below it, endpoint rungs stay", () => {
    expect(rungsToTry(seed, seed, "s@medium")).toEqual(["s@medium", "s@high", "o@high"]);
    expect(rungsToTry(["lan/qwen3", ...seed], seed, "s@medium")).toEqual(["lan/qwen3", "s@medium", "s@high", "o@high"]);
    expect(rungsToTry(seed, seed, undefined)).toEqual(seed);
  });

  it("AC-5: the estimate covers every rung, task and repeat before anything runs", () => {
    expect(estimate(["a", "b"], 2, (r) => (r === "a" ? 0.1 : 1))).toBe(0.1 * 10 + 10);
  });

  it("A-2: under 90%, any error, or a missed planted Critical fails the rung", () => {
    expect(rungPasses(batch(9), 10, null)).toBe(true);
    expect(rungPasses(batch(8), 10, null)).toBe(false);
    expect(rungPasses(batch(10), 10, { missedCritical: true })).toBe(false);
    expect(rungPasses(batch(9, 9), 10, null)).toBe(false);
  });

  it("SR-9: the cap is 1.5 × the shown estimate across the climb, and a capped climb proposes nothing", async () => {
    const caps: number[] = [];
    const r = await climb({ role: "x", rungs: ["a", "b"], tasks: 1, shownEstimate: 2, run: async (_r, left) => (caps.push(left), { ...batch(0, 5, 2), stoppedAtCap: caps.length === 2 }) });
    expect(caps).toEqual([2 * CAP_FACTOR, 2 * CAP_FACTOR - 2]);
    expect(r).toMatchObject({ outcome: "stopped_at_cap", proposed: null });
  });

  it("no rung passing proposes nothing, and the result fits Calibration result v1.1", async () => {
    const r = await climb({ role: "test-engineer", rungs: ["s@low", "o@high"], tasks: 1, shownEstimate: 10, run: async () => batch(1, 5) });
    expect(r).toMatchObject({ outcome: "none_passed", proposed: null });
    const doc = { schema: "calibration-result/1.1", reason: "owner_request", source: "master:moderate", ladder_version: "abc", estimated_cost_usd: 10, actual_cost_usd: r.cost, stopped_at_cap: false, roles: [{ role: "test-engineer", tried: r.tried, proposed_rung: r.proposed }] };
    expect(() => jsonFileContent("c.json", doc, calibrationResult)).not.toThrow();
  });
});
