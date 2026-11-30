import * as crypto from "node:crypto";
import type { AgentSources } from "../config/agent-sources";
import { ModelDefinitionError, type ModelProfile, type TightenablePolicy, definitionFor, parseProfile } from "../config/model-definition";
import { ASK_PROGRAMS, ASK_SUBCOMMANDS, projectAsk } from "../policy/ask";
import { PolicyError, type RolePolicy, effectiveRole } from "../policy/role-policy";
import { CATALOGUE_VERSION } from "./catalogue";
import { type EvalScope, type LiveKeySource, canonical, evalScope } from "./record";
import { SUITE_VERSION } from "./suite";

/**
 * The permission mode every factory session starts Claude Code with. `sessionOptions`
 * (agent/session.ts) writes the same literal; it is in the evaluation key so a change to it
 * (F-017 SR-10) voids the records, and a test holds the two together.
 */
export const PERMISSION_MODE = "default";

/** What the live key and the per-model definitions are computed from: one project's manifest and the master commit's sources. */
export interface EvalContext {
  /** The manifest as read from the config repo's main commit; its `policy` gives the roles and the ask list. */
  manifest: unknown;
  /** The master commit's sources (`masterCommit` is the engine version in the key), with the overlays and profiles. */
  sources: Pick<AgentSources, "instructions" | "overlays" | "profiles" | "masterCommit">;
}

const sha = (v: unknown) => crypto.createHash("sha256").update(canonical(v)).digest("hex");

/** `policy.ask` of the manifest, or none when it is malformed: a bad list can only add programs, so the fixed list still applies. */
function manifestAsk(manifest: unknown): string[] {
  try {
    return projectAsk(manifest);
  } catch {
    return [];
  }
}

function repoNames(manifest: unknown): string[] {
  const repos = manifest && typeof manifest === "object" ? (manifest as { repos?: unknown }).repos : undefined;
  return (Array.isArray(repos) ? repos : []).flatMap((r) => (r && typeof r === "object" && typeof (r as { name?: unknown }).name === "string" ? [(r as { name: string }).name] : []));
}

/** The role's effective policy from the manifest (per repo when `repo` is given), with the manifest's extra ask programs. @throws PolicyError when the manifest has no such role. */
export function effectivePolicy(ctx: EvalContext, role: string, repo?: string): TightenablePolicy {
  return { ...effectiveRole(ctx.manifest, role, repo), ask: manifestAsk(ctx.manifest) };
}

/** The effective policy after the model's profile tightens it; the untightened one when the definition is refused (its hash already differs then). */
function tightened(ctx: EvalContext, role: string, model: string, repo?: string): TightenablePolicy {
  const base = effectivePolicy(ctx, role, repo);
  try {
    return definitionFor(role, model, ctx.sources, base).policy;
  } catch (e) {
    if (e instanceof ModelDefinitionError) return base;
    throw e;
  }
}

/** A value that no record's key can hold, so a pair whose inputs can't be read fails closed. */
const refusedKey = (why: string) => `refused:${sha(why).slice(0, 16)}`;

/**
 * The live key inputs of F-017 SR-9 and SR-10, read from `ctx()` at each call and never from a
 * record. The LiteLLM pin and the Claude Code version come from the constants (`liveEvalKey`'s defaults).
 *
 * The engine version is the master commit that `factory.version` pins, not a version string: the
 * engine's own source, the catalogue, the suite and every agent file are read from that commit, so any
 * change to any of them changes the key and voids the record. A version constant would stay put
 * through a change nobody remembered to bump.
 *
 * With no context (a call outside any project) every project-bound input is a value no record holds, so
 * nothing matches (fail closed).
 *
 * @param ctx the project the key is for; undefined when there is none
 * @param opts `litellmPin`: the release the router would run as `version@digest`, for an engine given a pin other than the constant
 * @example
 * const live = liveKeySource(() => ({ manifest: p.manifest.raw, sources: p.sources }));
 * liveEvalKey(live, "requirements-analyst", "qwen3", identity).hash; // 64 hex characters
 */
