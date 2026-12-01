import { describe, expect, it } from "vitest";
import { jsonFileContent } from "../src/schemas/json-file";
import { tuningMetrics } from "../src/schemas/tuning";
import { RungChangeError, setRung } from "../src/tuning/apply";
import { type Sample, buildMetrics, costPerPass } from "../src/tuning/metrics";

const seed = ["claude-haiku-5-5@low", "claude-sonnet-5-5@low", "claude-sonnet-5-5@medium", "claude-opus-5-5@high"];
const s = (rung: string, cost: number, pass: boolean, repo = "shop-api", role = "software-developer"): Sample => ({ role, rung, repo, tokens: 1000, cost, duration_s: 10, pass });
const meta = { at: "2026-12-01T00:00:00Z", priceSource: "sdk", priceAsOf: "2026-12-01" };

describe("F-002 tuning metrics from measurement (FR-18, A-1, A-20)", () => {
  it("counts failed attempts against a rung: cost per passing task is all cost over passes", () => {
    expect(costPerPass([s("a", 1, true), s("a", 1, false)])).toBe(2);
    expect(costPerPass([s("a", 1, false)])).toBe(Infinity);
  });

  it("orders measured rungs cheapest per passing task first, then unmeasured ones in seed order", () => {
    // A stronger model that passes first time beats a cheaper one that keeps failing (§ 6, measured order wins).
    const m = buildMetrics([s("claude-sonnet-5-5@low", 1, false), s("claude-sonnet-5-5@low", 1, true), s("claude-opus-5-5@high", 1.5, true), s("claude-haiku-5-5@low", 0.1, false)], seed, meta);
    expect(m.roles["software-developer"]!.ladder_order).toEqual(["claude-opus-5-5@high", "claude-sonnet-5-5@low", "claude-haiku-5-5@low", "claude-sonnet-5-5@medium"]);
    expect(m.cost_unit).toBe("usd");
    expect(() => jsonFileContent("metrics.json", m, tuningMetrics)).not.toThrow();
  });

  it("keeps samples, passes, spreads and the member repo of each sample", () => {
    const m = buildMetrics([s("claude-opus-5-5@high", 1, true, "shop-api"), s("claude-opus-5-5@high", 3, false, "shop-web"), s("claude-opus-5-5@high", 2, true, "")], seed, meta);
    const r = m.roles["software-developer"]!.rungs["claude-opus-5-5@high"]!;
    expect(r).toMatchObject({ samples: 3, passes: 2, cost_usd: { median: 2, p90: 3 } });
    expect(r.by_repo).toEqual({ "shop-api": { samples: 1, passes: 1 }, "shop-web": { samples: 1, passes: 0 }, unknown: { samples: 1, passes: 1 } });
  });
});

describe("F-002 approved rung change as a manifest edit (FR-15, A-19 v16, AC-14)", () => {
  const manifest = "# the project\nname: shop\nsettings:\n  budget: { mode: tokens } # keep\n  agents:\n    web-reader: { model: lan/qwen3, fallback: claude-haiku-5-5 }\n";

  it("sets the one rung and keeps every other line and comment", () => {
    const out = setRung(manifest, "software-developer", "claude-opus-5-5@max");
    expect(out).toContain("# the project");
    expect(out).toContain("# keep");
    expect(out).toContain("web-reader: { model: lan/qwen3, fallback: claude-haiku-5-5 }");
    expect(out).toMatch(/software-developer:\n\s+rung: claude-opus-5-5@max/);
    expect(setRung(out, "software-developer", "claude-fable-5-2@high")).toMatch(/rung: claude-fable-5-2@high/);
  });

  it("refuses a role on an endpoint model and a manifest that isn't YAML", () => {
    expect(() => setRung(manifest, "web-reader", "claude-haiku-5-5@high")).toThrow(RungChangeError);
    expect(() => setRung("a: [", "software-developer", "claude-opus-5-5@max")).toThrow(/valid YAML/);
  });
});
