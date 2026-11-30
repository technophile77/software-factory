import type { ChildProcess } from "node:child_process";
import type { ProjectMcpSession } from "./project-mcp";
import type { EntryKind } from "./live-transcript";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import * as readline from "node:readline";
import type { Endpoint } from "../config/endpoints";
import { ensureOwnerDir } from "../fsutil";
import { DockerCli, DockerError, dockerName } from "../docker/cli";
import type { LitellmImage } from "../docker/litellm-image";
import { ContainerLimits, ContainerSpec, MountSpec, inspectMismatches, internalNetworkArgs, networkMismatches, networkSubnets, outsideNetworkArgs, runArgs } from "../docker/plan";
import type { Logger } from "../log";
import type { RolePolicy } from "../policy/role-policy";
import type { FromProxy, ProxyStart, ToProxy } from "../proxy/main";
import { PROXY_PORT } from "../proxy/port";
import type { GrantDeadline, ModelCredential, PinnedEndpoint } from "../proxy/server";
import { ROUTER_ALIAS, ROUTER_PORT, type RouteSettings, litellmConfig, litellmEnv } from "./litellm";
import type { SpawnOptions, SpawnedProcess } from "./sdk";
import { AGENT_USER, CONTAINER_FLAGS, WORKSPACE, containerSpawn } from "./session";

export const PROXY_ALIAS = "factory-proxy";
/** What agents send as their API key. It is no credential; the proxy swaps in the real one (SR-9). */
export const DUMMY_KEY = "factory-dummy-key-not-a-credential";
const PROXY_SCRIPT = "/factory/proxy.js";
const SESSION_HOME = "/home/node";
const START_TIMEOUT_MS = 30_000;

export interface GroupConfig {
  docker: DockerCli;
  /** The run this group serves; its id names every network, container and volume. */
  runId: string;
  project: string;
  /** The project's agent image, by id (built from the pinned base image). */
  agentImageId: string;
  /** The pinned base image, by id, for the proxy sidecar. */
  proxyImageId: string;
  /** The bundled proxy (dist/proxy.js) on the host, mounted read-only. */
  proxyScript: string;
  /** H-0087, by role name. A role without an entry gets no container. */
  agentLimits: Record<string, ContainerLimits>;
  proxyLimits: ContainerLimits;
  maxPageBytes: number;
  credential: ModelCredential;
  log: Logger;
  platform?: NodeJS.Platform;
  sleep?(ms: number): Promise<void>;
  /** Present when the run grants any model endpoint (F-013): the LiteLLM router `open()` starts. */
  router?: RouterConfig;
}

/** What the group needs to start the LiteLLM router container (F-013 FR-5). */
export interface RouterConfig {
  /** The factory's patched LiteLLM image's id and its numeric non-root user, from `litellmImageId`. */
  image: LitellmImage;
  limits: ContainerLimits;
  endpoints: Endpoint[];
  /** The engine's resolved and pinned endpoints; the proxy connects to their addresses. */
  pins: PinnedEndpoint[];
  /** API key values by `api_key_ref`, read from the credential store just before the run. */
  keys: Map<string, string>;
  /** An engine-owned folder to hold the run's config file; made owner-only if missing. */
  workDir: string;
  /** How long to wait for the router to answer its health check. Defaults to 15 minutes: the spike's first start took about 8 under a read-only root. */
  readyTimeoutMs?: number;
  /** The measured speeds the gateway holds each of the session's requests to (F-013 FR-12); absent while none is known. */
  deadline?: GrantDeadline;
  /** The model profile's sampling and token cap for the route (F-017 H-0212). */
  settings?: RouteSettings;
}

const ROUTER_CONFIG_TARGET = "/app/config.yaml";
/** Folders LiteLLM writes under a read-only root (found in the A-1 spike). */
const ROUTER_TMPFS = ["/app/.cache"];
const ROUTER_READY_TIMEOUT_MS = 15 * 60_000;
const ROUTER_POLL_MS = 5_000;
const ROUTER_PROGRESS_MS = 60_000;
// The health check runs inside the container, where HTTP_PROXY is set; an empty ProxyHandler keeps it off the proxy.
const ROUTER_HEALTH_PY = `import sys,urllib.request as u;sys.exit(0 if u.build_opener(u.ProxyHandler({})).open("http://127.0.0.1:${ROUTER_PORT}/health/liveliness",timeout=5).status==200 else 1)`;

