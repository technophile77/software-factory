import { z } from "zod";

/**
 * Review links file v1.0 (F-028 H-0302): the spec review links the engine
 * has made, kept only in the engine folder on the PC. Tokens are never
 * stored, only their SHA-256 (SR-2).
 */

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const at = z.string().max(40);
const commit = z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);

export const reviewLink = z.strictObject({
  /** The token is HMAC-SHA256(<engine home>/private/review-link.key, nonce), so the engine can show it again without storing it. */
  nonce: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  token_sha256: sha,
  /** The project's engine-folder key, as the inbox's local files use. */
  project: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  feature: z.string().regex(/^F-\d{3,}$/),
  created_at: at,
  expires_at: at,
  state: z.enum(["live", "updating", "closed", "revoked", "expired"]),
  /** The Spec sign-off item the page shows: the open one while live, the answered one while updating; null before the first. */
  item: z.string().regex(/^S-\d{4,}$/).nullable(),
  version: z.number().int().min(0).nullable(),
  commit: commit.nullable(),
  spec_path: z.string().max(500).nullable(),
  /** The version and commit the owner was last shown, for the "Changed since" section. */
  seen: z.strictObject({ version: z.number().int().min(0).nullable(), commit }).nullable(),
  /** Why it closed, shown on the page in place of the spec (FR-8). */
  outcome: z.string().max(200).nullable(),
  closed_at: at.nullable(),
});

export const reviewLinks = z.strictObject({
  schema: z.literal("review-links/1.0"),
  links: z.array(reviewLink).max(1000),
});
