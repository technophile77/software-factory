import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { parseLadder } from "../src/config/ladder";
import { SECTIONS } from "../src/inbox/model";
import { jsonFileContent } from "../src/schemas/json-file";
import { roleHistory, runReview } from "../src/schemas/tuning";
import { stepUpItem } from "../src/tuning/item";
import { type EventFacts, type ReviewInput, type RoleHistory, addToHistory, answerSuggestion, buildRunReview, emptyHistory, recordSuggestion, rungAbove, triggers } from "../src/tuning/review";

const ladder = parseLadder(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "ladder.json"), "utf8")));
const usage = (c: number) => ({ input_tokens: 100, output_tokens: 10, cost_usd: c, duration_s: 2 });
const ev = (action: string, extra: Partial<EventFacts> = {}): EventFacts => ({ action, at: "2026-12-01T00:00:00Z", ...extra });

const input = (over: Partial<ReviewInput> = {}): ReviewInput => ({
  feature: "F-001",
  outcome: "pr_opened",
  reports: [
    { role: "software-developer", rung: "claude-opus-5-5", usage: usage(1) },
    { role: "software-developer", rung: "claude-opus-5-5", usage: usage(0.5) },
    { role: "test-engineer", rung: "claude-sonnet-5-5@medium", usage: usage(0.25) },
    { role: "requirements-analyst", rung: "claude-opus-5-5" },
  ],
  events: [],
  readinessSendBacks: 0,
  ...over,
});

/** A history where `role` ran `n` features, the last `bad` of them with an attributed failure. */
function history(role: string, n: number, bad: number, escalated = 0): RoleHistory {
  let h = emptyHistory();
  for (let i = 1; i <= n; i++) {
    const failed = i > n - bad;
    const r = buildRunReview(input({
      feature: `F-${String(i).padStart(3, "0")}`,
      reports: [{ role, rung: "claude-sonnet-5-5@medium" }],
      events: [...(failed ? [ev(role === "test-engineer" ? "test_code" : "product_code")] : []), ...(i > n - escalated ? [ev("escalate", { stage6: true, item: "T-0001" })] : [])],
    }));
    h = addToHistory(h, r, `2026-12-01T00:00:${String(i).padStart(2, "0")}Z`);
  }
  return h;
}

describe("F-002 run review by engine code (FR-10, FR-11, AC-8, AC-9)", () => {
  it("AC-8: one entry per role that ran, matching Run review v1.1, with the untracked rows listed", () => {
    const r = buildRunReview(input());
    expect(r.roles.map((x) => x.role)).toEqual(["requirements-analyst", "software-developer", "test-engineer"]);
    expect(r.not_tracked).toEqual(["security-reviewer", "validation-judge", "orchestrator"]);
    expect(() => jsonFileContent("review.json", r, runReview)).not.toThrow();
    const dev = r.roles.find((x) => x.role === "software-developer")!;
    expect(dev).toMatchObject({ rung: "claude-opus-5-5", runs: 2, first_try_pass: true, fix_cycles: 0, reruns: 1, usage: { cost_usd: 1.5, input_tokens: 200 } });
  });

  it("AC-9: product code goes to the developer, test code to the test engineer, a send-back to the analyst, environment to nobody", () => {
    const r = buildRunReview(input({ events: [ev("product_code"), ev("rerun"), ev("test_code"), ev("product_code")], readinessSendBacks: 1 }));
    const by = Object.fromEntries(r.roles.map((x) => [x.role, x]));
    expect(by["software-developer"]!.attributed_failures.map((x) => x.cause)).toEqual(["product_code", "product_code"]);
    expect(by["software-developer"]).toMatchObject({ first_try_pass: false, fix_cycles: 2, reruns: 0 });
    expect(by["test-engineer"]!.attributed_failures.map((x) => x.cause)).toEqual(["test_code"]);
    expect(by["requirements-analyst"]!.attributed_failures.map((x) => x.cause)).toEqual(["readiness_sent_back"]);
    const env = buildRunReview(input({ events: [ev("rerun", { why: "environment" } as never)] }));
    expect(env.roles.every((x) => x.attributed_failures.length === 0 && x.first_try_pass)).toBe(true);
  });

  it("counts a Testing escalation only for the roles attributed a failure in that run", () => {
    const r = buildRunReview(input({ outcome: "stopped", events: [ev("product_code"), ev("escalate", { stage6: true, item: "T-0004" })] }));
    expect(r.roles.find((x) => x.role === "software-developer")!.testing_escalation).toBe(true);
    expect(r.roles.find((x) => x.role === "test-engineer")!.testing_escalation).toBe(false);
  });
});

