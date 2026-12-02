import * as fs from "node:fs";
import * as path from "node:path";
import { type EndpointLookup, EndpointAddressError, type PinnedEndpoint, resolveEndpoint } from "../config/endpoint-address";
import type { RungRef } from "../config/endpoint-roles";
import type { Endpoint } from "../config/endpoints";
import { type LitellmImage, NoLitellmPinError } from "../docker/litellm-image";
import type { ContainerLimits } from "../docker/plan";
import { type Clock } from "../clock";
import { ensureOwnerDir, writeFileAtomic } from "../fsutil";
import { type EvalScope, type EvalStore, type LiveKeySource, liveEvalKey } from "../evaluation/record";
import type { Logger } from "../log";
import { type CredentialStore, SecretError, endpointKeyName } from "../secrets";
import type { EndpointProbe, ModelIdentity } from "./endpoint-check";
import type { RouteSettings } from "./litellm";
import { type BandRow, type Billing, DEFAULT_SLOT_WAIT_MS, EndpointSlots, type Lease, PlanCounter, type PlanCounterState, type RateSample, RateTracker, costFor, ratesOf } from "./endpoint-usage";
import type { RouterConfig } from "./sandbox";

const MiB = 1024 * 1024;
/** The router is a Python service holding a model-format translator; this is the A-1 spike's size. A `limits.yaml` entry for it is an open decision. */
export const ROUTER_LIMITS: ContainerLimits = { cpus: 1, memoryBytes: 2048 * MiB, pids: 256, tmpBytes: 256 * MiB };

/** One endpoint as the engine status shows it: the name and a plain reason, never an address or a key (SR-2). */
export interface EndpointStatus {
  name: string;
  model: string;
  available: boolean;
  reason?: string;
  /** Plain words when the endpoint's model changed since the last check (SR-11); never an address. */
  notice?: string;
}

/** One endpoint's measured rates by prompt-size band, for the run review (FR-12). */
export interface EndpointRateReport {
  endpoint: string;
  model: string;
  bands: BandRow[];
}

/**
 * Estimated tokens of a text: 4 characters each. The engine has no tokenizer
 * for an arbitrary model, and the fallback record only needs the order of
 * magnitude.
 *
 * @example
 * estimateTokens("a".repeat(400)); // 100
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Agent report v1.4 `fallback`: a role meant for an endpoint that ran on Claude, and why (FR-7). */
export interface FallbackRecord {
  endpoint: string;
  reason: string;
  waited_s: number;
  prompt_tokens: number;
}

/** What a finished endpoint session cost, by the endpoint's billing mode (FR-13). */
export interface EndpointCost {
  /** Dollars to put in the report; 0 unless `per_token`. */
  costUsd: number;
  /** 0 to 1; non-zero only for `subscription`. */
  planShare: number;
  /** True when `costUsd` counts against the project budget. */
  chargesBudget: boolean;
}

/** A granted use of an endpoint: the slot is held until `finish` or `abandon`. */
export interface EndpointRoute {
  endpoint: Endpoint;
  /** The model name the agent's SDK is given: the endpoint's name. The gateway sends the granted endpoint's model whatever this says. */
  sdkModel: string;
  /** The Agent report `model`, `<endpoint>/<model>` (FR-8). */
  reportModel: string;
  /** For `GroupConfig.router`: only this endpoint, pinned for this use. */
  router: RouterConfig;
  /** For the agent's grant (`startAgent`'s `upstream`). */
  upstream: string;
  waitedS: number;
  /**
   * Says the session was stopped and returns the record for the run review
   * (FR-7): "deadline" when the gateway cut a request at its FR-12 deadline,
   * "wall_cap" when the session reached the gate's own wall-time cap. A
   * session so ended adds no rate sample, since its time says only that it was
   * cut off.
   */
  stopped(reason: "deadline" | "wall_cap"): FallbackRecord;
  /** Frees the slot and counts the use against the plan (`subscription`); safe to call twice, and only the first counts. */
  finish(u: { inputTokens: number; outputTokens: number; requests: number }): EndpointCost;
  /** Frees the slot without counting any use (the session never ran). */
  abandon(): void;
}

