import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { type DockerCli, DockerError, dockerName } from "../docker/cli";
import { type ContainerSpec, outsideNetworkArgs, runArgs } from "../docker/plan";
import { ensureOwnerDir } from "../fsutil";
import type { Logger } from "../log";
import { ROUTER_PORT, litellmConfig, litellmEnv } from "./litellm";
import type { RouterConfig } from "./sandbox";

const CONFIG_TARGET = "/app/config.yaml";
/** Folders LiteLLM writes under a read-only root (found in the A-1 spike). */
const TMPFS = ["/app/.cache"];
const READY_TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 5_000;
const HEALTH_PY = `import sys,urllib.request as u;sys.exit(0 if u.build_opener(u.ProxyHandler({})).open("http://127.0.0.1:${ROUTER_PORT}/health/liveliness",timeout=5).status==200 else 1)`;

/**
 * The port `docker port` reports for the router, refused unless every binding
 * is on 127.0.0.1 (F-029 SR-1): a router reachable from the network would let
 * anyone on it spend the endpoint.
 *
 * @example
 * loopbackPort("127.0.0.1:49153\n"); // 49153
 * loopbackPort("0.0.0.0:49153\n"); // throws
 */
export function loopbackPort(out: string): number {
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) throw new DockerError("the router's port isn't published");
  const ports = lines.map((l) => {
    const m = /^127\.0\.0\.1:(\d{1,5})$/.exec(l);
    if (!m) throw new DockerError("the router's port is published beyond loopback");
    return Number(m[1]);
  });
  if (new Set(ports).size !== 1 || !(ports[0]! > 0 && ports[0]! < 65536)) throw new DockerError("the router's port isn't one loopback port");
  return ports[0]!;
}

/**
 * The LiteLLM router for a run of sessions on the owner's PC (F-029 FR-3,
 * ADR 0041): the pinned image by id, on a bridge network of its own with a
 * direct way out to its endpoints (owner, 2026-12-02), and its port
 * published on 127.0.0.1 only for the engine proxy, which alone holds its
 * master key.
 */
export class LoopbackRouter {
  readonly name: string;
  private readonly net: string;
  private dir: string | null = null;
  private started = false;

  constructor(private readonly c: { docker: DockerCli; runId: string; project: string; router: RouterConfig; log: Logger; sleep?(ms: number): Promise<void> }) {
    this.name = dockerName(c.runId.toLowerCase(), "router");
    this.net = dockerName(c.runId.toLowerCase(), "rtrpc");
  }

  private labels(): Record<string, string> {
    return { "factory.run": this.c.runId, "factory.project": this.c.project, "factory.role": "router" };
  }

  /** Starts the router and waits until it answers; any failure removes what was made. */
  async open(): Promise<{ address: "127.0.0.1"; port: number; masterKey: string }> {
    const r = this.c.router;
    const masterKey = crypto.randomBytes(32).toString("base64url");
    const env = litellmEnv(r.endpoints, r.keys, masterKey, null);
    this.started = true;
    try {
      await this.c.docker.run(outsideNetworkArgs(this.net, { "factory.run": this.c.runId, "factory.project": this.c.project }));
      ensureOwnerDir(r.workDir);
      this.dir = fs.mkdtempSync(path.join(r.workDir, "router-"));
      const file = path.join(this.dir, "config.yaml");
      // World-readable because the image runs as another uid; no secret is in it (keys are env refs).
      fs.writeFileSync(file, litellmConfig(r.endpoints, r.pins, r.settings), { mode: 0o644 });
      const spec: ContainerSpec = {
        name: this.name, imageId: r.image.id, user: r.image.user, networks: [this.net],
        mounts: [{ type: "bind", source: file, target: CONFIG_TARGET, readOnly: true }],
        limits: r.limits, envNames: Object.keys(env), interactive: false,
        command: ["--config", CONFIG_TARGET, "--port", String(ROUTER_PORT)],
        labels: { ...this.labels() }, extraTmpfs: TMPFS, loopbackPorts: [ROUTER_PORT],
        // The router reaches its endpoints directly here, not through the egress proxy that pins them, so it is given the checked address.
        extraHosts: r.pins.filter((p) => net.isIP(p.host) === 0).map((p) => ({ host: p.host, address: p.address })),
      };
      await this.c.docker.run(runArgs(spec), { env });
      const port = loopbackPort((await this.c.docker.run(["port", this.name, `${ROUTER_PORT}/tcp`])).stdout.toString());
      await this.waitReady(r.readyTimeoutMs ?? READY_TIMEOUT_MS);
      return { address: "127.0.0.1", port, masterKey };
    } catch (e) {
      await this.close();
      throw e;
    }
  }

  private async waitReady(timeoutMs: number): Promise<void> {
    const sleep = this.c.sleep ?? ((ms: number) => new Promise<void>((res) => setTimeout(res, ms)));
    for (let waited = 0; ; waited += POLL_MS) {
      try {
        await this.c.docker.run(["exec", this.name, "python3", "-c", HEALTH_PY], { timeoutMs: 15_000 });
        this.c.log.info(`the model router is ready after ${Math.round(waited / 1000)}s`);
        return;
      } catch {
        // Not up yet, or gone: the inspect below tells the two apart.
      }
      const there = await this.c.docker.run(["container", "inspect", this.name], { okCodes: [1] });
      if (there.code !== 0) throw new DockerError("the model router stopped before it was ready");
      if (waited >= timeoutMs) throw new DockerError(`the model router wasn't ready after ${Math.round(timeoutMs / 1000)}s`);
      await sleep(POLL_MS);
    }
  }

  /** Removes the container, its network and its config folder; safe to call twice or after a failed open. */
  async close(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    await this.c.docker.run(["rm", "--force", this.name], { okCodes: [1] }).catch(() => undefined);
    await this.c.docker.run(["network", "rm", this.net], { okCodes: [1] }).catch(() => undefined);
    if (this.dir) fs.rmSync(this.dir, { recursive: true, force: true });
    this.dir = null;
  }
}
