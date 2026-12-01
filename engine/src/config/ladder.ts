import { z } from "zod";
import type { TreeSnapshot } from "./factory-source";
import { MODEL_RE, type Models, parseRungModel } from "./models";
import { ConfigError } from "./paths-file";

/** F-002 v14 FR-1, A-16: the master ladder of Claude rungs (Model ladder v1.0; v1.1 trial estimates, A-25; v1.2 tiers, A-26). */
export const LADDER_FILE = "engine/config/ladder.json";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
/** F-002 FR-4: the calibration task tiers, cheapest first. */
export const TIER_NAMES = ["simple", "moderate", "complex"] as const;
export type TierName = (typeof TIER_NAMES)[number];

const MAX_FILE = 64 * 1024;
const RUNG_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,149}@(low|medium|high|xhigh|max)$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export class LadderError extends ConfigError {
  override name = "LadderError";
}

const rungName = z.string().regex(RUNG_RE);
/** Model ladder v1.0; published as docs/schemas/model-ladder-1.schema.json. */
export const ladderSchema = z.strictObject({
  schema: z.literal("factory.model-ladder/1"),
  rungs: z.array(z.strictObject({
    rung: rungName, model: z.string().regex(MODEL_RE).max(150), effort: z.enum(EFFORTS),
    /** v1.1 (F-002 A-25): the seed estimate of one calibration trial, in US dollars. */
    trial_usd: z.number().min(0).max(1000).optional(),
    /** v1.2 (F-002 A-26): the complexity tier this rung stands for when it is the median role rung (FR-16). */
    tier: z.enum(TIER_NAMES).optional(),
  })).min(1).max(40),
  floors: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,63}$/), rungName),
  prices: z.array(z.strictObject({
    model: z.string().regex(MODEL_RE),
    input_per_mtok: z.number().min(0),
    output_per_mtok: z.number().min(0),
    as_of: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  })).max(40),
  /** v1.1: how the trial estimates were worked out, for the owner reading the file. */
  trial_basis: z.string().max(2000).optional(),
  /** v1.2: how the tier bands were chosen, for the owner reading the file. */
  tier_basis: z.string().max(2000).optional(),
});

export interface Ladder {
  /** Rung names in seed order (A-1: model price, then effort). */
  order: string[];
  rungs: Map<string, { model: string; effort: Effort }>;
  /** A-3: the lowest rung, by seed order, each gate role may use. */
  floors: Map<string, string>;
  /** A-25: each rung's seed estimate of one calibration trial, where the file gives one. */
  trialUsd: Map<string, number>;
  /** A-26: each rung's complexity tier, where the file gives one. */
  tiers: Map<string, TierName>;
}

/**
 * Checks a parsed ladder document. A rung whose name isn't `<model>@<effort>`,
 * a name listed twice, or a floor that names no rung is refused, so a typo
 * can never silently drop a gate role's floor.
 *
 * @throws LadderError with a plain reason.
 */
export function parseLadder(doc: unknown): Ladder {
  const r = ladderSchema.safeParse(doc);
  if (!r.success) throw new LadderError(`${LADDER_FILE} doesn't match factory.model-ladder/1: ${r.error.issues[0]?.path.join(".") || "document"} ${r.error.issues[0]?.message ?? ""}`.trim());
  const rungs = new Map<string, { model: string; effort: Effort }>();
  for (const x of r.data.rungs) {
    if (x.rung !== `${x.model}@${x.effort}`) throw new LadderError(`${LADDER_FILE}: rung '${x.rung}' must be named ${x.model}@${x.effort}.`);
    if (rungs.has(x.rung)) throw new LadderError(`${LADDER_FILE}: rung '${x.rung}' is listed twice.`);
    if (parseRungModel(x.model).endpoint !== null) throw new LadderError(`${LADDER_FILE}: '${x.rung}' names an endpoint; endpoint rungs come from each project (F-013 FR-1).`);
    rungs.set(x.rung, { model: x.model, effort: x.effort });
  }
  const floors = new Map<string, string>();
  for (const [role, f] of Object.entries(r.data.floors)) {
    if (!rungs.has(f)) throw new LadderError(`${LADDER_FILE}: the ${role} floor '${f}' is not a rung on the ladder.`);
    floors.set(role, f);
  }
  const trialUsd = new Map(r.data.rungs.filter((x) => x.trial_usd !== undefined).map((x) => [x.rung, x.trial_usd!]));
  const tiers = new Map(r.data.rungs.filter((x) => x.tier !== undefined).map((x) => [x.rung, x.tier!]));
  // A-26: a higher rung never stands for a simpler tier, so the median rung's tier is the median tier.
  let last = -1;
  for (const x of r.data.rungs) {
    if (!x.tier) continue;
    const t = TIER_NAMES.indexOf(x.tier);
    if (t < last) throw new LadderError(`${LADDER_FILE}: rung '${x.rung}' has tier ${x.tier}, below a cheaper rung's tier.`);
    last = t;
  }
  return { order: r.data.rungs.map((x) => x.rung), rungs, floors, trialUsd, tiers };
}

