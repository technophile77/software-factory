import * as crypto from "node:crypto";
import { Clock, iso } from "../clock";
import { MAX_APPROVAL_WAIT_S, RPC, SESSION_IDLE_MS, SESSION_MAX_MS, SESSION_RE } from "../constants";
import { GitHubClient, startDeviceApproval } from "../github";
import { Logger } from "../log";
import type { InterviewSignIn } from "../config/manifest";
import type { OwnerCodes } from "../owner-codes/codes";
import { RpcError } from "./framing";

type State = "pending" | "approved" | "failed" | "ended";

export interface Session {
  no: number;
  feature: string;
  startedAt: number;
  lastCall: number;
  state: State;
  approvedAt?: number;
  /** Absent when the session opened without sign-in (F-018 FR-13, FR-15). */
  approval?: Approval;
  abort: AbortController;
  result: Promise<boolean>;
  /** Settles `result` once; a later call does nothing. */
  settle: (approved: boolean) => void;
  /** F-031 FR-6: a session opened with a code answers only the process that sent the code. */
  pid?: number;
  /** How the owner signed in, for the record (FR-11). */
  method?: "totp" | "github";
  /** Deferred items already returned in this session. */
  shown: Set<string>;
  /** Whether the owner signed in to GitHub for this session; recorded with console answers (F-021 FR-13). */
  signedIn: boolean;
}

/** Channel v1.17 (H-0326): how the owner may sign in to a pending session. */
export type Approval =
  | { method: "github"; user_code: string; verification_uri: string; expires_at: string }
  | { method: "totp"; github: true };

export interface Owner {
  githubId: number;
  oauthClientId: string;
}

/** Console sessions' lock keys start with this; feature ids can't hold a colon. */
export const CONSOLE_PREFIX = "inbox:";

const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

/**
 * Interview sessions of one project (channel v1.1/v1.2, ADR 0014, SR-16).
 * The lock is the session token, not a connection. Tokens are kept only as
 * hashes, and nothing here writes them anywhere. A session takes replies
 * only after the project's pinned owner approves it on GitHub, as often as
 * the project's sign-in setting asks (F-018 FR-15): never, once per engine
 * start, every session, or once per so many hours. Sessions opened without
 * a sign-in are the risk recorded in F-018 SR-8. With the owner's codes set
 * up (F-031), a sign-in takes a code or GitHub, either one; a code-opened
 * session then answers only the process that sent the code (FR-6).
 */
export class SessionManager {
  private readonly byToken = new Map<string, Session>();
  private readonly locks = new Map<string, string>();
  private counter = 0;
  /** When the owner last signed in with GitHub during this engine run. */
  private lastSignIn: number | undefined;

  constructor(
    private readonly project: string,
    private readonly owner: Owner,
    private readonly github: GitHubClient,
    private readonly clock: Clock,
    private readonly log: Logger,
    private readonly onApproved: (feature: string, session: number, signIn: boolean, method?: "totp" | "github") => Promise<void> = async () => undefined,
    private readonly signIn: InterviewSignIn = { every: "session" },
    /** F-031: the owner's codes; absent for a held project, whose console always signs in with GitHub (FR-4). */
    private readonly codes?: OwnerCodes,
  ) {}

  /** Whether a new session from client `pid` needs the owner's sign-in under the project's setting. */
  private needsSignIn(pid?: number): boolean {
    // F-031 FR-6: a code covers later sessions of the process that sent it only.
    const byCode = pid === undefined ? undefined : this.codes?.signedInAt(pid);
    const last = Math.max(this.lastSignIn ?? -Infinity, byCode ?? -Infinity);
    if (last === -Infinity) return this.signIn.every !== "never";
    switch (this.signIn.every) {
      case "never":
        return false;
      case "engine_start":
        return false;
      case "hours":
        return this.clock.now() - last >= (this.signIn.hours ?? 0) * 3_600_000;
      default:
        return true;
    }
  }

  private live(s: Session): boolean {
    const now = this.clock.now();
    if (s.state === "failed" || s.state === "ended") return false;
    if (now - s.lastCall >= SESSION_IDLE_MS) return false;
    if (s.state === "approved" && s.approvedAt !== undefined && now - s.approvedAt >= SESSION_MAX_MS) return false;
    return true;
  }

  private end(tokenHash: string, s: Session, state: State): void {
    if (s.state === "pending" || s.state === "approved") s.state = state;
    s.abort.abort();
    s.settle(false);
    if (this.locks.get(s.feature) === tokenHash) this.locks.delete(s.feature);
  }

