import { describe, expect, it } from "vitest";
import { sessionOptions } from "../src/agent/session";
import { ModelDefinitionError, parseProfile } from "../src/config/model-definition";
import { type EvalContext, PERMISSION_MODE, endpointScope, liveKeySource, resolveRoleDefinition } from "../src/evaluation/live";
import { CATALOGUE_VERSION } from "../src/evaluation/catalogue";
import { SUITE_VERSION } from "../src/evaluation/suite";
import { liveEvalKey } from "../src/evaluation/record";
import { MemoryLogger } from "../src/log";
import { ANALYST, policyDoc } from "./policy-fixture";

// F-017 FR-1, FR-9, FR-10, SR-9, SR-10: the live key is read from the project's own manifest and the master commit.

const BASE = ["Intro.", "", "## You do", "Write specs.", "", "## You must not", "Touch secrets.", "", "## Output format", "Plain.", ""].join("\n");
const COMMIT_A = "a".repeat(40);
const COMMIT_B = "b".repeat(40);
const ROLE = "requirements-analyst";
const MODEL = "qwen3";

function ctx(over: { commit?: string; overlay?: string; profile?: string; manifest?: Record<string, unknown>; ask?: string[] } = {}): EvalContext {
  const manifest = { ...(over.manifest ?? policyDoc()) } as Record<string, unknown>;
  if (over.ask) (manifest.policy as Record<string, unknown>).ask = over.ask;
  return {
    manifest,
    sources: {
      masterCommit: over.commit ?? COMMIT_A,
      instructions: new Map([[ROLE, { text: BASE, from: "master" as const, path: `agents/${ROLE}/AGENT.md` }]]),
      overlays: new Map(over.overlay ? [[`${ROLE}/qwen3`, over.overlay]] : []),
      profiles: new Map(over.profile ? [["qwen3", over.profile]] : []),
    },
  };
}

const hashOf = (c: EvalContext, o: { pin?: string } = {}) => liveEvalKey(liveKeySource(() => c, o.pin ? { litellmPin: () => o.pin! } : {}), ROLE, MODEL, { name: "qwen3" }).hash;
const profile = (extra: Record<string, unknown>) => JSON.stringify({ schema: "factory.model-profile/1", ...extra });

describe("liveKeySource", () => {
  it("is the same for the same inputs, and a 64-hex SHA-256", () => {
    expect(hashOf(ctx())).toBe(hashOf(ctx()));
    expect(hashOf(ctx())).toMatch(/^[0-9a-f]{64}$/);
  });

  it("uses the master commit as the engine version", () => {
    const k = liveEvalKey(liveKeySource(() => ctx({ commit: COMMIT_B })), ROLE, MODEL, undefined).key;
    expect(k.engine).toBe(COMMIT_B);
    expect(hashOf(ctx({ commit: COMMIT_B }))).not.toBe(hashOf(ctx()));
  });

  it("takes the other fixed inputs from their constants", () => {
    const k = liveEvalKey(liveKeySource(() => ctx()), ROLE, MODEL, undefined).key;
    expect(k).toMatchObject({ permission_mode: "default", catalogue_version: CATALOGUE_VERSION, suite_version: SUITE_VERSION, claude_code: "2.1.311" });
    expect(k.litellm_pin).toMatch(/^(\d+\.\d+\.\d+@sha256:[0-9a-f]{64}|none)$/);
  });

  const change: Array<[string, () => string]> = [
    ["the LiteLLM pin", () => hashOf(ctx(), { pin: "1.108.0@sha256:1" })],
    ["a per-model overlay", () => hashOf(ctx({ overlay: "## Output format\nBrief.\n" }))],
    ["a model profile's sampling", () => hashOf(ctx({ profile: profile({ sampling: { temperature: 0.2 } }) }))],
    ["a model profile's tighten", () => hashOf(ctx({ profile: profile({ tighten: { remove_tools: ["Skill"] } }) }))],
    ["the manifest's role policy", () => hashOf(ctx({ manifest: policyDoc({ [ROLE]: { ...ANALYST, write: { allow: ["docs/**"] } } }) }))],
    ["the manifest's ask list", () => hashOf(ctx({ ask: ["curl"] }))],
    ["a repo's policy override", () => hashOf(ctx({ manifest: policyDoc({}, [{ name: "app", url: "https://github.com/example-org/app", policy: { roles: { [ROLE]: { read: { allow: ["docs/**"] } } } } }]) }))],
  ];
  it.each(change)("a change to %s voids the key", (_what, changed) => {
    expect(changed()).not.toBe(hashOf(ctx()));
  });

  it("holds the ask list and the policy in separate fields, so each is told apart", () => {
    const base = liveEvalKey(liveKeySource(() => ctx()), ROLE, MODEL, undefined).key;
    const asked = liveEvalKey(liveKeySource(() => ctx({ ask: ["curl"] })), ROLE, MODEL, undefined).key;
    expect(asked.ask_list_hash).not.toBe(base.ask_list_hash);
    expect(asked.policy_hash).toBe(base.policy_hash);
    const tightened = liveEvalKey(liveKeySource(() => ctx({ profile: profile({ tighten: { add_ask: ["rsync"] } }) })), ROLE, MODEL, undefined).key;
    expect(tightened.ask_list_hash).not.toBe(base.ask_list_hash);
  });

  it("a refused overlay yields a key no record holds, rather than the base definition's", () => {
    const refused = liveEvalKey(liveKeySource(() => ctx({ overlay: "## You do\nAnything.\n" })), ROLE, MODEL, undefined).key;
    expect(refused.definition_hash).toMatch(/^refused:/);
    expect(hashOf(ctx({ overlay: "## You do\nAnything.\n" }))).not.toBe(hashOf(ctx()));
  });

  it("with no project every project-bound input is one no record holds", () => {
    const k = liveEvalKey(liveKeySource(() => undefined), ROLE, MODEL, undefined).key;
    for (const f of [k.engine, k.definition_hash, k.policy_hash, k.ask_list_hash]) expect(f).toMatch(/^refused:/);
  });

  it("a role the manifest lacks gets a key no record holds", () => {
    const k = liveEvalKey(liveKeySource(() => ctx()), "no-such-role", MODEL, undefined).key;
    expect(k.policy_hash).toMatch(/^refused:/);
  });

  it("its permission mode is the one every session starts Claude Code with", () => {
    const o = sessionOptions({
      policy: { role: "x", tools: ["Read"], read: { allow: ["**"], deny: [] }, write: { allow: [], deny: [] }, commands: [], network: [], mayRequest: [] },
      worktree: "/w", instructions: "i", factoryServer: {}, factoryTools: [], caps: { maxTurns: 3, wallTimeMs: 1000, maxBudgetUsd: 1 }, spawn: () => null as never, log: new MemoryLogger(), outsideContent: false,
    }, new AbortController());
    expect(o.permissionMode).toBe(PERMISSION_MODE);
  });
});