/**
 * Reads the ladder from the master commit `factory.version` names. A factory
 * version from before F-002 v14 has none: then null, and a project that sets
 * a rung is refused by `resolveRoleRungs`.
 */
export async function readLadder(tree: TreeSnapshot): Promise<Ladder | null> {
  const e = tree.entry(LADDER_FILE);
  if (!e) return null;
  if (!e.regular) throw new LadderError(`${LADDER_FILE} in the master repo is not a regular file.`);
  if (e.size > MAX_FILE) throw new LadderError(`${LADDER_FILE} is over 64 KiB.`);
  const raw = (await tree.blobs([e.sha])).get(e.sha)!;
  let doc: unknown;
  try {
    doc = JSON.parse(raw.toString("utf8"));
  } catch {
    throw new LadderError(`${LADDER_FILE} is not valid JSON.`);
  }
  return parseLadder(doc);
}

/**
 * The SDK model and effort a rung name stands for (A-15). A bare model id is a
 * rung at the model's own default effort, which is how the master defaults in
 * `models.yaml` run.
 *
 * @example
 * splitRung("claude-sonnet-5-5@medium"); // { model: "claude-sonnet-5-5", effort: "medium" }
 * splitRung("claude-opus-5-5"); // { model: "claude-opus-5-5" }
 */
export function splitRung(name: string): { model: string; effort?: Effort } {
  const at = name.lastIndexOf("@");
  if (at > 0) {
    const effort = name.slice(at + 1);
    if ((EFFORTS as readonly string[]).includes(effort)) return { model: name.slice(0, at), effort: effort as Effort };
  }
  return { model: name };
}

/** Agent report v1.11 facts for a run on `name`: the model, its effort when the rung sets one, and the rung's name. */
export function rungFacts(name: string): { model: string; effort?: Effort; rung: string } {
  return { ...splitRung(name), rung: name };
}

/**
 * The manifest's `settings.agents.<role>.rung` values, checked for shape only
 * (manifest load time; the ladder isn't known yet). A role may not hold both
 * `rung` and F-013's endpoint `model` (Project manifest v1.14).
 *
 * @throws LadderError naming the key.
 */
export function manifestRungs(settingsAgents: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (!isObj(settingsAgents)) return out;
  for (const [role, s] of Object.entries(settingsAgents)) {
    if (!isObj(s)) continue;
    if (s.rung === undefined) continue;
    if (typeof s.rung !== "string" || !RUNG_RE.test(s.rung)) throw new LadderError(`settings.agents.${role}.rung must name a rung as <model>@<effort>, such as claude-sonnet-5-5@medium.`);
    if (s.model !== undefined) throw new LadderError(`settings.agents.${role} sets both rung and model; an endpoint model replaces the rung, so keep one.`);
    out.set(role, s.rung);
  }
  return out;
}

/**
 * Each role's rung for a project (F-002 FR-2): the manifest's rung where it
 * sets one, else the master default from `models.yaml`. The result keeps the
 * `Models` shape, holding rung names, so every caller that starts a session
 * from it runs at the chosen effort without knowing about rungs.
 *
 * @param manifest the project manifest as parsed (`Manifest.raw`).
 * @throws LadderError when a rung isn't on the ladder, sits below its role's floor (A-3), names a role with no model, or the factory version has no ladder.
 */
export function resolveRoleRungs(defaults: Models, ladder: Ladder | null, manifest: unknown): Models {
  const settings = isObj(manifest) && isObj(manifest.settings) ? manifest.settings : undefined;
  const chosen = manifestRungs(settings?.agents);
  const out = { ...defaults } as Record<string, string | undefined>;
  for (const [role, rung] of chosen) {
    if (!ladder) throw new LadderError(`settings.agents.${role}.rung needs a factory version with ${LADDER_FILE}; this one has none.`);
    if (!ladder.rungs.has(rung)) throw new LadderError(`settings.agents.${role}.rung '${rung}' is not on the ladder of this factory version.`);
    if (out[role] === undefined) throw new LadderError(`settings.agents.${role}.rung: this factory version doesn't run the ${role} role.`);
    const floor = ladder.floors.get(role);
    if (floor && ladder.order.indexOf(rung) < ladder.order.indexOf(floor)) {
      throw new LadderError(`settings.agents.${role}.rung '${rung}' is below the role's floor ${floor} (F-002 A-3).`);
    }
    out[role] = rung;
  }
  return out as Models;
}
