import { z } from "zod";

/**
 * Owner sign-in codes file v1.0 (F-031 H-0328), `<engine home>/private/owner-2fa.json`.
 * It holds only the check's state. The secret itself is in the OS
 * credential store, which encrypts it to the owner's login (DPAPI on
 * Windows, FR-3), and never appears here.
 */
export const owner2fa = z.strictObject({
  schema: z.literal("owner-2fa/1.0"),
  created_at: z.string().max(40),
  /** The GitHub id that set codes up (FR-2); setup and reset need a sign-in as this owner. */
  owner_id: z.number().int().positive(),
  /** The last 30-second step a code was accepted for; each code works once (FR-7). */
  last_step: z.number().int().min(0),
  /** Wrong codes in a row across every path (FR-8, SR-9). */
  failures: z.number().int().min(0).max(100),
  locked_until: z.string().max(40).nullable(),
  /** 100 wrong codes in a row: codes are off until reset (FR-8). */
  stopped: z.boolean(),
});
