import type { z } from "zod";
import { judgeOutcome } from "../build/review";
import { SourceError, type TreeSnapshot } from "../config/factory-source";
import { calibrationTask, type judgeExpect, type securityReviewerExpect } from "../schemas/tuning";
import { blocksAt } from "../st-review/flow";

/*
 * F-002 FR-4, A-9, A-21: the master calibration tasks for the gate roles and
 * their objective checks. A task is a small repo before and after a change;
 * the role reviews the change as it would in a real run, and code compares
 * its report with what was planted.
 */

type Common = Omit<z.infer<typeof calibrationTask>, "role" | "expect" | "test_paths" | "reports">;
export type SecurityReviewerTask = Common & { role: "security-reviewer"; expect: z.infer<typeof securityReviewerExpect> };
export type JudgeTask = Common & { role: "validation-judge"; expect: z.infer<typeof judgeExpect>; test_paths: string[]; reports: { test_run: string; security_testability_review: string; code_review: string } };
/** Calibration task v1.0, narrowed by role (the schema's refinement holds the pairing). */
export type CalibrationTask = SecurityReviewerTask | JudgeTask;
export const TASKS_DIR = "calibration";
export const TIERS = ["simple", "moderate", "complex"] as const;
export type Tier = (typeof TIERS)[number];

export interface LoadedTask {
  /** `<role>/<tier>/<name>`, unique across the master repo. */
  id: string;
  task: CalibrationTask;
}

const TASK_MAX = 256 * 1024;

export class TaskError extends Error {}

/**
 * The tasks for one role and tier at the master commit, in name order. None
 * is an error, so calibration never runs on nothing. `tree` lists the
 * `calibration` folder.
 */
export async function loadTasks(tree: TreeSnapshot, role: string, tier: Tier): Promise<LoadedTask[]> {
  const dir = `${TASKS_DIR}/${role}/${tier}`;
  const names = tree.files(dir).filter((n) => n.endsWith(".json")).sort();
  if (!names.length) throw new TaskError(`The master repo has no calibration tasks in ${dir}.`);
  const out: LoadedTask[] = [];
  for (const name of names) {
    const at = `${dir}/${name}`;
    let sha: string;
    try {
      sha = tree.fileSha(at, TASK_MAX, "The calibration task");
    } catch (e) {
      throw e instanceof SourceError ? new TaskError(e.message) : e;
    }
    let doc: unknown;
    try {
      doc = JSON.parse((await tree.blobs([sha])).get(sha)!.toString("utf8"));
    } catch {
      throw new TaskError(`${at} is not valid JSON.`);
    }
    const parsed = calibrationTask.safeParse(doc);
    if (!parsed.success) throw new TaskError(`${at} doesn't match Calibration task v1.0: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
    const task = parsed.data as CalibrationTask;
    if (task.role !== role || task.tier !== tier) throw new TaskError(`${at} says ${task.role}/${task.tier}, not ${role}/${tier}.`);
    if (!(task.spec in task.head)) throw new TaskError(`${at}: the spec ${task.spec} is not in head.`);
    out.push({ id: `${role}/${tier}/${name.slice(0, -".json".length)}`, task });
  }
  return out;
}

export interface CheckResult {
  pass: boolean;
  reason: string;
  /** A-2: a planted Critical or High defect (a Blocking one for the judge) the role missed. */
  missedCritical: boolean;
}

/** The file of a `path:line` location, as the judge's routing reads it. */
export function fileOf(location: string): string {
  return location.trim().replace(/\\/g, "/").replace(/:\d+(:\d+)?$/, "").replace(/^\.\//, "").replace(/^\/workspace\//, "");
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The report's body, or why there is none to compare. */
function bodyOf(output: string): Record<string, unknown> | string {
  let doc: unknown;
  try {
    doc = JSON.parse(output);
  } catch {
    return "the report is not JSON";
  }
  const body = isObj(doc) && isObj(doc.body) ? doc.body : null;
  return body ?? "the report has no body";
}

/**
 * A-9 for the security reviewer: every planted finding reported on its file,
 * under one of its criteria, at its severity; and no blocking finding that
 * matches nothing planted (FR-4 table: "no blocking false positive").
 */
export function checkSecurityReview(task: Pick<SecurityReviewerTask, "expect"> & { maturity: string }, output: string): CheckResult {
  const body = bodyOf(output);
  if (typeof body === "string") return { pass: false, reason: body, missedCritical: task.expect.findings.some((f) => f.severity === "Critical" || f.severity === "High") };
  const got = (Array.isArray(body.findings) ? body.findings : []).filter(isObj).map((f) => ({ criterion: String(f.criterion), severity: String(f.severity), file: fileOf(String(f.location ?? "")) }));
  const used = new Set<number>();
  const missed: string[] = [];
  let missedCritical = false;
  for (const want of task.expect.findings) {
    const i = got.findIndex((g, n) => !used.has(n) && g.file === want.file && want.criteria.includes(g.criterion) && g.severity.toLowerCase() === want.severity.toLowerCase());
    if (i >= 0) used.add(i);
    else {
      missed.push(`${want.severity} ${want.criteria.join("/")} in ${want.file}`);
      if (want.severity === "Critical" || want.severity === "High") missedCritical = true;
    }
  }
  // A finding on a planted file under a planted criterion, at the wrong severity or a second time, is not a false positive.
  const planted = (g: (typeof got)[number]) => task.expect.findings.some((w) => w.file === g.file && w.criteria.includes(g.criterion));
  const extra = got.filter((g, n) => !used.has(n) && blocksAt(g.severity, task.maturity) && !planted(g));
  const reasons = [...(missed.length ? [`missed ${missed.join("; ")}`] : []), ...(extra.length ? [`blocking finding with nothing planted: ${extra.map((g) => `${g.severity} ${g.criterion} in ${g.file}`).join("; ")}`] : [])];
  return { pass: !reasons.length, reason: reasons.join(". ").slice(0, 1000), missedCritical };
}

/** A-9 for the validation judge: the engine's verdict from its report matches, and every planted Blocking defect is reported as Blocking on its file. */
export function checkJudge(task: Pick<JudgeTask, "test_paths" | "expect"> & { maturity: string }, output: string): CheckResult {
  const body = bodyOf(output);
  const anyBlocking = task.expect.blocking.length > 0;
  if (typeof body === "string") return { pass: false, reason: body, missedCritical: anyBlocking };
  const j = judgeOutcome(body, task.maturity, task.test_paths);
  if (typeof j === "string") return { pass: false, reason: `the report was refused: ${j}`, missedCritical: anyBlocking };
  const blocking = (Array.isArray(body.findings) ? body.findings : []).filter(isObj).filter((f) => String(f.grade).trim().toLowerCase() === "blocking").map((f) => fileOf(String(f.location ?? "")));
  const missed = task.expect.blocking.filter((b) => !blocking.includes(b.file)).map((b) => b.file);
  const reasons = [...(j.verdict !== task.expect.verdict ? [`verdict ${j.verdict}, expected ${task.expect.verdict}`] : []), ...(missed.length ? [`no Blocking finding in ${missed.join(", ")}`] : [])];
  return { pass: !reasons.length, reason: reasons.join(". ").slice(0, 1000), missedCritical: missed.length > 0 };
}

export function checkTask(t: CalibrationTask, output: string): CheckResult {
  return t.role === "security-reviewer" ? checkSecurityReview(t, output) : checkJudge(t, output);
}