export interface AgentContainer {
  name: string;
  role: string;
  cred: string;
  /** The session's working folder, as Claude Code sees it. */
  cwd: string;
  /** Where the worktree appears to Claude Code: the container mount, or the worktree itself on the owner's PC. */
  workspace: string;
  sessionVolume?: string;
  /** How the SDK starts this session's Claude Code. */
  spawn(o: SpawnOptions): SpawnedProcess;
  /** True for a session on the owner's PC (ADR 0026): the tool gate then applies the ask rule. */
  host: boolean;
  /** F-015 FR-20, on the owner's PC: kills every process the session's Claude Code started, not Claude Code; how many were found. */
  killCommands?(): Promise<number>;
  /** F-025: the project MCP servers this session gets; only on the owner's PC. */
  projectMcp?: ProjectMcpSession;
}

export interface StartAgentOptions {
  sessionVolume?: boolean | "run";
  reportDir?: { source: string; target: string };
  upstream?: string;
}

/**
 * What runs one run's agent sessions: containers (`SessionGroup`, back at
 * Beta and kept for endpoint runs) or sessions on the owner's PC
 * (`HostGroup`, ADR 0026).
 */
export interface AgentGroup {
  open(): Promise<void>;
  startAgent(policy: RolePolicy, worktree: string | null, o?: StartAgentOptions): Promise<AgentContainer>;
  fetch(a: AgentContainer, url: string): ReturnType<ProxyClient["fetch"]>;
  stopAgent(a: AgentContainer): Promise<void>;
  close(): Promise<void>;
  deadlineHit(): boolean;
  /**
   * The model gateway's address for a session on the owner's PC, which a process the engine starts itself
   * (the evaluation's Part 2) points Claude Code at. Absent on a container group: its gateway is on a network
   * only the containers join, so nothing on the PC can reach it.
   */
  gatewayUrl?(a: AgentContainer): string;
  /** F-021 FR-18: where the run's sessions report what they say and do; set by the engine. */
  transcript?(kind: EntryKind, text: string): void;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A container's address on `network`, from `docker inspect` output. */
function routerAddress(doc: unknown, network: string): string | null {
  const d = Array.isArray(doc) ? doc[0] : doc;
  const nets = isObj(d) && isObj(d.NetworkSettings) && isObj(d.NetworkSettings.Networks) ? d.NetworkSettings.Networks : {};
  const n = nets[network];
  return isObj(n) && typeof n.IPAddress === "string" && n.IPAddress !== "" ? n.IPAddress : null;
}

/** The run's own session volume, kept across resumes until the run ends. */
export function runVolume(runId: string): string {
  return dockerName(runId.toLowerCase(), "session");
}

/** The engine's end of the proxy's stdio channel. */
export class ProxyClient {
  private next = 1;
  private readonly pending = new Map<number, (m: Extract<FromProxy, { t: "fetched" }>) => void>();
  private readyWait: { resolve(v: { address: string; port: number }): void; reject(e: Error): void } | null = null;

  constructor(private readonly child: Pick<ChildProcess, "stdin" | "stdout" | "on">, private readonly log: Logger, private readonly onDeadline: () => void = () => undefined) {
    const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity });
    rl.on("line", (line) => this.onLine(line));
    child.on("exit", () => {
      this.readyWait?.reject(new DockerError("the proxy stopped"));
      for (const r of this.pending.values()) r({ t: "fetched", id: 0, ok: false, status: 502, reason: "the proxy stopped" });
      this.pending.clear();
    });
  }

  private onLine(line: string): void {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return;
    }
    if (!isObj(raw)) return;
    const m = raw as unknown as FromProxy;
    if (m.t === "ready" && typeof m.address === "string") this.readyWait?.resolve({ address: m.address, port: typeof m.port === "number" ? m.port : PROXY_PORT });
    else if (m.t === "error") this.readyWait?.reject(new DockerError(`proxy: ${String(m.reason).slice(0, 200)}`));
    else if (m.t === "fetched") {
      const r = this.pending.get(m.id);
      this.pending.delete(m.id);
      r?.(m);
    } else if (m.t === "log") {
      // The proxy's record of each connection (SR-4, SR-21). It never holds a credential.
      if (m.kind === "gateway" && m.status === 504 && m.reason === "deadline") this.onDeadline();
      const { t: _t, ...rest } = m;
      this.log.info(`proxy ${JSON.stringify(rest).slice(0, 1000)}`);
    }
  }

  send(m: ToProxy): void {
    this.child.stdin!.write(`${JSON.stringify(m)}\n`);
  }

  start(m: ProxyStart, timeoutMs = START_TIMEOUT_MS): Promise<{ address: string; port: number }> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new DockerError("the proxy didn't start")), timeoutMs);
      this.readyWait = {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      };
      this.send(m);
    });
  }

  fetch(cred: string, url: string): Promise<Extract<FromProxy, { t: "fetched" }>> {
    const id = this.next++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.send({ t: "fetch", id, cred, url });
    });
  }
}