describe("F-002 role history (FR-17)", () => {
  it("keeps the last 20 runs per role, and a feature reviewed again replaces its own entry", () => {
    const h = history("software-developer", 25, 0);
    expect(h.roles["software-developer"]).toHaveLength(20);
    expect(h.roles["software-developer"]![0]!.feature).toBe("F-006");
    const again = addToHistory(h, buildRunReview(input({ feature: "F-025", reports: [{ role: "software-developer", rung: "x" }], events: [ev("product_code")] })), "later");
    expect(again.roles["software-developer"]).toHaveLength(20);
    expect(again.roles["software-developer"]!.at(-1)).toMatchObject({ feature: "F-025", attributed: 1 });
    expect(() => jsonFileContent("history.json", again, roleHistory)).not.toThrow();
  });
});

describe("F-002 step-up and step-down triggers (A-5, FR-12 to FR-14)", () => {
  const review = (role: string) => buildRunReview(input({ reports: [{ role, rung: "claude-sonnet-5-5@medium" }] }));

  it("AC-10: failures in 3 of the last 5 runs propose exactly one rung up, with the runs as evidence", () => {
    const t = triggers(history("software-developer", 6, 3), review("software-developer"), ladder);
    expect(t).toEqual([{ role: "software-developer", kind: "up", from: "claude-sonnet-5-5@medium", to: "claude-sonnet-5-5@high", evidence: ["F-004", "F-005", "F-006"], why: "attributed failures in 3 of its last 5 runs" }]);
    expect(triggers(history("software-developer", 6, 2), review("software-developer"), ladder)).toEqual([]);
  });

  it("a Testing escalation in 2 of the last 5 runs also steps up", () => {
    const t = triggers(history("test-engineer", 5, 2, 2), review("test-engineer"), ladder);
    expect(t[0]).toMatchObject({ kind: "up", why: "attributed failures in 2 of its last 5 runs".replace("attributed failures in 2", "a Testing escalation in 2") });
  });

  it("AC-13: no second item while one is open or approved; a rejected one waits 5 more runs (§ 6)", () => {
    const h = history("software-developer", 6, 3);
    const [t] = triggers(h, review("software-developer"), ladder);
    const open = recordSuggestion(h, t as never, "H-0900");
    expect(triggers(open, review("software-developer"), ladder)).toEqual([]);
    expect(triggers(answerSuggestion(open, "H-0900", "approved"), review("software-developer"), ladder)).toEqual([]);
    let rejected = answerSuggestion(open, "H-0900", "rejected");
    expect(triggers(rejected, review("software-developer"), ladder)).toEqual([]);
    for (let i = 7; i <= 11; i++) rejected = addToHistory(rejected, buildRunReview(input({ feature: `F-0${i}`, reports: [{ role: "software-developer", rung: "claude-sonnet-5-5@medium" }], events: [ev("product_code")] })), "t");
    expect(triggers(rejected, review("software-developer"), ladder)).toHaveLength(1);
  });

  it("AC-15: on the top rung the item says so and recommends looking at the role's instructions", () => {
    expect(rungAbove(ladder, "claude-fable-5-2@high")).toBeNull();
    const item = stepUpItem({ role: "software-developer", kind: "up", from: "claude-fable-5-2@high", to: null, evidence: ["F-001"], why: "w" });
    expect(item.title).toMatch(/top rung/);
    expect(JSON.stringify(item.sections.Recommendation)).toMatch(/instructions/);
  });

  it("a bare default model steps up from its high rung; the item names the manifest line and has every hygiene section", () => {
    expect(rungAbove(ladder, "claude-opus-5-5")).toBe("claude-opus-5-5@max");
    expect(rungAbove(ladder, "claude-sonnet-5-5")).toBe("claude-opus-5-5@low");
    expect(rungAbove(ladder, "lan/qwen3")).toBeNull();
    const item = stepUpItem({ role: "software-developer", kind: "up", from: "claude-opus-5-5", to: "claude-opus-5-5@max", evidence: ["F-001"], why: "w" });
    expect(Object.keys(item.sections)).toEqual(SECTIONS.hygiene);
    expect(item.effect).toEqual({ type: "rung_change", role: "software-developer", from: "claude-opus-5-5", to: "claude-opus-5-5@max", direction: "up" });
    expect(JSON.stringify(item.sections.Diff)).toContain("settings.agents.software-developer.rung: claude-opus-5-5@max");
  });

  it("AC-17: 10 clean runs with no transcripts propose nothing and say a transcript is needed", () => {
    const t = triggers(history("test-engineer", 10, 0), review("test-engineer"), ladder);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ kind: "down_unproven" });
    expect((t[0] as { reason: string }).reason).toMatch(/transcript is needed/);
    expect(triggers(history("test-engineer", 9, 0), review("test-engineer"), ladder)).toEqual([]);
  });
});

