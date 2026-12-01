import * as path from "node:path";
import { childEnv } from "./protocol";

/** promptfoo's own default port for its viewer. */
export const VIEWER_PORT = 15500;

/**
 * F-002 FR-25: `promptfoo view` listens on every interface and has no option
 * to change that, so the viewer process loads this first. It rewrites any
 * TCP listen to 127.0.0.1; pipes, file descriptors and handles pass through.
 */
export const LOOPBACK_PRELOAD = `
import net from "node:net";
const listen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  const a = args[0];
  const cb = args.find((x) => typeof x === "function");
  if (typeof a === "number" || (typeof a === "string" && /^\\d+$/.test(a))) return listen.call(this, { port: Number(a), host: "127.0.0.1" }, cb);
  if (a && typeof a === "object" && a.path === undefined && a.fd === undefined && a.handle === undefined && a._handle === undefined) {
    return listen.call(this, { ...a, host: "127.0.0.1" }, cb);
  }
  return listen.apply(this, args);
};
`;

/** promptfoo's command-line entry, next to the module the calibration child imports. */
export function promptfooCli(): string {
  return path.join(path.dirname(require.resolve("promptfoo")), "entrypoint.js");
}

/**
 * F-002 FR-25, SR-13: how the local viewer is started. It reads only the
 * project's engine-owned promptfoo folder, gets the calibration child's
 * environment (no credentials, no telemetry, no sharing) and listens on
 * 127.0.0.1 alone.
 */
export function viewerLaunch(o: { configDir: string; port: number; node?: string; cli?: string }): { command: string; args: string[]; env: Record<string, string> } {
  return {
    command: o.node ?? process.execPath,
    args: ["--import", `data:text/javascript,${encodeURIComponent(LOOPBACK_PRELOAD)}`, o.cli ?? promptfooCli(), "view", "-n", "--port", String(o.port)],
    env: childEnv(o.configDir),
  };
}
