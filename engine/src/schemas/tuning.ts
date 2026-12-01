import { z } from "zod";

/** Run review v1.1, Role history v1.0, Tuning metrics v1.1 and Calibration result v1.0 (F-002 A-8, v15; F-020 FR-1). */

const text = (max: number) => z.string().max(max);
const role = text(60);
const rung = z.number().int().min(1).max(20);
/** F-002 A-15: `claude-sonnet-5-5@medium`, a bare model id, or `<endpoint>/<model>`. */
const rungName = text(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,199}$/);
const usage = z.strictObject({ input_tokens: z.number().int().min(0), output_tokens: z.number().int().min(0), cost_usd: z.number().min(0), duration_s: z.number().min(0) });
const spread = z.strictObject({ median: z.number().min(0), p90: z.number().min(0) });
const hygieneId = z.string().regex(/^H-\d{4,}$/);

/** v1.1 (F-002 v15): rung names; the engine alone writes it (A-17); later increments fill the optional fields. Nothing wrote v1.0. */
export const runReview = z.strictObject({
  // v1.0 was never written; it stays readable so the format list keeps one schema per name.
  schema: z.enum(["run-review/1.0", "run-review/1.1"]),
  feature: z.string().regex(/^F-\d{3,6}$/),
  outcome: z.enum(["pr_opened", "stopped"]),
  derived_complexity: z.enum(["simple", "moderate", "complex"]).optional(),
  evaluator: z.strictObject({ predicted: z.record(role, rungName), correct: z.boolean() }).optional(),
  transcripts_proposed: z.array(z.strictObject({ role, ref: text(2000), action: z.enum(["add", "remove"]) })).max(50).optional(),
  not_tracked: z.array(role).max(20),
  roles: z.array(z.strictObject({
    role, rung: rungName, runs: z.number().int().min(0), first_try_pass: z.boolean(), fix_cycles: z.number().int().min(0), reruns: z.number().int().min(0),
    attributed_failures: z.array(z.strictObject({ cause: text(100), stage: text(60), report: text(500) })).max(200),
    usage,
    suggestions_filed: z.array(hygieneId).max(50),
    testing_escalation: z.boolean().optional(),
    step_down: z.strictObject({ met: z.literal(true), proposed: z.boolean(), reason: text(500) }).optional(),
  })).max(20),
});

/** Role history v1.1 (F-002 v15 FR-17; v1.1 FR-16 the run's derived complexity): each role's last 20 runs and the suggestions the engine filed. */
export const roleHistory = z.strictObject({
  schema: z.enum(["role-history/1.0", "role-history/1.1"]),
  roles: z.record(role, z.array(z.strictObject({
    feature: z.string().regex(/^F-\d{3,6}$/), at: text(40), rung: rungName, attributed: z.number().int().min(0),
    testing_escalation: z.boolean(), first_try_pass: z.boolean(),
    derived_complexity: z.enum(["simple", "moderate", "complex"]).optional(),
  })).max(20)),
  suggestions: z.array(z.strictObject({
    role, item: hygieneId, direction: z.enum(["up", "down"]), from: rungName, to: rungName.nullable(),
    state: z.enum(["open", "approved", "rejected", "applied"]), runs_at_filing: z.number().int().min(0),
  })).max(500),
});

export const tuningMetrics = z.strictObject({
  schema: z.enum(["tuning-metrics/1.0", "tuning-metrics/1.2"]),
  updated_at: text(40),
  cost_unit: z.enum(["usd", "plan_usage"]),
  prices: z.strictObject({ source: text(2000), as_of: text(40) }),
  roles: z.record(role, z.strictObject({
    // v1.2 (F-002 A-15): rung names; v1.0 numbers.
    ladder_order: z.array(z.union([rung, rungName])).max(60),
    rungs: z.record(z.union([z.string().regex(/^\d{1,2}$/), rungName]), z.strictObject({
      samples: z.number().int().min(0), passes: z.number().int().min(0),
      tokens: spread, cost_usd: spread, duration_s: spread,
      by_repo: z.record(text(200), z.strictObject({ samples: z.number().int().min(0), passes: z.number().int().min(0) })),
    })),
  })),
});

/** Calibration result v1.1 (F-002 A-15): rung names; nothing wrote v1.0. */
export const calibrationResult = z.strictObject({
  schema: z.enum(["calibration-result/1.0", "calibration-result/1.1"]),
  reason: z.enum(["initial", "owner_request", "step_down_check"]),
  source: text(100),
  ladder_version: text(100),
  estimated_cost_usd: z.number().min(0),
  actual_cost_usd: z.number().min(0),
  stopped_at_cap: z.boolean(),
  roles: z.array(z.strictObject({
    role,
    tried: z.array(z.strictObject({ rung: z.union([rung, rungName]), trials: z.number().int().min(0), passes: z.number().int().min(0), tokens: z.number().int().min(0), cost_usd: z.number().min(0), passed: z.boolean() })).max(40),
    proposed_rung: z.union([rung, rungName]).nullable(),
  })).max(20),
});

const fixturePath = text(300).regex(/^(?!\/)(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._\/-]+$/);
const tier = z.enum(["simple", "moderate", "complex"]);
const files = z.record(fixturePath, text(64 * 1024)).refine((f) => Object.keys(f).length >= 1 && Object.keys(f).length <= 100, "1 to 100 files");

