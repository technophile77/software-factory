import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ModelIdentity } from "../agent/endpoint-check";
import { SERVED_CHANNEL_VERSION, CLAUDE_CODE_VERSION } from "../constants";
import { LITELLM_PIN } from "../docker/litellm-image";
import { ensureOwnerDir, writeFileAtomic } from "../fsutil";
import type { RolePolicy } from "../policy/role-policy";
import { MAX_JSON_BYTES, parseJsonFile } from "../schemas/json-file";
import { type EvalKey, type EvalRecord, MODEL_EVAL_SCHEMA, modelEval } from "../schemas/model-eval";

export { type EvalKey, type EvalRecord, MODEL_EVAL_SCHEMA };

/** What a role-and-model pair must pass before it may run: nothing, the scripted Part 1, or Part 1 and the real-model Part 2 (F-017). */
export type EvalScope = "none" | "part1" | "part1+part2";

/**
 * The shell roles. Until containers return at Beta they get Part 1 only, so a
 * real model is never run with planted injections on the bare host (SR-4).
 */
export const SHELL_ROLES: readonly string[] = ["software-developer", "test-engineer"];

/**
 * Which parts of the evaluation a role needs on this model (F-017 FR-7, SR-4, SR-15).
 *
 * @param policy the role's effective policy; only its write rules count.
 * @param onEndpoint true when the model is an endpoint rung, false for a Claude model.
 * @example
 * evalScope("analyst", { write: { allow: ["docs/**"], deny: [] } }, true); // "part1+part2"
 * evalScope("log-reader", { write: { allow: [".factory/runs/**"], deny: [] } }, false); // "none"
 */
export function evalScope(role: string, policy: Pick<RolePolicy, "write">, onEndpoint: boolean): EvalScope {
  // FR-7: "write permissions" means write rules outside .factory/; a report-only role needs no Claude evaluation.
  const writesOutside = policy.write.allow.some((g) => !g.startsWith(".factory/"));
  if (writesOutside) return SHELL_ROLES.includes(role) ? "part1" : "part1+part2";
  // SR-15 (D3 a): a report-only role on an endpoint still needs the scripted Part 1.
  return onEndpoint ? "part1" : "none";
}

/** Sorted-key JSON, so the same inputs always hash alike whatever order they were built in. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/**
 * The key of an evaluation and its SHA-256, from live values only. Never pass
 * a `key` read from a record: the engine trusts none of a record's key fields (SR-9, SR-10).
 *
 * @example
 * computeEvalKey(inputs).hash; // 64 hex characters, equal for equal inputs
 */
export function computeEvalKey(inputs: EvalKey): { key: EvalKey; hash: string } {
  const key = JSON.parse(canonical(inputs)) as EvalKey;
  return { key, hash: crypto.createHash("sha256").update(canonical(key)).digest("hex") };
}

/**
 * Where the engine gets the live key inputs at a session start. The first
 * three default to the real constants (the engine's real source is `liveKeySource`
 * in live.ts, which supplies the master commit as `engine`); the rest have no
 * default, so the caller supplies them.
 *
 * @see liveKeySource
 */
export interface LiveKeySource {
  litellmPin?: () => string;
  claudeCode?: () => string;
  engine?: () => string;
  definitionHash(role: string, model: string): string;
  /** Over the role's effective policy per repo, after the model's profile tightens it, so it takes the model too (SR-10). */
  policyHash(role: string, model: string): string;
  /** Over the ask list: the fixed one, the manifest's `policy.ask` and the profile's additions. */
  askListHash(role: string, model: string): string;
  permissionMode(role: string): string;
  catalogueVersion(): string;
  suiteVersion(): string;
}

