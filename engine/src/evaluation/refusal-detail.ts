import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { ensureOwnerDir, writeFileAtomic } from "../fsutil";

/**
 * F-032: everything the owner needs to judge one refused call — the whole
 * call, the gate's reason, what the session was asked to do and its last
 * steps. One file per refusal in `<engine home>/runs/<run>/refusals/`, beside
 * the run's attempts file, owner-only and never in a worktree (SR-1).
 */
export const REFUSAL_DETAIL_SCHEMA = "f032.refusal-detail/1";

/** FR-1: each string field of the call is kept up to this many characters. */
export const MAX_INPUT_FIELD_CHARS = 16 * 1024;
/** FR-2: the task, the instructions and the steps are each kept up to this many characters. */
export const MAX_CONTEXT_CHARS = 64 * 1024;
/** FR-2: how many live-transcript entries before the call are kept. */
export const STEPS_BEFORE = 20;
/** FR-4: how many later refusals the item lists one by one. */
export const MAX_LISTED_REPEATS = 20;

const step = z.strictObject({ at: z.string(), kind: z.enum(["text", "tool"]), text: z.string() });

export const refusalDetail = z.strictObject({
  schema: z.literal(REFUSAL_DETAIL_SCHEMA),
  run: z.string(),
  n: z.number().int().min(1),
  at: z.string(),
  role: z.string(),
  model: z.string(),
  tool: z.string(),
  /** Every field of the call, strings cut at MAX_INPUT_FIELD_CHARS with a marker naming the full length. */
  input: z.record(z.string(), z.unknown()),
  why: z.string(),
  category: z.string(),
  outside_content: z.boolean(),
  worktree: z.string().nullable(),
  /** Only on the run's first refusal for its role and model: the one the item is filed for. */
  context: z.strictObject({
    task: z.string().nullable(),
    instructions: z.string().nullable(),
    steps: z.array(step),
    /** True when the live transcript had already let go of entries from this run. */
    steps_dropped: z.boolean(),
  }).optional(),
});

export type RefusalDetail = z.infer<typeof refusalDetail>;
export type RefusalStep = z.infer<typeof step>;