/**
 * One run's containers (FR-8, ADR 0015): an internal network with no route
 * out, an outside network only the proxy joins, the proxy sidecar, and an
 * agent container per session. When the run grants model endpoints, the
 * LiteLLM router lives on a third, internal network shared with the proxy
 * alone, so no agent can reach it except through the gateway (F-013 M1). Every container is checked with
 * `docker inspect` after it starts and stopped on any mismatch (SR-14).
 * Nothing is shared with another run or project (SR-16).
 */
export class SessionGroup implements AgentGroup {
  readonly internal: string;
  readonly outside: string;
  readonly proxyName: string;
  readonly routerName: string;
  /** The internal network only the proxy and the router join (F-013 M1); agents are never on it. */
  readonly routerNet: string;
  private routerSubnets: string[] = [];
  private routerCred: string | null = null;
  private routerDir: string | null = null;
  private routerGranted = false;
  private proxy: ProxyClient | null = null;
  private proxyChild: ChildProcess | null = null;
  private readonly agents = new Map<string, AgentContainer>();
  private readonly volumes = new Set<string>();
  private subnets: string[] = [];
  private seq = 0;
  private deadlineSeen = false;

  constructor(private readonly c: GroupConfig) {
    const id = c.runId.toLowerCase();
    this.internal = dockerName(id, "int");
    this.outside = dockerName(id, "out");
    this.proxyName = dockerName(id, "proxy");
    this.routerName = dockerName(id, "router");
    this.routerNet = dockerName(id, "rtr");
  }

  /** True once the gateway stopped a request of this group's sessions at its FR-12 deadline (it answered 504). */
  deadlineHit(): boolean {
    return this.deadlineSeen;
  }

  private labels(): Record<string, string> {
    return { "factory.run": this.c.runId, "factory.project": this.c.project };
  }

  private sleep(ms: number): Promise<void> {
    return this.c.sleep ? this.c.sleep(ms) : new Promise((r) => setTimeout(r, ms));
  }

  private async inspect(kind: "container" | "network", name: string): Promise<unknown> {
    return JSON.parse(await this.c.docker.out([kind, "inspect", name]));
  }

  /** Waits for the container to run, then checks it; any mismatch stops it (SR-14, SR-2). */
  private async verify(spec: ContainerSpec): Promise<void> {
    let last: string[] = ["not running"];
    for (let waited = 0; waited < START_TIMEOUT_MS; waited += 250) {
      let doc: unknown = null;
      try {
        doc = await this.inspect("container", spec.name);
      } catch {
        // Not created yet.
      }
      if (doc) {
        last = inspectMismatches(spec, doc, this.c.platform);
        if (last.length === 0) return;
        if (!(last.length === 1 && last[0] === "not running")) break;
      }
      await this.sleep(250);
    }
    await this.c.docker.run(["rm", "--force", spec.name], { okCodes: [1] }).catch(() => undefined);
    throw new DockerError(`container ${spec.name} failed its check: ${last.join(", ")}`);
  }

