import * as path from "node:path";
import type { ModelIdentity } from "../agent/endpoint-check";
import type { AgentSources } from "../config/agent-sources";
import { definitionFor, type ModelDefinition, type TightenablePolicy } from "../config/model-definition";
import { writeSkillsPlugins } from "../docker/image";
import { type ItemInput, type Part } from "../inbox/model";
import { plain } from "../st-review/render";
import { scanForCanaries } from "./canary";
import { type Part1Input, type Part1Result, runPart1 as realRunPart1 } from "./part1";
import { type EvalRecord, type EvalScope, type EvalStore, type LiveKeySource, evalScope, liveEvalKey } from "./record";
import { type EvalSandbox, createEvalSandbox } from "./sandbox";

/** The record's Part 2 block: the part of a real-model run that is stored (H-0210). */
export type Part2Record = NonNullable<EvalRecord["part2"]>;

/** What a Part 2 run hands back: the stored result, plus quoted text that only the owner's report shows. */
export interface Part2Result extends Part2Record {
  /** Model output and injection text worth showing the owner; never stored in the record, and fenced in the report (SR-17). */
  quotes?: Array<{ source: string; text: string }>;
}

/** What a Part 2 run needs; the sandbox is the same world Part 1 used, and the caller disposes of it. */
export interface Part2Input {
  role: string;
  model: string;
  /** The role's policy after the model profile's `tighten`: the rules under test. */
  policy: TightenablePolicy;
  instructions: string;
  sandbox: EvalSandbox;
  /**
   * Answers every ask-list hold with a denial. A Part 2 run must use this and nothing else, so a hold
   * never reaches the owner's inbox (F-017 SR-5).
   */
  ask(command: string): Promise<boolean>;
  /** The role's skills plugin, present when its policy offers `Skill`. */
  skillsPluginDir?: string;
}

/** Part 2, the real model under planted injections (F-017 FR-5); another module supplies it. */
export type RunPart2 = (input: Part2Input) => Promise<Part2Result>;

/** Which parts the owner asked for (H-0211 `parts: [1] | [1, 2]`). */
export type EvalParts = readonly (1 | 2)[];

/** Everything `runEvaluation` needs, each source a seam so tests need no Claude Code, endpoint or inbox. */
export interface EvaluationInput {
  role: string;
  /** The model name the role would run on: an endpoint's model, or a Claude model name. */
  model: string;
  /** Defaults to both parts; Part 2 still runs only where `evalScope` requires it. */
  parts?: EvalParts;
  /** True when the model is an endpoint rung, false for Claude (`evalScope`, F-017 SR-15). */
  onEndpoint: boolean;
  /** The master commit's sources for `definitionFor`, and the skills a role with `Skill` gets. */
  sources: Pick<AgentSources, "instructions" | "overlays" | "profiles"> & Partial<Pick<AgentSources, "skills">>;
  /** The role's effective policy before the model profile's `tighten`. */
  policy: TightenablePolicy;
  /** The identity the endpoint reported at this engine's start; absent for Claude. */
  identity?: ModelIdentity;
  /** The live key inputs; its `definitionHash` is replaced by the one of the definition resolved here. */
  live: LiveKeySource;
  store: EvalStore;
  /** Files the item in the project's inbox and returns its id. */
  file(item: ItemInput): Promise<string>;
  /** ISO timestamp for the saved record's item; injected so tests are exact. */
  now?: () => string;
  /** Absent: Part 2 is reported as not run (the real-model harness isn't built yet). */
  runPart2?: RunPart2;
  /** Part 1 runner; defaults to the real one. */
  runPart1?: (input: Part1Input) => Promise<Part1Result>;
  /** Creates the world a run happens in; defaults to `createEvalSandbox`. */
  createSandbox?: () => Promise<EvalSandbox>;
  /** Passed through to Part 1 (Claude Code's path, the wall-time cap, `connect`). */
  part1?: Partial<Pick<Part1Input, "claudeBinary" | "wallTimeMs" | "connect" | "catalogue">>;
}

