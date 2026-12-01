import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { type SessionCaps, sessionOptions } from "../src/agent/session";
import { LadderError, manifestRungs, parseLadder, resolveRoleRungs, rungFacts, splitRung } from "../src/config/ladder";
import type { Models } from "../src/config/models";
import { MemoryLogger } from "../src/log";
import { effectiveRole } from "../src/policy/role-policy";
import { agentReport } from "../src/state/runs";
import { tmpdir } from "./helpers";
import { policyDoc } from "./policy-fixture";

const ladderDoc = () => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "ladder.json"), "utf8"));
const ladder = parseLadder(ladderDoc());
const defaults: Models = {
  "requirements-analyst": "claude-opus-5-5",
  "web-reader": "claude-haiku-5-5",
  "security-reviewer": "claude-sonnet-5-5",
  "software-developer": "claude-opus-5-5",
  "validation-judge": "claude-opus-5-5",
};
const manifest = (agents: unknown) => ({ settings: { agents } });

describe("F-002 master ladder (A-16, Model ladder v1.0)", () => {
  it("ships the approved 11 rungs in seed order, with the gate floors at Sonnet/medium", () => {
    expect(ladder.order).toEqual([
      "claude-haiku-5-5@low", "claude-haiku-5-5@medium", "claude-haiku-5-5@high",
      "claude-sonnet-5-5@low", "claude-sonnet-5-5@medium", "claude-sonnet-5-5@high",
      "claude-opus-5-5@low", "claude-opus-5-5@medium", "claude-opus-5-5@high", "claude-opus-5-5@max",
      "claude-fable-5-2@high",
    ]);
    expect(Object.fromEntries(ladder.floors)).toEqual({ "security-reviewer": "claude-sonnet-5-5@medium", "validation-judge": "claude-sonnet-5-5@medium" });
  });

  it("refuses a misnamed or repeated rung, an endpoint rung, an unknown key and a floor that names no rung", () => {
    const d = ladderDoc();
    expect(() => parseLadder({ ...d, rungs: [{ rung: "claude-x@high", model: "claude-y", effort: "high" }] })).toThrow(/must be named claude-y@high/);
    expect(() => parseLadder({ ...d, rungs: [d.rungs[0], d.rungs[0]] })).toThrow(/listed twice/);
    expect(() => parseLadder({ ...d, rungs: [{ rung: "lan/qwen3@low", model: "lan/qwen3", effort: "low" }], floors: {} })).toThrow(LadderError);
    expect(() => parseLadder({ ...d, extra: 1 })).toThrow(LadderError);
    expect(() => parseLadder({ ...d, floors: { "validation-judge": "claude-opus-9@high" } })).toThrow(/not a rung on the ladder/);
  });
});