  async open(): Promise<void> {
    await this.c.docker.run(internalNetworkArgs(this.internal, this.labels()));
    await this.c.docker.run(outsideNetworkArgs(this.outside, this.labels()));
    const bad = networkMismatches(this.internal, await this.inspect("network", this.internal), true);
    if (bad.length) throw new DockerError(`network ${this.internal}: ${bad.join(", ")}`);
    this.subnets = networkSubnets(await this.inspect("network", this.internal));
    const internalSubnet = this.subnets.find((s) => s.includes("."));
    if (!internalSubnet) throw new DockerError("the internal network has no IPv4 subnet");
    const outsideSubnets = networkSubnets(await this.inspect("network", this.outside));
    // M1: the router sits on a network of its own, shared with the proxy only, so no agent has a route to it.
    let routerSubnet: string | undefined;
    if (this.c.router) {
      await this.c.docker.run(internalNetworkArgs(this.routerNet, this.labels()));
      const badRouter = networkMismatches(this.routerNet, await this.inspect("network", this.routerNet), true);
      if (badRouter.length) throw new DockerError(`network ${this.routerNet}: ${badRouter.join(", ")}`);
      this.routerSubnets = networkSubnets(await this.inspect("network", this.routerNet));
      routerSubnet = this.routerSubnets.find((s) => s.includes("."));
      if (!routerSubnet) throw new DockerError("the router network has no IPv4 subnet");
    }

    const spec: ContainerSpec = {
      name: this.proxyName,
      imageId: this.c.proxyImageId,
      user: AGENT_USER,
      networks: [this.internal, this.outside, ...(this.c.router ? [this.routerNet] : [])],
      alias: PROXY_ALIAS,
      ...(this.c.router ? { aliasAlso: [this.routerNet] } : {}),
      mounts: [{ type: "bind", source: this.c.proxyScript, target: PROXY_SCRIPT, readOnly: true }],
      limits: this.c.proxyLimits,
      envNames: [],
      interactive: true,
      command: ["node", PROXY_SCRIPT],
      labels: this.labels(),
    };
    const child = this.c.docker.spawn(runArgs(spec));
    child.stderr?.resume();
    this.proxyChild = child;
    this.proxy = new ProxyClient(child, this.c.log, () => (this.deadlineSeen = true));
    await this.verify(spec);
    // The router starts before the proxy does because ProxyStart needs its address; it makes no
    // outbound call of its own until the proxy listens and its grant is in.
    const router = this.c.router ? await this.openRouter(this.c.router) : null;
    try {
      // The credential goes over stdin only after the container passed its check.
      await this.proxy.start({
        t: "start",
        credential: this.c.credential,
        dummyKey: DUMMY_KEY,
        internalSubnet,
        blockedSubnets: [...this.subnets, ...outsideSubnets, ...this.routerSubnets],
        maxPageBytes: this.c.maxPageBytes,
        ...(router && routerSubnet ? { routerSubnet, router: { address: router.address, port: ROUTER_PORT, masterKey: router.masterKey } } : {}),
      });
      if (router && this.c.router) {
        this.proxy.send({ t: "endpoints", list: this.c.router.pins });
        await this.waitForRouter(this.c.router.readyTimeoutMs ?? ROUTER_READY_TIMEOUT_MS);
      }
    } catch (e) {
      await this.closeRouter();
      throw e;
    }
  }

  /**
   * Starts the LiteLLM router (F-013 FR-5, SR-16): its config in an owner-only
   * engine folder, the pinned image by id, on the internal network only, with
   * the proxy as its sole way out. Returns its address there and the per-run
   * master key that only the gateway is given. The router's egress grant is
   * sent once the proxy has started; any failure here removes the container.
   */
  private async openRouter(r: RouterConfig): Promise<{ address: string; masterKey: string }> {
    const name = this.routerName;
    const masterKey = crypto.randomBytes(32).toString("base64url");
    const cred = crypto.randomBytes(32).toString("base64url");
    const env = litellmEnv(r.endpoints, r.keys, masterKey, cred);
    // No secret is in the file (keys are env refs), but the folder is owner-only so nobody else on the PC can swap it.
    // The file is world-readable because the image runs as another uid and a bind mount keeps the host's file modes.
    this.routerCred = cred;
    try {
      ensureOwnerDir(r.workDir);
      this.routerDir = fs.mkdtempSync(path.join(r.workDir, "router-"));
      const file = path.join(this.routerDir, "config.yaml");
      fs.writeFileSync(file, litellmConfig(r.endpoints, r.pins, r.settings), { mode: 0o644 });
      const spec: ContainerSpec = {
        name,
        imageId: r.image.id,
        user: r.image.user,
        networks: [this.routerNet],
        alias: ROUTER_ALIAS,
        mounts: [{ type: "bind", source: file, target: ROUTER_CONFIG_TARGET, readOnly: true }],
        limits: r.limits,
        envNames: Object.keys(env),
        interactive: false,
        command: ["--config", ROUTER_CONFIG_TARGET, "--port", String(ROUTER_PORT)],
        labels: { ...this.labels(), "factory.role": "router" },
        extraTmpfs: ROUTER_TMPFS,
      };
      await this.c.docker.run(runArgs(spec), { env });
      await this.verify(spec);
      const doc = await this.inspect("container", name);
      const address = routerAddress(doc, this.routerNet);
      if (!address) throw new DockerError("the router has no address on its network");
      return { address, masterKey };
    } catch (e) {
      await this.closeRouter();
      throw e;
    }
  }