describe("F-002 FR-16, A-26: derived complexity from the ladder's tier bands", () => {
  const rungs = (...rs: string[]) => input({ ladder, reports: rs.map((rung, i) => ({ role: `role-${i}`, rung })) });

  it("every master rung has a tier, and a higher rung never has a simpler one", () => {
    expect(ladder.order.every((r) => ladder.tiers.has(r))).toBe(true);
    const doc = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "config", "ladder.json"), "utf8")) as { rungs: Array<{ tier?: string }> };
    doc.rungs[0]!.tier = "complex";
    expect(() => parseLadder(doc)).toThrow(/below a cheaper rung's tier/);
  });

  it("AC-16: a project whose roles all run on simple-tier rungs is derived simple, whatever its preset", () => {
    expect(buildRunReview(rungs("claude-haiku-5-5@high", "claude-sonnet-5-5@low", "claude-haiku-5-5@low")).derived_complexity).toBe("simple");
  });

  it("is the median rung's tier, the lower middle rung on an even count, with bare model ids at their high rung", () => {
    expect(buildRunReview(rungs("claude-haiku-5-5@low", "claude-sonnet-5-5@high", "claude-opus-5-5@max")).derived_complexity).toBe("moderate");
    expect(buildRunReview(rungs("claude-sonnet-5-5@low", "claude-opus-5-5@high")).derived_complexity).toBe("simple");
    expect(buildRunReview(rungs("claude-opus-5-5", "claude-opus-5-5", "claude-sonnet-5-5@medium")).derived_complexity).toBe("complex");
  });

  it("leaves out rungs off the ladder and is absent when nothing is on it or there is no ladder", () => {
    expect(buildRunReview(rungs("lan/qwen3", "claude-opus-5-5@high")).derived_complexity).toBe("complex");
    expect(buildRunReview(rungs("lan/qwen3")).derived_complexity).toBeUndefined();
    expect(buildRunReview(input()).derived_complexity).toBeUndefined();
  });

  it("is kept with each role's run in the history, which moves to v1.1", () => {
    const old: RoleHistory = { ...emptyHistory(), schema: "role-history/1.0" };
    const h = addToHistory(old, buildRunReview(rungs("claude-sonnet-5-5@medium")), "2026-12-01T00:00:00Z");
    expect(h.schema).toBe("role-history/1.1");
    expect(h.roles["role-0"]![0]).toMatchObject({ rung: "claude-sonnet-5-5@medium", derived_complexity: "moderate" });
    expect(() => jsonFileContent(".factory/tuning/history.json", h, roleHistory)).not.toThrow();
  });
});