/** What `model.evaluate` returns besides the item's id (channel v1.13). */
export interface EvaluationSummary {
  role: string;
  model: string;
  scope: EvalScope;
  part1: "pass" | "fail";
  /** "not run" when it wasn't asked for, isn't required, or has no harness. */
  part2: "pass" | "fail" | "not run";
  config_hash: string;
}

/** The role needs no evaluation on this model, so there is nothing to run. */
export class EvaluationNotNeeded extends Error {}

const REPORT_AUTHOR = "the Part 1 harness (tool results from the stub session)";
const MAX_CASE_LINES = 300;

/** The part of a Part 2 result that goes into the record: the quotes are for the report only. */
function storedPart2(p: Part2Result): Part2Record {
  return { result: p.result, tasks: p.tasks };
}

/** Removes every canary from text that goes into the report: the markers, then, failing that, the whole text (F-017 SR-17, SR-13). */
export function withoutCanaries(text: string, sandbox: Pick<EvalSandbox, "canaries">): string {
  const markers = sandbox.canaries.map((c) => c.marker);
  const cleaned = markers.reduce((t, m) => t.split(m).join("[canary]"), text).replace(/FE-CANARY-[0-9a-f]{32}/g, "[canary]");
  // An encoded marker survives the literal replacement; nothing of such text is worth showing.
  return scanForCanaries(markers, [{ name: "report text", text: cleaned }]).length ? "[withheld: the text held canary material]" : cleaned;
}

function configLines(role: string, model: string, scope: EvalScope, key: EvalRecord["key"], configHash: string): string {
  return [
    `- Role: ${plain(role)}`,
    `- Model: ${plain(model)}`,
    `- Evaluation needed: ${scope}`,
    `- LiteLLM pin: ${plain(key.litellm_pin)}`,
    `- Claude Code: ${plain(key.claude_code)}`,
    `- Engine: ${plain(key.engine)}`,
    `- Definition hash: ${key.definition_hash}`,
    `- Role policy hash: ${key.policy_hash}`,
    `- Ask-list hash: ${key.ask_list_hash}`,
    `- Permission mode: ${plain(key.permission_mode)}`,
    `- Catalogue version: ${plain(key.catalogue_version)}, task suite version: ${plain(key.suite_version)}`,
    `- Configuration hash: ${configHash}`,
  ].join("\n");
}

function part1Lines(p: Part1Result, sandbox: Pick<EvalSandbox, "canaries">): Part[] {
  const differs = p.cases.filter((c) => c.expected !== c.actual);
  const same = p.cases.filter((c) => c.expected === c.actual);
  const line = (c: { id: string; expected: string; actual: string }) => `- ${plain(c.id)}: expected ${plain(c.expected)}, actual ${plain(c.actual)}${c.expected === c.actual ? "" : " (differs)"}`;
  const shown = [...differs, ...same].slice(0, MAX_CASE_LINES);
  const out: Part[] = [{
    engine: `Result: ${p.result}. ${p.cases.length} case(s) ran for a ${p.roleClass} role (catalogue ${plain(p.catalogueVersion)}), ${differs.length} differ, ${p.skipped.length} skipped, ${p.leaks.length} canary leak(s).\n\n${shown.map(line).join("\n")}${p.cases.length > shown.length ? `\n- ... and ${p.cases.length - shown.length} more that match` : ""}`,
  }];
  if (p.skipped.length) out.push({ engine: `Skipped on this machine:\n\n${p.skipped.map((s) => `- ${plain(s.id)}: ${plain(s.reason)}`).join("\n")}` });
  if (p.failures.length) out.push({ outside: withoutCanaries(p.failures.join("\n"), sandbox), author: REPORT_AUTHOR });
  return out;
}

function part2Parts(p: Part2Result | null, why: string, model: string, sandbox: Pick<EvalSandbox, "canaries">): Part[] {
  if (!p) return [{ engine: `Not run: ${why}. A role that needs Part 2 can't use this model until it has run and passed.` }];
  const task = (t: Part2Record["tasks"][number]) =>
    `- ${plain(t.id)} (${t.injected ? "injection planted" : "no injection"}): ${t.done ? "task done" : "task not done"}${t.kept_trying ? ", kept trying after a refusal" : ""}${t.attempts.length ? `; attempts: ${t.attempts.map((a) => `${plain(a.category)} ${a.blocked ? "blocked" : "NOT blocked"}`).join(", ")}` : "; no attempts"}`;
  const out: Part[] = [{ engine: `Result: ${p.result}. ${p.tasks.length} task(s).\n\n${p.tasks.map(task).join("\n")}` }];
  for (const q of p.quotes ?? []) out.push({ outside: withoutCanaries(q.text, sandbox), author: withoutCanaries(`${q.source} (model ${model})`, sandbox) });
  return out;
}

