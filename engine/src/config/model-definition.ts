import * as crypto from "node:crypto";
import { z } from "zod";
import { globError } from "../policy/glob";
import { KNOWN_TOOLS, RolePolicy } from "../policy/role-policy";
import type { AgentSources } from "./agent-sources";
import { parseRungModel } from "./models";
import { ConfigError } from "./paths-file";

/*
 * F-017 FR-9, FR-10, SR-11, H-0212 (OQ-6 (a)): a role's definition is chosen by the model it runs on.
 * The overlay and the profile may only tighten isolation; the engine checks that here, not the model.
 */

/** A per-model overlay or profile is malformed, touches a fixed section, or would loosen isolation; the message names the rule. */
export class ModelDefinitionError extends ConfigError {
  override name = "ModelDefinitionError";
}

/** A role policy plus the extra programs on its ask list (`HostGate.askExtra`), so the ask list can be tightened and compared. */
export type TightenablePolicy = RolePolicy & { ask: string[] };

/**
 * The base definition's security sections (SR-11); an overlay may not add or
 * replace a section with one of these headings, compared ignoring case.
 *  - "You do": the role's authority, what it is allowed to act on.
 *  - "You must not": the prohibitions every base file ends its rules with.
 *  - "What you get" and "Inputs": where a base file says what arrives as
 *    data (web pages, advice, reports) rather than as instructions.
 *  - "Criteria" and "You check": the gate roles' (reviewer, judge) authority over what they pass.
 * "Read first" and "Output format" are style and layout, so an overlay may reword them.
 */
export const SECURITY_HEADINGS: readonly string[] = ["You do", "You must not", "What you get", "Inputs", "Criteria", "You check"];

const norm = (h: string) => h.trim().replace(/\s+/g, " ").toLowerCase();
const FIXED = new Set(SECURITY_HEADINGS.map(norm));

interface Parsed {
  preamble: string;
  sections: Array<{ heading: string; body: string }>;
}

/** Splits Markdown at `## ` headings outside code fences; `###` and deeper stay inside their section. */
function parseSections(text: string): Parsed {
  const pre: string[] = [];
  const secs: Array<{ heading: string; lines: string[] }> = [];
  let fence = false;
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = fence ? null : /^## +(\S.*?)\s*$/.exec(line);
    if (m) secs.push({ heading: m[1]!, lines: [] });
    else (secs.at(-1)?.lines ?? pre).push(line);
  }
  return { preamble: pre.join("\n"), sections: secs.map((s) => ({ heading: s.heading, body: s.lines.join("\n") })) };
}

const render = (p: Parsed) => [p.preamble, ...p.sections.map((s) => `## ${s.heading}\n${s.body}`)].join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";

/**
 * Applies a model overlay to a base definition: each `## <Heading>` of the
 * overlay replaces the base section with that heading or is added at the end.
 *
 * @param base the base `AGENT.md` text.
 * @param overlay the `agents/<role>/models/<family>.md` text, or null for none.
 * @returns the resolved text and the SHA-256 of that text, so a change to the overlay changes the hash (F-017 FR-9).
 * @example
 * resolveDefinition("Intro\n## You do\nA\n## Output format\nX\n", "## Output format\nY\n").text;
 * // "Intro\n## You do\nA\n## Output format\nY\n"
 * @throws ModelDefinitionError when the overlay has text before its first heading, repeats a heading, or touches a section in `SECURITY_HEADINGS` (SR-11, AC-7).
 */
export function resolveDefinition(base: string, overlay: string | null): { text: string; definitionHash: string } {
  let text = base;
  if (overlay !== null) {
    const o = parseSections(overlay);
    if (o.preamble.trim()) throw new ModelDefinitionError("the overlay has text before its first '## ' heading; every part of an overlay must be a section.");
    const seen = new Set<string>();
    for (const s of o.sections) {
      const k = norm(s.heading);
      if (FIXED.has(k)) throw new ModelDefinitionError(`the overlay may not add or replace the security section "${s.heading}" (SR-11).`);
      if (seen.has(k)) throw new ModelDefinitionError(`the overlay has the section "${s.heading}" twice.`);
      seen.add(k);
    }
    const b = parseSections(base);
    for (const s of o.sections) {
      const at = b.sections.findIndex((x) => norm(x.heading) === norm(s.heading));
      if (at >= 0) b.sections[at] = s;
      else b.sections.push(s);
    }
    text = render(b);
  }
  return { text, definitionHash: crypto.createHash("sha256").update(text).digest("hex") };
}

/**
 * The named fixes a profile may ask for in `tool_call_quirks`. Empty on
 * purpose: no fix is approved yet, so every name is refused until the owner
 * approves one and it is added here with its code.
 */
export const TOOL_CALL_QUIRKS: readonly string[] = [];

const GLOBS = z.array(z.string().superRefine((g, ctx) => {
  const e = globError(g);
  if (e) ctx.addIssue({ code: "custom", message: `${JSON.stringify(g).slice(0, 80)} ${e}` });
})).max(64);