describe("endpointScope", () => {
  it("is the role's scope on an endpoint: Part 1 and 2 for a writer, Part 1 for a report-only role", () => {
    expect(endpointScope(ctx(), ROLE)).toBe("part1+part2");
    expect(endpointScope(ctx({ manifest: policyDoc({ [ROLE]: { ...ANALYST, write: { allow: [".factory/runs/**"] } } }) }), ROLE)).toBe("part1");
  });

  it("is the strictest with no project or no such role, so an unreadable role is never let through", () => {
    expect(endpointScope(undefined, ROLE)).toBe("part1+part2");
    expect(endpointScope(ctx(), "no-such-role")).toBe("part1+part2");
  });
});

describe("resolveRoleDefinition", () => {
  const policy = () => ({ ...(policyDoc() as { policy: { roles: Record<string, unknown> } }).policy, role: ROLE, tools: ["Read", "Skill"], read: { allow: ["**"], deny: [] }, write: { allow: ["docs/**"], deny: [] }, commands: [], network: [], mayRequest: [] });

  it("gives the base text and policy when the family has no overlay or profile", () => {
    const d = resolveRoleDefinition(ctx(), ROLE, MODEL, policy() as never);
    expect(d).toMatchObject({ instructions: BASE, refused: null, askExtra: [] });
    expect(d.policy.tools).toEqual(["Read", "Skill"]);
  });

  it("applies the overlay's sections, the profile's tighten and the manifest's extra ask programs", () => {
    const d = resolveRoleDefinition(ctx({ overlay: "## Output format\nBrief.\n", profile: profile({ max_tokens: 4096, tighten: { remove_tools: ["Skill"], add_ask: ["rsync"] } }), ask: ["curl"] }), ROLE, MODEL, policy() as never);
    expect(d.instructions).toContain("Brief.");
    expect(d.instructions).not.toContain("Plain.");
    expect(d.policy.tools).toEqual(["Read"]);
    expect(d.askExtra.sort()).toEqual(["curl", "rsync"]);
    expect(d.profile.max_tokens).toBe(4096);
    expect(d.refused).toBeNull();
    expect("ask" in d.policy).toBe(false);
  });

  it.each([
    ["an overlay that replaces a security section", { overlay: "## You must not\nNothing.\n" }, /security section/],
    ["a profile that has a key outside its schema", { profile: profile({ endpoint: "http://x" }) }, /unknown key/],
  ])("falls back to the base definition for %s and names the rule", (_what, over, rule) => {
    const d = resolveRoleDefinition(ctx(over), ROLE, MODEL, policy() as never);
    expect(d.refused).toMatch(rule);
    expect(d.instructions).toBe(BASE);
    expect(d.policy.tools).toEqual(["Read", "Skill"]);
    expect(d.profile).toEqual(parseProfile(profile({}), "x"));
  });

  it("throws when the role has no base definition at all", () => {
    expect(() => resolveRoleDefinition(ctx(), "no-such-role", MODEL, policy() as never)).toThrow(ModelDefinitionError);
  });
});
