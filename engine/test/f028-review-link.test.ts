import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import type { SdkMessage } from "../src/agent/sdk";
import { readEngineConfig } from "../src/config/engine-config";
import { TerminalInterview } from "../src/terminal/interview";
import { actionsFor, isRisky } from "../src/inbox/model";
import { NOT_FOUND, PAGE_CSS, renderMarkdown, renderPage } from "../src/review-link/page";
import { LinkHandler, MAX_BODY_BYTES, startLinkServer } from "../src/review-link/server";
import { LINK_MS, ReviewLinks } from "../src/review-link/store";
import { reviewLinks as linksSchema } from "../src/schemas/review-links";
import { FakeDocker } from "./fakes";
import { FakeClock, OWNER_ID, World, tmpdir } from "./helpers";
import { FakeIssues } from "./inbox-fake";
import { inboxItems } from "./inbox-items";
import { Script, boot, entries, interview, orchestratorDir, report, reportDir, runtime, runsOf, scriptedSdk, spec, stageOf, until, world } from "./agents-harness";

// F-028 (spec v10): signing off a spec from a review link on the PC.

const TOKEN_RE = /\/r\/([A-Za-z0-9_-]{43})$/;
const JUDGED = ["clear_objective", "expected_behavior_defined", "acceptance_criteria_testable", "constraints_documented"];

// ---------- plain HTTP, so headers such as Host and Origin are exactly what the test says ----------

type Res = { status: number; headers: http.IncomingHttpHeaders; body: string };

function request(port: number, o: { method?: string; path: string; host?: string; headers?: Record<string, string>; body?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port, method: o.method ?? "GET", path: o.path,
      headers: { Host: o.host ?? `127.0.0.1:${port}`, ...(o.headers ?? {}) },
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d: string) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject);
    if (o.body !== undefined) req.write(o.body);
    req.end();
  });
}

const post = (port: number, token: string, body: unknown, headers: Record<string, string> = {}) => request(port, {
  method: "POST", path: `/r/${token}/answer`, body: typeof body === "string" ? body : JSON.stringify(body),
  headers: { "Content-Type": "application/json", Origin: `http://127.0.0.1:${port}`, ...headers },
});

const SECURITY_HEADERS = {
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};

// ---------- the links file ----------

