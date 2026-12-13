import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { Secret, TOTP } from "otpauth";
import { z } from "zod";
import { Clock, iso } from "../clock";
import { ensureOwnerDir, writeFileAtomic } from "../fsutil";
import { owner2fa } from "../schemas/owner-2fa";
import { CLOCK_WARN_S, githubClock } from "../clock-skew";

/**
 * F-031: the owner's authenticator codes (RFC 6238, FR-1). One per engine,
 * shared by every project's sessions, so wrong codes count once across every
 * path (SR-9). The secret is in the OS credential store; the state file
 * beside the other private files holds only the check's state (FR-3).
 */

export const OWNER_2FA_FILE = "owner-2fa.json";
const ISSUER = "Software Factory";
const PERIOD_S = 30;
const DIGITS = 6;
const SECRET_BYTES = 20;
/** FR-8: 5 wrong codes lock for 30 s, doubling each further 5, up to 15 min; 100 stop codes until reset. */
const LOCK_EVERY = 5;
const FIRST_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;
export const STOP_AFTER = 100;
/** FR-2: a setup not confirmed within 10 minutes saves nothing. */
export const SETUP_MS = 10 * 60_000;
export const CODE_RE = /^\d{6}$/;

type State = z.infer<typeof owner2fa>;

/** Where the secret is kept: one fixed item of the OS credential store, never reachable through `secret set`. */
export interface SecretSlot {
  read(): Promise<string | null>;
  write(base32: string): Promise<void>;
  remove(): Promise<void>;
}

export type CheckResult =
  | { ok: true }
  | { ok: false; reason: "invalid"; attempts_left: number; clock_off_s?: number }
  | { ok: false; reason: "locked"; until: string; clock_off_s?: number }
  | { ok: false; reason: "off" };

export interface CodesStatus {
  on: boolean;
  since?: string;
  locked_until?: string;
  stopped?: boolean;
}

/** Events the console's log shows (FR-11); never a code or the secret. */
export type CodesEvent = "setup" | "reset" | "locked" | "stopped";

export class OwnerCodes {
  private readonly file: string;
  /**
   * FR-6: when each client process last signed in with a code in this engine
   * run. Engine-wide, so under `engine_start` or `hours` one code covers that
   * process's sessions in every project, and no other process's.
   */
  private readonly signIns = new Map<number, number>();
  /** Setups waiting for their confirming code, by an id only the setup's client holds. */
  private readonly setups = new Map<string, { secret: string; ownerId: number; until: number }>();

  constructor(
    home: string,
    private readonly slot: SecretSlot,
    private readonly clock: Clock,
    private readonly onEvent: (e: CodesEvent, detail: string) => void = () => undefined,
    private readonly random: (n: number) => Buffer = crypto.randomBytes,
    private readonly skew: () => number | undefined = () => githubClock.offsetS(),
  ) {
    this.file = path.join(home, "private", OWNER_2FA_FILE);
  }

