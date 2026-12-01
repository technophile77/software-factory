import type { z } from "zod";
import type { tuningMetrics } from "../schemas/tuning";

/*
 * F-002 FR-18 (increment 2b): effort metrics from measurement. Each sample is
 * one role's work in one feature run, from its run review; calibration trials
 * and replays add theirs in later increments. The ladder order per role is
 * the median cost per passing task (A-1).
 */

export type TuningMetrics = z.infer<typeof tuningMetrics>;

export interface Sample {
  role: string;
  rung: string;
  /** The member repo the run built (A-7); empty when it couldn't be read. */
  repo: string;
  tokens: number;
  cost: number;
  duration_s: number;
  pass: boolean;
}

/** The value at fraction `q` of the sorted values (nearest rank). */
function quantile(sorted: readonly number[], q: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))]!;
}

const spread = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return { median: quantile(s, 0.5), p90: quantile(s, 0.9) };
};

/**
 * Cost per passing task for one rung: all its samples' cost over its passes,
 * so failed attempts count against the rung; Infinity with no pass.
 */
export function costPerPass(samples: readonly Sample[]): number {
  const passes = samples.filter((s) => s.pass).length;
  return passes ? samples.reduce((n, s) => n + s.cost, 0) / passes : Infinity;
}

/**
 * The metrics file from every sample so far. Measured rungs come first,
 * cheapest per passing task first; rungs with no samples follow in seed
 * order (Tuning metrics: "listed last, in seed order").
 *
 * @param seed the ladder's seed order (Model ladder v1.0).
 */
export function buildMetrics(samples: readonly Sample[], seed: readonly string[], o: { at: string; priceSource: string; priceAsOf: string }): TuningMetrics {
  const roles: TuningMetrics["roles"] = {};
  const byRole = new Map<string, Sample[]>();
  for (const s of samples) byRole.set(s.role, [...(byRole.get(s.role) ?? []), s]);
  for (const [role, rs] of [...byRole].sort(([a], [b]) => a.localeCompare(b))) {
    const byRung = new Map<string, Sample[]>();
    for (const s of rs) byRung.set(s.rung, [...(byRung.get(s.rung) ?? []), s]);
    const rungs: TuningMetrics["roles"][string]["rungs"] = {};
    for (const [rung, xs] of byRung) {
      const by_repo: Record<string, { samples: number; passes: number }> = {};
      for (const x of xs) {
        const k = x.repo || "unknown";
        const e = (by_repo[k] ??= { samples: 0, passes: 0 });
        e.samples++;
        if (x.pass) e.passes++;
      }
      rungs[rung] = {
        samples: xs.length,
        passes: xs.filter((x) => x.pass).length,
        tokens: spread(xs.map((x) => x.tokens)),
        cost_usd: spread(xs.map((x) => x.cost)),
        duration_s: spread(xs.map((x) => x.duration_s)),
        by_repo,
      };
    }
    const measured = [...byRung.keys()].sort((a, b) => costPerPass(byRung.get(a)!) - costPerPass(byRung.get(b)!) || seed.indexOf(a) - seed.indexOf(b) || a.localeCompare(b));
    roles[role] = { ladder_order: [...measured, ...seed.filter((r) => !byRung.has(r))], rungs };
  }
  // Until the engine can read plan usage, every cost is the Agent SDK's dollar figure, so the unit is usd in both budget modes.
  return { schema: "tuning-metrics/1.2", updated_at: o.at, cost_unit: "usd", prices: { source: o.priceSource, as_of: o.priceAsOf }, roles };
}
