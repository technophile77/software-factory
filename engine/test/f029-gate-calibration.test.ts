import { describe, expect, it } from "vitest";
import { type CalibrationResult, gateProblem } from "../src/calibration/calibrate";
import { calibrateItem } from "../src/tuning/item";

// F-029 FR-2, FR-5 (c), AC-3: a gate role judges on its endpoint rung only while its latest calibration there passed.
const result = (source: string, tried: Array<{ rung: string; passed: boolean }>, role = "validation-judge"): CalibrationResult => ({
  schema: "calibration-result/1.1", reason: "owner_request", source, ladder_version: "a".repeat(40), estimated_cost_usd: 0, actual_cost_usd: 0, stopped_at_cap: false,
  roles: [{ role, tried: tried.map((t) => ({ rung: t.rung, trials: 10, passes: t.passed ? 10 : 7, tokens: 1, cost_usd: 0, passed: t.passed })), proposed_rung: tried.find((t) => t.passed)?.rung ?? null }],
});
const at = (stamp: string, role = "validation-judge") => `tuning/calibration/${stamp}-${role}.json`;
const RUNG = "lan/qwen3";
const SINCE = "2026-12-02T00:30:00.000Z";

describe("gateProblem (F-029 FR-2)", () => {
  it("opens the rung on a passing calibration on the project's tier, newer than the approved record", () => {
    expect(gateProblem([{ path: at("2026-12-02T01-00-00-000Z"), doc: result("master:moderate", [{ rung: RUNG, passed: true }]) }], "validation-judge", RUNG, SINCE, "moderate")).toBeNull();
    expect(gateProblem([{ path: at("2026-12-02T01-00-00-000Z"), doc: result("transcripts", [{ rung: RUNG, passed: true }]) }], "validation-judge", RUNG, SINCE, "complex")).toBeNull();
  });

  it("keeps the gate on Claude with no calibration, a failed latest one, another tier, or one older than the record", () => {
    expect(gateProblem([], "validation-judge", RUNG, SINCE, "moderate")).toMatch(/not calibrated/);
    const passedThenFailed = [
      { path: at("2026-12-02T01-00-00-000Z"), doc: result("master:moderate", [{ rung: RUNG, passed: true }]) },
      { path: at("2026-12-02T02-00-00-000Z"), doc: result("master:moderate", [{ rung: RUNG, passed: false }]) },
    ];
    expect(gateProblem(passedThenFailed, "validation-judge", RUNG, SINCE, "moderate")).toMatch(/didn't pass the 90% bar \(7\/10\)/);
    expect(gateProblem([{ path: at("2026-12-02T01-00-00-000Z"), doc: result("master:simple", [{ rung: RUNG, passed: true }]) }], "validation-judge", RUNG, SINCE, "moderate")).toMatch(/not the project's moderate tier/);
    expect(gateProblem([{ path: at("2026-12-01T23-00-00-000Z"), doc: result("master:moderate", [{ rung: RUNG, passed: true }]) }], "validation-judge", RUNG, SINCE, "moderate")).toMatch(/older than/);
  });

  it("reads only the role's results and the ones that tried the rung", () => {
    const docs = [
      { path: at("2026-12-02T03-00-00-000Z", "security-reviewer"), doc: result("master:moderate", [{ rung: RUNG, passed: false }], "security-reviewer") },
      { path: at("2026-12-02T02-00-00-000Z"), doc: result("master:moderate", [{ rung: "claude-sonnet-5-5@medium", passed: true }]) },
      { path: at("2026-12-02T01-00-00-000Z"), doc: result("master:moderate", [{ rung: RUNG, passed: true }]) },
    ];
    expect(gateProblem(docs, "validation-judge", RUNG, SINCE, "moderate")).toBeNull();
    expect(gateProblem(docs, "security-reviewer", RUNG, SINCE, "moderate")).toMatch(/didn't pass/);
  });

  it("accepts any result when the role needs no record here", () => {
    expect(gateProblem([{ path: at("2020-01-01T00-00-00-000Z"), doc: result("master:moderate", [{ rung: RUNG, passed: true }]) }], "validation-judge", RUNG, "", "moderate")).toBeNull();
  });
});

describe("the calibration request on one endpoint rung (F-029 FR-5 (c))", () => {
  it("names the rung, keeps it in the effect, and files no rung change", () => {
    const item = calibrateItem({ role: "security-reviewer", tier: "moderate", rungs: [RUNG], tasks: 4, trials: 20, estimate: 0, cap: 0, master: "b".repeat(40), only: RUNG });
    expect(item.title).toBe("Calibrate security-reviewer on lan/qwen3 (moderate tasks, up to $0.00)");
    expect(item.effect).toMatchObject({ type: "calibrate", role: "security-reviewer", tier: "moderate", only: RUNG, estimate_usd: 0 });
    expect(JSON.stringify(item.sections)).toContain("No rung change is filed");
  });
});
