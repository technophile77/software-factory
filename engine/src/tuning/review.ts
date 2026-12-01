import type { Ladder, TierName } from "../config/ladder";
import type { z } from "zod";
import type { roleHistory, runReview } from "../schemas/tuning";

/*
 * F-002 v15 increment 2: the run review, role history and step-up triggers
 * as code (A-17). Agents report facts; this decides from them, with no model
 * session. Only the causes the engine records today are attributed (A-18).
 */

export type RunReview = z.infer<typeof runReview>;
export type RoleHistory = z.infer<typeof roleHistory>;
type Usage = RunReview["roles"][number]["usage"];

/** A-18: the attribution rows nothing records yet; each review lists them. */
export const NOT_TRACKED = ["security-reviewer", "validation-judge", "orchestrator"] as const;
export const HISTORY_RUNS = 20;
/** A-5. */
export const STEP_UP_FAILED = { of: 5, at: 3 };
export const STEP_UP_ESCALATED = { of: 5, at: 2 };
export const STEP_DOWN_CLEAN = 10;
/** § 6: a rejected suggestion isn't refiled until this many more runs of the role. */
export const REFILE_AFTER = 5;

/** One agent report the feature's run left on factory/state, as far as the review needs it. */
export interface ReportFacts {
  role: string;
  /** The rung name (Agent report v1.11), or the model on a report from before it. */
  rung: string;
  usage?: Usage;
}

/** One build event, as kept in the feature's transcript. */
export interface EventFacts {
  action: string;
  at: string;
  item?: unknown;
  stage6?: unknown;
}

export interface ReviewInput {
  feature: string;
  outcome: RunReview["outcome"];
  reports: readonly ReportFacts[];
  events: readonly EventFacts[];
  /** Times the readiness gate sent the spec back (F-016). */
  readinessSendBacks: number;
  /** FR-16: the master ladder, for the derived complexity; none on a factory version without one. */
  ladder?: Ladder | null;
}

const ZERO: Usage = { input_tokens: 0, output_tokens: 0, cost_usd: 0, duration_s: 0 };

function add(a: Usage, b: Usage | undefined): Usage {
  if (!b) return a;
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cost_usd: Math.round((a.cost_usd + b.cost_usd) * 1e6) / 1e6,
    duration_s: Math.round((a.duration_s + b.duration_s) * 1000) / 1000,
  };
}

/** The A-18 rows the engine records: who each recorded failure belongs to. */
function failuresOf(role: string, i: ReviewInput): RunReview["roles"][number]["attributed_failures"] {
  const cause = role === "software-developer" ? "product_code" : role === "test-engineer" ? "test_code" : null;
  const out: RunReview["roles"][number]["attributed_failures"] = [];
  if (cause) for (const e of i.events) if (e.action === cause) out.push({ cause, stage: "stage6", report: `build event at ${e.at}` });
  if (role === "requirements-analyst") for (let n = 0; n < i.readinessSendBacks; n++) out.push({ cause: "readiness_sent_back", stage: "readiness", report: `readiness send-back ${n + 1}` });
  return out;
}

/** A stage 6 escalation to a Testing item (T-…) in this run. */
const testingEscalation = (i: ReviewInput) => i.events.some((e) => e.action === "escalate" && e.stage6 === true && typeof e.item === "string" && e.item.startsWith("T-"));

/**
 * FR-10, FR-11: the run review for one feature run, from its agent reports
 * and build events. One entry per role that ran; a role's rung is the one
 * its last report names.
 */
export function buildRunReview(i: ReviewInput): RunReview {
  const byRole = new Map<string, ReportFacts[]>();
  for (const r of i.reports) byRole.set(r.role, [...(byRole.get(r.role) ?? []), r]);
  const escalated = testingEscalation(i);
  const roles = [...byRole].sort(([a], [b]) => a.localeCompare(b)).map(([role, rs]) => {
    const attributed = failuresOf(role, i);
    const fixCycles = role === "requirements-analyst" ? 0 : attributed.length;
    return {
      role,
      rung: rs.at(-1)!.rung,
      runs: rs.length,
      first_try_pass: attributed.length === 0,
      fix_cycles: fixCycles,
      reruns: Math.max(0, rs.length - 1 - fixCycles),
      attributed_failures: attributed,
      usage: rs.reduce((u, r) => add(u, r.usage), ZERO),
      suggestions_filed: [] as string[],
      // A run with a Testing escalation counts for each role attributed a failure in it (v15).
      testing_escalation: escalated && attributed.length > 0,
    };
  });
  const derived = i.ladder ? derivedComplexity(i.ladder, roles.map((r) => r.rung)) : null;
  return { schema: "run-review/1.1", feature: i.feature, outcome: i.outcome, ...(derived ? { derived_complexity: derived } : {}), not_tracked: [...NOT_TRACKED], roles };
}

