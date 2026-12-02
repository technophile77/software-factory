import YAML from "yaml";
import { manifestAssignments } from "../config/endpoint-roles";
import { manifestRungs } from "../config/ladder";

/** Thrown when the manifest can't take the change; the message is plain words for the owner. */
export class RungChangeError extends Error {
  override name = "RungChangeError";
}

/**
 * F-002 FR-15, A-19 (v16): the project manifest with one role's
 * `settings.agents.<role>.rung` set, keeping every other line and comment.
 * Refused when the role runs on an endpoint `model` (F-013), which the rung
 * would conflict with, or when the result isn't a valid rung setting.
 *
 * @example
 * setRung("settings:\n  budget: { mode: tokens }\n", "software-developer", "claude-opus-5-5@max");
 * // "settings:\n  budget: { mode: tokens }\n  agents:\n    software-developer:\n      rung: claude-opus-5-5@max\n"
 */
export function setRung(manifest: string, role: string, to: string): string {
  const doc = YAML.parseDocument(manifest, { uniqueKeys: true });
  if (doc.errors.length) throw new RungChangeError("the project manifest on main isn't valid YAML");
  if (doc.getIn(["settings", "agents", role, "model"]) !== undefined) {
    throw new RungChangeError(`${role} runs on an endpoint model (settings.agents.${role}.model), so a rung can't be set for it`);
  }
  doc.setIn(["settings", "agents", role, "rung"], to);
  const out = doc.toString();
  const parsed = YAML.parse(out, { maxAliasCount: 0 }) as { settings?: { agents?: unknown } };
  if (manifestRungs(parsed.settings?.agents).get(role) !== to) throw new RungChangeError(`the manifest didn't take settings.agents.${role}.rung: ${to}`);
  return out;
}

/**
 * F-002 A-32: the project manifest with its top-level `complexity` set to the
 * evaluator's rated tier, keeping every other line and comment.
 *
 * @example
 * setComplexity("name: app\n", "complex"); // "name: app\ncomplexity: complex\n"
 */
export function setComplexity(manifest: string, tier: string): string {
  const doc = YAML.parseDocument(manifest, { uniqueKeys: true });
  if (doc.errors.length) throw new RungChangeError("the project manifest on main isn't valid YAML");
  doc.set("complexity", tier);
  const out = doc.toString();
  if ((YAML.parse(out, { maxAliasCount: 0 }) as { complexity?: unknown }).complexity !== tier) throw new RungChangeError(`the manifest didn't take complexity: ${tier}`);
  return out;
}

/**
 * F-029 FR-5 (a): the project manifest with each role in `fallbacks` set to
 * the endpoint model, its Claude rung kept as `fallback` (a role can't hold
 * both `rung` and `model`), and the endpoint added to `settings.endpoints`
 * when it isn't there. Every other line and comment stays.
 *
 * @param fallbacks each role's Claude rung or model now, which becomes its fallback.
 * @example
 * setEndpointModel("settings:\n  endpoints: [lan]\n", { endpoint: "lan", model: "qwen3" }, new Map([["orchestrator", "claude-sonnet-5-5"]]));
 * // "settings:\n  endpoints: [lan]\n  agents:\n    orchestrator:\n      model: lan/qwen3\n      fallback: claude-sonnet-5-5\n"
 */
export function setEndpointModel(manifest: string, target: { endpoint: string; model: string }, fallbacks: ReadonlyMap<string, string>): string {
  const doc = YAML.parseDocument(manifest, { uniqueKeys: true });
  if (doc.errors.length) throw new RungChangeError("the project manifest on main isn't valid YAML");
  const id = `${target.endpoint}/${target.model}`;
  const listed = doc.getIn(["settings", "endpoints"]);
  if (listed === undefined || listed === null) doc.setIn(["settings", "endpoints"], [target.endpoint]);
  else if (YAML.isSeq(listed)) {
    if (!listed.items.some((x) => (YAML.isScalar(x) ? x.value : x) === target.endpoint)) listed.add(target.endpoint);
  } else throw new RungChangeError("settings.endpoints in the project manifest isn't a list");
  for (const [role, fallback] of fallbacks) {
    if (doc.hasIn(["settings", "agents", role, "rung"])) doc.deleteIn(["settings", "agents", role, "rung"]);
    doc.setIn(["settings", "agents", role, "model"], id);
    doc.setIn(["settings", "agents", role, "fallback"], fallback);
  }
  const out = doc.toString();
  const parsed = YAML.parse(out, { maxAliasCount: 0 }) as { settings?: { endpoints?: unknown } };
  const got = manifestAssignments(parsed);
  for (const [role, fallback] of fallbacks) {
    const a = got.get(role);
    if (a?.model?.endpoint !== target.endpoint || a.model.model !== target.model || a.fallback !== fallback) throw new RungChangeError(`the manifest didn't take settings.agents.${role}.model: ${id}`);
  }
  if (!Array.isArray(parsed.settings?.endpoints) || !parsed.settings.endpoints.includes(target.endpoint)) throw new RungChangeError(`the manifest didn't take ${target.endpoint} in settings.endpoints`);
  return out;
}

/** The config repo branch an approved rung change goes on. */
export const rungBranch = (itemId: string) => `hygiene/${itemId}`;
