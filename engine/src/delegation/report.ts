import { z } from "zod";
import { AGENT_REPORT_SCHEMA } from "../schemas/agent-report";
import { schemaErrors } from "../schemas/json-file";
import { FLAGS, type DelegationTable, type Flag, ownerFlags, SECURITY_FLAGS } from "./policy";
import type { Precedent } from "./precedents";

/**
 * F-027 FR-4, FR-5, FR-16: the orchestrator's decide report (Agent report
 * v1.9, `body.gate: decide`) and code's check of it. The report states
 * facts; whether they send the item to the owner is code's call.
 */

const text = (max: number) => z.string().max(max);

export const decideBody = z.strictObject({
  gate: z.literal("decide"),
  choice: z.enum(["A", "B", "C", "D"]),
  reasons: z.array(z.strictObject({ text: text(2000).min(1), source: text(500).min(1) })).min(1).max(20),
  agrees_with_recommendation: z.boolean(),
  disagreement: text(2000).optional(),
  /** Each precedent of the same source, relied on or set aside, with why. */
  precedents: z.array(z.strictObject({ id: z.string().regex(/^P-\d{4,}$/), use: z.enum(["relied_on", "set_aside"]), why: text(1000).min(1) })).max(200),
  flags: z.strictObject(Object.fromEntries(FLAGS.map((f) => [f, z.boolean()])) as Record<Flag, z.ZodBoolean>),
});
export type DecideBody = z.infer<typeof decideBody>;

/** The report the decide session returns as its structured result: the engine fills nothing in it (F-020 SR-7). */
export const decideReport = z.strictObject({
  schema: z.literal(AGENT_REPORT_SCHEMA),
  role: z.literal("orchestrator"),
  feature: z.string().regex(/^F-\d{3,6}$/),
  stage: z.literal("decide"),
  commit: z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/),
  outcome: z.enum(["complete", "blocked", "failed", "partial"]),
  summary: text(4000),
  body: decideBody,
});

export type DecideCheck =
  | { ok: true; body: DecideBody; flags: Flag[] }
  | { ok: false; why: string; flags: Flag[]; security: boolean };

/**
 * FR-5, FR-16, SR-2: the decision is applied only when the report passes its
 * schema, names one of the item's options, cites every precedent of the
 * same source, and raises no flag the table sends to the owner. Held
 * commands (FR-13 c) report flags but are never routed by them.
 */
export function checkDecide(t: DelegationTable, structured: unknown, o: { options: readonly string[]; recommendation?: string; precedents: readonly Precedent[]; flagsRoute: boolean }): DecideCheck {
  const errors = schemaErrors(structured, decideReport);
  if (errors.length) return { ok: false, why: `the report fails its schema: ${errors.slice(0, 3).join("; ")}`, flags: [], security: false };
  const body = (structured as { body: DecideBody }).body;
  if (!o.options.includes(body.choice)) return { ok: false, why: `option ${body.choice} isn't one of the item's`, flags: [], security: false };
  if (!body.agrees_with_recommendation && !body.disagreement?.trim()) return { ok: false, why: "the report disagrees with the recommendation without saying why", flags: [], security: false };
  if (o.recommendation !== undefined && body.agrees_with_recommendation !== (body.choice === o.recommendation)) {
    return { ok: false, why: "the report's agreement with the recommendation doesn't match its choice", flags: [], security: false };
  }
  const cited = new Set(body.precedents.map((p) => p.id));
  const missing = o.precedents.filter((p) => !cited.has(p.id)).map((p) => p.id);
  if (missing.length) return { ok: false, why: `the report doesn't say how it used precedent${missing.length > 1 ? "s" : ""} ${missing.join(", ")}`, flags: [], security: false };
  const raised = FLAGS.filter((f) => body.flags[f]);
  const routed = o.flagsRoute ? ownerFlags(t, body.flags) : [];
  if (routed.length) return { ok: false, why: `the decision ${routed.map((f) => f.replace(/_/g, " ")).join(", ")}, which the policy table keeps for the owner`, flags: raised, security: routed.some((f) => SECURITY_FLAGS.has(f)) };
  return { ok: true, body, flags: raised };
}
