import * as crypto from "node:crypto";
import { Clock } from "../clock";
import { MAX_APPROVAL_WAIT_S, RPC } from "../constants";
import { GitHubClient, startDeviceApproval } from "../github";
import { Logger } from "../log";
import { RpcError } from "../channel/framing";
import { OwnerCodes, type CodesStatus } from "./codes";

/** The owner setup and reset prove with GitHub (FR-2, FR-10): every project's pinned owner, who must be one account. */
export interface CodesOwner {
  githubId: number;
  oauthClientId: string;
  login: string;
}

type Action = "setup" | "reset";

interface Flow {
  action: Action;
  pid: number;
  owner: CodesOwner;
  state: "pending" | "approved" | "failed";
  result: Promise<boolean>;
  abort: AbortController;
  /** Setup's id in OwnerCodes once the sign-in passed. */
  setup?: string;
}

const OP_RE = /^[0-9a-f]{32}$/;
/** A flow nobody finishes is dropped with its device code, which lives 15 minutes at GitHub. */
const FLOW_MS = 20 * 60_000;

/**
 * Channel v1.17 `twofa.*` (F-031 H-0326): setting codes up and resetting
 * them, each behind a GitHub device sign-in as the pinned owner (SR-2). A
 * flow answers only the process that began it, and the otpauth URI is
 * returned once, to that process (SR-5).
 */
export class CodesControl {
  private readonly flows = new Map<string, Flow & { at: number }>();

  constructor(
    private readonly codes: OwnerCodes,
    private readonly github: GitHubClient,
    private readonly clock: Clock,
    private readonly log: Logger,
    /** Null when the projects' pinned owners differ, so no one account can set codes up. */
    private readonly owner: () => CodesOwner | null,
  ) {}

  status(): CodesStatus {
    return this.codes.status();
  }

  private flow(op: unknown, pid: number | undefined): Flow {
    const now = this.clock.now();
    for (const [k, f] of this.flows) {
      if (now - f.at >= FLOW_MS) {
        f.abort.abort();
        this.flows.delete(k);
      }
    }
    const f = typeof op === "string" && OP_RE.test(op) ? this.flows.get(op) : undefined;
    if (!f || f.pid !== pid) throw new RpcError(RPC.session, "Unknown or expired setup.");
    return f;
  }

  async begin(action: unknown, pid: number | undefined): Promise<{ op: string; approval: { method: "github"; user_code: string; verification_uri: string; expires_at: string } }> {
    if (action !== "setup" && action !== "reset") throw new RpcError(RPC.invalidParams, "action must be setup or reset.");
    if (pid === undefined) throw new RpcError(RPC.invalidRequest, "The engine couldn't tell which process is asking.");
    const owner = this.owner();
    if (!owner) throw new RpcError(RPC.invalidParams, "The projects this engine runs don't all pin the same owner, so codes can't be set up for one account.");
    const abort = new AbortController();
    const op = crypto.randomBytes(16).toString("hex");
    let pending;
    try {
      pending = await startDeviceApproval({
        github: this.github, clientId: owner.oauthClientId, ownerId: owner.githubId,
        clock: this.clock, signal: abort.signal, log: this.log, approvalId: `2fa-${action}`,
      });
    } catch {
      throw new RpcError(RPC.approvalFailed, "GitHub sign-in couldn't start, so nothing was changed.");
    }
    const f: Flow & { at: number } = {
      action, pid, owner, state: "pending", abort, at: this.clock.now(),
      result: pending.result.then((r) => {
        f.state = r.approved ? "approved" : "failed";
        return r.approved;
      }),
    };
    this.flows.set(op, f);
    return { op, approval: { method: "github", user_code: pending.userCode, verification_uri: pending.verificationUri, expires_at: pending.expiresAt } };
  }

  /**
   * Waits for the GitHub sign-in. Setup then returns the new secret's URI
   * and text, once; reset turns codes off.
   */
  async await(op: unknown, waitS: number, pid: number | undefined): Promise<Record<string, unknown>> {
    const f = this.flow(op, pid);
    if (f.state === "pending") {
      const timer = new AbortController();
      await Promise.race([f.result, this.clock.sleep(Math.min(Math.max(0, waitS), MAX_APPROVAL_WAIT_S) * 1000, timer.signal)]);
      timer.abort();
    }
    if (f.state === "pending") throw new RpcError(RPC.approvalPending, "Waiting for your GitHub sign-in.");
    if (f.state === "failed") {
      this.flows.delete(op as string);
      throw new RpcError(RPC.approvalFailed, "The GitHub sign-in didn't pass, so nothing was changed.");
    }
    if (f.action === "reset") {
      this.flows.delete(op as string);
      await this.codes.reset();
      return { reset: true };
    }
    if (f.setup) throw new RpcError(RPC.invalidParams, "The new secret was already shown; enter its code to finish.");
    const s = this.codes.beginSetup(f.owner.githubId, f.owner.login);
    f.setup = s.setup;
    return { uri: s.uri, secret: s.secret, expires_at: s.expires_at };
  }

  async confirm(op: unknown, code: unknown, pid: number | undefined): Promise<{ on: true }> {
    const f = this.flow(op, pid);
    if (f.action !== "setup" || !f.setup) throw new RpcError(RPC.invalidParams, "There is no new secret waiting for its code.");
    const r = await this.codes.confirmSetup(f.setup, code);
    if (r === "wrong") throw new RpcError(RPC.codeInvalid, "That code didn't work. Check the app shows Software Factory and try the next code.");
    this.flows.delete(op as string);
    if (r === "unknown") throw new RpcError(RPC.session, "The setup expired after 10 minutes; nothing was saved. Start it again.");
    return { on: true };
  }
}