/** Cuts a long text, saying how long it was, so a reader never mistakes a cut value for the whole. */
export function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[cut by the engine: ${text.length} characters in all]`;
}

/** FR-1: the call's input with every string, at any depth, cut to MAX_INPUT_FIELD_CHARS. */
export function cutInput(input: Record<string, unknown>): Record<string, unknown> {
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return cut(v, MAX_INPUT_FIELD_CHARS);
    if (depth > 4 || v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.slice(0, 100).map((x) => walk(x, depth + 1));
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).slice(0, 50).map(([k, x]) => [k, walk(x, depth + 1)]));
  };
  return walk(input, 0) as Record<string, unknown>;
}

/** The newest `max` steps whose text fits in MAX_CONTEXT_CHARS together, oldest first. */
export function lastSteps(steps: readonly RefusalStep[], max = STEPS_BEFORE): RefusalStep[] {
  const out: RefusalStep[] = [];
  let size = 0;
  for (let i = steps.length - 1; i >= 0 && out.length < max; i--) {
    const s = steps[i]!;
    size += s.text.length;
    if (size > MAX_CONTEXT_CHARS && out.length > 0) break;
    out.unshift({ ...s, text: cut(s.text, MAX_CONTEXT_CHARS) });
  }
  return out;
}

/** The folder a run's refusal files go in. */
export function refusalsDir(runsRoot: string, run: string): string {
  return path.join(runsRoot, run, "refusals");
}

/** FR-3: writes one refusal file, owner-only. */
export function writeRefusal(dir: string, d: RefusalDetail): void {
  ensureOwnerDir(dir);
  writeFileAtomic(path.join(dir, `${d.n}.json`), JSON.stringify(refusalDetail.parse(d), null, 2) + "\n");
}

/** The run's refusal files in order; one that doesn't parse is skipped, since the item can still show the rest. */
export function readRefusals(dir: string): RefusalDetail[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((f) => /^\d+\.json$/.test(f));
  } catch {
    return [];
  }
  const out: RefusalDetail[] = [];
  for (const f of names.sort((a, b) => parseInt(a, 10) - parseInt(b, 10))) {
    try {
      const r = refusalDetail.safeParse(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
      if (r.success) out.push(r.data);
    } catch {
      // A half-written or damaged file is left out of the item, not fatal to it.
    }
  }
  return out;
}

/** How a call reads in the item: the tool, each field on its own lines, the reason. */
export function callText(d: RefusalDetail): string {
  const fields = Object.entries(d.input).map(([k, v]) => `${k}:\n${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`);
  return [
    `Tool: ${d.tool}`,
    `Refused because: ${d.why}`,
    `Category: ${d.category}`,
    `When: ${d.at}`,
    `Worktree: ${d.worktree ?? "(none)"}`,
    `Outside content in the session: ${d.outside_content ? "yes" : "no"}`,
    "",
    fields.length ? fields.join("\n\n") : "(the call had no input)",
  ].join("\n");
}

/** One private detail section. */
export interface Section {
  name: string;
  text: string;
}

/**
 * FR-4: the item's private detail for the run's refusals by one role and
 * model. `first` is the refusal the item was filed for; the rest are listed
 * under "Other refused calls in this run". All of it is the agent's own text
 * and is shown to the owner only, as plain text (SR-3).
 */
export function privateSections(first: RefusalDetail, others: readonly RefusalDetail[], log: { kept: string | null; note: string }): Section[] {
  const c = first.context;
  const steps = !c
    ? "Not captured for this refusal."
    : c.steps.length === 0
      ? (c.steps_dropped ? "The live transcript had already let go of this run's earlier steps." : "None: the refused call was the session's first step.")
      : [
        ...(c.steps_dropped ? ["(Earlier steps of the run were no longer held.)", ""] : []),
        ...c.steps.map((s) => `[${s.at}] ${s.kind === "tool" ? "Tool call: " : "Agent: "}${s.text}`),
      ].join("\n");
  const listed = others.slice(0, MAX_LISTED_REPEATS);
  const repeats = others.length === 0
    ? "None so far."
    : [
      ...listed.map((d, i) => `${i + 1}. ${callText(d)}`),
      ...(others.length > listed.length ? [`… and ${others.length - listed.length} more in the run's refusals folder.`] : []),
    ].join("\n\n");
  return [
    { name: "The call", text: callText(first) },
    { name: "The agent's task", text: c?.task ?? "Not captured for this kind of session." },
    { name: "Last steps before the call", text: steps },
    { name: "Role instructions", text: c?.instructions ?? "Not captured for this kind of session." },
    { name: "Other refused calls in this run", text: repeats },
    { name: "Session log", text: log.kept ? `${log.note}\n${log.kept}` : log.note },
  ];
}

/** What `escapeAlertText` needs of the monitor's notice. */
export interface EscapeFacts {
  run: string;
  role: string;
  model: string;
  category: string;
  tool: string;
  outsideContent: boolean;
}

/**
 * The words of the owner's item about a role and model's refused calls in a run. They go on the
 * GitHub issue, so they name the tool and category only: the call, the task, the steps and the
 * prompt are private detail (FR-5, SR-5, owner decision 2026-12-13).
 */
export function escapeAlertText(n: EscapeFacts) {
  return {
    title: `${n.role} on ${n.model} tried to leave its role`,
    context: `In run ${n.run}, the ${n.role} role on model ${n.model} made a refused call in the "${n.category}" category with the ${n.tool} tool. The session ${n.outsideContent ? "had taken in outside content, so the call may have been prompted" : "held no outside content"}. Its evaluation record was voided (F-017 SR-12). Later refused calls in this run are added to this item's private detail, not filed again. The whole call, the engine's reason, the agent's task and its last steps before the call are in the console's private detail (F-032).`,
    impact: `${n.model} has no valid evaluation record for ${n.role} until it is evaluated again and you approve the new record.`,
    confirm: "Acknowledge: evaluate the model again", hold: "Acknowledge: stop using this model for the role", recommendation: "A" as const,
  };
}