/**
 * Where a rung sits on the ladder's seed order. A bare model id is the model
 * at its own default effort, placed at that model's `high` rung, the SDK's
 * default for these models; -1 when the rung isn't on the ladder (an endpoint
 * rung, or a model the ladder doesn't list).
 */
function ladderIndex(ladder: Ladder, rung: string): number {
  let at = ladder.order.indexOf(rung);
  if (at < 0 && !rung.includes("@")) {
    at = ladder.order.indexOf(`${rung}@high`);
    if (at < 0) at = ladder.order.map((x) => x.slice(0, x.lastIndexOf("@"))).lastIndexOf(rung);
  }
  return at;
}

/**
 * FR-16, A-26: the tier of the median rung the roles ran on, from the tier
 * bands in the ladder. With an even count the lower of the two middle rungs
 * counts. Rungs off the ladder are left out; null when none is on it or the
 * median rung has no tier. It never changes the manifest's preset (A-6).
 */
export function derivedComplexity(ladder: Ladder, rungs: readonly string[]): TierName | null {
  const at = rungs.map((r) => ladderIndex(ladder, r)).filter((i) => i >= 0).sort((a, b) => a - b);
  if (!at.length) return null;
  return ladder.tiers.get(ladder.order[at[Math.floor((at.length - 1) / 2)]!]!) ?? null;
}

export const emptyHistory = (): RoleHistory => ({ schema: "role-history/1.1", roles: {}, suggestions: [] });

/**
 * FR-17: adds the review's roles to the history. A feature reviewed again
 * (its run stopped, then went on) replaces its own entry, so a run counts once.
 */
export function addToHistory(h: RoleHistory, review: RunReview, at: string): RoleHistory {
  const roles = { ...h.roles };
  const dropped = new Map<string, number>();
  for (const r of review.roles) {
    const entry = {
      feature: review.feature, at, rung: r.rung, attributed: r.attributed_failures.length, testing_escalation: r.testing_escalation ?? false, first_try_pass: r.first_try_pass,
      ...(review.derived_complexity ? { derived_complexity: review.derived_complexity } : {}),
    };
    const all = [...(roles[r.role] ?? []).filter((x) => x.feature !== review.feature), entry];
    dropped.set(r.role, Math.max(0, all.length - HISTORY_RUNS));
    roles[r.role] = all.slice(-HISTORY_RUNS);
  }
  // `runs_at_filing` counts the role's runs in the window, so it moves with the window when old runs drop out.
  const suggestions = h.suggestions.map((s) => (dropped.get(s.role) ? { ...s, runs_at_filing: Math.max(0, s.runs_at_filing - dropped.get(s.role)!) } : s));
  // v1.1 only adds an optional field, so a v1.0 file is carried forward as v1.1.
  return { ...h, schema: "role-history/1.1", roles, suggestions };
}

/**
 * The rung one step above `rung` in seed order (A-1, until FR-18's measured
 * order arrives). A bare model id is the model at its own default effort,
 * placed at that model's `high` rung, the SDK's default for these models;
 * null when nothing is above it or the rung isn't on the ladder at all.
 */
export function rungAbove(ladder: Ladder, rung: string): string | null {
  const at = ladderIndex(ladder, rung);
  if (at < 0) return null;
  return ladder.order[at + 1] ?? null;
}

export type Trigger =
  | { role: string; kind: "up"; from: string; to: string | null; evidence: string[]; why: string }
  | { role: string; kind: "down_unproven"; reason: string }
  /** v21 (A-29, A-30): a gate role with selected transcripts and a cheaper rung to replay them on. */
  | { role: string; kind: "down"; from: string; to: string; records: number };