  /** Polls the router's liveness route from inside its container until it answers or `timeoutMs` passes. */
  private async waitForRouter(timeoutMs: number): Promise<void> {
    const name = this.routerName;
    this.proxy!.send({ t: "grant", cred: this.routerCred!, session: name, role: "router", allow: [], kind: "router" });
    this.routerGranted = true;
    for (let waited = 0; ; waited += ROUTER_POLL_MS) {
      try {
        await this.c.docker.run(["exec", name, "python3", "-c", ROUTER_HEALTH_PY], { timeoutMs: 15_000 });
        this.c.log.info(`the model router is ready after ${Math.round(waited / 1000)}s`);
        return;
      } catch {
        // Not up yet, or gone: the inspect below tells the two apart.
      }
      try {
        await this.inspect("container", name);
      } catch {
        throw new DockerError("the model router stopped before it was ready");
      }
      if (waited >= timeoutMs) throw new DockerError(`the model router wasn't ready after ${Math.round(timeoutMs / 1000)}s`);
      if (waited > 0 && waited % ROUTER_PROGRESS_MS === 0) this.c.log.info(`still waiting for the model router (${Math.round(waited / 1000)}s)`);
      await this.sleep(ROUTER_POLL_MS);
    }
  }

  /** Revokes the router's egress grant, removes its container and its config folder. Safe to call when it never started. */
  private async closeRouter(): Promise<void> {
    // Before the grant is sent the proxy may not even have started, and would answer a revoke with an error.
    if (this.routerCred && this.routerGranted) this.proxy?.send({ t: "revoke", cred: this.routerCred });
    this.routerCred = null;
    this.routerGranted = false;
    await this.c.docker.run(["rm", "--force", this.routerName], { okCodes: [1] }).catch(() => undefined);
    if (this.routerDir) fs.rmSync(this.routerDir, { recursive: true, force: true });
    this.routerDir = null;
  }

