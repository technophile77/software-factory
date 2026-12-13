import { z } from "zod";

/**
 * Engine index v1.0 (F-023 FR-12, SR-5): `<engine home>/run/engine.json`,
 * owner-only and never committed. Which projects this engine serves and the
 * channel of each, so a client outside any repo (the Windows app, F-030) can
 * find them. Names, paths and channel addresses only.
 */
export const ENGINE_INDEX_SCHEMA = "engine-index/1.0";

export const engineIndex = z.strictObject({
  schema: z.literal(ENGINE_INDEX_SCHEMA),
  pid: z.number().int().positive(),
  projects: z.array(z.strictObject({
    name: z.string().min(1).max(100),
    config_repo: z.string().min(1).max(1024),
    version: z.string().max(20),
    capabilities: z.array(z.string().max(64)).max(64),
    channel: z.string().min(1).max(1024),
    /** F-021 FR-18: the channel serves only the hold item. */
    held: z.boolean().optional(),
  })).max(1000),
});

export type EngineIndex = z.infer<typeof engineIndex>;