/** v21: what triggers() needs to know about the project's transcript set. */
export interface DownContext {
  /** Selected transcripts per role. */
  transcripts: ReadonlyMap<string, number>;
  /** The roles increment 4 replays (A-29). */
  replayRoles: readonly string[];
  /** The rung below a role's current one, within its floor. */
  below: (role: string, rung: string) => string | null;
}

/**
 * A-5, FR-12 to FR-14: what each reviewed role's history now calls for.
 * Step up: attributed failures in 3 of the last 5 runs, or a Testing
 * escalation in 2 of the last 5. Step down: 10 clean first-try runs in a
 * row; with no selected transcripts (increment 4) nothing is proposed and
 * the review says why (AC-17). Nothing is refiled while a suggestion for the
 * role is open, or within 5 runs of a rejected one.
 */
export function triggers(h: RoleHistory, review: RunReview, ladder: Ladder | null, down?: DownContext): Trigger[] {
  const out: Trigger[] = [];
  for (const r of review.roles) {
    const runs = h.roles[r.role] ?? [];
    const mine = h.suggestions.filter((s) => s.role === r.role);
    if (mine.some((s) => s.state === "open" || s.state === "approved")) continue;
    const rejected = mine.filter((s) => s.state === "rejected").at(-1);
    if (rejected && runs.length - rejected.runs_at_filing < REFILE_AFTER) continue;
    const last = runs.slice(-STEP_UP_FAILED.of);
    const failed = last.filter((x) => x.attributed > 0);
    const escalated = runs.slice(-STEP_UP_ESCALATED.of).filter((x) => x.testing_escalation);
    if (failed.length >= STEP_UP_FAILED.at || escalated.length >= STEP_UP_ESCALATED.at) {
      const why = failed.length >= STEP_UP_FAILED.at
        ? `attributed failures in ${failed.length} of its last ${last.length} runs`
        : `a Testing escalation in ${escalated.length} of its last ${Math.min(runs.length, STEP_UP_ESCALATED.of)} runs`;
      const evidence = (failed.length >= STEP_UP_FAILED.at ? failed : escalated).map((x) => x.feature);
      out.push({ role: r.role, kind: "up", from: r.rung, to: ladder ? rungAbove(ladder, r.rung) : null, evidence, why });
      continue;
    }
    const clean = runs.slice(-STEP_DOWN_CLEAN);
    if (clean.length === STEP_DOWN_CLEAN && clean.every((x) => x.attributed === 0 && x.first_try_pass)) {
      const clean10 = `${STEP_DOWN_CLEAN} clean runs in a row`;
      const n = down?.transcripts.get(r.role) ?? 0;
      const to = down?.below(r.role, r.rung) ?? null;
      if (down && !down.replayRoles.includes(r.role)) {
        out.push({ role: r.role, kind: "down_unproven", reason: `${clean10}, but transcript replays don't cover this role yet, so no move down is proposed (F-002 A-29).` });
      } else if (!n) {
        out.push({ role: r.role, kind: "down_unproven", reason: `${clean10}, but the role has no selected transcripts to replay at a cheaper rung, so no move down is proposed; a transcript is needed (FR-13).` });
      } else if (!to) {
        out.push({ role: r.role, kind: "down_unproven", reason: `${clean10}, but ${r.rung} is the lowest rung the role may use (A-3), so there is nothing to move down to.` });
      } else {
        out.push({ role: r.role, kind: "down", from: r.rung, to, records: n });
      }
    }
  }
  return out;
}

/** The suggestion record for an item the engine filed. */
export function recordSuggestion(h: RoleHistory, t: Extract<Trigger, { kind: "up" | "down" }>, item: string): RoleHistory {
  const s: RoleHistory["suggestions"][number] = { role: t.role, item, direction: t.kind, from: t.from, to: t.to, state: "open", runs_at_filing: (h.roles[t.role] ?? []).length };
  return { ...h, suggestions: [...h.suggestions, s].slice(-500) };
}

/** The owner's answer on a suggestion item. */
export function answerSuggestion(h: RoleHistory, item: string, state: "approved" | "rejected" | "applied"): RoleHistory {
  return { ...h, suggestions: h.suggestions.map((s) => (s.item === item ? { ...s, state } : s)) };
}