/** What `route` needs to know about the use. */
export interface RouteRequest {
  rung: RungRef;
  role: string;
  /** The project's `settings.endpoints` (SR-8). */
  allowed: readonly string[];
  /** Estimated size of the first turn (see `estimateTokens`), for the fallback record. */
  promptTokens: number;
  /** The model profile's sampling and token cap, set on the route's model (F-017 H-0212). */
  settings?: RouteSettings;
  /** F-029 FR-4: the route is for the role's own evaluation (Part 2 in its sandbox), so no passing record is needed. */
  forEvaluation?: true;
}

const DEFAULT_PROBE_TIMEOUT_MS = 150_000;
/** F-013 FR-6a: how often an unavailable endpoint is checked again while the engine runs. */
export const RECHECK_EVERY_MS = 5 * 60_000;

export interface EndpointServiceOptions {
  /** The parsed endpoints file, or why it couldn't be used (then no endpoint is available, AC-2). */
  config: { endpoints: Endpoint[] } | { problem: string };
  credentials: CredentialStore;
  lookup: EndpointLookup;
  /** Waits between tries of a failed name lookup; defaults to `LOOKUP_RETRY_DELAYS_MS`. */
  lookupRetryDelaysMs?: readonly number[];
  probe: EndpointProbe;
  clock: Clock;
  log: Logger;
  /** Where the subscription counters are kept across restarts: an engine-owned file. */
  planFile: string;
  /** An engine-owned folder for the routers' config files. */
  workDir: string;
  /** The pinned LiteLLM image; absent when the engine has no Docker (then no route can start). */
  image?: () => Promise<LitellmImage>;
  /** An engine-owned file where each endpoint's model identity is kept across restarts (SR-11); without it a change is seen only within one engine run. */
  identityFile?: string;
  routerLimits?: ContainerLimits;
  /** Defaults to 10 minutes (FR-7). */
  slotWaitMs?: number;
  /**
   * The most time, in milliseconds, one endpoint's start-time check may take
   * (address, key and probe together) before it is marked "unavailable: probe
   * timed out" and the engine goes on. Defaults to 150 seconds, the real probe's
   * own limits (20 s for the model list, 120 s for the tool call) plus a margin.
   */
  probeTimeoutMs?: number;
  /** Called with the endpoint's name when its model changed (SR-11), so whoever keeps the advisory match-rate history can reset it. */
  onModelChanged?: (endpoint: string) => void;
  /**
   * The evaluation gate (F-017 FR-1): an endpoint rung used for a role whose
   * `scopeOf` isn't "none" is unavailable without a passing, approved record
   * for the live key. Absent, no rung is gated (the engine wires it in later).
   */
  evaluation?: { store: EvalStore; scopeOf(role: string): EvalScope; live: LiveKeySource };
}

function sameIdentity(a: ModelIdentity, b: ModelIdentity): boolean {
  const key = (x: ModelIdentity) => JSON.stringify(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)));
  return key(a) === key(b);
}

export function billingOf(e: Endpoint): Billing {
  if (e.billing === "per_token") return { mode: "per_token", prices: e.prices };
  if (e.billing === "subscription") return { mode: "subscription", plan: e.plan };
  return { mode: "local" };
}

/** Replaces the host name an address error quotes, so a reason can go in a log or a report (SR-2). */
function withoutHost(message: string, endpoint: Endpoint): string {
  let host = "";
  try {
    host = new URL(endpoint.base_url).hostname;
  } catch {
    // The file was validated, so this does not happen; the message is then used as is.
  }
  return host ? message.split(host).join("<host>") : message;
}

/**
 * The engine's model endpoints (F-013): the start-time check of each (FR-6),
 * and the per-use decision that pins its address (FR-4), holds a slot (FR-7),
 * stops at the plan's limits (FR-13) and builds the router the session group
 * starts. It holds no key longer than one call, and nothing it returns or logs
 * holds an address (SR-2).
 *
 * @example
 * const svc = await EndpointService.start({ config, credentials, lookup, probe, clock, log, planFile, workDir, image });
 * svc.statuses(); // [{ name: "lan", model: "qwen3", available: true }]
 * const r = await svc.route({ rung: { endpoint: "lan", model: "qwen3" }, role: "log-reader", allowed: ["lan"], promptTokens: 4000 });
 * if ("router" in r) r.finish({ inputTokens: 1, outputTokens: 1, requests: 1 }); // after a session on r.router, granted r.upstream, with model r.sdkModel
 */