describe("F-028 review links file (FR-1, FR-2, FR-6, FR-10, FR-11)", () => {
  it("AC-1, SR-2: a token is 43 base64url characters and the file holds only its hash", () => {
    const home = tmpdir();
    const store = new ReviewLinks(home, new FakeClock());
    const l = store.ensure("p1", "F-028");
    const token = store.tokenOf(l);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const file = fs.readFileSync(path.join(home, "private", "review-links.json"), "utf8");
    expect(file).not.toContain(token);
    const doc = linksSchema.parse(JSON.parse(file));
    expect(doc.schema).toBe("review-links/1.0");
    expect(doc.links[0]!.token_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(store.byToken(token)!.feature).toBe("F-028");
    expect(store.byToken(token.slice(0, 42) + (token[42] === "A" ? "B" : "A"))).toBeNull();
    // The same token again after a restart, from the key beside the file (FR-10).
    expect(new ReviewLinks(home, new FakeClock()).tokenOf(l)).toBe(token);
  });

  it("FR-6: one link per feature across versions; the version shown before becomes the diff base", () => {
    const store = new ReviewLinks(tmpdir(), new FakeClock());
    const a = store.ensure("p1", "F-028");
    store.attach("p1", "F-028", { item: "S-0001", version: 2, commit: "a".repeat(40), spec_path: "docs/features/F-028-x.md" });
    store.updating("p1", "F-028");
    expect(store.ensure("p1", "F-028").nonce).toBe(a.nonce);
    const b = store.attach("p1", "F-028", { item: "S-0002", version: 3, commit: "b".repeat(40), spec_path: "docs/features/F-028-x.md" })!;
    expect(b).toMatchObject({ state: "live", item: "S-0002", version: 3, seen: { version: 2, commit: "a".repeat(40) } });
    expect(store.ensure("p1", "F-029").nonce).not.toBe(a.nonce);
  });

  it("AC-11 (store), AC-12 (store): an expired or revoked link stops resolving; renewing keeps what it shows under a new token", async () => {
    const clock = new FakeClock();
    const store = new ReviewLinks(tmpdir(), clock);
    const l = store.ensure("p1", "F-028");
    store.attach("p1", "F-028", { item: "S-0001", version: 2, commit: "a".repeat(40), spec_path: "s.md" });
    const old = store.tokenOf(l);
    await clock.advance(LINK_MS);
    expect(store.current("p1", "F-028")).toBeNull();
    expect(store.due().map((x) => x.feature)).toEqual(["F-028"]);
    const n = store.renew("p1", "F-028", "expired")!;
    expect(store.tokenOf(n)).not.toBe(old);
    expect(store.byToken(old)!.state).toBe("expired");
    expect(n).toMatchObject({ state: "live", item: "S-0001", version: 2 });
    expect(store.close("p1", "F-028", "This link was revoked in the console.", true)).toBe(true);
    expect(store.byToken(store.tokenOf(n))!.state).toBe("revoked");
    expect(store.list("p1")).toEqual([]);
  });

  it("H-0301: engine.yaml turns links on with a port; missing or off means no links", () => {
    const home = tmpdir();
    expect(readEngineConfig(home).reviewLink).toBeUndefined();
    fs.writeFileSync(path.join(home, "engine.yaml"), "review_link:\n  enabled: true\n");
    expect(readEngineConfig(home).reviewLink).toEqual({ port: 8743 });
    fs.writeFileSync(path.join(home, "engine.yaml"), "review_link:\n  enabled: true\n  port: 9100\n");
    expect(readEngineConfig(home).reviewLink).toEqual({ port: 9100 });
    fs.writeFileSync(path.join(home, "engine.yaml"), "review_link:\n  enabled: false\n  port: 9100\n");
    expect(readEngineConfig(home).reviewLink).toBeUndefined();
    fs.writeFileSync(path.join(home, "engine.yaml"), "review_link:\n  enabled: true\n  port: 80\n");
    expect(() => readEngineConfig(home)).toThrow();
  });
});

// ---------- the page ----------

describe("F-028 review page (FR-5, FR-15, SR-7)", () => {
  it("AC-3: raw HTML in the spec shows as text, and links and images are shown, not followed or loaded", () => {
    const html = renderMarkdown("Hi <script>alert(1)</script> and <img src=x onerror=alert(1)>\n\n[docs](https://example.com/x) ![pic](https://example.com/p.png)\n");
    expect(html).not.toMatch(/<script|<img|<a /);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("docs (https://example.com/x)");
    expect(html).toContain("[image: pic (https://example.com/p.png)]");
  });

  it("FR-15: the page fits a 360 px screen and shows the spec and buttons without its script", () => {
    const page = renderPage({ kind: "live", feature: "F-028", title: "T <b>", item: "S-0001", version: 3, spec: "# Spec\n\nText.", readiness: "ok", diff: null });
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
    expect(page).toContain("T &lt;b&gt;");
    expect(page).toContain("<noscript>");
    expect((page.match(/data-action="approve"/g) ?? []).length).toBe(2);
    expect(page).toContain("<h1>Spec</h1>");
    // Nothing outside the page: only the fixed stylesheet and script on this host.
    expect([...page.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])).toEqual(["/static/page.css", "/static/page.js"]);
    expect(PAGE_CSS).toMatch(/pre,code\{[^}]*white-space:pre-wrap/);
    expect(PAGE_CSS).toContain("max-width:52rem");
  });
});

// ---------- the server ----------

function fakeHandler(): LinkHandler & { bad: number; answers: unknown[] } {
  const good = "A".repeat(43);
  const h = {
    bad: 0,
    answers: [] as unknown[],
    page: async (t: string) => (t === good ? "<p>page</p>" : null),
    state: async (t: string) => (t === good ? { state: "live", version: 3 } : null),
    answer: async (t: string, a: unknown) => {
      if (t !== good) return null;
      h.answers.push(a);
      return { ok: true, message: "Recorded." };
    },
    unknownToken: () => void h.bad++,
  };
  return h;
}

