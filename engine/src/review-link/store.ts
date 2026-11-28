import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { z } from "zod";
import { Clock, iso } from "../clock";
import { ensureOwnerDir, writeFileAtomic } from "../fsutil";
import { reviewLink, reviewLinks } from "../schemas/review-links";

/**
 * F-028: the spec review links, one per feature sign-off (FR-6), in
 * `<engine home>/private/review-links.json` (H-0302). The file holds each
 * token's SHA-256, never the token (SR-2). A token is HMAC-SHA256 of a
 * random per-link nonce under a key kept beside the file, so the console
 * can show a live link again (FR-10) without the file holding it.
 */

export type Link = z.infer<typeof reviewLink>;
type Doc = z.infer<typeof reviewLinks>;

/** OQ-2: a link lives at most 14 days. */
export const LINK_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_FILE_BYTES = 1024 * 1024;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export class ReviewLinks {
  private readonly file: string;
  private readonly keyFile: string;
  private key: Buffer | null = null;

  constructor(home: string, private readonly clock: Clock, private readonly random: (n: number) => Buffer = crypto.randomBytes) {
    const dir = path.join(home, "private");
    ensureOwnerDir(home);
    ensureOwnerDir(dir);
    this.file = path.join(dir, "review-links.json");
    this.keyFile = path.join(dir, "review-link.key");
  }

  private hmacKey(): Buffer {
    if (this.key) return this.key;
    try {
      const k = fs.readFileSync(this.keyFile);
      if (k.length === 32) return (this.key = k);
    } catch {
      // No key yet: made below.
    }
    // A new key makes every older link's token different, so old links stop working; the file is reset with it.
    const k = this.random(32);
    writeFileAtomic(this.keyFile, k);
    this.save({ schema: "review-links/1.0", links: [] });
    return (this.key = k);
  }

  private load(): Doc {
    try {
      // Checked and read through one descriptor, so the file can't be swapped between the check and the read.
      const fd = fs.openSync(this.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      let text: string;
      try {
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size > MAX_FILE_BYTES) return { schema: "review-links/1.0", links: [] };
        text = fs.readFileSync(fd, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      const r = reviewLinks.safeParse(JSON.parse(text));
      // A file that fails its schema holds no live link: every link reads as unknown (fails closed).
      return r.success ? r.data : { schema: "review-links/1.0", links: [] };
    } catch {
      return { schema: "review-links/1.0", links: [] };
    }
  }

  private save(d: Doc): void {
    writeFileAtomic(this.file, JSON.stringify(reviewLinks.parse(d), null, 2));
  }

  private update<T>(fn: (d: Doc) => T): T {
    this.hmacKey();
    const d = this.load();
    const out = fn(d);
    this.save(d);
    return out;
  }

  /** The token of a link, computed again from its nonce. */
  tokenOf(l: Link): string {
    return crypto.createHmac("sha256", this.hmacKey()).update(l.nonce).digest("base64url");
  }

  private isOpen(l: Link, now: number): boolean {
    return (l.state === "live" || l.state === "updating") && Date.parse(l.expires_at) > now;
  }

  /** The feature's open link, if any. */
  current(project: string, feature: string): Link | null {
    const now = this.clock.now();
    return this.load().links.find((l) => l.project === project && l.feature === feature && this.isOpen(l, now)) ?? null;
  }

  list(project: string): Link[] {
    const now = this.clock.now();
    return this.load().links.filter((l) => l.project === project && this.isOpen(l, now));
  }

  /**
   * FR-1, FR-6: the feature's open link, or a new one. The new one starts
   * `updating` with no item; `attach` binds it to the sign-off item.
   */
  ensure(project: string, feature: string): Link {
    return this.update((d) => {
      const now = this.clock.now();
      const open = d.links.find((l) => l.project === project && l.feature === feature && this.isOpen(l, now));
      if (open) return open;
      const nonce = this.random(16).toString("base64url");
      const l: Link = {
        nonce, token_sha256: "", project, feature, created_at: iso(now), expires_at: iso(now + LINK_MS), state: "updating",
        item: null, version: null, commit: null, spec_path: null, seen: null, outcome: null, closed_at: null,
      };
      l.token_sha256 = sha256(this.tokenOf(l));
      d.links.push(l);
      return l;
    });
  }

  /** FR-6: the link now shows this sign-off item; the version shown before becomes the "Changed since" base. */
  attach(project: string, feature: string, a: { item: string; version: number | null; commit: string; spec_path: string }): Link | null {
    return this.update((d) => {
      const now = this.clock.now();
      const l = d.links.find((x) => x.project === project && x.feature === feature && this.isOpen(x, now));
      if (!l) return null;
      if (l.commit && l.commit !== a.commit) l.seen = { version: l.version, commit: l.commit };
      Object.assign(l, { item: a.item, version: a.version, commit: a.commit, spec_path: a.spec_path, state: "live" as const });
      return l;
    });
  }

  /** After Request changes or Reject: the page waits for the next version (FR-6). */
  updating(project: string, feature: string): void {
    this.update((d) => {
      const now = this.clock.now();
      const l = d.links.find((x) => x.project === project && x.feature === feature && this.isOpen(x, now));
      if (l) Object.assign(l, { state: "updating" as const });
    });
  }

  /** FR-6, FR-8: Approve, a cancelled feature, or a revoke; the page then shows only `outcome`. */
  close(project: string, feature: string, outcome: string, revoked = false): boolean {
    return this.update((d) => {
      const now = this.clock.now();
      const l = d.links.find((x) => x.project === project && x.feature === feature && this.isOpen(x, now));
      if (!l) return false;
      Object.assign(l, { state: revoked ? "revoked" as const : "closed" as const, outcome, closed_at: iso(now) });
      return true;
    });
  }

  /**
   * FR-10, FR-11: a fresh token for the feature's open link, keeping what
   * it shows; the old one stops working at once. Null if it has none.
   */
  renew(project: string, feature: string, why: "revoked" | "expired"): Link | null {
    return this.update((d) => {
      const now = this.clock.now();
      // An expired link is renewed after its expiry has passed, so its state, not its date, says it is open.
      const old = d.links.find((x) => x.project === project && x.feature === feature && (x.state === "live" || x.state === "updating"));
      if (!old) return null;
      Object.assign(old, { state: why, closed_at: iso(now), outcome: why === "revoked" ? "This link was revoked in the console." : "This link expired." });
      const nonce = this.random(16).toString("base64url");
      const l: Link = { ...old, nonce, token_sha256: "", created_at: iso(now), expires_at: iso(now + LINK_MS), state: old.item && old.state !== "updating" ? "live" : "updating", outcome: null, closed_at: null };
      l.token_sha256 = sha256(this.tokenOf(l));
      d.links.push(l);
      // The file keeps closed links for 30 days, so a page opened late still says why.
      d.links = d.links.filter((x) => this.isOpen(x, now) || !x.closed_at || now - Date.parse(x.closed_at) < 30 * 24 * 60 * 60 * 1000);
      return l;
    });
  }

  /** FR-11: links that reached their expiry while open; the engine renews each one whose sign-off is still open. */
  due(): Link[] {
    const now = this.clock.now();
    return this.load().links.filter((l) => (l.state === "live" || l.state === "updating") && Date.parse(l.expires_at) <= now);
  }

  /** Marks a due link expired without a replacement (its sign-off is over). */
  expire(l: Link): void {
    this.update((d) => {
      const x = d.links.find((y) => y.nonce === l.nonce);
      if (x && (x.state === "live" || x.state === "updating")) Object.assign(x, { state: "expired" as const, outcome: "This link expired.", closed_at: iso(this.clock.now()) });
    });
  }

  /**
   * The link a token names, compared hash to hash in constant time (SR-2).
   * Closed links are returned too, so their page can say why; the caller
   * treats expired, revoked and unknown alike (FR-3).
   */
  byToken(token: string): Link | null {
    if (!TOKEN_RE.test(token)) return null;
    const want = Buffer.from(sha256(token), "hex");
    let found: Link | null = null;
    for (const l of this.load().links) {
      if (crypto.timingSafeEqual(Buffer.from(l.token_sha256, "hex"), want)) found = l;
    }
    return found;
  }
}