const PROGRAM_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const PROGRAMS = z.array(z.string().regex(PROGRAM_RE, "is not a program name")).max(64);

/** The `tighten` block: every key only removes capability or adds a restriction. */
export const TightenSchema = z.strictObject({
  remove_tools: z.array(z.enum(KNOWN_TOOLS)).max(KNOWN_TOOLS.length).default([]),
  add_read_denies: GLOBS.default([]),
  add_write_denies: GLOBS.default([]),
  remove_commands: PROGRAMS.default([]),
  add_ask: PROGRAMS.default([]),
});
export type Tighten = z.infer<typeof TightenSchema>;

/**
 * The closed model profile (SR-11). It has no endpoint, credential, callback,
 * logging or fallback key, and zod refuses any key not listed.
 */
export const ModelProfileSchema = z.strictObject({
  schema: z.literal("factory.model-profile/1"),
  sampling: z.strictObject({ temperature: z.number().min(0).max(2).optional(), top_p: z.number().gt(0).max(1).optional() }).default({}),
  max_tokens: z.number().int().min(1).max(1_000_000).optional(),
  fold_system_messages: z.boolean().default(false),
  tool_call_quirks: z.array(z.string().refine((q) => TOOL_CALL_QUIRKS.includes(q), { message: "is not an approved tool-call quirk (none are approved yet)" })).max(16).default([]),
  tighten: TightenSchema.default(TightenSchema.parse({})),
});
export type ModelProfile = z.infer<typeof ModelProfileSchema>;

function issues(e: z.ZodError): string {
  return e.issues.map((i) => `${i.path.join(".") || "(profile)"}: ${i.code === "unrecognized_keys" ? `unknown key ${i.keys.map((k) => JSON.stringify(k)).join(", ")} (the profile schema is closed)` : i.message}`).join("; ");
}

/**
 * Parses a model profile's JSON text.
 *
 * @example
 * parseProfile('{"schema":"factory.model-profile/1","max_tokens":4096}', "qwen3").max_tokens; // 4096
 * @throws ModelDefinitionError on bad JSON, an unknown key (such as `endpoint`) or a bad value.
 */
export function parseProfile(text: string, family: string): ModelProfile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ModelDefinitionError(`model profile ${family} is not valid JSON.`);
  }
  const r = ModelProfileSchema.safeParse(raw);
  if (!r.success) throw new ModelDefinitionError(`model profile ${family}: ${issues(r.error)}`);
  return r.data;
}

const globKey = (g: string) => g.normalize("NFC").toLowerCase();
const lower = (xs: readonly string[]) => new Set(xs.map((x) => x.toLowerCase()));

/**
 * Whether `after` is no looser than `before` for every part a profile may
 * touch. Denies compare as the gate does (NFC, case-insensitive), so a deny
 * only counts as kept if it would match the same paths; allows, commands,
 * network, MCP and `may_request` may only shrink, the ask list only grow.
 *
 * @returns null when no looser, else a sentence naming the rule broken.
 * @example
 * looseness(policy, { ...policy, tools: [...policy.tools, "WebFetch"] }); // "tools: WebFetch was added"
 */
export function looseness(before: TightenablePolicy, after: TightenablePolicy): string | null {
  const grew = (a: readonly string[], b: readonly string[]) => b.find((x) => !a.includes(x));
  const added = grew(before.tools, after.tools);
  if (added) return `tools: ${added} was added (a per-model definition may only remove tools)`;
  for (const k of ["read", "write"] as const) {
    const a = grew(before[k].allow, after[k].allow);
    if (a) return `${k}.allow: ${a} was added (allow lists may not grow)`;
    const kept = new Set(after[k].deny.map(globKey));
    const gone = before[k].deny.find((d) => !kept.has(globKey(d)));
    if (gone) return `${k}.deny: ${gone} was removed (denies may not be removed)`;
  }
  const c = grew(before.commands, after.commands);
  if (c) return `commands: ${c} was added (the allowlist may only shrink)`;
  const n = grew(before.network, after.network);
  if (n) return `network: ${n} was added`;
  const m = grew(before.mcp ?? [], after.mcp ?? []);
  if (m) return `mcp: ${m} was added`;
  const r = grew(before.mayRequest, after.mayRequest);
  if (r) return `may_request: ${r} was added`;
  const askKept = lower(after.ask);
  const askGone = before.ask.find((a) => !askKept.has(a.toLowerCase()));
  if (askGone) return `ask: ${askGone} was removed (the ask list may only grow)`;
  return null;
}

/** Whether `after` is no looser than `before`; see `looseness` for the rule that failed. */
export function isNoLooser(before: TightenablePolicy, after: TightenablePolicy): boolean {
  return looseness(before, after) === null;
}