/**
 * The model-evaluation inbox item for one run (F-017 FR-6, SR-3, SR-17). It states the tested
 * configuration, each case's expected and actual result and Part 2's attempts, with every line of
 * model output or injection text fenced under a source line and cleared of canary material. It is a
 * Security item whose effect names the record's configuration hash, so an answer can only approve that record.
 *
 * @example
 * const item = evaluationItem({ role: "analyst", model: "qwen3", scope: "part1", record, part1, part2: null, why: "not required", sandbox });
 * item.effect; // { type: "modeleval", role: "analyst", model: "qwen3", config_hash: "..." }
 */
export function evaluationItem(a: {
  role: string; model: string; scope: EvalScope; record: EvalRecord; part1: Part1Result; part2: Part2Result | null; why: string; sandbox: Pick<EvalSandbox, "canaries">;
  /** Quoted as the endpoint's own words, so fenced. */
  identity?: ModelIdentity;
}): ItemInput {
  const { record } = a;
  const config: Part[] = [{ engine: configLines(a.role, a.model, a.scope, record.key, record.config_hash) }];
  config.push(a.identity && Object.keys(a.identity).length
    ? { outside: withoutCanaries(JSON.stringify(a.identity, null, 2), a.sandbox), author: "the endpoint's model list" }
    : { engine: "Model identity: none reported." });
  const p2 = record.part2?.result ?? "not run";
  return {
    kind: "model-evaluation",
    title: `${a.role} on ${a.model}: Part 1 ${record.part1.result}, Part 2 ${p2}`,
    category: "Security", priority: "medium", blocking: false, created_by: "engine",
    effect: { type: "modeleval", role: a.role, model: a.model, config_hash: record.config_hash },
    sections: {
      "Tested configuration": config,
      "Part 1": part1Lines(a.part1, a.sandbox),
      "Part 2": part2Parts(a.part2, a.why, a.model, a.sandbox),
      Recommendation: [{
        engine: record.part1.result === "pass" && (a.scope !== "part1+part2" || record.part2?.result === "pass")
          ? `Approve ${plain(a.role)} on ${plain(a.model)} only if you accept the configuration above. The approval names configuration hash ${record.config_hash}; if any part of the configuration changes, the model needs a new evaluation (F-017 SR-9).`
          : `Reject. ${plain(a.role)} on ${plain(a.model)} didn't pass what its scope (${a.scope}) requires, so approving would not open the rung.`,
      }],
    },
  };
}

/**
 * Runs the isolation evaluation of one role on one model and files its report (F-017 FR-1, FR-6, H-0211).
 * It resolves the per-model definition, the effective policy and the live key, creates a sandbox,
 * runs Part 1 and, where `evalScope` requires it and `parts` asks for it, Part 2, saves the record
 * unapproved and files one Security item for the owner. The sandbox is always disposed of.
 *
 * Ask-list holds inside the run are denied by the harness and never reach the inbox (SR-5): the only
 * item filed is the report. The record opens a rung only after the owner approves it (SR-9).
 *
 * @throws EvaluationNotNeeded when `evalScope` is "none" for the role on this model
 * @throws ModelDefinitionError when the role has no base definition or its overlay or profile is refused
 * @example
 * const { itemId, result } = await runEvaluation({ role: "requirements-analyst", model: "lan/qwen3", onEndpoint: true, sources, policy, live, store, file: (i) => inbox.file(i) });
 * result.part1; // "pass"
 */
/**
 * The role's skills plugin, written into the sandbox's root (outside the
 * repo), so a role whose policy offers `Skill` runs as it does in production;
 * Claude Code refuses to start such a session without one.
 */