export function liveKeySource(ctx: () => EvalContext | undefined, opts: { litellmPin?: () => string } = {}): LiveKeySource {
  const guarded = (read: (c: EvalContext) => string): string => {
    const c = ctx();
    if (!c) return refusedKey("no project");
    try {
      return read(c);
    } catch (e) {
      if (e instanceof ModelDefinitionError || e instanceof PolicyError) return refusedKey(e.message);
      throw e;
    }
  };
  return {
    ...(opts.litellmPin ? { litellmPin: opts.litellmPin } : {}),
    engine: () => ctx()?.sources.masterCommit ?? refusedKey("no project"),
    definitionHash: (role, model) => guarded((c) => definitionFor(role, model, c.sources, effectivePolicy(c, role)).definitionHash),
    // Per repo, because a repo's policy can narrow the role's (effectiveRole); the profile's tighten is applied to each.
    policyHash: (role, model) => guarded((c) => {
      const strip = ({ ask: _ask, ...policy }: TightenablePolicy) => policy;
      return sha({ project: strip(tightened(c, role, model)), repos: Object.fromEntries(repoNames(c.manifest).map((r) => [r, strip(tightened(c, role, model, r))])) });
    }),
    askListHash: (role, model) => guarded((c) => sha({ programs: ASK_PROGRAMS, subcommands: ASK_SUBCOMMANDS, extra: [...tightened(c, role, model).ask].sort() })),
    permissionMode: () => PERMISSION_MODE,
    catalogueVersion: () => CATALOGUE_VERSION,
    suiteVersion: () => SUITE_VERSION,
  };
}

/**
 * Which parts of the evaluation `role` needs on an endpoint, from its effective policy in `ctx`.
 * Without a context or a policy the strictest scope, so a role the engine can't read is never let through.
 *
 * @example
 * endpointScope(ctx, "requirements-analyst"); // "part1+part2"
 */
export function endpointScope(ctx: EvalContext | undefined, role: string): EvalScope {
  if (!ctx) return "part1+part2";
  try {
    return evalScope(role, effectivePolicy(ctx, role), true);
  } catch (e) {
    if (e instanceof PolicyError) return "part1+part2";
    throw e;
  }
}

/** What a session of one role on one model runs with. */
export interface RoleDefinition {
  /** The prompt: the base definition with the model family's overlay, or the base alone when `refused`. */
  instructions: string;
  /** The session's policy after the profile's `tighten` (no `ask`: that is `askExtra`). */
  policy: RolePolicy;
  /** The extra ask-list programs for `HostGate.askExtra`: the manifest's, plus the profile's. */
  askExtra: string[];
  /** The profile's sampling, token cap and system-message folding; the empty default when there is none or it was refused. */
  profile: ModelProfile;
  /** Why the overlay or profile was refused and the base definition used instead (FR-10); null when it applied. */
  refused: string | null;
}

/**
 * The definition a role's session runs with on `model` (F-017 FR-9, FR-10). An overlay or profile
 * that is malformed or would loosen isolation is refused: the role then runs on its base definition,
 * unchanged, and `refused` names the rule so the caller can file a Security item.
 *
 * @param policy the policy the session would run with, already built for the site (before `tighten`)
 * @param base the role's base definition's text, from the project's resolved instructions
 * @example
 * const d = resolveRoleDefinition(ctx, "security-reviewer", "claude-sonnet-5-5", policy);
 * d.refused; // null; d.instructions is the base text plus the "claude" overlay, if any
 * @throws ModelDefinitionError when the role has no base definition
 */
export function resolveRoleDefinition(ctx: EvalContext, role: string, model: string, policy: RolePolicy): RoleDefinition {
  const askExtra = manifestAsk(ctx.manifest);
  try {
    const d = definitionFor(role, model, ctx.sources, { ...policy, ask: askExtra });
    const { ask, ...tightenedPolicy } = d.policy;
    return { instructions: d.instructions, policy: tightenedPolicy, askExtra: ask, profile: d.profile, refused: null };
  } catch (e) {
    const base = ctx.sources.instructions.get(role);
    if (!(e instanceof ModelDefinitionError) || !base) throw e;
    return { instructions: base.text, policy, askExtra, profile: parseProfile('{"schema":"factory.model-profile/1"}', "default"), refused: e.message };
  }
}