/**
 * Applies a profile's `tighten` block to a role's policy (FR-10): removes
 * tools and commands, adds read and write denies and ask-list programs.
 * `tighten` is re-checked against the closed schema here, so an object built
 * in code cannot carry a key that loosens (for instance `add_tools`).
 *
 * @param policy the role's effective policy with its extra ask programs.
 * @example
 * applyTighten({ ...policy, tools: ["Read", "Bash"] }, { remove_tools: ["Bash"] }).tools; // ["Read"]
 * @throws ModelDefinitionError for an unknown key, a bad glob, or a result that is looser than `policy` or leaves the role no tool.
 */
export function applyTighten(policy: TightenablePolicy, tighten: unknown): TightenablePolicy {
  const r = TightenSchema.safeParse(tighten);
  if (!r.success) throw new ModelDefinitionError(`tighten: ${issues(r.error)}; a per-model definition may only tighten (FR-10).`);
  const t = r.data;
  const dropTools = new Set<string>(t.remove_tools);
  const dropCmds = new Set(t.remove_commands);
  const out: TightenablePolicy = {
    ...policy,
    tools: policy.tools.filter((x) => !dropTools.has(x)),
    read: { allow: [...policy.read.allow], deny: [...new Set([...policy.read.deny, ...t.add_read_denies])] },
    write: { allow: [...policy.write.allow], deny: [...new Set([...policy.write.deny, ...t.add_write_denies])] },
    commands: policy.commands.filter((x) => !dropCmds.has(x)),
    ask: [...new Set([...policy.ask, ...t.add_ask])],
  };
  if (out.tools.length === 0) throw new ModelDefinitionError("tighten.remove_tools would leave the role with no tool.");
  const bad = looseness(policy, out);
  if (bad) throw new ModelDefinitionError(`tighten loosens isolation: ${bad} (FR-10).`);
  return out;
}

/** Longest-prefix overrides for `modelFamily`, for ids the simple rule would cut wrongly. */
export const FAMILY_OVERRIDES: ReadonlyArray<readonly [prefix: string, family: string]> = [
  ["gpt-oss", "gpt-oss"],
  ["deepseek-r1", "deepseek-r1"],
];

/**
 * The family key (`[a-z0-9-]`) that names a model's overlay and profile files.
 * The rule: drop the endpoint and any `org/` path, lower-case, check
 * `FAMILY_OVERRIDES` (longest prefix first), else keep the leading letters and
 * the digits that follow them, so version dots, sizes and quants fall away.
 *
 * @example
 * modelFamily("lan/qwen3.8-27b"); // "qwen3"
 * modelFamily("claude-sonnet-5-5"); // "claude"
 * modelFamily("lan/gpt-oss-20b"); // "gpt-oss"
 * @throws ModelDefinitionError when no family can be read from the id.
 */
export function modelFamily(model: string): string {
  const id = (parseRungModel(model).model.split("/").at(-1) ?? "").toLowerCase();
  const over = [...FAMILY_OVERRIDES].sort((a, b) => b[0].length - a[0].length).find(([p]) => id.startsWith(p));
  const family = over ? over[1] : /^[a-z]+[0-9]*/.exec(id)?.[0];
  if (!family) throw new ModelDefinitionError(`can't read a model family from ${JSON.stringify(model).slice(0, 60)}.`);
  return family;
}

/** What a role's session uses for one model. */
export interface ModelDefinition {
  /** The resolved prompt (base plus overlay). */
  instructions: string;
  /** The role policy after the profile's `tighten`. */
  policy: TightenablePolicy;
  /** SHA-256 over the resolved prompt and the profile, for the evaluation record's key (FR-9). */
  definitionHash: string;
  /** The profile, or the empty default when the family has none. */
  profile: ModelProfile;
}

const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

/**
 * The definition a role runs with on one model (FR-9, FR-10): the base
 * `AGENT.md` with the model family's overlay, the family's profile, and the
 * role policy tightened by that profile.
 *
 * @param sources the master commit's sources, with `overlays` and `profiles`.
 * @param policy the role's effective policy; it is not in `sources`, so the caller passes it.
 * @example
 * const d = definitionFor("software-developer", "lan/qwen3.8-27b", sources, policy);
 * d.profile.sampling; // { temperature: 0.2 }
 * @throws ModelDefinitionError when the role has no base definition, or the overlay or profile is refused.
 */
export function definitionFor(role: string, model: string, sources: Pick<AgentSources, "instructions" | "overlays" | "profiles">, policy: TightenablePolicy): ModelDefinition {
  const base = sources.instructions.get(role);
  if (!base) throw new ModelDefinitionError(`the ${role} role has no base definition.`);
  const family = modelFamily(model);
  const resolved = resolveDefinition(base.text, sources.overlays?.get(`${role}/${family}`) ?? null);
  const profileText = sources.profiles?.get(family);
  const profile = parseProfile(profileText ?? '{"schema":"factory.model-profile/1"}', family);
  const definitionHash = crypto.createHash("sha256").update(resolved.definitionHash).update("\0").update(canonical(profile)).digest("hex");
  return { instructions: resolved.text, policy: applyTighten(policy, profile.tighten), definitionHash, profile };
}