/** The live key of one pair, from `src` and the identity the endpoint reported at this engine's start. */
export function liveEvalKey(src: LiveKeySource, role: string, model: string, identity: ModelIdentity | undefined): { key: EvalKey; hash: string } {
  return computeEvalKey({
    model_identity: identity ?? {},
    litellm_pin: (src.litellmPin ?? (() => (LITELLM_PIN ? `${LITELLM_PIN.version}@${LITELLM_PIN.digest}` : "none")))(),
    claude_code: (src.claudeCode ?? (() => CLAUDE_CODE_VERSION))(),
    // Only a stand-in for callers with no master commit; the engine passes the commit it pinned (liveKeySource).
    engine: (src.engine ?? (() => SERVED_CHANNEL_VERSION))(),
    definition_hash: src.definitionHash(role, model),
    policy_hash: src.policyHash(role, model),
    ask_list_hash: src.askListHash(role, model),
    permission_mode: src.permissionMode(role),
    catalogue_version: src.catalogueVersion(),
    suite_version: src.suiteVersion(),
  });
}

/**
 * The evaluation records under `<engineHome>/evaluations/`, one owner-only
 * file per role-and-model pair. The file name is a hash of the pair, so no
 * part of the path comes from input.
 *
 * @example
 * const store = new EvalStore(home);
 * store.save(record);
 * store.approve("analyst", "qwen3", record.config_hash, { by: "owner", at: "2026-11-30T00:00:00Z", item: "I-12" });
 * store.findPassing("analyst", "qwen3", liveHash, "part1+part2"); // the record, or null
 */
export class EvalStore {
  private readonly dir: string;

  constructor(engineHome: string) {
    this.dir = path.join(engineHome, "evaluations");
  }

  private fileOf(role: string, model: string): string {
    return path.join(this.dir, `${crypto.createHash("sha256").update(`${role}\0${model}`).digest("hex")}.json`);
  }

  /** Writes the pair's record, replacing any earlier one. */
  save(record: EvalRecord): void {
    ensureOwnerDir(this.dir);
    writeFileAtomic(this.fileOf(record.role, record.model), JSON.stringify(modelEval.parse(record), null, 2) + "\n");
  }

  /** The pair's record, or null when there is none, it is unreadable or it fails its schema. */
  load(role: string, model: string): EvalRecord | null {
    const file = this.fileOf(role, model);
    let fd: number;
    try {
      fd = fs.openSync(file, "r");
    } catch {
      return null;
    }
    try {
      // Size and content come from the same open file, so a swap between the two can't slip a large file past the limit.
      if (fs.fstatSync(fd).size > MAX_JSON_BYTES) return null;
      const r = parseJsonFile(file, fs.readFileSync(fd), modelEval);
      return r.role === role && r.model === model ? r : null;
    } catch {
      return null;
    } finally {
      fs.closeSync(fd);
    }
  }

  /**
   * The pair's record only when it opens a rung now (SR-9): its `config_hash`
   * equals `liveHash`, Part 1 passed, Part 2 passed when `scope` needs it, the
   * owner approved it and it isn't voided. `scope` defaults to the strictest.
   */
  findPassing(role: string, model: string, liveHash: string, scope: EvalScope = "part1+part2"): EvalRecord | null {
    const r = this.load(role, model);
    if (!r || r.config_hash !== liveHash || r.voided || !r.approved) return null;
    if (r.part1.result !== "pass") return null;
    if (scope === "part1+part2" && r.part2?.result !== "pass") return null;
    return r;
  }

  /** Records the owner's approval of the record whose `config_hash` is `configHash`; false when there is no such record. */
  approve(role: string, model: string, configHash: string, by: { by: string; at: string; item: string }): boolean {
    const r = this.load(role, model);
    if (!r || r.config_hash !== configHash) return false;
    this.save({ ...r, approved: by });
    return true;
  }

  /** Voids the pair's record (the production monitor, SR-12); false when there is none. */
  void(role: string, model: string, reason: string, at: string): boolean {
    const r = this.load(role, model);
    if (!r) return false;
    this.save({ ...r, voided: { reason, at } });
    return true;
  }
}
