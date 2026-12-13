import * as fs from "node:fs";
import * as path from "node:path";
import { Secret, TOTP } from "otpauth";
import { describe, expect, it } from "vitest";
import { SessionManager } from "../src/channel/sessions";
import { toolGate, type HostGate } from "../src/agent/session";
import { ENGINE_READ_DENIES, SECRET_DENIES, type RolePolicy, effectiveRole } from "../src/policy/role-policy";
import { RpcError } from "../src/channel/framing";
import { RPC } from "../src/constants";
import { MemoryLogger } from "../src/log";
import { ClockSkew } from "../src/clock-skew";
import { OWNER_2FA_FILE, OwnerCodes } from "../src/owner-codes/codes";
import { CodesControl } from "../src/owner-codes/control";
import { memoryCodeSlot } from "../src/secrets";
import { CLIENT_ID, FakeClock, FakeGitHub, OWNER_ID, settle, tmpdir } from "./helpers";

const ME = 4242;
const OTHER = 4343;

/** A code for `secret` at the clock's time, plus `steps` 30-second steps. */
function codeAt(secret: string, clock: FakeClock, steps = 0): string {
  return new TOTP({ secret: Secret.fromBase32(secret), algorithm: "SHA1", digits: 6, period: 30 }).generate({ timestamp: clock.now() + steps * 30_000 });
}

function wrong(right: string): string {
  return String((Number(right) + 1) % 1_000_000).padStart(6, "0");
}

async function rpcCode(p: Promise<unknown>): Promise<number> {
  try {
    await p;
  } catch (e) {
    if (e instanceof RpcError) return e.code;
    throw e;
  }
  return 0;
}

/** Codes set up directly, as setup would leave them. */
async function enrolled(clock = new FakeClock()) {
  const home = tmpdir("f031-");
  const slot = memoryCodeSlot();
  const events: string[] = [];
  const codes = new OwnerCodes(home, slot, clock, (e) => void events.push(e));
  const s = codes.beginSetup(OWNER_ID, "owner");
  expect(await codes.confirmSetup(s.setup, codeAt(s.secret, clock))).toBe("saved");
  // Setup's code used the current step, so sign-ins start from the next one.
  await clock.advance(30_000);
  return { home, slot, codes, clock, secret: s.secret, events };
}