  async open(feature: string, takeover: boolean, pid?: number): Promise<{ session: string; started_at: string; approval?: Approval }> {
    const held = this.locks.get(feature);
    if (held) {
      const s = this.byToken.get(held)!;
      if (this.live(s) && !takeover) {
        throw new RpcError(RPC.busy, "Another session holds this feature.", { started_at: iso(s.startedAt) });
      }
      // A takeover is a new session and needs its own approval (ADR 0014).
      this.end(held, s, "ended");
    }
    const abort = new AbortController();
    const no = ++this.counter;
    if (!this.needsSignIn(pid)) return this.withoutSignIn(feature, no, abort);
    const token = crypto.randomBytes(16).toString("hex");
    const th = hash(token);
    const now = this.clock.now();
    let settle!: (approved: boolean) => void;
    const settled = new Promise<boolean>((r) => {
      settle = r;
    });
    const s: Session = {
      no, feature, startedAt: now, lastCall: now, state: "pending", abort, shown: new Set(), signedIn: true, settle,
      result: settled.then(async (ok) => {
        if (s.state !== "pending") return s.state === "approved";
        if (!ok) {
          this.end(th, s, "failed");
          return false;
        }
        // The approval is on the record before the session takes a reply.
        await this.onApproved(feature, no, true, s.method).catch(() => undefined);
        if (s.state !== "pending") return false;
        s.state = "approved";
        s.approvedAt = this.clock.now();
        if (s.method === "totp" && s.pid !== undefined) this.codes?.noteSignIn(s.pid, s.approvedAt);
        else this.lastSignIn = s.approvedAt;
        // A session approved after it went idle starts its idle clock at approval.
        s.lastCall = s.approvedAt;
        return true;
      }),
    };
    if (this.codes?.on()) {
      // F-031 FR-4: a code or GitHub, either one; GitHub's device flow starts only when the owner picks it.
      s.approval = { method: "totp", github: true };
    } else {
      s.approval = await this.startGitHub(s, feature);
    }
    this.byToken.set(th, s);
    this.locks.set(feature, th);
    return { session: token, started_at: iso(now), approval: s.approval };
  }

  /** ADR 0014's device sign-in for a pending session; its outcome settles the session. */
  private async startGitHub(s: Session, feature: string): Promise<Approval> {
    let pending;
    try {
      pending = await startDeviceApproval({
        github: this.github, clientId: this.owner.oauthClientId, ownerId: this.owner.githubId,
        clock: this.clock, signal: s.abort.signal, log: this.log, approvalId: `${this.project}#${s.no}`,
      });
    } catch {
      this.log.warn(`${this.project}: GitHub device sign-in couldn't start for ${feature}; no session opened.`);
      throw new RpcError(RPC.approvalFailed, "GitHub sign-in couldn't start, so no session was opened.");
    }
    void pending.result.then((r) => {
      if (s.state !== "pending") return;
      if (r.approved) {
        s.method = "github";
        s.settle(true);
      } else {
        this.log.warn(`${this.project}: session ${s.no} for ${feature} was not approved (${r.reason}).`);
        s.settle(false);
      }
    });
    return { method: "github", user_code: pending.userCode, verification_uri: pending.verificationUri, expires_at: pending.expiresAt };
  }

  /** F-031 FR-4: the owner chose GitHub on a session that offered a code; its device flow starts now. */
  async useGitHub(token: unknown): Promise<{ approval: Approval }> {
    const s = this.get(token);
    if (s.state !== "pending") throw new RpcError(RPC.invalidParams, "The session isn't waiting for a sign-in.");
    if (s.approval?.method === "github") return { approval: s.approval };
    s.approval = await this.startGitHub(s, s.feature);
    return { approval: s.approval };
  }