describe("F-028 review server (FR-3, FR-4, FR-7, FR-14, SR-8, SR-10)", () => {
  const good = "A".repeat(43);

  it("AC-2 (headers), AC-4: every response carries the security headers, and every refusal is the same 404", async () => {
    const h = fakeHandler();
    const s = await startLinkServer(0, h);
    try {
      const ok = await request(s.port, { path: `/r/${good}` });
      expect(ok.status).toBe(200);
      expect(ok.headers).toMatchObject(SECURITY_HEADERS);
      expect(ok.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
      const refusals = await Promise.all([
        request(s.port, { path: `/r/${"B".repeat(43)}` }),
        request(s.port, { path: "/r/short" }),
        request(s.port, { path: "/" }),
        request(s.port, { path: "/etc/passwd" }),
        request(s.port, { path: `/r/${"B".repeat(43)}/state` }),
      ]);
      for (const r of refusals) {
        expect(r.status).toBe(404);
        expect(r.body).toBe(NOT_FOUND);
        expect(r.headers).toMatchObject(SECURITY_HEADERS);
      }
      expect(h.bad).toBe(3);
    } finally {
      await s.close();
    }
  });

  it("FR-14, SR-8: only 127.0.0.1 is bound, and a request for any other host name is refused (DNS rebinding)", async () => {
    const s = await startLinkServer(0, fakeHandler());
    try {
      expect((await request(s.port, { path: `/r/${good}`, host: `localhost:${s.port}` })).status).toBe(200);
      for (const host of [`evil.example:${s.port}`, "127.0.0.1", `127.0.0.1:${s.port + 1}`]) {
        const r = await request(s.port, { path: `/r/${good}`, host });
        expect(r.status, host).toBe(404);
      }
      const other = net.connect({ host: "::1", port: s.port });
      await expect(new Promise((resolve, reject) => { other.on("connect", resolve); other.on("error", reject); })).rejects.toThrow();
    } finally {
      await s.close();
    }
  });

  it("AC-10, SR-4: an answer needs JSON from the page's own origin; bad shapes are refused before the engine sees them", async () => {
    const h = fakeHandler();
    const s = await startLinkServer(0, h);
    try {
      const a = { action: "approve", version: 3, confirm: true };
      expect((await post(s.port, good, a, { Origin: "https://evil.example" })).status).toBe(403);
      expect((await post(s.port, good, a, { Origin: "" })).status).toBe(403);
      expect((await post(s.port, good, a, { "Content-Type": "application/x-www-form-urlencoded" })).status).toBe(403);
      expect((await post(s.port, good, a, { "Content-Type": "text/plain" })).status).toBe(403);
      for (const bad of ["{", { action: "merge", version: 3 }, { action: "approve" }, { action: "approve", version: 3, extra: 1 }, { action: "changes", version: 3, note: "x".repeat(4001) }]) {
        expect((await post(s.port, good, bad)).status).toBe(400);
      }
      expect(h.answers).toEqual([]);
      const r = await post(s.port, good, a);
      expect(r.status).toBe(200);
      expect(JSON.parse(r.body)).toEqual({ ok: true, message: "Recorded." });
      expect(h.answers).toEqual([{ action: "approve", version: 3, confirm: true }]);
      // A GET can never answer (a link preview).
      expect((await request(s.port, { path: `/r/${good}/answer` })).status).toBe(404);
    } finally {
      await s.close();
    }
  });

  it("SR-10: a body over 16 KB is refused with 413 without reaching the engine", async () => {
    const h = fakeHandler();
    const s = await startLinkServer(0, h);
    try {
      const big = JSON.stringify({ action: "changes", version: 3, note: "x".repeat(MAX_BODY_BYTES) });
      expect((await post(s.port, good, big)).status).toBe(413);
      expect(h.answers).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("AC-13 (server): a port in use fails the start instead of serving", async () => {
    const s = await startLinkServer(0, fakeHandler());
    try {
      await expect(startLinkServer(s.port, fakeHandler())).rejects.toThrow();
    } finally {
      await s.close();
    }
  });
});

// ---------- H-0299: Reject on spec sign-off ----------

describe("F-028 H-0299: spec sign-off actions", () => {
  it("Spec sign-off offers Approve, Reject, Request changes and Defer; Approve and Reject need a confirmation", () => {
    expect(actionsFor({ kind: "spec" })).toEqual(["approve", "reject", "changes", "defer"]);
    expect(isRisky({ kind: "spec" }, "reject")).toBe(true);
    expect(isRisky({ kind: "spec" }, "approve")).toBe(true);
    expect(isRisky({ kind: "hygiene" }, "reject")).toBe(false);
  });
});

// ---------- the engine, end to end ----------

function readiness(feature: string, commit: string): string {
  return JSON.stringify({
    schema: "agent-report/1.0", role: "orchestrator", feature, stage: "readiness_gate", commit, outcome: "complete", summary: "Judged.",
    body: { gate: "readiness", checks: JUDGED.map((name) => ({ name, passed: true, evidence: "Section ok." })) },
  });
}

function reviewer(d: FakeDocker, feature: () => string) {
  return async function* (sc: Script): AsyncGenerator<SdkMessage> {
    const commit = /at commit ([0-9a-f]{40})/.exec((await sc.next())!)![1]!;
    fs.writeFileSync(path.join(reportDir(d), "security-reviewer-1.json"), report(feature(), commit, []));
    await sc.next();
    yield { type: "result", subtype: "success", session_id: "r-1", num_turns: 3 };
  };
}

function orchestrator(d: FakeDocker, feature: () => string) {
  let commit = "";
  return async function* (sc: Script, n: number): AsyncGenerator<SdkMessage> {
    const first = (await sc.next())!;
    commit = /at commit ([0-9a-f]{40})/.exec(first)?.[1] ?? commit;
    for (;;) {
      fs.writeFileSync(path.join(orchestratorDir(d), `orchestrator-${n}.json`), readiness(feature(), commit));
      if ((await sc.next()) === null) break;
    }
    yield { type: "result", subtype: "success", session_id: `o-${n}`, num_turns: 2 };
  };
}

function writeSpec(w: World, feature: string, text: string): void {
  const wt = runsOf(w, feature, "requirements-analyst").at(-1)!.worktree!;
  fs.mkdirSync(path.join(wt, "docs", "features"), { recursive: true });
  fs.writeFileSync(path.join(wt, "docs", "features", `${feature}-export.md`), text);
}

/** The analyst: v3 at first; every later session writes the next version, with a line that shows in the diff. */
function analyst(w: World, feature: () => string, inputs: string[]) {
  return async function* (s: Script, n: number): AsyncGenerator<SdkMessage> {
    inputs.push((await s.next())!);
    if (n === 1) {
      await s.call("interview_ask", { text: "Which columns?", why: "To size the export." });
      await s.next();
    }
    const version = n + 2;
    writeSpec(w, feature(), spec(feature(), version) + (n > 1 ? `\nAdded in v${version}: a size limit.\n` : ""));
    await s.call("interview_spec_ready", { spec_path: `docs/features/${feature()}-export.md`, spec_version: version });
    expect(await s.next()).toBeNull();
    yield { type: "result", subtype: "success", session_id: `a-${n}`, result: "done", num_turns: 2 };
  };
}

async function pollUntil(w: World, what: string, cond: () => boolean | Promise<boolean>, polls = 12): Promise<void> {
  for (let i = 0; i < polls; i++) {
    if (await cond()) return;
    await w.clock.advance(60_000);
    const end = Date.now() + 1500;
    while (!(await cond()) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  }
  if (!(await cond())) throw new Error(`timed out waiting for ${what}; engine log: ${w.log.lines.slice(-12).map((l) => l.message ?? l.action).join(" | ")}`);
}

const record = (w: World, id: string) => inboxItems(w.config).find((i) => i.id === id)?.record;
const effects = (w: World, id: string) => (record(w, id)?.history ?? []).filter((h: any) => h.action === "effect_done");

async function freePort(): Promise<number> {
  const s = net.createServer();
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as net.AddressInfo).port;
  await new Promise<void>((r) => s.close(() => r()));
  return port;
}

async function signoff(o: { port?: number } = {}) {
  const w = world({}, { orchestrator: true });
  const d = new FakeDocker();
  const gh = new FakeIssues();
  let feature = "";
  const inputs: string[] = [];
  const port = o.port ?? await freePort();
  const s = scriptedSdk({ analyst: analyst(w, () => feature, inputs), reviewer: reviewer(d, () => feature), orchestrator: orchestrator(d, () => feature) });
  const { e, c } = await boot(w, runtime(d, s.sdk), { issues: () => gh, reviewLink: { port } });
  await interview(w, e, c, () => feature, (f) => (feature = f));
  await until("the sign-off item", () => !!e.feature("acme", feature)?.state.readiness.signoff);
  await pollUntil(w, "the sign-off issue", () => gh.issues.size === 1 && record(w, "S-0001")?.issue !== undefined);
  const url = /http:\/\/127\.0\.0\.1:\d+\/r\/[A-Za-z0-9_-]{43}/.exec(gh.issues.get(1)!.body)?.[0] ?? "";
  const token = TOKEN_RE.exec(url)?.[1] ?? "";
  return { w, d, e, c, s, gh, feature, port, url, token, inputs };
}

// The console's sign-in is a GitHub approval in the fake world; F-016's acceptance tests do the same.
async function consoleSession(w: World, c: Awaited<ReturnType<typeof signoff>>["c"]): Promise<string> {
  const open = await c.ok("inbox.open");
  w.github.approver = OWNER_ID;
  await w.clock.advance(5000);
  w.github.approver = null;
  for (let i = 0; i < 200; i++) {
    const r = await c.call("interview.awaitApproval", { session: open.session, wait_s: 0 });
    if (!r.error || (r.error as { code: number }).code !== -32006) break;
    await new Promise((res) => setTimeout(res, 10));
  }
  return open.session as string;
}

const linkLine = (w: World) => w.log.lines.map((l) => String(l.message ?? "")).find((m) => /review the spec at http/.test(m));

describe("F-028 acceptance: the engine serves the review link", () => {
  it("AC-1, AC-2, FR-1, FR-5: the issue and the console carry the link; the page shows the spec of the named commit with the buttons", async () => {
    const { w, e, port, url, token, feature } = await signoff();
    expect(url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/r/[A-Za-z0-9_-]{43}$`));
    expect(linkLine(w)).toContain(url);
    const file = fs.readFileSync(path.join(w.home, "private", "review-links.json"), "utf8");
    expect(file).not.toContain(token);
    // The token is on the issue (OQ-5) but never in the inbox record (SR-6).
    expect(JSON.stringify(record(w, "S-0001"))).not.toContain(token);
    const page = await request(port, { path: `/r/${token}` });
    expect(page.status).toBe(200);
    expect(page.headers).toMatchObject(SECURITY_HEADERS);
    expect(page.body).toContain(`${feature}`);
    expect(page.body).toContain("spec v3");
    expect(page.body).toContain("Section ok.");
    expect((page.body.match(/data-action="(approve|reject|changes)"/g) ?? []).length).toBe(6);
    const head = e.feature("acme", feature)!.state.readiness.signoff!.commit;
    expect(fs.readFileSync(path.join(w.home, "private", "review-links.json"), "utf8")).toContain(head);
    expect(JSON.parse((await request(port, { path: `/r/${token}/state` })).body)).toEqual({ state: "live", version: 3 });
  }, 90_000);

  it("AC-5, FR-8, H-0300: Approve needs the confirm; then the item is approved from the link, the issue closes with the link's words, and the link shows only the outcome", async () => {
    const { w, e, gh, port, token, feature } = await signoff();
    const unconfirmed = JSON.parse((await post(port, token, { action: "approve", version: 3 })).body);
    expect(unconfirmed.ok).toBe(false);
    expect(record(w, "S-0001")!.status).toBe("open");
    const r = JSON.parse((await post(port, token, { action: "approve", version: 3, confirm: true })).body);
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/^Approved at .*Development starts\.$/) });
    const owner = record(w, "S-0001")!.history.filter((h: any) => h.by === "owner");
    expect(owner).toEqual([expect.objectContaining({ action: "approved", source: "link", confirmed_by: { source: "link" }, link_answer: expect.stringMatching(/^[0-9a-f]{64}$/) })]);
    expect(owner[0]).not.toHaveProperty("signed_in");
    await until("the build stage", () => stageOf(e, feature) === "build_and_test_prep");
    await pollUntil(w, "the issue closed", () => gh.issues.get(1)!.state === "closed");
    expect((gh.comments_.get(1) ?? []).some((c) => c.body === "Recorded from the review link: Approve.")).toBe(true);
    const after = await request(port, { path: `/r/${token}` });
    expect(after.status).toBe(200);
    expect(after.body).toMatch(/Approved .* Development has started\./);
    expect(after.body).not.toContain("data-action");
    expect(after.body).not.toContain("Section ok.");
    expect(w.log.lines.some((l) => new RegExp(`${feature}: approved from the review link at `).test(String(l.message)))).toBe(true);
    expect(JSON.parse((await post(port, token, { action: "approve", version: 3, confirm: true })).body).ok).toBe(false);
  }, 90_000);

  it("AC-6, AC-7, FR-6: Request changes needs a note, keeps the link, shows Updating, then the same link shows v4 with a Changed since section; an answer for v3 is refused", async () => {
    const { w, e, s, port, token, feature, inputs } = await signoff();
    expect(JSON.parse((await post(port, token, { action: "changes", version: 3, note: "   " })).body).ok).toBe(false);
    const sent = JSON.parse((await post(port, token, { action: "changes", version: 3, note: "Add a size limit." })).body);
    expect(sent).toMatchObject({ ok: true, message: expect.stringMatching(/^Your changes were sent at /) });
    await until("back in the interview", () => stageOf(e, feature) === "requirements_interview");
    const updating = await request(port, { path: `/r/${token}` });
    expect(updating.body).toContain("Updating: your changes were sent on this page");
    expect(JSON.parse((await request(port, { path: `/r/${token}/state` })).body)).toEqual({ state: "updating", version: null });
    await until("the analyst's second session", () => s.count.analyst === 2);
    expect(inputs[1]).toContain('"signoff_changes"');
    expect(inputs[1]).toContain("Add a size limit.");
    await until("the second sign-off", () => e.feature("acme", feature)?.state.readiness.signoff?.version === 4, 60_000);
    expect(JSON.parse((await request(port, { path: `/r/${token}/state` })).body)).toEqual({ state: "live", version: 4 });
    const v4 = await request(port, { path: `/r/${token}` });
    expect(v4.body).toContain("spec v4");
    expect(v4.body).toContain("Changed since v3");
    expect(v4.body).toContain("+Added in v4: a size limit.");
    const stale = JSON.parse((await post(port, token, { action: "approve", version: 3, confirm: true })).body);
    expect(stale).toMatchObject({ ok: false, reload: true, message: "A newer version is ready; the page has been refreshed." });
    expect(e.feature("acme", feature)?.state.readiness.signedOff ?? null).toBeNull();
  }, 120_000);

  it("AC-8, FR-9: a confirmed Reject with a reason sends the feature back to the start of its interview; the link stays and shows the next version", async () => {
    const { w, e, s, port, token, feature, inputs } = await signoff();
    expect(JSON.parse((await post(port, token, { action: "reject", version: 3, note: "Wrong problem." })).body).ok).toBe(false);
    const r = JSON.parse((await post(port, token, { action: "reject", version: 3, confirm: true, note: "Wrong problem." })).body);
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/^Rejected at .*The interview starts again/) });
    await until("back in the interview", () => stageOf(e, feature) === "requirements_interview");
    expect(entries(w, feature).some((x: any) => x.type === "returned" && x.return?.why === "signoff_rejected" && x.return?.note === "Wrong problem.")).toBe(true);
    expect(e.feature("acme", feature)!.state.cancelled).toBeFalsy();
    await until("the analyst's second session", () => s.count.analyst === 2);
    expect(inputs[1]).toContain("Run the whole requirements interview again from the first question");
    expect((await request(port, { path: `/r/${token}` })).body).toContain("Updating: you rejected v3 on this page");
    await until("the second sign-off", () => e.feature("acme", feature)?.state.readiness.signoff?.version === 4, 60_000);
    expect((await request(port, { path: `/r/${token}` })).body).toContain("spec v4");
  }, 120_000);

  it("AC-9: an answer given in the console first wins; the page then shows where it was answered and records nothing more", async () => {
    const { w, c, port, token } = await signoff();
    const session = await consoleSession(w, c);
    expect(await c.ok("inbox.answer", { session, item: "S-0001", rev: 1, action: "changes", note: "Shorter.", reply_id: "r1" })).toEqual({ recorded: true });
    const r = JSON.parse((await post(port, token, { action: "approve", version: 3, confirm: true })).body);
    expect(r.ok).toBe(false);
    expect((await request(port, { path: `/r/${token}` })).body).toContain("Updating: your changes were sent in the console");
    expect(record(w, "S-0001")!.history.filter((h: any) => h.by === "owner")).toHaveLength(1);
  }, 90_000);

  it("AC-12, FR-10, H-0303: the console lists, revokes and replaces the link; a revoked link is the 404", async () => {
    const { w, c, gh, port, token, feature } = await signoff();
    const session = await consoleSession(w, c);
    const listed = await c.ok("review_link.list", { session });
    expect(listed.links).toEqual([expect.objectContaining({ feature, state: "live", url: `http://127.0.0.1:${port}/r/${token}` })]);
    expect(await c.ok("review_link.revoke", { session, feature })).toEqual({ revoked: true });
    expect((await request(port, { path: `/r/${token}` })).status).toBe(404);
    expect((await c.ok("review_link.list", { session })).links).toEqual([]);
    expect(((await c.call("review_link.revoke", { session, feature })).error as { code: number }).code).toBe(-32003);
    const made = await c.ok("review_link.new", { session, feature });
    const fresh = TOKEN_RE.exec(String(made.url))![1]!;
    expect(fresh).not.toBe(token);
    expect((await request(port, { path: `/r/${fresh}` })).body).toContain("spec v3");
    await pollUntil(w, "the new link on the issue", () => (gh.comments_.get(1) ?? []).some((x) => x.body.includes(String(made.url))));
  }, 90_000);

  it("AC-11, FR-11: after 14 days the link is replaced on the issue and the old one is the 404", async () => {
    const { w, gh, port, token } = await signoff();
    await w.clock.advance(LINK_MS);
    await pollUntil(w, "the replacement on the issue", () => (gh.comments_.get(1) ?? []).some((x) => x.body.startsWith("The review link expired. The new one: http://127.0.0.1:")));
    expect((await request(port, { path: `/r/${token}` })).status).toBe(404);
    const fresh = TOKEN_RE.exec((gh.comments_.get(1) ?? []).find((x) => x.body.startsWith("The review link expired."))!.body)![1]!;
    expect((await request(port, { path: `/r/${fresh}` })).status).toBe(200);
  }, 120_000);

  it("AC-14, FR-12: more than 20 unknown tokens in a minute give one console warning", async () => {
    const { w, port } = await signoff();
    for (let i = 0; i < 25; i++) await request(port, { path: `/r/${String(i).padStart(43, "x")}` });
    const lines = w.log.lines.filter((l) => /^Review link: \d+ requests with unknown tokens in the last minute\.$/.test(String(l.message)));
    expect(lines).toHaveLength(1);
  }, 90_000);

  it("AC-13, FR-13: a taken port leaves the engine running with no links, and the log says why", async () => {
    const blocker = net.createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", () => r()));
    const port = (blocker.address() as net.AddressInfo).port;
    try {
      const { w, gh } = await signoff({ port });
      expect(gh.issues.get(1)!.body).not.toContain("/r/");
      expect(w.log.lines.some((l) => l.level === "warn" && String(l.message).startsWith(`Review links are off: port ${port} couldn't be used`))).toBe(true);
    } finally {
      await new Promise<void>((r) => blocker.close(() => r()));
    }
  }, 90_000);
});

// ---------- the console's Review links menu (FR-10, H-0303) ----------

describe("F-028 console menu", () => {
  it("FR-10: Review links lists the live links, opens one in the browser, revokes and replaces them", async () => {
    const url = `http://127.0.0.1:8743/r/${"A".repeat(43)}`;
    const calls: Array<Record<string, unknown>> = [];
    const runner = async (op: string, req: Record<string, unknown>) => {
      calls.push({ op, ...req });
      if (req.do === "list") return { ok: true, links: [{ feature: "F-028", state: "live", expires_at: "2026-12-12T19:00:00Z", url }] };
      if (req.do === "revoke") return { ok: true, revoked: true };
      return { ok: true, url: url.replace("AAAA", "BBBB") };
    };
    // Menu: 1 open, 2 revoke, 3 new, 4 back.
    const lines = ["1", "2", "3", "4"];
    let out = "";
    const opened: string[] = [];
    const io = { write: (t: string) => void (out += t), line: async (q: string) => ((out += q), lines.shift() ?? null), openUrl: (u: string) => void opened.push(u) };
    const t = new TerminalInterview(runner as never, io, "| ");
    await (t as unknown as { reviewLinks(): Promise<void> }).reviewLinks();
    expect(opened).toEqual([url]);
    expect(out).toContain(`F-028: ${url} (live, until 2026-12-12T19:00:00Z)`);
    expect(out).toContain("F-028's link is revoked.");
    expect(out).toContain("F-028's new link: http://127.0.0.1:8743/r/BBBB");
    expect(calls.filter((c) => c.do !== "list").map((c) => [c.op, c.feature, c.do, c.target])).toEqual([["links", "inbox", "revoke", "F-028"], ["links", "inbox", "new", "F-028"]]);
  });
});

// ---------- AC-15 in a real browser, where one is installed ----------

// Playwright isn't an engine dependency: the test runs where one is installed and is skipped elsewhere.
interface Pw {
  chromium: {
    launch(): Promise<{
      newContext(o: { viewport: { width: number; height: number }; javaScriptEnabled: boolean }): Promise<{
        newPage(): Promise<{
          goto(url: string): Promise<unknown>;
          evaluate<T>(expr: string): Promise<T>;
          locator(sel: string): { textContent(): Promise<string | null>; first(): { isVisible(): Promise<boolean> } };
        }>;
        close(): Promise<void>;
      }>;
      close(): Promise<void>;
    }>;
  };
}

function playwright(): Pw | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("playwright");
  } catch {
    return null;
  }
}
const pw = playwright();

describe("F-028 AC-15 in a browser", () => {
  it.skipIf(!pw)("FR-15: at 360 px nothing scrolls sideways; with scripts off the spec and buttons still show", async () => {
    const page = renderPage({
      kind: "live", feature: "F-028", title: "Sign off a spec", item: "S-0001", version: 3,
      spec: "# Spec\n\n| Id | Requirement |\n|---|---|\n| FR-1 | " + "A long requirement without breaks ".repeat(20) + "|\n\n```\n" + "x".repeat(400) + "\n```\n",
      readiness: "ok", diff: { since: 2, text: "+" + "y".repeat(300) },
    });
    const h: LinkHandler = { page: async () => page, state: async () => ({ state: "live", version: 3 }), answer: async () => null, unknownToken: () => undefined };
    const s = await startLinkServer(0, h);
    const browser = await pw!.chromium.launch();
    try {
      for (const javaScriptEnabled of [true, false]) {
        const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, javaScriptEnabled });
        const tab = await ctx.newPage();
        await tab.goto(`http://127.0.0.1:${s.port}/r/${"A".repeat(43)}`);
        const fits = await tab.evaluate<boolean>("document.documentElement.scrollWidth <= document.documentElement.clientWidth");
        expect(fits, `javaScriptEnabled=${javaScriptEnabled}`).toBe(true);
        expect(await tab.locator("article.spec h1").textContent()).toBe("Spec");
        expect(await tab.locator("button[data-action=approve]").first().isVisible()).toBe(true);
        await ctx.close();
      }
    } finally {
      await browser.close();
      await s.close();
    }
  }, 60_000);
});