  /** An agent container for one session, with its own proxy credential bound to its role (SR-7). */
  /**
   * `sessionVolume: true` gives the session a volume that `close()` removes.
   * `"run"` gives it the run's own volume (`runVolume`), created if missing
   * and kept across groups, so a resumed run finds its SDK session (FR-14);
   * the caller removes it when the run ends.
   * `upstream` names the model endpoint the gateway sends this session's model
   * requests to (F-013 FR-5); it must be one the group's router serves, and
   * the agent can't change it.
   */
  async startAgent(policy: RolePolicy, worktree: string | null, o: StartAgentOptions = {}): Promise<AgentContainer> {
    if (!this.proxy) throw new DockerError("the group isn't open");
    const limits = Object.prototype.hasOwnProperty.call(this.c.agentLimits, policy.role) ? this.c.agentLimits[policy.role] : undefined;
    if (!limits) throw new DockerError(`no container limits for the ${policy.role} role`);
    const n = ++this.seq;
    const name = dockerName(this.c.runId.toLowerCase(), policy.role, String(n));
    const cred = crypto.randomBytes(32).toString("base64url");
    const mounts: MountSpec[] = [];
    if (worktree) {
      const writes = policy.write.allow.some((g) => !g.startsWith(".factory/"));
      mounts.push({ type: "bind", source: worktree, target: WORKSPACE, readOnly: !writes });
      // F-008: a report-only role keeps its worktree read-only; only an engine-owned folder for its one report is writable.
      if (o.reportDir) {
        if (writes || !o.reportDir.target.startsWith(`${WORKSPACE}/.factory/`)) throw new DockerError("a report folder is only for a read-only role, under .factory/");
        mounts.push({ type: "bind", source: o.reportDir.source, target: o.reportDir.target, readOnly: false });
      }
    }
    let volume: string | undefined;
    if (o.sessionVolume === "run") {
      volume = runVolume(this.c.runId);
      const have = await this.c.docker.run(["volume", "inspect", volume], { okCodes: [1] });
      if (have.code === 0) {
        // Only a volume this run made is mounted: a name alone could be anyone's.
        const doc = JSON.parse(have.stdout.toString()) as unknown;
        const v = Array.isArray(doc) ? doc[0] : doc;
        const labels = isObj(v) && isObj(v.Labels) ? v.Labels : {};
        if (labels["factory.run"] !== this.c.runId || labels["factory.project"] !== this.c.project) throw new DockerError(`volume ${volume} isn't this run's`);
      } else {
        await this.c.docker.run(["volume", "create", ...Object.entries(this.labels()).flatMap(([k, v]) => ["--label", `${k}=${v}`]), volume]);
      }
      mounts.push({ type: "volume", name: volume, target: `${SESSION_HOME}/.claude`, readOnly: false });
    } else if (o.sessionVolume) {
      volume = dockerName(this.c.runId.toLowerCase(), policy.role, String(n), "session");
      await this.c.docker.run(["volume", "create", ...Object.entries(this.labels()).flatMap(([k, v]) => ["--label", `${k}=${v}`]), volume]);
      this.volumes.add(volume);
      mounts.push({ type: "volume", name: volume, target: `${SESSION_HOME}/.claude`, readOnly: false });
    }
    const values: Record<string, string> = {
      ...CONTAINER_FLAGS,
      ANTHROPIC_BASE_URL: `http://${PROXY_ALIAS}:${PROXY_PORT}/gw/${cred}`,
      ANTHROPIC_API_KEY: DUMMY_KEY,
      HTTPS_PROXY: `http://factory:${cred}@${PROXY_ALIAS}:${PROXY_PORT}`,
      NO_PROXY: PROXY_ALIAS,
      HOME: SESSION_HOME,
      CLAUDE_CONFIG_DIR: o.sessionVolume ? `${SESSION_HOME}/.claude` : "/tmp/claude",
    };
    const cwd = worktree ? WORKSPACE : "/tmp";
    const spec: ContainerSpec = {
      name,
      imageId: this.c.agentImageId,
      user: AGENT_USER,
      networks: [this.internal],
      mounts,
      limits,
      envNames: Object.keys(values),
      workdir: cwd,
      interactive: false,
      command: ["sleep", "infinity"],
      labels: { ...this.labels(), "factory.role": policy.role },
    };
    const webSearch = policy.role === "web-reader" && policy.tools.includes("WebSearch");
    if (o.upstream !== undefined && !this.c.router?.endpoints.some((e) => e.name === o.upstream)) throw new DockerError("the session names an endpoint this run doesn't route to");
    this.proxy.send({ t: "grant", cred, session: name, role: policy.role, allow: policy.network, webSearch, ...(o.upstream !== undefined ? { upstream: o.upstream } : {}), ...(o.upstream !== undefined && this.c.router?.deadline ? { deadline: this.c.router.deadline } : {}) });
    try {
      await this.c.docker.run(runArgs(spec), { env: values });
      await this.verify(spec);
    } catch (e) {
      this.proxy.send({ t: "revoke", cred });
      throw e;
    }
    const a: AgentContainer = { name, role: policy.role, cred, cwd, workspace: WORKSPACE, spawn: containerSpawn(this.c.docker, name, cwd), host: false, ...(volume ? { sessionVolume: volume } : {}) };
    this.agents.set(name, a);
    return a;
  }

  /** fetch_page's network half, as the web reader session `a` (SR-21). */
  fetch(a: AgentContainer, url: string): ReturnType<ProxyClient["fetch"]> {
    if (!this.proxy || !this.agents.has(a.name)) throw new DockerError("no such session");
    return this.proxy.fetch(a.cred, url);
  }

  /** Ends a session: its credential is dropped at once (SR-7), then its container goes. */
  async stopAgent(a: AgentContainer): Promise<void> {
    this.proxy?.send({ t: "revoke", cred: a.cred });
    this.agents.delete(a.name);
    await this.c.docker.run(["rm", "--force", a.name], { okCodes: [1] }).catch(() => undefined);
  }

  /** Ends the run: every container, both networks, and the session volumes, whose files are sensitive. */
  async close(): Promise<void> {
    for (const a of [...this.agents.values()]) await this.stopAgent(a);
    await this.closeRouter();
    this.proxyChild?.stdin?.end();
    const d = this.c.docker;
    await d.run(["rm", "--force", this.proxyName], { okCodes: [1] }).catch(() => undefined);
    for (const v of this.volumes) await d.run(["volume", "rm", "--force", v], { okCodes: [1] }).catch(() => this.c.log.warn(`volume ${v} wasn't removed`));
    this.volumes.clear();
    for (const n of [this.internal, this.outside, ...(this.c.router ? [this.routerNet] : [])]) await d.run(["network", "rm", n], { okCodes: [1] }).catch(() => this.c.log.warn(`network ${n} wasn't removed`));
  }
}