describe("F-031 authenticator codes", () => {
  it("AC-1: RFC 6238 Appendix B SHA-1 vectors, as 6-digit codes, through otpauth", () => {
    // The RFC's SHA-1 seed is the ASCII "12345678901234567890"; its 8-digit codes end in these 6 digits.
    const secret = Secret.fromLatin1("12345678901234567890");
    const t = new TOTP({ secret, algorithm: "SHA1", digits: 6, period: 30 });
    const vectors: Array<[number, string]> = [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"]];
    for (const [s, code] of vectors) {
      expect(t.generate({ timestamp: s * 1000 })).toBe(code);
      expect(t.validate({ token: code, timestamp: s * 1000, window: 1 })).not.toBeNull();
      expect(t.validate({ token: code, timestamp: s * 1000 + 60_000, window: 1 })).toBeNull();
    }
  });

  it("AC-3: a setup saves nothing until its code is right, and nothing after 10 minutes", async () => {
    const clock = new FakeClock();
    const home = tmpdir("f031-");
    const slot = memoryCodeSlot();
    const codes = new OwnerCodes(home, slot, clock);
    const s = codes.beginSetup(OWNER_ID, "owner");
    expect(s.uri).toMatch(/^otpauth:\/\/totp\/Software%20Factory:owner\?/);
    expect(s.uri).toContain("issuer=Software%20Factory");
    expect(await codes.confirmSetup(s.setup, wrong(codeAt(s.secret, clock)))).toBe("wrong");
    expect(slot.value).toBeNull();
    await clock.advance(10 * 60_000);
    expect(await codes.confirmSetup(s.setup, codeAt(s.secret, clock))).toBe("unknown");
    expect(slot.value).toBeNull();
    expect(codes.on()).toBe(false);
  });

  it("AC-4: the state file never holds the secret; the secret is only in its slot", async () => {
    const { home, slot, secret } = await enrolled();
    expect(slot.value).toBe(secret);
    const text = fs.readFileSync(path.join(home, "private", OWNER_2FA_FILE), "utf8");
    expect(JSON.parse(text).schema).toBe("owner-2fa/1.0");
    expect(text).not.toContain(secret);
    expect(text).not.toContain(Buffer.from(Secret.fromBase32(secret).bytes).toString("hex"));
  });

  it("AC-7: a code works once; the step before and after are accepted", async () => {
    const { codes, clock, secret } = await enrolled();
    const c = codeAt(secret, clock);
    expect(await codes.check(c)).toEqual({ ok: true });
    expect(await codes.check(c)).toMatchObject({ ok: false, reason: "invalid" });
    await clock.advance(30_000);
    expect(await codes.check(codeAt(secret, clock, 1))).toEqual({ ok: true });
  });

  it("AC-8: 5 wrong lock for 30 s, doubling; 100 in a row stop codes until reset", async () => {
    const { codes, clock, secret, events } = await enrolled();
    for (let i = 0; i < 4; i++) expect(await codes.check("000000" === codeAt(secret, clock) ? "000001" : "000000")).toMatchObject({ reason: "invalid" });
    const fifth = await codes.check(wrong(codeAt(secret, clock)));
    expect(fifth).toMatchObject({ ok: false, reason: "locked" });
    // Even a right code is refused while locked.
    expect(await codes.check(codeAt(secret, clock))).toMatchObject({ reason: "locked" });
    await clock.advance(30_000);
    expect(await codes.check(codeAt(secret, clock))).toEqual({ ok: true });
    // 100 in a row: walk the clock past each lock.
    let last: unknown;
    for (let i = 0; i < 100; i++) {
      await clock.advance(16 * 60_000);
      last = await codes.check(wrong(codeAt(secret, clock)));
    }
    expect(last).toEqual({ ok: false, reason: "off" });
    expect(codes.status()).toMatchObject({ on: false, stopped: true });
    expect(events).toContain("locked");
    expect(events).toContain("stopped");
  });

  it("FR-13: a refused code says how far off the PC's clock is, from GitHub's Date header, only past 30 s", async () => {
    const skew = new ClockSkew();
    expect(skew.offsetS()).toBeUndefined();
    skew.note("Sun, 13 Dec 2026 07:00:00 GMT", Date.parse("2026-12-13T07:01:35Z"));
    expect(skew.offsetS()).toBe(95);
    skew.note("not a date", 0);
    expect(skew.offsetS()).toBe(95);

    const clock = new FakeClock();
    let off: number | undefined = 95;
    const codes = new OwnerCodes(tmpdir("f031-"), memoryCodeSlot(), clock, undefined, undefined, () => off);
    const s = codes.beginSetup(OWNER_ID, "owner");
    expect(await codes.confirmSetup(s.setup, codeAt(s.secret, clock))).toBe("saved");
    await clock.advance(30_000);
    expect(await codes.check(wrong(codeAt(s.secret, clock)))).toEqual({ ok: false, reason: "invalid", attempts_left: 4, clock_off_s: 95 });
    off = 20;
    expect(await codes.check(wrong(codeAt(s.secret, clock)))).toEqual({ ok: false, reason: "invalid", attempts_left: 3 });
  });

  it("AC-11: reset turns codes off and removes the secret", async () => {
    const { codes, slot, home } = await enrolled();
    await codes.reset();
    expect(codes.on()).toBe(false);
    expect(slot.value).toBeNull();
    expect(fs.existsSync(path.join(home, "private", OWNER_2FA_FILE))).toBe(false);
  });

  describe("sessions", () => {
    const manager = (codes: OwnerCodes, clock: FakeClock, every: "session" | "engine_start" = "session") => {
      const gh = new FakeGitHub();
      const recorded: Array<[number, boolean, string | undefined]> = [];
      const m = new SessionManager("a", { githubId: OWNER_ID, oauthClientId: CLIENT_ID }, gh, clock, new MemoryLogger(),
        async (_f, no, signedIn, method) => void recorded.push([no, signedIn, method]), { every }, codes);
      return { gh, m, recorded };
    };

    it("AC-5: with codes on, a sign-in offers a code and GitHub; a right code opens it, recorded as totp", async () => {
      const { codes, clock, secret } = await enrolled();
      const { gh, m, recorded } = manager(codes, clock);
      const s = await m.openConsole(ME);
      expect(s.approval).toEqual({ method: "totp", github: true });
      expect(gh.deviceCalls).toBe(0);
      expect(await rpcCode(m.submitCode(s.session, wrong(codeAt(secret, clock)), ME))).toBe(RPC.codeInvalid);
      expect(await m.submitCode(s.session, codeAt(secret, clock), ME)).toEqual({ approved: true });
      expect(m.approved(s.session, ME).signedIn).toBe(true);
      expect(recorded).toEqual([[1, true, "totp"]]);
    });

    it("AC-5: GitHub stays the other option on the same prompt", async () => {
      const { codes, clock } = await enrolled();
      const { gh, m, recorded } = manager(codes, clock);
      const s = await m.openConsole(ME);
      const g = await m.useGitHub(s.session);
      expect(g.approval).toMatchObject({ method: "github", user_code: "ABCD-1234" });
      gh.approver = OWNER_ID;
      await clock.advance(5000);
      for (let i = 0; i < 20; i++) await settle();
      expect(m.approved(s.session).feature).toMatch(/^inbox:/);
      expect(recorded).toEqual([[1, true, "github"]]);
    });

    it("AC-6: a code-opened session answers only the process that sent the code", async () => {
      const { codes, clock, secret } = await enrolled();
      const { m } = manager(codes, clock);
      const s = await m.openConsole(ME);
      await m.submitCode(s.session, codeAt(secret, clock), ME);
      expect(m.approved(s.session, ME)).toBeTruthy();
      expect(() => m.approved(s.session, OTHER)).toThrow(/Unknown or expired/);
      expect(() => m.approved(s.session)).toThrow(/Unknown or expired/);
    });

    it("FR-6: under engine_start a code covers later sessions of its own process only", async () => {
      const { codes, clock, secret } = await enrolled();
      const { m } = manager(codes, clock, "engine_start");
      const s = await m.openConsole(ME);
      await m.submitCode(s.session, codeAt(secret, clock), ME);
      expect((await m.openConsole(ME)).approval).toBeUndefined();
      expect((await m.openConsole(OTHER)).approval).toEqual({ method: "totp", github: true });
    });

    it("AC-13 / SR-9: wrong codes count across every session and project", async () => {
      const { codes, clock, secret } = await enrolled();
      const a = manager(codes, clock).m;
      const b = new SessionManager("b", { githubId: OWNER_ID, oauthClientId: CLIENT_ID }, new FakeGitHub(), clock, new MemoryLogger(), async () => undefined, { every: "session" }, codes);
      const sa = await a.openConsole(ME);
      const sb = await b.openConsole(OTHER);
      const bad = wrong(codeAt(secret, clock));
      for (let i = 0; i < 3; i++) await rpcCode(a.submitCode(sa.session, bad, ME));
      await rpcCode(b.submitCode(sb.session, bad, OTHER));
      expect(await rpcCode(b.submitCode(sb.session, bad, OTHER))).toBe(RPC.codeLocked);
      expect(await rpcCode(a.submitCode(sa.session, codeAt(secret, clock), ME))).toBe(RPC.codeLocked);
    });

    it("AC-10: a manager without codes (a held project) signs in with GitHub only", async () => {
      const clock = new FakeClock();
      const gh = new FakeGitHub();
      const m = new SessionManager("held", { githubId: OWNER_ID, oauthClientId: CLIENT_ID }, gh, clock, new MemoryLogger(), async () => undefined, { every: "session" });
      const s = await m.openConsole(ME);
      expect(s.approval).toMatchObject({ method: "github" });
      expect(await rpcCode(m.submitCode(s.session, "123456", ME))).toBe(RPC.codesOff);
    });
  });

  describe("setup and reset behind GitHub (SR-2)", () => {
    const control = (codes: OwnerCodes, clock: FakeClock) => {
      const gh = new FakeGitHub();
      const c = new CodesControl(codes, gh, clock, new MemoryLogger(), () => ({ githubId: OWNER_ID, oauthClientId: CLIENT_ID, login: "owner" }));
      return { gh, c };
    };
    const signIn = async (gh: FakeGitHub, clock: FakeClock, who = OWNER_ID) => {
      gh.approver = who;
      await clock.advance(5000);
      for (let i = 0; i < 20; i++) await settle();
    };

    it("AC-3: setup needs the owner's GitHub sign-in; another account changes nothing", async () => {
      const clock = new FakeClock();
      const codes = new OwnerCodes(tmpdir("f031-"), memoryCodeSlot(), clock);
      const { gh, c } = control(codes, clock);
      const b = await c.begin("setup", ME);
      expect(b.approval.method).toBe("github");
      await signIn(gh, clock, OWNER_ID + 1);
      expect(await rpcCode(c.await(b.op, 0, ME))).toBe(RPC.approvalFailed);
      expect(codes.on()).toBe(false);
    });

    it("FR-2: setup shows the secret once, to the process that began it, and saves on the first right code", async () => {
      const clock = new FakeClock();
      const codes = new OwnerCodes(tmpdir("f031-"), memoryCodeSlot(), clock);
      const { gh, c } = control(codes, clock);
      const b = await c.begin("setup", ME);
      await signIn(gh, clock);
      expect(await rpcCode(c.await(b.op, 0, OTHER))).toBe(RPC.session);
      const shown = await c.await(b.op, 0, ME);
      expect(shown.uri).toMatch(/^otpauth:\/\/totp\//);
      expect(await rpcCode(c.await(b.op, 0, ME))).toBe(RPC.invalidParams);
      expect(await rpcCode(c.confirm(b.op, wrong(codeAt(shown.secret as string, clock)), ME))).toBe(RPC.codeInvalid);
      expect(await c.confirm(b.op, codeAt(shown.secret as string, clock), ME)).toEqual({ on: true });
      expect(codes.on()).toBe(true);
    });

    it("FR-10: reset needs the GitHub sign-in", async () => {
      const { codes, clock } = await enrolled();
      const { gh, c } = control(codes, clock);
      const b = await c.begin("reset", ME);
      expect(await rpcCode(c.await(b.op, 0, ME))).toBe(RPC.approvalPending);
      expect(codes.on()).toBe(true);
      await signIn(gh, clock);
      expect(await c.await(b.op, 0, ME)).toEqual({ reset: true });
      expect(codes.on()).toBe(false);
    });
  });

  it("FR-14: no agent command names the secret's item or state file, and the engine adds the read deny to every role", async () => {
    const wt = tmpdir("f031-gate-");
    const policy: RolePolicy = {
      role: "software-developer", tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash"], read: { allow: ["**"], deny: [...SECRET_DENIES] },
      write: { allow: ["src/**"], deny: [] }, commands: ["ls"], network: [], mayRequest: [],
    } as RolePolicy;
    const host: HostGate = { ask: async () => false, askExtra: [] };
    const gate = toolGate(policy, wt, [], new MemoryLogger(), wt, false, host);
    const sig = { signal: new AbortController().signal };
    for (const command of ["type C:\\Users\\o\\.factory\\private\\owner-2fa.json", "cmdkey /list:software-factory-engine/OWNER-2FA"]) {
      const r = await gate("Bash", { command }, sig);
      expect(r.behavior, command).toBe("deny");
      expect((r as { message: string }).message).toMatch(/sign-in secret is never an agent's to read/);
    }
    expect(ENGINE_READ_DENIES).toContain("**/owner-2fa.json");
    const doc = { policy: { roles: Object.fromEntries(["orchestrator", "requirements-analyst", "software-developer", "test-engineer", "security-reviewer", "validation-judge"].map((r) => [r, {
      tools: { allow: ["Read"] }, read: { allow: ["**"], deny: SECRET_DENIES }, write: { allow: [".factory/**"], deny: [] }, commands: { allow: [] }, network: { allow: [] },
    }])) } };
    expect(effectiveRole(doc, "software-developer").read.deny).toEqual(expect.arrayContaining(ENGINE_READ_DENIES));
  });
});