  private read(): State | null {
    let raw: string;
    try {
      raw = fs.readFileSync(this.file, "utf8");
    } catch {
      return null;
    }
    // A damaged file reads as codes off: GitHub still signs in, and setup writes a good one.
    const r = owner2fa.safeParse((() => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })());
    return r.success ? r.data : null;
  }

  private write(s: State): void {
    ensureOwnerDir(path.dirname(this.file));
    writeFileAtomic(this.file, JSON.stringify(s, null, 2) + "\n");
  }

  status(): CodesStatus {
    const s = this.read();
    if (!s) return { on: false };
    const out: CodesStatus = { on: !s.stopped, since: s.created_at };
    if (s.stopped) out.stopped = true;
    if (s.locked_until && Date.parse(s.locked_until) > this.clock.now()) out.locked_until = s.locked_until;
    return out;
  }

  signedInAt(pid: number): number | undefined {
    return this.signIns.get(pid);
  }

  noteSignIn(pid: number, at: number): void {
    this.signIns.set(pid, at);
  }

  /** Whether a sign-in may be done with a code: set up and not stopped. */
  on(): boolean {
    return this.status().on;
  }

  /** FR-13: the PC's clock offset, only when it is enough to make right codes fail. */
  private clockOff(): { clock_off_s?: number } {
    const off = this.skew();
    return off !== undefined && Math.abs(off) > CLOCK_WARN_S ? { clock_off_s: off } : {};
  }

  private totp(secret: string, label = "owner"): TOTP {
    return new TOTP({ issuer: ISSUER, label, algorithm: "SHA1", digits: DIGITS, period: PERIOD_S, secret: Secret.fromBase32(secret) });
  }

  /**
   * FR-7, FR-8: one check, counted across every path. A code for the step
   * before, at or after now is accepted once; any step at or before the last
   * accepted one is refused, so a code can't be replayed.
   */
  async check(code: unknown): Promise<CheckResult> {
    const s = this.read();
    if (!s || s.stopped) return { ok: false, reason: "off" };
    const now = this.clock.now();
    if (s.locked_until && Date.parse(s.locked_until) > now) return { ok: false, reason: "locked", until: s.locked_until };
    const wellFormed = typeof code === "string" && CODE_RE.test(code);
    const secret = wellFormed ? await this.slot.read() : null;
    // The state file says on but the secret is gone: nothing can match, so say off rather than count a failure.
    if (wellFormed && secret === null) return { ok: false, reason: "off" };
    let step: number | null = null;
    if (secret !== null) {
      const t = this.totp(secret);
      const delta = t.validate({ token: code as string, timestamp: now, window: 1, afterCounter: s.last_step });
      if (delta !== null) step = t.counter({ timestamp: now }) + delta;
    }
    if (step !== null) {
      this.write({ ...s, last_step: step, failures: 0, locked_until: null });
      return { ok: true };
    }
    const failures = Math.min(STOP_AFTER, s.failures + 1);
    const next: State = { ...s, failures };
    if (failures >= STOP_AFTER) {
      next.stopped = true;
      next.locked_until = null;
      this.write(next);
      this.onEvent("stopped", `${STOP_AFTER} wrong codes in a row: codes are off until \`factory-engine 2fa reset\`.`);
      return { ok: false, reason: "off" };
    }
    if (failures % LOCK_EVERY === 0) {
      const ms = Math.min(MAX_LOCK_MS, FIRST_LOCK_MS * 2 ** (failures / LOCK_EVERY - 1));
      next.locked_until = iso(now + ms);
      this.write(next);
      this.onEvent("locked", `${failures} wrong codes in a row: codes are refused until ${next.locked_until}.`);
      return { ok: false, reason: "locked", until: next.locked_until, ...this.clockOff() };
    }
    this.write(next);
    return { ok: false, reason: "invalid", attempts_left: LOCK_EVERY - (failures % LOCK_EVERY), ...this.clockOff() };
  }

  /**
   * FR-2, after the GitHub sign-in as `ownerId` passed: a new secret, kept
   * in memory until its first right code. Returns the setup's id and the
   * otpauth URI, which leaves the engine only here.
   */
  beginSetup(ownerId: number, login: string): { setup: string; uri: string; secret: string; expires_at: string } {
    const secret = new Secret({ buffer: new Uint8Array(this.random(SECRET_BYTES)).buffer }).base32;
    const setup = this.random(16).toString("hex");
    const until = this.clock.now() + SETUP_MS;
    this.setups.set(setup, { secret, ownerId, until });
    const label = login.replace(/[^A-Za-z0-9-]/g, "") || "owner";
    return { setup, uri: this.totp(secret, label).toString(), secret, expires_at: iso(until) };
  }

  /** FR-2: saves the setup only when `code` is right for its new secret; a wrong code leaves the setup open until it expires. */
  async confirmSetup(setup: unknown, code: unknown): Promise<"saved" | "wrong" | "unknown"> {
    const p = typeof setup === "string" ? this.setups.get(setup) : undefined;
    if (!p || p.until <= this.clock.now()) {
      if (typeof setup === "string") this.setups.delete(setup);
      return "unknown";
    }
    if (typeof code !== "string" || !CODE_RE.test(code)) return "wrong";
    const now = this.clock.now();
    const t = this.totp(p.secret);
    const delta = t.validate({ token: code, timestamp: now, window: 1 });
    if (delta === null) return "wrong";
    this.setups.delete(setup as string);
    await this.slot.write(p.secret);
    this.write({ schema: "owner-2fa/1.0", created_at: iso(now), owner_id: p.ownerId, last_step: t.counter({ timestamp: now }) + delta, failures: 0, locked_until: null, stopped: false });
    this.onEvent("setup", "Authenticator codes are on.");
    return "saved";
  }

  /** FR-10, after the GitHub sign-in passed: codes off, secret and state gone. */
  async reset(): Promise<void> {
    this.setups.clear();
    this.signIns.clear();
    await this.slot.remove();
    fs.rmSync(this.file, { force: true });
    this.onEvent("reset", "Authenticator codes are off; sign in with GitHub until you set them up again.");
  }
}