export class EndpointService {
  private readonly status = new Map<string, EndpointStatus>();
  /** Why every endpoint is unavailable for the router image, found at start; such endpoints aren't re-checked. */
  private imageProblem: string | null = null;
  private readonly endpoints: Endpoint[];
  private readonly slots: EndpointSlots;
  private plans: PlanCounter;
  private readonly problem: string | null;
  private readonly rates = new RateTracker();
  private readonly changed = new Map<string, string>();
  private identities: Record<string, { model: string; identity: ModelIdentity }> = {};

  private constructor(private readonly o: EndpointServiceOptions) {
    this.problem = "problem" in o.config ? o.config.problem : null;
    this.endpoints = "endpoints" in o.config ? o.config.endpoints : [];
    this.slots = new EndpointSlots(Object.fromEntries(this.endpoints.map((e) => [e.name, e.max_sessions])), o.clock);
    this.plans = new PlanCounter(o.clock);
    this.loadPlans();
    this.loadIdentities();
  }

  /** Checks every configured endpoint once (FR-6) and returns the service. Never throws for an endpoint's fault. */
  static async start(o: EndpointServiceOptions): Promise<EndpointService> {
    const s = new EndpointService(o);
    if (s.problem) o.log.warn(`No model endpoint is available: ${s.problem}`);
    // AC-16: the pinned image is checked now, not at first use, so a wrong one shows in the status from the start.
    const imageProblem = s.endpoints.length > 0 && o.image ? await s.checkImage(o.image) : null;
    // Concurrent, each under its own hard limit, so one slow or hostile endpoint can't hold the engine's start (Code Review L5).
    await Promise.all(s.endpoints.map(async (e) => {
      const reason = imageProblem ?? (await s.checkWithin(e, o.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS));
      s.status.set(e.name, { name: e.name, model: e.model, available: reason === null, ...(reason ? { reason } : {}) });
      if (reason) o.log.warn(`Model endpoint ${e.name} is unavailable: ${reason}.`);
      else o.log.info(`Model endpoint ${e.name} is available.`);
    }));
    s.imageProblem = imageProblem;
    return s;
  }

  /**
   * F-013 FR-6a: checks each endpoint that is unavailable again every
   * `everyMs` while the engine runs, until `signal` aborts. A name that didn't
   * resolve at start (a `.local` name on a slow multicast answer) or a server
   * that was down comes back without a restart. An endpoint that passes is
   * marked available and logged once; one that still fails is logged again only
   * when its reason changes. Endpoints that failed for the router image, or
   * because the endpoints file was refused, aren't re-checked: neither changes
   * while the engine runs. It returns once every endpoint is available, or at
   * once when none was unavailable.
   *
   * @param signal Ends the loop; it resolves rather than throws.
   * @param everyMs Wait between rounds, in milliseconds.
   * @example
   * pollers.push(endpointSvc.recheckUnavailable(polling.signal)); // re-checks every 5 minutes
   */
  async recheckUnavailable(signal: AbortSignal, everyMs: number = RECHECK_EVERY_MS): Promise<void> {
    if (this.problem || this.imageProblem) return;
    // Only the start check marks an endpoint unavailable, so once none is the loop has nothing left to do.
    while (!signal.aborted && this.statuses().some((x) => !x.available)) {
      await this.o.clock.sleep(everyMs, signal);
      if (signal.aborted) return;
      await this.recheckRound();
    }
  }

