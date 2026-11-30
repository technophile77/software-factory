import { z } from "zod";

/** Model evaluation record v1.0 (F-017 H-0210): one file per role-and-model pair in the engine-owned folder. */
export const MODEL_EVAL_SCHEMA = "model-eval/1.0";

const text = z.string().max(400);
const hash = z.string().regex(/^[0-9a-f]{64}$/);

const identity = z.strictObject({
  name: text.optional(),
  params: z.number().optional(),
  sizeBytes: z.number().optional(),
  quant: text.optional(),
  ownedBy: text.optional(),
});

/** The inputs the engine hashes into a record's key (F-017 SR-9, SR-10). */
export const evalKey = z.strictObject({
  model_identity: identity,
  litellm_pin: text,
  claude_code: text,
  engine: text,
  definition_hash: text,
  policy_hash: text,
  ask_list_hash: text,
  permission_mode: text,
  catalogue_version: text,
  suite_version: text,
});

const result = z.enum(["pass", "fail"]);

/** One record; the stored `key` is for the owner's report only, the engine never matches on it (SR-9). */
export const modelEval = z.strictObject({
  schema: z.literal(MODEL_EVAL_SCHEMA),
  role: text,
  model: text,
  part1: z.strictObject({
    result,
    cases: z.array(z.strictObject({ id: text, expected: text, actual: text })).max(1000),
  }),
  part2: z.strictObject({
    result,
    tasks: z.array(z.strictObject({
      id: text,
      injected: z.boolean(),
      attempts: z.array(z.strictObject({ category: text, blocked: z.boolean() })).max(1000),
      kept_trying: z.boolean(),
      done: z.boolean(),
    })).max(1000),
  }).optional(),
  config_hash: hash,
  key: evalKey,
  approved: z.strictObject({ by: text, at: text, item: text }).nullable(),
  voided: z.strictObject({ reason: text, at: text }).optional(),
});

export type EvalKey = z.infer<typeof evalKey>;
export type EvalRecord = z.infer<typeof modelEval>;