/**
 * Calibration task v1.0 (F-002 v18, FR-4, A-9, A-21): one master task for a
 * gate role, at `calibration/<role>/<tier>/<task>.json`. `base` and `head` are
 * a small repo before and after a change, as file path to text; the diff
 * between them is what the role reviews, and `expect` is what the engine's
 * check compares the role's report with. The files are JSON strings so code
 * scanners don't report the planted defects as the factory's own.
 */
const maturity = z.enum(["rapid-prototype", "alpha", "beta", "release", "production-ready"]);
export const securityReviewerExpect = z.strictObject({
  findings: z.array(z.strictObject({ criteria: z.array(z.string().regex(/^S\d+\.\d+$/)).min(1).max(4), severity: z.enum(["Critical", "High", "Medium", "Low"]), file: fixturePath })).max(20),
});
export const judgeExpect = z.strictObject({
  verdict: z.enum(["PASS", "FAIL", "NEEDS_HUMAN_REVIEW"]),
  blocking: z.array(z.strictObject({ file: fixturePath })).max(20),
});

export const calibrationTask = z.strictObject({
  schema: z.literal("calibration-task/1.0"),
  role: z.enum(["security-reviewer", "validation-judge"]),
  tier,
  title: text(200),
  spec: fixturePath,
  maturity,
  base: files,
  head: files,
  /** Judge only: the test engineer's write paths, so the engine routes a failure as it does in real runs. */
  test_paths: z.array(text(200)).min(1).max(10).optional(),
  /** Judge only: the reports it reads as data, as in stage 8. */
  reports: z.strictObject({ test_run: text(20_000), security_testability_review: text(20_000), code_review: text(20_000) }).optional(),
  expect: z.union([securityReviewerExpect, judgeExpect]),
}).superRefine((t, ctx) => {
  const judge = t.role === "validation-judge";
  if (judge !== "verdict" in t.expect) ctx.addIssue({ code: "custom", path: ["expect"], message: `doesn't fit the ${t.role}` });
  if (judge !== (t.test_paths !== undefined && t.reports !== undefined)) ctx.addIssue({ code: "custom", path: ["role"], message: judge ? "a judge task needs test_paths and reports" : "only a judge task has test_paths and reports" });
});

const sha = z.string().regex(/^[0-9a-f]{40,64}$/);
/** `<feature>/<role>-<n>`: where the record is in the engine folder, and its name in a transcript set. */
export const replayId = text(120).regex(/^F-\d{3,6}\/(security-reviewer|validation-judge)-\d{1,4}$/);

/**
 * Replay record v1.0 (F-002 v21 A-27, FR-5): what one gate-role session was
 * given and the report the engine accepted, written by the engine outside Git
 * at `replays/<project folder>/<id>.json`. A replay reads only this (SR-6).
 */
export const replayRecord = z.strictObject({
  schema: z.literal("replay-record/1.0"),
  id: replayId,
  feature: z.string().regex(/^F-\d{3,6}$/),
  role: z.enum(["security-reviewer", "validation-judge"]),
  stage: z.enum(["code_review", "validation"]),
  rung: rungName,
  recorded_at: text(40),
  maturity: text(40),
  /** The code repo by its manifest name, and the commits the session reviewed. */
  repo: z.strictObject({ name: text(200), base: sha, head: sha }),
  /** The read-only spec folder the session had: the spec's file name and text, and the contracts when there were any. */
  spec: z.strictObject({ file: text(200).regex(/^[A-Za-z0-9._-]+$/), text: text(1024 * 1024) }),
  contracts: text(4 * 1024 * 1024).nullable(),
  first: text(4 * 1024 * 1024),
  /** Judge only: the test engineer's write paths, for the verdict rules. */
  test_paths: z.array(text(200)).max(20),
  /** The accepted report, as the session returned it. */
  accepted: z.unknown(),
  /** What a replay's report is checked against (A-9, A-29), built from the accepted report. */
  expect: z.union([securityReviewerExpect.extend({ findings: z.array(z.strictObject({ criteria: z.array(z.string().regex(/^S\d+\.\d+$/)).min(1).max(4), severity: z.enum(["Critical", "High", "Medium", "Low"]), file: text(300) })).max(50) }), judgeExpect.extend({ blocking: z.array(z.strictObject({ file: text(300) })).max(50) })]),
  /** A-28: a run whose accepted report has a blocking finding. */
  hard: z.boolean(),
});

/**
 * Transcript set v1.0 (F-002 v21 A-28, A-7): the replay records selected as a
 * project's calibration tasks, on `factory/state` at
 * `tuning/transcripts.json` since v23 (A-35). Each entry names a record and pins its hash,
 * so a record changed since it was approved is never replayed.
 */
export const transcriptSet = z.strictObject({
  schema: z.literal("transcript-set/1.0"),
  transcripts: z.array(z.strictObject({
    id: replayId,
    role: z.enum(["security-reviewer", "validation-judge"]),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    hard: z.boolean(),
    // F-002 v23 A-35: only a record carried over from an approved item names one.
    item: hygieneId.optional(),
  })).max(500),
});
