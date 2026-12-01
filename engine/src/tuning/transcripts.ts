import type { z } from "zod";
import { blocksAt } from "../st-review/flow";
import { type CheckResult, checkJudge, checkSecurityReview, fileOf } from "../calibration/tasks";
import type { Ladder } from "../config/ladder";
import type { replayRecord, transcriptSet } from "../schemas/tuning";

/*
 * F-002 v21 increment 4 (A-27 to A-30): replay records, the transcript set and
 * the step-down replay, as code. Agents report facts; this decides from them.
 */

export type ReplayRecord = z.infer<typeof replayRecord>;
export type TranscriptSet = z.infer<typeof transcriptSet>;
export type ReplayRole = ReplayRecord["role"];

/** A-29: the roles increment 4 records and replays. */
export const REPLAY_ROLES: readonly ReplayRole[] = ["security-reviewer", "validation-judge"];
/** On factory/state since F-002 v23 (A-35), next to the role history. */
export const TRANSCRIPTS_FILE = "tuning/transcripts.json";
/** A-10: a role's set replaces master tasks once it has this many, at least one of them hard. */
export const TRANSCRIPTS_MIN = 5;

export const emptySet = (): TranscriptSet => ({ schema: "transcript-set/1.0", transcripts: [] });
export const isReplayRole = (role: string): role is ReplayRole => (REPLAY_ROLES as readonly string[]).includes(role);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const findingsOf = (body: unknown): Record<string, unknown>[] => (isObj(body) && Array.isArray(body.findings) ? body.findings.filter(isObj) : []);

/** A-9 for the security reviewer: every finding of the accepted report, by file, criterion and severity. */
export function codeReviewExpect(findings: ReadonlyArray<{ criterion: string; severity: string; location: string }>): Extract<ReplayRecord["expect"], { findings: unknown }> {
  const sev = (s: string) => (["Critical", "High", "Medium", "Low"] as const).find((x) => x.toLowerCase() === s.trim().toLowerCase());
  return {
    findings: findings.flatMap((f) => {
      const severity = sev(f.severity);
      return severity && /^S\d+\.\d+$/.test(f.criterion) ? [{ criteria: [f.criterion], severity, file: fileOf(f.location) }] : [];
    }).slice(0, 50),
  };
}

/** A-9 for the judge: the engine's verdict and every Blocking finding's file. */
export function judgeExpectOf(verdict: "PASS" | "FAIL" | "NEEDS_HUMAN_REVIEW", body: unknown): Extract<ReplayRecord["expect"], { verdict: unknown }> {
  const blocking = findingsOf(body).filter((f) => String(f.grade).trim().toLowerCase() === "blocking").map((f) => ({ file: fileOf(String(f.location ?? "")) }));
  return { verdict, blocking: blocking.slice(0, 50) };
}

/** A-28: a hard case is a run whose accepted report has a finding that blocks. */
export function isHard(r: Pick<ReplayRecord, "role" | "maturity" | "expect">): boolean {
  if ("verdict" in r.expect) return r.expect.blocking.length > 0;
  return r.expect.findings.some((f) => blocksAt(f.severity, r.maturity));
}

/** A-29: a replay's report checked against the recorded one, with the same checks as a master task. */
export function checkReplay(r: ReplayRecord, output: string): CheckResult {
  if ("verdict" in r.expect) return checkJudge({ maturity: r.maturity, test_paths: r.test_paths, expect: r.expect }, output);
  return checkSecurityReview({ maturity: r.maturity, expect: r.expect }, output);
}

/**
 * A-35: whether the role's set still takes a record. It stops once it meets
 * A-10; at A-10's size with no hard case it takes only a hard case.
 */
export function roleTakes(set: TranscriptSet, role: string, hard: boolean): boolean {
  if (setQualifies(set, role)) return false;
  return roleTranscripts(set, role).length < TRANSCRIPTS_MIN || hard;
}

/**
 * A-28: at most one new record per role from this review, a hard case before
 * any other, the latest first. Records already in the set, or flagged by the
 * secret scan (SR-5, `clean` false), are never picked; nor is any record for a
 * role whose set no longer takes it (A-35).
 */
export function pickProposals(records: ReadonlyArray<{ record: ReplayRecord; clean: boolean }>, set: TranscriptSet): ReplayRecord[] {
  const have = new Set(set.transcripts.map((t) => t.id));
  const out: ReplayRecord[] = [];
  for (const role of REPLAY_ROLES) {
    const mine = records.filter((x) => x.clean && x.record.role === role && !have.has(x.record.id)).map((x) => x.record).reverse();
    const pick = mine.find((x) => x.hard) ?? mine[0];
    if (pick && roleTakes(set, role, pick.hard)) out.push(pick);
  }
  return out;
}

/**
 * The set with the records added in order, each only while its role's set
 * takes it (A-35); a record already there keeps its first entry. `item` names
 * the approved item a carried-over record came from.
 */
export function addToSet(set: TranscriptSet, add: ReadonlyArray<{ id: string; role: ReplayRole; sha256: string; hard: boolean }>, item?: string): TranscriptSet {
  let out = set;
  for (const a of add) {
    if (out.transcripts.some((t) => t.id === a.id) || !roleTakes(out, a.role, a.hard)) continue;
    out = { ...out, transcripts: [...out.transcripts, { id: a.id, role: a.role, sha256: a.sha256, hard: a.hard, ...(item ? { item } : {}) }] };
  }
  return out;
}

/** The set with the named records taken out (§ 6: a record whose replay can't run). */
export function removeFromSet(set: TranscriptSet, ids: readonly string[]): TranscriptSet {
  return { ...set, transcripts: set.transcripts.filter((t) => !ids.includes(t.id)) };
}

export const roleTranscripts = (set: TranscriptSet, role: string) => set.transcripts.filter((t) => t.role === role);

/** A-10: the role's set is big enough, with a hard case, to replace master tasks. */
export function setQualifies(set: TranscriptSet, role: string): boolean {
  const mine = roleTranscripts(set, role);
  return mine.length >= TRANSCRIPTS_MIN && mine.some((t) => t.hard);
}

/**
 * The rung one step below `rung` in seed order, never below the role's floor
 * (A-3); null at the bottom, at the floor, or off the ladder.
 */
export function rungBelow(ladder: Ladder, role: string, rung: string): string | null {
  const at = ladder.order.indexOf(rung);
  if (at <= 0) return null;
  const floor = ladder.floors.get(role);
  if (floor && at - 1 < ladder.order.indexOf(floor)) return null;
  return ladder.order[at - 1]!;
}

/** A `role|from|to` list, as an inbox effect holds it; a rung name may hold a colon but never a bar. */
export const encodeMoves = (moves: ReadonlyArray<{ role: string; from: string; to: string }>) => moves.map((m) => `${m.role}|${m.from}|${m.to}`).join(" ");

export function decodeMoves(s: unknown): Array<{ role: string; from: string; to: string }> {
  if (typeof s !== "string") return [];
  return s.split(" ").filter(Boolean).flatMap((x) => {
    const [role, from, to, ...rest] = x.split("|");
    return role && from && to && !rest.length ? [{ role, from, to }] : [];
  });
}