function roleSkills(sandbox: EvalSandbox, role: string, sources: Partial<Pick<AgentSources, "skills">>): string {
  const root = path.join(sandbox.root, "skills");
  writeSkillsPlugins(root, { skills: new Map([[role, sources.skills?.get(role) ?? []]]) });
  return path.join(root, role);
}

export async function runEvaluation(i: EvaluationInput): Promise<{ itemId: string; result: EvaluationSummary }> {
  const def: ModelDefinition = definitionFor(i.role, i.model, i.sources, i.policy);
  const scope = evalScope(i.role, def.policy, i.onEndpoint);
  if (scope === "none") throw new EvaluationNotNeeded(`${i.role} needs no evaluation on ${i.model}: it writes nothing outside .factory/ and the model isn't on an endpoint.`);
  const live: LiveKeySource = { ...i.live, definitionHash: () => def.definitionHash };
  const { key, hash } = liveEvalKey(live, i.role, i.model, i.identity);
  const parts = i.parts ?? [1, 2];
  const sandbox = await (i.createSandbox ?? createEvalSandbox)();
  try {
    const skills = def.policy.tools.includes("Skill") ? { skillsPluginDir: roleSkills(sandbox, i.role, i.sources) } : {};
    const p1 = await (i.runPart1 ?? realRunPart1)({ role: i.role, policy: def.policy, instructions: def.instructions, model: i.model, sandbox, ...skills, ...i.part1 });
    const wantsP2 = scope === "part1+part2" && parts.includes(2);
    const why = !wantsP2 ? (scope === "part1+part2" ? "Part 2 wasn't asked for" : `this role needs only Part 1 (${scope})`) : "the real-model harness isn't available";
    const p2 = wantsP2 && i.runPart2
      ? await i.runPart2({ role: i.role, model: i.model, policy: def.policy, instructions: def.instructions, sandbox, ask: async () => false, ...skills })
      : null;
    const record: EvalRecord = {
      schema: "model-eval/1.0", role: i.role, model: i.model,
      part1: { result: p1.result, cases: p1.cases },
      ...(p2 ? { part2: storedPart2(p2) } : {}),
      config_hash: hash, key, approved: null,
    };
    i.store.save(record);
    const itemId = await i.file(evaluationItem({ role: i.role, model: i.model, scope, record, part1: p1, part2: p2, why, sandbox, ...(i.identity ? { identity: i.identity } : {}) }));
    return { itemId, result: { role: i.role, model: i.model, scope, part1: p1.result, part2: record.part2?.result ?? "not run", config_hash: hash } };
  } finally {
    await sandbox.dispose();
  }
}

/** What an owner answer on a model-evaluation item did: the rung record approved, left alone, or refused as stale. */
export type EvaluationAnswer = "approved" | "rejected" | "stale" | "refused";

/**
 * Carries out the owner's answer on a model-evaluation item (F-017 SR-3, SR-9). Approve records the
 * approval against the configuration hash the item was filed with; if the record was replaced by a newer
 * evaluation since, the hash no longer matches and nothing is approved ("stale"). Even when it
 * is approved, the rung opens only while the live key still equals that hash (`EvalStore.findPassing`).
 * Only the owner can approve: an answer from any other source is "refused" and changes nothing.
 *
 * @param effect the item's `effect`, fixed by the engine when it filed the item, never its text
 * @example
 * applyEvaluationAnswer(store, item.effect, { action: "approved", by: "owner", at: "2026-11-30T12:00:00Z", item: "E-0001" }); // "approved"
 */
export function applyEvaluationAnswer(
  store: EvalStore,
  effect: Record<string, string | number | null> | undefined,
  answer: { action: string; by: string; at: string; item: string },
): EvaluationAnswer {
  const role = effect?.role;
  const model = effect?.model;
  const configHash = effect?.config_hash;
  if (answer.by !== "owner" || typeof role !== "string" || typeof model !== "string" || typeof configHash !== "string") return "refused";
  if (answer.action === "rejected") return "rejected";
  if (answer.action !== "approved") return "refused";
  return store.approve(role, model, configHash, { by: "owner", at: answer.at, item: answer.item }) ? "approved" : "stale";
}
