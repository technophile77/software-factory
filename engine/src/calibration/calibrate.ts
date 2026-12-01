import type { z } from "zod";
import type { calibrationResult } from "../schemas/tuning";
import type { BatchResult } from "./driver";
import type { CheckResult } from "./tasks";

/*
 * F-002 FR-7 to FR-9, A-2, A-3, SR-9 as code: which rungs calibration tries,
 * in what order, what passes, and what it proposes. promptfoo only runs the
 * trials (A-7 v13); every decision here is the engine's.
 */

export type CalibrationResult = z.infer<typeof calibrationResult>;

/** A-2. */
export const REPEAT = 5;
/** A-21: the roles with master calibration tasks. */
export const CALIBRATED_ROLES: readonly string[] = ["security-reviewer", "validation-judge"];

/** A calibration that can't be planned: the reason is for the owner. */
export class CalibrationRefused extends Error {}
export const PASS_SHARE = 0.9;
/** SR-9: a batch stops at 1.5 × its shown estimate. */
export const CAP_FACTOR = 1.5;

/**
 * FR-7, A-3: the rungs calibration may try for a role, cheapest first: the
 * role's ladder order with everything before its floor left out.
 *
 * @param order the role's measured order (Tuning metrics) or the seed order.
 * @param seed the ladder's seed order, where the floor's place is defined.
 */
export function rungsToTry(order: readonly string[], seed: readonly string[], floor: string | undefined): string[] {
  if (!floor) return [...order];
  const at = seed.indexOf(floor);
  return order.filter((r) => !seed.includes(r) || seed.indexOf(r) >= at);
}

/** FR-8: the cost shown before anything runs: every rung tried, every task, every repeat. */
export function estimate(rungs: readonly string[], tasks: number, perTrial: (rung: string) => number): number {
  return Math.round(rungs.reduce((n, r) => n + perTrial(r) * tasks * REPEAT, 0) * 1e6) / 1e6;
}

/** A-2: at least 90% of the trials pass; a gate role also misses no planted Critical or High defect in any trial. */
export function rungPasses(b: BatchResult, expected: number, gate: { missedCritical: boolean } | null): boolean {
  if (b.stoppedAtCap || b.trials.length < expected || b.trials.some((t) => t.error)) return false;
  const passed = b.trials.filter((t) => t.pass).length;
  return passed / expected >= PASS_SHARE && !(gate?.missedCritical ?? false);
}

export type ClimbOutcome = "proposed" | "none_passed" | "stopped_at_cap" | "trial_error";

/**
 * FR-7, FR-9, SR-9: tries each rung from the cheapest until one passes,
 * never past the cap across the whole climb. Returns the record for the
 * Calibration result and the rung to propose, if any.
 */
export async function climb(o: {
  role: string;
  rungs: readonly string[];
  tasks: number;
  shownEstimate: number;
  run: (rung: string, capLeft: number) => Promise<BatchResult>;
  gate?: (rung: string, b: BatchResult) => { missedCritical: boolean } | null;
}): Promise<{ outcome: ClimbOutcome; tried: CalibrationResult["roles"][number]["tried"]; proposed: string | null; cost: number }> {
  const cap = o.shownEstimate * CAP_FACTOR;
  const tried: CalibrationResult["roles"][number]["tried"] = [];
  let cost = 0;
  for (const rung of o.rungs) {
    const b = await o.run(rung, cap - cost);
    cost += b.cost;
    const passed = rungPasses(b, o.tasks * REPEAT, o.gate?.(rung, b) ?? null);
    tried.push({ rung, trials: b.trials.length, passes: b.trials.filter((t) => t.pass).length, tokens: b.tokens, cost_usd: b.cost, passed });
    if (b.stoppedAtCap) return { outcome: "stopped_at_cap", tried, proposed: null, cost };
    if (b.trials.some((t) => t.error)) return { outcome: "trial_error", tried, proposed: null, cost };
    if (passed) return { outcome: "proposed", tried, proposed: rung, cost };
  }
  return { outcome: "none_passed", tried, proposed: null, cost };
}

/** A-25: a rung's measured median needs this many of the role's runs before it replaces the seed estimate. */
export const MEASURED_MIN = 3;

/**
 * A-25: what one trial of `role` on `rung` is expected to cost: the role's
 * measured median cost per task on that rung once it has MEASURED_MIN runs,
 * else the ladder's seed estimate. Null: neither exists, so no estimate can
 * be shown and calibration must not start (FR-8).
 */
export function trialEstimate(
  role: string,
  rung: string,
  seed: ReadonlyMap<string, number>,
  metrics: { roles: Record<string, { rungs: Record<string, { samples: number; cost_usd: { median: number } }> }> } | null,
): number | null {
  const m = metrics?.roles[role]?.rungs[rung];
  if (m && m.samples >= MEASURED_MIN) return m.cost_usd.median;
  return seed.get(rung) ?? null;
}

/** One calibration task as the climb runs it: a master task or a selected transcript (F-002 A-29). */
export interface TrialUnit {
  id: string;
  trial: (rung: string) => Promise<{ output: string; cost: number; tokens: number }>;
  check: (output: string) => CheckResult;
}