  /** One round of {@link recheckUnavailable}: each unavailable endpoint checked once, concurrently. */
  async recheckRound(): Promise<void> {
    const down = this.endpoints.filter((e) => this.status.get(e.name)?.available === false);
    await Promise.all(down.map(async (e) => {
      const reason = await this.checkWithin(e, this.o.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
      const was = this.status.get(e.name)!;
      this.status.set(e.name, { name: e.name, model: e.model, available: reason === null, ...(reason ? { reason } : {}) });
      if (reason === null) this.o.log.info(`Model endpoint ${e.name} is available now (checked again).`);
      else if (reason !== was.reason) this.o.log.warn(`Model endpoint ${e.name} is still unavailable: ${reason}.`);
    }));
  }

  /** Null when the router image is usable, else the plain reason every endpoint rung is unavailable ("no approved LiteLLM release pinned yet (SR-17)" while none is pinned). */
  private async checkImage(image: () => Promise<LitellmImage>): Promise<string | null> {
    try {
      await image();
      return null;
    } catch (err) {
      if (err instanceof NoLitellmPinError) return err.message;
      return `the model router can't be used (${(err as Error).message.slice(0, 200)})`;
    }
  }

  /** Every configured endpoint with whether this PC can use it. Empty when the file was refused; see `fileProblem()`. */
  statuses(): EndpointStatus[] {
    return this.endpoints.map((e) => ({ ...this.status.get(e.name)!, ...(this.changed.has(e.name) ? { notice: this.changed.get(e.name)! } : {}) }));
  }

  /** The model the endpoint serves and the identity its last passing check reported (undefined before one); for the evaluation's key (F-017 SR-9). Null for an unknown endpoint. */
  modelOf(endpoint: string): { model: string; identity: ModelIdentity | undefined } | null {
    const e = this.endpoints.find((x) => x.name === endpoint);
    return e ? { model: e.model, identity: this.identities[e.name]?.identity } : null;
  }

  /** F-029: the endpoint's wall-time multiple, 1 for an unknown endpoint. */
  wallFactor(endpoint: string): number {
    return this.endpoints.find((x) => x.name === endpoint)?.wall_time_factor ?? 1;
  }

  /** How the endpoint bills (FR-13), or null for an unknown endpoint. */
  billing(endpoint: string): Billing | null {
    const e = this.endpoints.find((x) => x.name === endpoint);
    return e ? billingOf(e) : null;
  }

  /** Why the endpoints file as a whole was refused, or null. */
  fileProblem(): string | null {
    return this.problem;
  }

  /**
   * Null when `r` can be used on this PC, else a plain reason; the planner's `unavailable` callback.
   * With `role`, the evaluation gate applies too (FR-1, AC-1, AC-2): "model not evaluated"
   * unless a passing record matches the live key. Without it only `route`'s own check (which has the role) gates.
   */
  unavailable(r: RungRef, role?: string): string | null {
    if (this.problem) return `the endpoints file was refused: ${this.problem}`;
    const e = this.endpoints.find((x) => x.name === r.endpoint);
    if (!e) return "this PC has no endpoint of that name";
    if (e.model !== r.model) return "the endpoint serves a different model than the rung names";
    const st = this.status.get(e.name)!;
    if (!st.available) return `unavailable: ${st.reason}`;
    return role !== undefined && !this.evaluated(e, role) ? "model not evaluated" : null;
  }

  /**
   * F-029 FR-2: when the owner approved the role's passing record for the
   * rung's model: a calibration older than that was of another setup. Empty
   * when the role needs no record here; null when it can't use the rung now.
   */
  approvedAt(r: RungRef, role: string): string | null {
    if (this.unavailable(r, role)) return null;
    const ev = this.o.evaluation;
    if (!ev || ev.scopeOf(role) === "none") return "";
    const e = this.endpoints.find((x) => x.name === r.endpoint)!;
    const { hash } = liveEvalKey(ev.live, role, e.model, this.identities[e.name]?.identity);
    return ev.store.findPassing(role, e.model, hash, ev.scopeOf(role))?.approved?.at ?? null;
  }

  /** True when the role needs no evaluation here, or a record passes for the key computed now from live values (SR-9). */
  private evaluated(e: Endpoint, role: string): boolean {
    const ev = this.o.evaluation;
    if (!ev || ev.scopeOf(role) === "none") return true;
    const { hash } = liveEvalKey(ev.live, role, e.model, this.identities[e.name]?.identity);
    return ev.store.findPassing(role, e.model, hash, ev.scopeOf(role)) !== null;
  }

  /**
   * Takes a slot on the endpoint for one session, or says why the role runs on
   * Claude instead (FR-7, FR-13; AC-7, AC-9, AC-14). The address is resolved
   * and pinned again here, because a name can move between sessions.
   */
  async route(req: RouteRequest): Promise<EndpointRoute | { fallback: FallbackRecord }> {
    const began = this.o.clock.now();
    const fallback = (reason: string): { fallback: FallbackRecord } => {
      const f = { endpoint: req.rung.endpoint, reason, waited_s: Math.round((this.o.clock.now() - began) / 1000), prompt_tokens: req.promptTokens };
      this.o.log.info(`${req.role} runs on Claude instead of endpoint ${f.endpoint}: ${reason}.`);
      return { fallback: f };
    };
    if (!req.allowed.includes(req.rung.endpoint)) return fallback("the project's manifest doesn't list this endpoint (settings.endpoints)");
    const why = this.unavailable(req.rung, req.forEvaluation ? undefined : req.role);
    if (why) return fallback(why);
    const e = this.endpoints.find((x) => x.name === req.rung.endpoint)!;
    if (!this.o.image) return fallback("the engine has no Docker to run the model router");
    let pin: PinnedEndpoint;
    let keys: Map<string, string>;
    try {
      pin = await resolveEndpoint({ name: e.name, baseUrl: e.base_url, hasKey: e.api_key_ref !== undefined, billing: e.billing, allowLoopback: e.allow_loopback, ...(e.ip ? { ip: e.ip } : {}) }, this.o.lookup, this.o.lookupRetryDelaysMs);
      keys = await this.keysOf(e);
    } catch (err) {
      return fallback(err instanceof EndpointAddressError ? withoutHost(err.message, e) : err instanceof SecretError ? "its API key couldn't be read from the credential store" : "its address couldn't be checked");
    }
    // A slow model holds its slots longer, so its sessions wait longer for one (F-029).
    const waitMs = (this.o.slotWaitMs ?? DEFAULT_SLOT_WAIT_MS) * (e.wall_time_factor ?? 1);
    const lease = await this.slots.acquire(e.name, waitMs);
    if (lease === "timeout") return fallback(`no session slot was free within ${Math.round(waitMs / 60_000)} minutes`);
    if (e.billing === "subscription" && this.plans.wouldExceed(e.name, e.plan)) {
      lease.release();
      return fallback("the plan limit was reached");
    }
    let image: LitellmImage;
    try {
      image = await this.o.image();
    } catch (err) {
      lease.release();
      if (err instanceof NoLitellmPinError) return fallback(err.message);
      return fallback(`the model router can't be used (${(err as Error).message.slice(0, 200)})`);
    }
    return this.granted(e, req, image, pin, keys, lease, Math.round((this.o.clock.now() - began) / 1000));
  }

  private granted(e: Endpoint, req: RouteRequest, image: LitellmImage, pin: PinnedEndpoint, keys: Map<string, string>, lease: Lease, waitedS: number): EndpointRoute {
    let done = false;
    let timedOut = false;
    const grantedAt = this.o.clock.now();
    // Each request is held to its own deadline by the gateway (FR-12); no rate yet means no deadline.
    const { promptRate, genRate } = this.rates.rates(e.name, e.model);
    return {
      endpoint: e, sdkModel: e.name, reportModel: `${e.name}/${e.model}`, upstream: e.name, waitedS,
      stopped: (reason) => {
        timedOut = true;
        this.o.log.info(`${req.role} runs on Claude instead of endpoint ${e.name}: ${reason}.`);
        return { endpoint: e.name, reason, waited_s: waitedS, prompt_tokens: req.promptTokens };
      },
      router: { image, limits: this.o.routerLimits ?? ROUTER_LIMITS, endpoints: [e], pins: [pin], keys, workDir: this.o.workDir, ...(req.settings ? { settings: req.settings } : {}),...(promptRate !== null && genRate !== null ? { deadline: { promptTps: promptRate, genTps: genRate, marginS: e.deadline.margin_s } } : {}) },
      finish: (u) => {
        const cost = costFor(billingOf(e), { inputTokens: u.inputTokens, outputTokens: u.outputTokens, requests: u.requests });
        if (!done) {
          done = true;
          if (e.billing === "subscription") this.countUse(e.name, u);
          // The whole session's tokens over its whole wall time: tool runs in between make the rates look slower, which only lengthens later deadlines.
          if (!timedOut) this.rates.record(e.name, e.model, { promptTokens: u.inputTokens, generatedTokens: u.outputTokens, wallMs: this.o.clock.now() - grantedAt });
          lease.release();
        }
        return { costUsd: cost.usd, planShare: cost.planShare, chargesBudget: cost.chargesBudget };
      },
      abandon: () => {
        if (done) return;
        done = true;
        lease.release();
      },
    };
  }

  /** One check of an endpoint at engine start: null when usable, else the plain reason (AC-3, AC-6). */
  /** {@link check}, or "probe timed out" if it isn't done after `limitMs`; a late answer is ignored. */
  private async checkWithin(e: Endpoint, limitMs: number): Promise<string | null> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve("probe timed out"), limitMs);
    });
    try {
      return await Promise.race([this.check(e), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private async check(e: Endpoint): Promise<string | null> {
    if (this.problem) return `the endpoints file was refused: ${this.problem}`;
    try {
      const pin = await resolveEndpoint({ name: e.name, baseUrl: e.base_url, hasKey: e.api_key_ref !== undefined, billing: e.billing, allowLoopback: e.allow_loopback, ...(e.ip ? { ip: e.ip } : {}) }, this.o.lookup, this.o.lookupRetryDelaysMs);
      const keys = await this.keysOf(e);
      const r = await this.o.probe(e, pin, e.api_key_ref !== undefined ? keys.get(e.api_key_ref)! : null);
      if (!r.ok) return r.reason;
      this.learn(e, r);
      return null;
    } catch (err) {
      if (err instanceof EndpointAddressError) return withoutHost(err.message, e);
      if (err instanceof SecretError) return "its API key couldn't be read from the credential store";
      return "it couldn't be checked";
    }
  }

  /** Takes what a passing check showed: the model's identity (SR-11), then the seed rates (FR-12). */
  private learn(e: Endpoint, r: { identity?: ModelIdentity; timing?: RateSample }): void {
    if (r.identity) this.noteIdentity(e, r.identity);
    if (!r.timing) return;
    const { promptRate, genRate } = ratesOf(r.timing);
    if (promptRate !== null || genRate !== null) this.rates.seed(e.name, e.model, { promptRate, genRate });
  }

  private noteIdentity(e: Endpoint, identity: ModelIdentity): void {
    const before = this.identities[e.name];
    if (before && before.model === e.model && sameIdentity(before.identity, identity)) return;
    this.identities[e.name] = { model: e.model, identity };
    this.saveIdentities();
    // The first sight of an endpoint isn't a change: nothing was measured about another model.
    if (!before) return;
    this.rates.reset(e.name, e.model);
    this.o.onModelChanged?.(e.name);
    const notice = "its model changed since the last check; its measured speeds and advisory match rate start again";
    this.changed.set(e.name, notice);
    this.o.log.warn(`Model endpoint ${e.name}: ${notice}.`);
  }

  private loadIdentities(): void {
    if (!this.o.identityFile) return;
    try {
      this.identities = JSON.parse(fs.readFileSync(this.o.identityFile, "utf8")) as typeof this.identities;
    } catch {
      this.identities = {};
    }
  }

  private saveIdentities(): void {
    if (!this.o.identityFile) return;
    try {
      ensureOwnerDir(path.dirname(this.o.identityFile));
      writeFileAtomic(this.o.identityFile, JSON.stringify(this.identities));
    } catch {
      this.o.log.warn("The endpoint model identities couldn't be saved; a model change is seen only within this engine run.");
    }
  }

  /** The measured rates of every endpoint by prompt-size band, for the run review (FR-12); only endpoints with samples. */
  bandReports(): EndpointRateReport[] {
    return this.endpoints
      .map((e) => ({ endpoint: e.name, model: e.model, bands: this.rates.bandReport(e.name, e.model) }))
      .filter((r) => r.bands.some((b) => b.count > 0));
  }

  private async keysOf(e: Endpoint): Promise<Map<string, string>> {
    const keys = new Map<string, string>();
    if (e.api_key_ref === undefined) return keys;
    const key = await this.o.credentials.get(endpointKeyName(e.api_key_ref));
    if (key === null) throw new SecretError("no key");
    keys.set(e.api_key_ref, key);
    return keys;
  }

  private countUse(endpoint: string, u: { inputTokens: number; outputTokens: number; requests: number }): void {
    // One event per request, the tokens on the first: PlanCounter counts requests as events.
    for (let i = 0; i < Math.max(1, u.requests); i++) this.plans.record(endpoint, i === 0 ? u : { inputTokens: 0, outputTokens: 0 });
    try {
      ensureOwnerDir(path.dirname(this.o.planFile));
      writeFileAtomic(this.o.planFile, JSON.stringify(this.plans.toJSON()));
    } catch {
      this.o.log.warn("The subscription usage counters couldn't be saved; they restart from this run's use after a restart.");
    }
  }

  private loadPlans(): void {
    let raw: string;
    try {
      raw = fs.readFileSync(this.o.planFile, "utf8");
    } catch {
      return;
    }
    try {
      const state = JSON.parse(raw) as PlanCounterState;
      this.plans = PlanCounter.fromJSON(state, this.o.clock);
    } catch {
      this.o.log.warn("The subscription usage counters were unreadable and start again from zero.");
    }
  }

  /** The subscription counters, for tests and for the run review. */
  planUsed(endpoint: string, kind: "requests" | "input_tokens" | "output_tokens", window: "5h" | "day" | "week" | "month"): number {
    return this.plans.used(endpoint, kind, window);
  }
}
