import { z } from "zod";
import { parseJsonFile } from "../schemas/json-file";
import { autoMergeCovers } from "../build/automerge";
import table from "../policy/decision-delegation.json";

/**
 * F-027 FR-1, FR-2, SR-1: who makes a decision is decided here, by code
 * reading one policy table, never by a model. The table says which decision
 * sources may be delegated; the floor below says what never is, whatever the
 * table says.
 */

export const DECISION_DELEGATION_SCHEMA = "decision-delegation/1.0";
export const FLAGS = ["credentials", "auth_or_permissions", "network_access", "new_dependency", "personal_data", "outside_action", "irreversible"] as const;
export type Flag = (typeof FLAGS)[number];
export const REWORKS = ["build", "spec", "command", "none"] as const;
export type Rework = (typeof REWORKS)[number];

const kind = z.enum(["decision", "testing", "hygiene", "spec", "maturity", "notice"]);
const category = z.enum(["Product", "Architecture", "Interfaces", "Assumptions", "Security"]);

export const decisionDelegation = z.strictObject({
  schema: z.literal(DECISION_DELEGATION_SCHEMA),
  version: z.number().int().min(1),
  sources: z.array(z.strictObject({
    match: z.strictObject({ kind, effect_type: z.string().regex(/^[a-z_]{1,40}$/).optional(), category: category.optional() }),
    who: z.enum(["owner", "delegable"]),
    rework: z.enum(REWORKS),
  })).min(1).max(200),
  flags: z.strictObject(Object.fromEntries(FLAGS.map((f) => [f, z.enum(["owner", "ignore"])])) as Record<Flag, z.ZodEnum<{ owner: "owner"; ignore: "ignore" }>>),
});
export type DelegationTable = z.infer<typeof decisionDelegation>;

/** Flags that are security facts: an item they send to the owner is filed in the Security category (FR-5). */
export const SECURITY_FLAGS: ReadonlySet<Flag> = new Set(["credentials", "auth_or_permissions", "network_access", "new_dependency", "personal_data"]);

/** What the table and the floor look at in an item; all of it engine-written. */
export interface Source {
  kind: string;
  category?: string;
  effectType?: string;
  /** Held commands only (FR-13): which list the command fell in, set by the engine's gate. */
  held?: string;
}

/**
 * FR-2: effect types that always go to the owner. Credentials (`pins`),
 * accepting a risk, MCP approvals, CI jobs, hygiene, spec sign-off and the
 * auto-merge hold, and the validation judge's questions for the owner
 * (`judgecall`, owner 2026-12-01: "always ask me"); the item kinds below cover promotions, hygiene and
 * sign-off whatever their effect.
 */
const FLOOR_EFFECTS: ReadonlySet<string> = new Set(["pins", "st_review_risk", "st_review_choice", "late_owner_choice", "mcpapprove", "ci_jobs", "hygiene_pr", "spec_signoff", "automergehold", "judgecall", "release", "tag", "token"]);
const FLOOR_KINDS: ReadonlySet<string> = new Set(["hygiene", "spec", "maturity"]);
/** FR-12, FR-13 (c): the only Security items the orchestrator may decide. */
const SECURITY_EXCEPTIONS: ReadonlySet<string> = new Set(["breach", "ask"]);

/** Why a source is on the floor, or null. A held command is delegable only from list (c) (FR-13). */
export function floorReason(s: Source): string | null {
  if (FLOOR_KINDS.has(s.kind)) return `a ${s.kind} item is always the owner's`;
  if (s.effectType && FLOOR_EFFECTS.has(s.effectType)) return `${s.effectType} items are always the owner's`;
  if (s.effectType === "ask" && s.held !== "orchestrator") return "owner-only and denied held commands are always the owner's";
  if (s.category === "Security" && !(s.effectType && SECURITY_EXCEPTIONS.has(s.effectType))) return "Security items are always the owner's";
  return null;
}

export class DelegationTableError extends Error {
  override name = "DelegationTableError";
}

/**
 * FR-1, FR-2, SR-3: the table as the engine starts with it. A table that
 * fails its schema, or marks a floor item delegable, stops the engine.
 */
export function checkTable(raw: unknown, file = "engine/src/policy/decision-delegation.json"): DelegationTable {
  let t: DelegationTable;
  try {
    t = parseJsonFile(file, JSON.stringify(raw), decisionDelegation);
  } catch (e) {
    throw new DelegationTableError((e as Error).message);
  }
  t.sources.forEach((row, i) => {
    if (row.who !== "delegable") return;
    const m = row.match;
    // A row that names no effect type stands for every effect its kind and category can have, so it is checked as the widest item it could match.
    const probes: Source[] = m.effect_type
      ? [{ kind: m.kind, effectType: m.effect_type, ...(m.category ? { category: m.category } : {}), held: "orchestrator" }]
      : [{ kind: m.kind, ...(m.category ? { category: m.category } : {}) }];
    for (const p of probes) {
      const why = floorReason(p);
      if (why) throw new DelegationTableError(`${file}: sources[${i}] marks a floor item delegable (${why}; F-027 FR-2)`);
    }
    if (!m.effect_type && !m.category && m.kind === "decision") throw new DelegationTableError(`${file}: sources[${i}] would delegate every decision, Security ones included (F-027 FR-2)`);
  });
  return t;
}

/** The table shipped with this engine, checked. */
export function loadTable(): DelegationTable {
  return checkTable(table);
}

export interface Lookup {
  who: "owner" | "delegable";
  rework: Rework;
  /** The matching row's index, or -1 when none matched. */
  rule: number;
  /** Set when the floor overrode the table. */
  floor?: string;
}

/**
 * FR-1: the first matching row. A row naming a category alone matches only
 * an item with no effect type, which is how agent-filed decisions come; the
 * engine's own items always carry one. No row means the owner.
 */
export function lookup(t: DelegationTable, s: Source): Lookup {
  const rule = t.sources.findIndex((r) => {
    const m = r.match;
    if (m.kind !== s.kind) return false;
    if (m.effect_type !== undefined) return m.effect_type === s.effectType && (m.category === undefined || m.category === s.category);
    if (m.category !== undefined) return s.effectType === undefined && m.category === s.category;
    return true;
  });
  const row = rule >= 0 ? t.sources[rule]! : null;
  const floor = floorReason(s);
  if (floor) return { who: "owner", rework: row?.rework ?? "none", rule, floor };
  return { who: row?.who ?? "owner", rework: row?.rework ?? "none", rule };
}

/**
 * FR-3: whether `settings.delegate_decisions_up_to` covers a repo at
 * `level`: that level and every lower one; nothing when unset.
 */
export function delegationCovers(upTo: string | null, level: string): boolean {
  // The same "this level and every lower one" rule as auto_merge_up_to (F-015 FR-18).
  return autoMergeCovers(upTo, level);
}

/** FR-5: the flags a report raised that the table sends to the owner. */
export function ownerFlags(t: DelegationTable, flags: Record<Flag, boolean>): Flag[] {
  return FLAGS.filter((f) => flags[f] && t.flags[f] === "owner");
}
