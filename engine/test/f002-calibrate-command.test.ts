import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { RpcError } from "../src/channel/framing";
import { methods, type ProjectChannel } from "../src/channel/methods";
import { CalibrationRefused, MEASURED_MIN, trialEstimate } from "../src/calibration/calibrate";
import { materialize } from "../src/calibration/fixture";
import { parseLadder } from "../src/config/ladder";
import { Git } from "../src/git";
import { renderBody } from "../src/inbox/render";
import { Children } from "../src/proc";
import { calibrateItem, calibratedItem } from "../src/tuning/item";
import { FakeClock, GIT_PATH, git, tmpdir } from "./helpers";

const LADDER = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "ladder.json"), "utf8")) as unknown;

describe("F-002 A-25: what a trial is estimated to cost", () => {
  const ladder = parseLadder(LADDER);

  it("every master rung has a seed estimate, rising with model and effort", () => {
    expect(ladder.order.every((r) => (ladder.trialUsd.get(r) ?? 0) > 0)).toBe(true);
    const sonnet = ["low", "medium", "high"].map((e) => ladder.trialUsd.get(`claude-sonnet-5-5@${e}`)!);
    expect([...sonnet].sort((a, b) => a - b)).toEqual(sonnet);
    expect(ladder.trialUsd.get("claude-haiku-5-5@high")!).toBeLessThan(ladder.trialUsd.get("claude-sonnet-5-5@low")!);
  });

  it("the role's measured median replaces the seed once the rung has enough runs", () => {
    const seed = new Map([["s@low", 0.4]]);
    const metrics = (samples: number) => ({ roles: { reviewer: { rungs: { "s@low": { samples, cost_usd: { median: 0.31 } } } } } });
    expect(trialEstimate("reviewer", "s@low", seed, null)).toBe(0.4);
    expect(trialEstimate("reviewer", "s@low", seed, metrics(MEASURED_MIN - 1))).toBe(0.4);
    expect(trialEstimate("reviewer", "s@low", seed, metrics(MEASURED_MIN))).toBe(0.31);
    expect(trialEstimate("judge", "s@low", seed, metrics(MEASURED_MIN))).toBe(0.4);
    expect(trialEstimate("reviewer", "o@high", seed, null)).toBeNull();
  });
});

describe("F-002 A-23: a task's fixture repo", () => {
  it("has one commit for base and one for head, with removed files gone", async () => {
    const root = tmpdir();
    const g = new Git({ gitPath: GIT_PATH, homeDir: path.join(root, "home"), children: new Children() });
    const fx = await materialize(g, path.join(root, "fx"), { base: { "a.ts": "1", "old.ts": "x" }, head: { "a.ts": "2", "src/b.ts": "3" } });
    expect(git(fx.path, "rev-list", "--count", "HEAD")).toBe("2");
    expect(git(fx.path, "diff", "--name-status", fx.base, fx.head).split("\n").sort()).toEqual(["A\tsrc/b.ts", "D\told.ts", "M\ta.ts"]);
    expect(fs.existsSync(path.join(fx.path, "old.ts"))).toBe(false);
    expect(git(fx.path, "log", "-1", "--format=%an <%ae>")).toBe("factory calibration <calibration@factory.invalid>");
  });

  it("refuses a path that leaves its folder", async () => {
    const root = tmpdir();
    const g = new Git({ gitPath: GIT_PATH, homeDir: path.join(root, "home"), children: new Children() });
    await expect(materialize(g, path.join(root, "fx"), { base: { "../x": "1" }, head: { "a": "1" } })).rejects.toThrow(/leaves its folder/);
    expect(fs.existsSync(path.join(root, "x"))).toBe(false);
  });
});

describe("F-002 A-24: the calibration request and its result are inbox items", () => {
  it("the request shows the rungs, the estimate and the cap, and changes nothing by itself", () => {
    const item = calibrateItem({ role: "security-reviewer", tier: "moderate", rungs: ["claude-sonnet-5-5@medium", "claude-sonnet-5-5@high"], tasks: 2, trials: 10, estimate: 10, cap: 15, master: "abc" });
    expect(item.effect).toMatchObject({ type: "calibrate", role: "security-reviewer", tier: "moderate", estimate_usd: 10 });
    const body = renderBody("H-0001", 1, item);
    expect(body).toContain("claude-sonnet-5-5@medium, claude-sonnet-5-5@high");
    expect(body).toContain("$10.00");
    expect(body).toContain("$15.00");
  });

  it("a passing rung becomes a rung change the existing approval path applies", () => {
    const item = calibratedItem({ role: "validation-judge", from: "claude-opus-5-5@high", to: "claude-sonnet-5-5@high", passes: 10, trials: 10, cost: 7.5, resultFile: "tuning/calibration/x.json" });
    expect(item.effect).toEqual({ type: "rung_change", role: "validation-judge", from: "claude-opus-5-5@high", to: "claude-sonnet-5-5@high", direction: "calibration" });
    expect(renderBody("H-0002", 1, item)).toContain("settings.agents.validation-judge.rung: claude-sonnet-5-5@high");
  });
});

describe("channel method model.calibrate (F-002 A-24)", () => {
  const engine = { status: () => ({}), pause: () => [], resume: () => [], shutdown: () => undefined } as never;
  const handler = (feature: string, calibrate?: ProjectChannel["calibrate"]) =>
    methods({ name: "p", sessions: { approved: () => ({ feature, no: 1, signedIn: true }) }, held: () => null, calibrate } as unknown as ProjectChannel, engine, new FakeClock());
  const params = { session: "a".repeat(32), role: "security-reviewer" };
  const planned = { itemId: "H-0007", tier: "moderate", rungs: ["claude-sonnet-5-5@medium"], tasks: 2, estimate_usd: 4.5, cap_usd: 6.75 };

  it("files the request from a console session and returns what the owner is shown", async () => {
    let asked = "";
    const h = handler("inbox:abc", async (role) => ((asked = role), planned));
    expect(await h("model.calibrate", params)).toEqual({ item: "H-0007", tier: "moderate", rungs: ["claude-sonnet-5-5@medium"], tasks: 2, estimate_usd: 4.5, cap_usd: 6.75 });
    expect(asked).toBe("security-reviewer");
  });

  it("is refused outside the console, with bad parameters, or on an engine that doesn't calibrate", async () => {
    let called = false;
    await expect(handler("F-001", async () => ((called = true), planned))("model.calibrate", params)).rejects.toBeInstanceOf(RpcError);
    expect(called).toBe(false);
    const h = handler("inbox:abc", async () => planned);
    for (const bad of [{ ...params, role: "../x" }, { ...params, extra: 1 }, { session: params.session }]) await expect(h("model.calibrate", bad)).rejects.toBeInstanceOf(RpcError);
    await expect(handler("inbox:abc")("model.calibrate", params)).rejects.toBeInstanceOf(RpcError);
  });

  it("a refused plan reaches the owner as invalid parameters with its reason", async () => {
    const h = handler("inbox:abc", async () => {
      throw new CalibrationRefused("Only the gate roles can be calibrated yet.");
    });
    await expect(h("model.calibrate", { ...params, role: "test-engineer" })).rejects.toMatchObject({ code: -32602, message: "Only the gate roles can be calibrated yet." });
  });
});