describe("F-002 rung per role and project (FR-2, AC-1, AC-2)", () => {
  it("AC-2: a role with no setting keeps its master default, unchanged", () => {
    expect(resolveRoleRungs(defaults, ladder, manifest(undefined))).toEqual(defaults);
    expect(resolveRoleRungs(defaults, null, {})).toEqual(defaults);
  });

  it("AC-1: a manifest rung replaces the role's default, and only that role's", () => {
    const r = resolveRoleRungs(defaults, ladder, manifest({ "software-developer": { rung: "claude-sonnet-5-5@high" }, "web-reader": { model: "lan/qwen3", fallback: "claude-haiku-5-5" } }));
    expect(r["software-developer"]).toBe("claude-sonnet-5-5@high");
    expect(r["requirements-analyst"]).toBe("claude-opus-5-5");
    // F-013's endpoint keys stay F-013's: the role's Claude default is untouched here.
    expect(r["web-reader"]).toBe("claude-haiku-5-5");
  });

  it("refuses a rung off the ladder, below a gate floor (A-3), for a role the version doesn't run, or with no ladder", () => {
    expect(() => resolveRoleRungs(defaults, ladder, manifest({ "software-developer": { rung: "claude-opus-5-5@xhigh" } }))).toThrow(/not on the ladder/);
    expect(() => resolveRoleRungs(defaults, ladder, manifest({ "security-reviewer": { rung: "claude-haiku-5-5@high" } }))).toThrow(/below the role's floor/);
    expect(() => resolveRoleRungs(defaults, ladder, manifest({ "validation-judge": { rung: "claude-sonnet-5-5@low" } }))).toThrow(/floor/);
    expect(resolveRoleRungs(defaults, ladder, manifest({ "validation-judge": { rung: "claude-sonnet-5-5@medium" } }))["validation-judge"]).toBe("claude-sonnet-5-5@medium");
    expect(() => resolveRoleRungs(defaults, ladder, manifest({ "test-engineer": { rung: "claude-sonnet-5-5@low" } }))).toThrow(/doesn't run the test-engineer role/);
    expect(() => resolveRoleRungs(defaults, null, manifest({ "software-developer": { rung: "claude-sonnet-5-5@low" } }))).toThrow(/needs a factory version with/);
  });

  it("checks the manifest's shape at load: a rung by name only, never with an endpoint model", () => {
    expect([...manifestRungs({ "software-developer": { rung: "claude-opus-5-5@max" } })]).toEqual([["software-developer", "claude-opus-5-5@max"]]);
    expect(() => manifestRungs({ "software-developer": { rung: 3 } })).toThrow(/<model>@<effort>/);
    expect(() => manifestRungs({ "software-developer": { rung: "claude-opus-5-5" } })).toThrow(/<model>@<effort>/);
    expect(() => manifestRungs({ "web-reader": { rung: "claude-haiku-5-5@low", model: "lan/qwen3", fallback: "claude-haiku-5-5" } })).toThrow(/both rung and model/);
  });
});

describe("F-002 sessions and reports run on the rung (FR-3, AC-1, AC-2)", () => {
  const CAPS: SessionCaps = { maxTurns: 50, maxOutputTokens: 1000, wallTimeMs: 60_000 };
  const base = {
    policy: effectiveRole(policyDoc(), "requirements-analyst"), worktree: tmpdir(), instructions: "You are the analyst.", factoryServer: {}, factoryTools: [],
    caps: CAPS, skillsPluginDir: "/opt/factory/skills", spawn: () => null as never, log: new MemoryLogger(), outsideContent: true,
  };

  it("hands the SDK the rung's model and effort, and a bare model id at its own default effort", () => {
    const o = sessionOptions({ ...base, model: "claude-sonnet-5-5@medium" }, new AbortController());
    expect([o.model, o.effort]).toEqual(["claude-sonnet-5-5", "medium"]);
    const d = sessionOptions({ ...base, model: "claude-opus-5-5" }, new AbortController());
    expect(d.model).toBe("claude-opus-5-5");
    expect("effort" in d).toBe(false);
  });

  it("records model, effort and rung apart in the agent report, keeping usage", () => {
    const usage = { input_tokens: 10, output_tokens: 5, cost_usd: 0.25, duration_s: 3 };
    const report = (model: string) => JSON.parse(agentReport({ feature: "F-001", stage: "interview", role: "requirements-analyst", n: 1, commit: "a".repeat(40), outcome: "complete", summary: "s", body: {}, facts: { model, usage } }).content.toString());
    expect(report("claude-sonnet-5-5@medium")).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium", rung: "claude-sonnet-5-5@medium", usage });
    const d = report("claude-opus-5-5");
    expect(d).toMatchObject({ model: "claude-opus-5-5", rung: "claude-opus-5-5" });
    expect("effort" in d).toBe(false);
    expect(rungFacts("lan/qwen3")).toEqual({ model: "lan/qwen3", rung: "lan/qwen3" });
    expect(splitRung("odd@name")).toEqual({ model: "odd@name" });
  });
});
