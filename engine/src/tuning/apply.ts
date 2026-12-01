import YAML from "yaml";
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

/** The config repo branch an approved rung change goes on. */
export const rungBranch = (itemId: string) => `hygiene/${itemId}`;
