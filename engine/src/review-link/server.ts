import * as http from "node:http";
import { NOT_FOUND, PAGE_CSS, PAGE_JS } from "./page";

/**
 * F-028 FR-3, FR-4, FR-14, SR-8, SR-10: the review page's HTTP server. It
 * binds 127.0.0.1 only, answers only requests addressed to itself (so DNS
 * rebinding can't reach it), serves a fixed set of routes, and limits each
 * request's size and time. What a token means is the engine's business.
 */

export interface LinkHandler {
  /** The page for a token, or null for the 404. */
  page(token: string): Promise<string | null>;
  /** What the page's refresh check reads, or null for the 404. */
  state(token: string): Promise<Record<string, unknown> | null>;
  /** An answer already checked for shape; null for the 404. */
  answer(token: string, a: { action: "approve" | "reject" | "changes"; note?: string; version: number; confirm: boolean }): Promise<Record<string, unknown> | null>;
  /** A request that named no known token (FR-12). */
  unknownToken(): void;
}

export const MAX_BODY_BYTES = 16 * 1024;
const MAX_CONNECTIONS = 8;
const TIMEOUT_MS = 10_000;
const MAX_NOTE = 4000;

const HEADERS: Record<string, string> = {
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const ROUTE = /^\/r\/([A-Za-z0-9_-]{43})(\/state|\/answer)?$/;

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

export function startLinkServer(port: number, h: LinkHandler): Promise<RunningServer> {
  // Filled once the port is known (a test passes 0 for any free port).
  const hosts = new Set<string>();
  const origins = new Set<string>();

  function send(res: http.ServerResponse, status: number, type: string, body: string): void {
    res.writeHead(status, { ...HEADERS, "Content-Type": type, "Content-Length": Buffer.byteLength(body) });
    res.end(body);
  }
  const notFound = (res: http.ServerResponse) => send(res, 404, "text/plain; charset=utf-8", NOT_FOUND);
  const json = (res: http.ServerResponse, status: number, v: unknown) => send(res, status, "application/json; charset=utf-8", JSON.stringify(v));

  function readBody(req: http.IncomingMessage): Promise<string | null> {
    return new Promise((resolve) => {
      const declared = Number(req.headers["content-length"] ?? "0");
      if (declared > MAX_BODY_BYTES) return resolve(null);
      const parts: Buffer[] = [];
      let n = 0;
      const onData = (c: Buffer) => {
        n += c.length;
        if (n > MAX_BODY_BYTES) {
          // Stop reading but keep the socket until the 413 is written; the caller closes it.
          req.off("data", onData);
          req.pause();
          resolve(null);
          return;
        }
        parts.push(c);
      };
      req.on("data", onData);
      req.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      req.on("error", () => resolve(null));
    });
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // FR-14: a request addressed to any other name is refused before anything else is looked at.
    if (!hosts.has(String(req.headers.host ?? "").toLowerCase())) return notFound(res);
    const url = req.url ?? "";
    if (req.method === "GET" && url === "/static/page.css") return send(res, 200, "text/css; charset=utf-8", PAGE_CSS);
    if (req.method === "GET" && url === "/static/page.js") return send(res, 200, "text/javascript; charset=utf-8", PAGE_JS);
    const m = ROUTE.exec(url);
    if (!m) {
      if (url.startsWith("/r/")) h.unknownToken();
      return notFound(res);
    }
    const token = m[1]!;
    if (req.method === "GET" && !m[2]) {
      const html = await h.page(token);
      if (html === null) return h.unknownToken(), notFound(res);
      return send(res, 200, "text/html; charset=utf-8", html);
    }
    if (req.method === "GET" && m[2] === "/state") {
      const st = await h.state(token);
      if (st === null) return h.unknownToken(), notFound(res);
      return json(res, 200, st);
    }
    if (req.method === "POST" && m[2] === "/answer") {
      // FR-7, SR-4: only the page itself can answer: JSON, from this origin.
      const type = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
      if (type !== "application/json" || !origins.has(String(req.headers.origin ?? "").toLowerCase())) {
        return json(res, 403, { ok: false, message: "Answers come only from the review page." });
      }
      const raw = await readBody(req);
      if (raw === null) {
        res.setHeader("Connection", "close");
        res.on("finish", () => req.socket.destroy());
        return json(res, 413, { ok: false, message: "The answer is too large." });
      }
      let a: unknown;
      try {
        a = JSON.parse(raw);
      } catch {
        return json(res, 400, { ok: false, message: "The answer couldn't be read." });
      }
      const b = a as Record<string, unknown>;
      const keysOk = a !== null && typeof a === "object" && !Array.isArray(a) && Object.keys(b).every((k) => ["action", "note", "version", "confirm"].includes(k));
      if (!keysOk || (b.action !== "approve" && b.action !== "reject" && b.action !== "changes") || !Number.isSafeInteger(b.version) || (b.version as number) < 0
        || (b.note !== undefined && (typeof b.note !== "string" || b.note.length > MAX_NOTE)) || (b.confirm !== undefined && typeof b.confirm !== "boolean")) {
        return json(res, 400, { ok: false, message: "The answer couldn't be read." });
      }
      const out = await h.answer(token, {
        action: b.action, version: b.version as number, confirm: b.confirm === true, ...(typeof b.note === "string" ? { note: b.note } : {}),
      });
      if (out === null) return h.unknownToken(), notFound(res);
      return json(res, 200, out);
    }
    return notFound(res);
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) json(res, 500, { ok: false, message: "The factory couldn't handle that; the engine log says why." });
      else res.destroy();
    });
  });
  server.maxConnections = MAX_CONNECTIONS;
  server.headersTimeout = TIMEOUT_MS;
  server.requestTimeout = 2 * TIMEOUT_MS;
  server.keepAliveTimeout = 5_000;

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      const addr = server.address();
      const bound = typeof addr === "object" && addr ? addr.port : port;
      for (const h of ["127.0.0.1", "localhost"]) {
        hosts.add(`${h}:${bound}`);
        origins.add(`http://${h}:${bound}`);
      }
      resolve({
        port: bound,
        close: () => new Promise<void>((r) => {
          server.closeAllConnections();
          server.close(() => r());
        }),
      });
    });
  });
}