  /**
   * F-031 FR-6, FR-7: a code signs in a pending session, which from then on
   * answers only the process that sent it. Wrong codes count across every
   * path (SR-9).
   */
  async submitCode(token: unknown, code: unknown, pid: number | undefined): Promise<{ approved: true }> {
    const s = this.get(token);
    if (s.state === "approved") return { approved: true };
    if (s.state !== "pending") throw new RpcError(RPC.session, "Unknown or expired session.");
    if (!this.codes) throw new RpcError(RPC.codesOff, "This sign-in needs GitHub.");
    if (pid === undefined) throw new RpcError(RPC.invalidRequest, "The engine couldn't tell which process sent the code.");
    const r = await this.codes.check(code);
    if (!r.ok) {
      const clock = r.reason !== "off" && r.clock_off_s !== undefined ? { clock_off_s: r.clock_off_s } : {};
      if (r.reason === "invalid") throw new RpcError(RPC.codeInvalid, "That code didn't work.", { attempts_left: r.attempts_left, ...clock });
      if (r.reason === "locked") throw new RpcError(RPC.codeLocked, "Too many wrong codes; codes are refused for now.", { until: r.until, ...clock });
      throw new RpcError(RPC.codesOff, "Authenticator codes are off; sign in with GitHub.");
    }
    if (s.state !== "pending") throw new RpcError(RPC.session, "Unknown or expired session.");
    s.method = "totp";
    s.pid = pid;
    this.log.action({ agent: "engine", action: "code_sign_in", target: "owner", approval_id: `${this.project}#${s.no}`, outcome: "approved" });
    s.abort.abort();
    s.settle(true);
    await s.result;
    return { approved: true };
  }

  /** A session opened with no device sign-in, so `open` returns no `approval`. */
  private async withoutSignIn(feature: string, no: number, abort: AbortController): Promise<{ session: string; started_at: string }> {
    // On the record before the session takes a reply, as a device approval is.
    await this.onApproved(feature, no, false).catch(() => undefined);
    const token = crypto.randomBytes(16).toString("hex");
    const th = hash(token);
    const now = this.clock.now();
    const s: Session = {
      no, feature, startedAt: now, lastCall: now, state: "approved", approvedAt: now, abort, shown: new Set(), signedIn: false,
      result: Promise.resolve(true), settle: () => undefined,
    };
    this.byToken.set(th, s);
    this.locks.set(feature, th);
    this.log.info(`${this.project}: session ${no} for ${feature} opened without sign-in (setting: ${this.signIn.every}).`);
    return { session: token, started_at: iso(now) };
  }

  /**
   * F-021 FR-13: a console session for answering inbox items, under the same
   * sign-in setting as interviews. Its lock key can never be a feature id, and
   * each console gets its own, so two consoles don't take each other's place.
   */
  openConsole(pid?: number): Promise<{ session: string; started_at: string; approval?: Approval }> {
    return this.open(`${CONSOLE_PREFIX}${crypto.randomBytes(8).toString("hex")}`, false, pid);
  }

  /** The session for `token`, counted as a call. Errors follow channel v1.1/v1.2. */
  get(token: unknown, pid?: number): Session {
    if (typeof token !== "string" || !SESSION_RE.test(token)) throw new RpcError(RPC.session, "Unknown or expired session.");
    const th = hash(token);
    const s = this.byToken.get(th);
    if (!s) throw new RpcError(RPC.session, "Unknown or expired session.");
    // F-031 FR-6: another process holding the token reads it as unknown, so it learns nothing.
    if (s.pid !== undefined && s.pid !== pid) throw new RpcError(RPC.session, "Unknown or expired session.");
    if (s.state === "failed") throw new RpcError(RPC.approvalFailed, "The session's GitHub approval failed.");
    if (!this.live(s)) {
      this.end(th, s, "ended");
      throw new RpcError(RPC.session, "Unknown or expired session.");
    }
    s.lastCall = this.clock.now();
    return s;
  }

  approved(token: unknown, pid?: number): Session {
    const s = this.get(token, pid);
    if (s.state === "pending") throw new RpcError(RPC.approvalPending, "The session is waiting for the owner's GitHub approval.");
    return s;
  }

  async awaitApproval(token: unknown, waitS: number, pid?: number): Promise<{ approved: true }> {
    const s = this.get(token, pid);
    if (s.state === "approved") return { approved: true };
    const wait = Math.min(Math.max(0, waitS), MAX_APPROVAL_WAIT_S) * 1000;
    const timer = new AbortController();
    const ok = await Promise.race([s.result, this.clock.sleep(wait, timer.signal).then(() => null)]);
    timer.abort();
    if (ok === true) return { approved: true };
    // Refresh the state the waiting may have changed, then report it.
    if (s.state === "failed") throw new RpcError(RPC.approvalFailed, "The session's GitHub approval failed.");
    this.get(token, pid);
    throw new RpcError(RPC.approvalPending, "The session is waiting for the owner's GitHub approval.");
  }

  close(token: unknown, pid?: number): void {
    const s = this.get(token, pid);
    this.end(hash(token as string), s, "ended");
  }

  /** Ends every session (shutdown, project stopped). */
  closeAll(): void {
    for (const [th, s] of this.byToken) this.end(th, s, "ended");
  }
}
